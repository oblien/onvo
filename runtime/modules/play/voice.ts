import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import type { VoiceAccess } from './contract.js';
import { readMediaRoutes, recentMedia } from './fleet/media-routes.js';
import { workerLimits } from './rooms.js';
import { maxMediaRecords, type MediaLedger } from './recovery/media.js';
import { mediaRoomDefaults } from './media-policy.js';

/** Only the trusted room worker holds the signing secret and service client. */
export type VoiceConfig = {
  url: string;
  extraUrls?: string[];
  serviceUrl?: string;
  serviceFleet?: string;
  apiKey: string;
  secret: string;
};
export function voiceConfig(env = process.env): VoiceConfig | undefined {
  const {
    ONVO_LIVEKIT_URL: url,
    ONVO_LIVEKIT_EXTRA_URLS: extra,
    ONVO_LIVEKIT_API_KEY: apiKey,
    ONVO_LIVEKIT_API_SECRET: secret,
    ONVO_LIVEKIT_SERVICE_URL: serviceUrl,
    ONVO_LIVEKIT_SERVICE_FLEET: serviceFleet,
  } = env;
  if (!url && !extra && !apiKey && !secret && !serviceUrl && !serviceFleet) return;
  if (serviceFleet !== undefined && !/^[a-z][a-z0-9-]{1,31}$/.test(serviceFleet))
    throw Error('Invalid LiveKit service fleet');
  if (!url || !apiKey || !secret || secret.length < 32) throw Error('Missing LiveKit configuration');
  const u = new URL(url);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !(
      u.protocol === 'wss:' ||
      (u.protocol === 'ws:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname))
    )
  )
    throw Error('Use WSS or a loopback LiveKit URL');
  const extraUrls = extra?.split(',').map((address) => address.trim());
  if (extraUrls?.length) {
    // Every signaling endpoint must front the same distributed LiveKit
    // cluster. Administrative grants always use the private service path.
    if (!serviceFleet || serviceUrl) throw Error('Extra signaling URLs require a managed LiveKit fleet');
    const seen = new Set<string>();
    for (const address of [url, ...extraUrls]) {
      const peer = new URL(address);
      if (
        peer.protocol !== 'wss:' ||
        peer.pathname !== '/' ||
        peer.username ||
        peer.password ||
        peer.search ||
        peer.hash ||
        seen.has(peer.origin)
      )
        throw Error('Use distinct WSS origins for LiveKit signaling');
      seen.add(peer.origin);
    }
  }
  return { url, apiKey, secret, serviceUrl, serviceFleet, ...(extraUrls?.length && { extraUrls }) };
}

export class VoiceService {
  private readonly signaling: string[];
  private nextSignal: number;
  private readonly service?: RoomServiceClient;
  private routesAt = 0;
  private routes = new Map<string, RoomServiceClient>();
  private clients: RoomServiceClient[] = [];
  private cursor = 0;
  private readonly deferred = new Set<string>();
  private replaying = false;
  private ledger?: MediaLedger;
  private ledgerReady = true;
  private restoring = false;
  private readonly registrations = new Map<string, Promise<void>>();
  private readonly shutdownDeletes = Array.from({ length: 8 }, () => Promise.resolve());
  private lane = 0;
  constructor(private readonly config: VoiceConfig) {
    this.signaling = [config.url, ...(config.extraUrls ?? [])];
    this.nextSignal = Math.floor(Math.random() * this.signaling.length);
    // Managed fleets never implicitly send an admin grant to public signaling.
    const url = config.serviceUrl ?? (config.serviceFleet ? undefined : config.url.replace(/^ws/, 'http'));
    if (url) this.service = new RoomServiceClient(url, config.apiKey, config.secret, { requestTimeout: 5 });
  }
  enableRecovery(ledger: MediaLedger) {
    if (!this.config.serviceFleet || this.ledger) throw Error('Invalid managed voice recovery configuration');
    this.ledger = ledger;
    this.ledgerReady = false;
    return this.restoreCleanup();
  }
  private async restoreCleanup() {
    if (!this.ledger || this.ledgerReady || this.restoring) return;
    this.restoring = true;
    try {
      // Recovered rooms always have fresh random prefixes. All recorded
      // audiences of the former writer, including live ones, are obsolete.
      const previous = await this.ledger.restore();
      for (const name of previous) this.deferred.add(name);
      this.ledgerReady = true;
      this.replayCleanup();
    } catch {
      // A stale or incomplete ledger disables new voice only. The next
      // signed directory refresh will retry independently of gameplay.
      console.warn('Managed voice recovery unavailable');
    } finally {
      this.restoring = false;
    }
  }
  installRoutes(value: string) {
    const { serviceFleet, apiKey, secret } = this.config;
    if (!serviceFleet) return false;
    const { at, addresses } = readMediaRoutes(value, serviceFleet, secret, Date.now());
    if (at <= this.routesAt) return false;
    const next = new Map<string, RoomServiceClient>();
    for (const address of addresses)
      next.set(
        address,
        this.routes.get(address) ??
          new RoomServiceClient('http://' + address + ':7880', apiKey, secret, { requestTimeout: 2 }),
      );
    this.routes = next;
    this.clients = [...next.values()];
    this.routesAt = at;
    if (this.ledgerReady) this.replayCleanup();
    else void this.restoreCleanup();
    return true;
  }
  private get hasRoute() {
    return !!this.service || (this.clients.length > 0 && recentMedia(this.routesAt, Date.now()));
  }
  get canModerate() {
    // Reserve room for existing audiences if the admin service itself is down.
    return this.ledgerReady && this.hasRoute && this.deferred.size < workerLimits.sockets;
  }
  serviceStatus() {
    if (!this.config.serviceFleet) return;
    return {
      at: this.routesAt,
      count: recentMedia(this.routesAt, Date.now()) ? this.routes.size : 0,
      pending: this.deferred.size,
      ledgerReady: this.ledger ? this.ledgerReady : undefined,
    };
  }
  private async prepareAudience(room: string) {
    if (this.ledger) await this.ledger.record(room);
    if (this.service || !this.config.serviceFleet) return;
    // A burst of first joins through different signaling nodes can race
    // placement. Let LiveKit choose once via an authenticated private route
    // before distributing any grants. No admin credentials go through Edge.
    if (!this.hasRoute) throw Error('Managed voice unavailable');
    const client = this.clients[this.cursor++ % this.clients.length]!;
    await client.createRoom({ name: room, ...mediaRoomDefaults });
  }
  async issue(room: string, identity: string, revision: number, publish: boolean): Promise<VoiceAccess> {
    if (this.ledger || (this.config.serviceFleet && !this.service)) {
      if (!this.canModerate) throw Error('Managed voice unavailable');
      // Only the first grant for each audience writes. Concurrent listeners
      // share the same acknowledgment, including during mass reconnects.
      let registration = this.registrations.get(room);
      if (!registration) {
        registration = this.prepareAudience(room).catch((error) => {
          this.registrations.delete(room);
          throw error;
        });
        this.registrations.set(room, registration);
      }
      await registration;
    }
    const { apiKey, secret } = this.config;
    const url = this.signaling[this.nextSignal++ % this.signaling.length]!;
    const access = new AccessToken(apiKey, secret, { identity, ttl: 45 });
    access.addGrant({
      roomJoin: true,
      room,
      canSubscribe: true,
      canPublish: publish,
      canPublishSources: publish ? [TrackSource.MICROPHONE] : [],
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
    return { token: await access.toJwt(), url, revision, publish };
  }
  // A removed participant may still possess a short-lived self-hosted JWT.
  // Survivors switch to a fresh channel. Never reuse the retired room name.
  retire(name: string, shutdown = false) {
    // A fleet override can retire every audience at once. Limit the burst
    // of HTTP requests to a struggling SFU. Moderation stays immediate.
    if (!shutdown) return this.removeChannel(name);
    return this.queueDeletion(name);
  }
  private queueDeletion(name: string, replay = false) {
    const lane = this.lane++ % this.shutdownDeletes.length;
    const deletion = this.shutdownDeletes[lane]!.then(() => this.removeChannel(name, replay));
    this.shutdownDeletes[lane] = deletion;
    return deletion;
  }
  private deferCleanup(name: string) {
    // Only managed deployments receive fresh roster updates. No timer or
    // open request per audience. Failures move behind the other retirements.
    this.deferred.delete(name);
    if (!this.config.serviceFleet || this.deferred.size >= maxMediaRecords) {
      console.warn('LiveKit channel cleanup failed');
      return;
    }
    this.deferred.add(name);
  }
  private replayCleanup() {
    if (this.replaying || !this.hasRoute || !this.deferred.size) return;
    this.replaying = true;
    // Share the eight shutdown lanes. Bound work per new observation and
    // keep the names queued until the SFU confirms deletion or absence.
    const batch: string[] = [];
    for (const name of this.deferred) {
      batch.push(name);
      if (batch.length >= 256) break;
    }
    let next = 0;
    const jobs = this.shutdownDeletes.map(async () => {
      while (next < batch.length && this.hasRoute) await this.queueDeletion(batch[next++]!, true);
    });
    void Promise.all(jobs).finally(() => {
      this.replaying = false;
    });
  }
  private async removeChannel(name: string, replay = false) {
    const registration = this.registrations.get(name);
    if (registration) {
      // Retirement can race the first voice request. Never allow a late
      // successful registration to arrive after the corresponding clear.
      await registration.catch(() => {});
      this.registrations.delete(name);
    }
    const start = this.cursor++;
    for (let tries = 0; tries < 3; tries++) {
      try {
        const n = recentMedia(this.routesAt, Date.now()) ? this.clients.length : 0;
        const service = n && (tries < n || !this.service) ? this.clients[(start + tries) % n] : this.service;
        if (!service) return this.deferCleanup(name);
        await service.deleteRoom(name);
        break;
      } catch (error) {
        if ((error as { status?: number })?.status === 404) break;
        if (replay || tries === 2) return this.deferCleanup(name);
        await new Promise((resolve) => {
          setTimeout(resolve, 300 * (tries + 1));
        });
      }
    }
    try {
      await this.ledger?.clear(name);
      this.deferred.delete(name);
    } catch {
      this.deferCleanup(name);
    }
  }
}
