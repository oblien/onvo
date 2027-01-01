// ONVO connects room audio automatically. Only a user's mic tap can start capture.
export function createVoice({ getRoom, loadVoice, ui, signal }) {
  let link = null,
    mic = null,
    transfer,
    sdk;
  const supported = typeof window.RTCPeerConnection === 'function';
  // A mic tap during room setup shares the in-flight loader with listening.
  let loading;
  const loadSDK = () => {
    loading ??= loadVoice()
      .then((client) => (sdk = client))
      .catch((error) => {
        loading = undefined;
        throw error;
      });
    return loading;
  };
  let speakers = new Set();
  const silenced = new Set(),
    audio = new Map();
  const snapshot = () => getRoom()?.getSnapshot();
  const member = (s) => s?.members.find((m) => m.id === s.selfId);
  const audible = (s) => !!s?.voice && s.audience?.voice !== null;
  const enabled = (s) => audible(s) && s.status === 'connected';
  const channel = (s) => (s?.audience?.voice === 'group' ? s.audience.scope : 'room');
  function mix(positions) {
    const s = snapshot(),
      range = s?.channels?.range;
    if (!range || !positions || !audio.size) return;
    const valid = (p) => Array.isArray(p) && (p.length === 2 || p.length === 3) && p.every(Number.isFinite);
    const origin = positions[s.selfId];
    if (!valid(origin)) return;
    for (const { node, id } of audio.values()) {
      const point = positions[id];
      if (!valid(point)) {
        node.volume = 0;
        continue;
      }
      const d = Math.hypot(point[0] - origin[0], point[1] - origin[1], (point[2] ?? 0) - (origin[2] ?? 0));
      const x = Math.min(1, d / range);
      node.volume = 1 - x * x * (3 - 2 * x);
    }
  }
  function canSpeak(s) {
    const me = member(s);
    return enabled(s) && me && (s.audience?.canSpeak ?? (!me.muted && !me.spectator));
  }
  function feedback(message = '', announce = true) {
    ui.hint(message, announce);
  }
  const storageKey = 'onvo:mic-input';
  let selected = '',
    switching = false,
    scan = 0,
    shownIn;
  try {
    selected = localStorage.getItem(storageKey) || '';
  } catch {}
  function remember(id) {
    selected = id;
    try {
      if (id) localStorage.setItem(storageKey, id);
      else localStorage.removeItem(storageKey);
    } catch {}
  }
  async function devices() {
    if (!snapshot()?.voice || !navigator.mediaDevices?.enumerateDevices) return;
    const seq = ++scan;
    try {
      const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(
        (d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default',
      );
      if (seq !== scan || !snapshot()?.voice) return;
      if (selected && !inputs.some((d) => d.deviceId === selected) && inputs.some((d) => d.label))
        remember('');
      ui.inputs(inputs, selected);
    } catch {
      /* The system default remains available without device enumeration. */
    }
  }
  async function capture(id) {
    const client = sdk || (await loadSDK());
    return client.createLocalAudioTrack({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
      ...(id ? { deviceId: { exact: id } } : {}),
    });
  }
  function activateTrack(intent, track) {
    intent.track = track;
    track.once(sdk.TrackEvent.Ended, () => {
      if (mic !== intent) return;
      remember('');
      micFailure('Microphone disconnected. Choose an input and tap the mic to try again.');
      void devices();
    });
    void devices();
    render();
    publish();
  }
  async function selectInput(choice) {
    if (choice === selected || switching) return;
    const previous = mic;
    if (!previous) {
      remember(choice);
      feedback();
      return;
    }
    if (!previous.track || !canSpeak(snapshot())) {
      ui.selected(selected);
      return;
    }
    switching = true;
    render();
    try {
      const track = await capture(choice);
      if (previous !== mic || !canSpeak(snapshot()) || track.mediaStreamTrack.readyState !== 'live') {
        track.stop();
        if (previous === mic) throw Error('device_unavailable');
        return;
      }
      release();
      remember(choice);
      feedback();
      mic = { room: getRoom() };
      activateTrack(mic, track);
    } catch {
      if (previous === mic) feedback('Could not use that input. Your previous microphone is still selected.');
    } finally {
      switching = false;
      ui.selected(selected);
      render();
    }
  }
  navigator.mediaDevices?.addEventListener?.('devicechange', devices, { signal });

  // Meter the published device locally. Never connect the mic to playback,
  // send levels over the network, or rerender the roster for a level change.
  const liveTrack = () =>
    link?.state === 'connected' && mic && link.source === mic && link.published && link.outgoing;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let meter;
  function stopMeter() {
    if (!meter) return;
    clearInterval(meter.timer);
    void meter.cleanup().catch(() => {});
    meter = null;
    ui.level(0);
  }
  function syncMeter() {
    if (!ui.level || !liveTrack() || document.hidden) return stopMeter();
    if (meter?.track === link.outgoing) return;
    stopMeter();
    try {
      const { analyser, cleanup } = sdk.createAudioAnalyser(link.outgoing, {
        cloneTrack: false,
        fftSize: 512,
      });
      const samples = new Float32Array(analyser.fftSize);
      let level = 0;
      function read() {
        analyser.getFloatTimeDomainData(samples);
        let energy = 0;
        for (let i = 0; i < samples.length; i++) energy += samples[i] * samples[i];
        const rms = Math.sqrt(energy / samples.length);
        // A noise floor and gradual release keep pauses between syllables smooth.
        const target = rms < 0.009 ? 0 : rms < 0.025 ? 1 : rms < 0.06 ? 2 : rms < 0.14 ? 3 : 4;
        const next = reducedMotion.matches ? Math.min(1, target) : Math.max(target, level - 1);
        if (next === level) return;
        level = next;
        ui.level(level);
      }
      meter = { track: link.outgoing, cleanup, timer: setInterval(read, 80) };
    } catch {
      // A browser without Web Audio can still publish over WebRTC.
    }
  }
  document.addEventListener('visibilitychange', syncMeter, { signal });

  function render() {
    const s = snapshot();
    const joined = link?.state === 'connected';
    const unavailable = link?.state === 'failed';
    // Muting must stay available while the gameplay socket changes.
    const allowed = !!canSpeak(s) || !!(transfer && mic);
    const live = !!liveTrack();
    syncMeter();
    ui.update({
      supported,
      joined,
      unavailable,
      allowed,
      live,
      enabled: audible(s),
      available: !!s?.voiceAvailable,
      pending: !!mic,
      capturing: !!mic?.track,
      switching,
      needsGesture: joined && !link.rtc.canPlaybackAudio,
      reconnecting: (!transfer && !enabled(s)) || link?.state === 'reconnecting' || link?.state === 'rotating',
    });
    showSpeakers();
  }
  function showSpeakers() {
    const s = snapshot();
    ui.speakers((id) => {
      const peer =
        link?.state === 'connected' &&
        s &&
        (id === s.selfId ? link.rtc.localParticipant : link.rtc.remoteParticipants.get(id));
      return {
        silenced: silenced.has(id),
        connected: !!peer,
        speaking: speakers.has(id),
        mic: !!peer?.isMicrophoneEnabled,
      };
    });
  }

  function detach(track) {
    const item = audio.get(track);
    if (!item) return;
    track.detach(item.node);
    item.node.remove();
    audio.delete(track);
  }

  // Stop the browser device immediately. Never wait for a server acknowledgement.
  function release() {
    if (!mic) return;
    stopMeter();
    const previous = mic;
    mic = null;
    previous.track?.stop();
    if (link?.outgoing) {
      const current = link,
        outgoing = current.outgoing;
      current.outgoing = null;
      current.published = false;
      current.queue = current.queue
        .then(() => current.rtc.localParticipant.unpublishTrack(outgoing, false))
        .catch(() => {});
    }
  }

  function clearTransfer() {
    clearTimeout(transfer?.timer);
    transfer = undefined;
  }
  function disconnect() {
    clearTransfer();
    stopMeter();
    const old = link;
    link = null;
    speakers.clear();
    for (const track of audio.keys()) detach(track);
    clearTimeout(old?.rotation);
    if (old?.rtc) {
      old.rtc.removeAllListeners();
      void old.rtc.disconnect(false).catch(() => {});
    }
  }
  function stop() {
    release();
    disconnect();
    feedback();
    render();
  }

  function micFailure(message) {
    release();
    feedback(message);
    render();
  }

  function connectionFailed(current) {
    if (link !== current) return;
    const s = snapshot();
    if (!enabled(s)) return stop();
    const active = !!mic;
    release();
    disconnect();
    // Keep a failed attempt terminal across roster updates. A fresh tap can
    // retry listening or turn on the mic, with a new room grant either way.
    const { room, instance, revision, channel } = current;
    link = { room, instance, revision, channel, state: 'failed' };
    const issue = {
      access: 'Could not get audio access for this room.',
      sdk: 'Could not load voice. Refresh the game to retry.',
      signal: 'Could not reach the voice service.',
      media: 'Connected to the room, but the audio network did not respond.',
      session: 'The voice connection ended.',
    }[current.stage];
    feedback(
      navigator.onLine ? issue : 'You’re offline. Voice will reconnect when you’re back online.',
      active,
    );
    render();
  }

  // One explicit mic intent per seat. LiveKit handles ICE, timeouts and
  // reconnects. Only a connected session can request or publish a device.
  function startMic() {
    if (!mic || link?.state !== 'connected' || !canSpeak(snapshot())) return;
    if (!link.publish) return micFailure('This room only allows you to listen.');
    if (mic.track) return publish();
    if (mic.opening) return;
    mic.opening = true;
    void openDevice(mic);
  }

  // The SDK owns the microphone track. Keep that same capture through a
  // channel rotation. Only an explicit user gesture may acquire a new one.
  function publish() {
    const current = link,
      intent = mic;
    if (current?.state !== 'connected' || !intent?.track || current.outgoing || !canSpeak(snapshot())) return;
    if (!current.publish) return micFailure('This room only allows you to listen.');
    const track = intent.track;
    current.outgoing = track;
    current.source = intent;
    current.queue = current.queue
      .then(async () => {
        if (link !== current || mic !== intent || !canSpeak(snapshot())) return;
        // Continuous mono Opus with the SDK's built-in audio redundancy.
        await current.rtc.localParticipant.publishTrack(track, {
          source: sdk.Track.Source.Microphone,
          dtx: false,
          red: true,
          audioPreset: { maxBitrate: current.audioBitrate },
        });
        if (link !== current || mic !== intent) return;
        current.published = true;
        render();
      })
      .catch(() => {
        if (link === current && mic === intent && current.state !== 'rotating')
          micFailure('Could not send microphone audio. Tap the mic to retry.');
      });
  }

  function toggleMic() {
    if (mic) {
      release();
      feedback();
      render();
      return;
    }
    if (!supported || !canSpeak(snapshot())) return;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      return micFailure('Open this HTTPS link in your browser to use the microphone.');
    }
    feedback();
    mic = { room: getRoom() };
    if (!link || link.state === 'failed') void connect();
    render();
    startMic();
  }
  async function openDevice(intent) {
    try {
      const track = await capture(selected).catch((err) => {
        if (mic !== intent || !selected || !['OverconstrainedError', 'NotFoundError'].includes(err.name))
          throw err;
        remember('');
        return capture('');
      });
      if (mic !== intent || intent.room !== getRoom() || !canSpeak(snapshot())) {
        track.stop();
        return;
      }
      if (track.mediaStreamTrack.readyState !== 'live') return micFailure('No microphone detected.');
      activateTrack(intent, track);
    } catch (error) {
      if (mic !== intent) return;
      const message = {
        NotAllowedError:
          'Microphone blocked. Allow microphone access in the site settings, then tap the mic again.',
        SecurityError: 'Open this page directly in your browser and allow the microphone.',
        NotSupportedError: 'This browser cannot open the mic. Try opening the link in Safari or Chrome.',
        NotFoundError: 'No microphone detected. Connect one and try again.',
        NotReadableError: 'Microphone unavailable. Close other apps using it and try again.',
        AbortError: 'Microphone access was interrupted. Tap the mic to retry.',
      }[error.name];
      micFailure(message || 'Could not open the microphone. Check your browser and device permissions.');
    }
  }
  async function connect() {
    const s = snapshot();
    if (!enabled(s) || !supported) return;
    if (sameLink(s) && link.state !== 'failed') return;
    disconnect();
    feedback();
    const current = {
      room: getRoom(),
      instance: s.voiceInstance,
      revision: s.voiceRevision,
      channel: channel(s),
      state: 'connecting',
      stage: 'access',
      published: false,
      rtc: null,
      queue: Promise.resolve(),
    };
    link = current;
    render();
    try {
      const [grant, { Room, RoomEvent: Event, Track }] = await Promise.all([
        current.room.voiceAccess(),
        loadSDK().catch((error) => {
          current.stage = 'sdk';
          throw error;
        }),
      ]);
      if (link !== current) return;
      if (grant.revision !== current.revision) throw Error('voice_changed');
      current.publish = grant.publish;
      current.audioBitrate =
        Number.isSafeInteger(grant.audioBitrate) &&
        grant.audioBitrate >= 16000 &&
        grant.audioBitrate <= 128000
          ? grant.audioBitrate
          : 40000;
      current.stage = 'signal';
      // The player owns the capture lifetime. A moderator action can close the
      // previous media room just before its replacement reaches this socket.
      const rtc = new Room({ disconnectOnPageLeave: true, stopLocalTrackOnUnpublish: false });
      current.rtc = rtc;
      rtc.on(Event.SignalConnected, () => {
        if (current.state === 'connecting') current.stage = 'media';
      });
      rtc.on(Event.TrackSubscribed, (track, publication, peer) => {
        if (
          link !== current ||
          track.kind !== Track.Kind.Audio ||
          publication.source !== Track.Source.Microphone
        )
          return;
        const node = track.attach();
        node.dataset.voicePeer = peer.identity;
        node.muted = silenced.has(peer.identity);
        document.body.append(node);
        audio.set(track, { node, id: peer.identity });
        render();
      });
      rtc.on(Event.TrackUnsubscribed, (track) => {
        detach(track);
        render();
      });
      rtc.on(Event.ActiveSpeakersChanged, (peers) => {
        if (
          link !== current ||
          (speakers.size === peers.length && peers.every((p) => speakers.has(p.identity)))
        )
          return;
        speakers = new Set(peers.map((p) => p.identity));
        showSpeakers();
      });
      for (const event of [
        Event.ParticipantConnected,
        Event.ParticipantDisconnected,
        Event.TrackMuted,
        Event.TrackUnmuted,
        Event.AudioPlaybackStatusChanged,
      ])
        rtc.on(event, render);
      rtc.on(Event.Reconnecting, () => {
        if (link !== current) return;
        if (transfer) return stop();
        current.state = 'reconnecting';
        render();
      });
      function connected() {
        if (link !== current) return;
        current.state = 'connected';
        current.stage = 'session';
        render();
        startMic();
      }
      rtc.on(Event.Reconnected, connected);
      rtc.on(Event.Disconnected, (reason) => {
        if (link !== current) return;
        if (transfer) return stop();
        if (
          current.stage === 'session' &&
          reason !== undefined &&
          reason === sdk.DisconnectReason?.ROOM_DELETED
        ) {
          // No reconnect or new capture here. Wait for authorization from ONVO.
          // sync() detaches immediately on a mute, a group change or a lost seat.
          current.state = 'rotating';
          current.rotation = setTimeout(() => connectionFailed(current), 1200);
          render();
          return;
        }
        connectionFailed(current);
      });
      // Let LiveKit retry an unreachable signaling server once. Media
      // recovery, permissions and microphone intent keep their own lifetimes.
      await rtc.connect(grant.url, grant.token, { maxRetries: 2 });
      if (link !== current) return void rtc.disconnect(false).catch(() => {});
      connected();
    } catch {
      connectionFailed(current);
    }
  }

  function sameAudience(s) {
    return link && link.instance === s.voiceInstance && link.channel === channel(s);
  }
  function sameMedia(s) {
    return sameAudience(s) && link.revision === s.voiceRevision;
  }
  function sameLink(s) {
    return sameMedia(s) && link.room === getRoom();
  }

  // Only a live, server-authorized media session may outlast its gameplay
  // socket. Never start or republish a microphone to bridge a game change.
  function matchesGrant(s) {
    return (
      audible(s) && s.voiceAvailable && s.policy?.voiceIncluded && member(s)?.connected &&
      s.voiceInstance && sameMedia(s) && link.state === 'connected' && link.publish === s.audience?.canSpeak
    );
  }
  function switchGame() {
    const from = snapshot();
    if (
      transfer || from?.status !== 'closed' || from.reason !== 'game_changed' ||
      from.keepVoice !== true || !matchesGrant(from) || link.room !== getRoom()
    ) return stop();
    if (mic && !liveTrack()) release();
    const limit = 8000;
    transfer = { from, deadline: performance.now() + limit, timer: setTimeout(stop, limit) };
    render();
  }
  function sync() {
    const s = snapshot();
    if (transfer) {
      const { from, deadline } = transfer;
      const timely = performance.now() < deadline;
      if (s === from && timely) return;
      if (
        timely && enabled(s) && matchesGrant(s) &&
        s.id === from.id && s.selfId === from.selfId && s.generation === (from.generation ?? 0) + 1 &&
        s.audience.voice === from.audience.voice && s.audience.managed === from.audience.managed
      ) {
        clearTransfer();
        link.room = shownIn = getRoom();
        if (mic) mic.room = link.room;
      } else stop();
    }
    if (s?.voice && shownIn !== getRoom()) {
      shownIn = getRoom();
      void devices();
      if (!supported) feedback('Open the game in a browser with WebRTC enabled to use voice.');
    }
    if (!s?.voice) shownIn = null;
    if (!enabled(s)) {
      if (!s) {
        silenced.clear();
      }
      stop();
      return;
    }
    if (!s.channels?.range) for (const { node } of audio.values()) if (node.volume !== 1) node.volume = 1;
    if (!canSpeak(s) || (mic && (mic.room !== getRoom() || !sameAudience(s)))) release();
    if (!sameLink(s)) void connect();
    render();
  }
  function silence(id) {
    if (silenced.has(id)) silenced.delete(id);
    else silenced.add(id);
    for (const item of audio.values()) if (item.id === id) item.node.muted = silenced.has(id);
    render();
  }
  function playAudio() {
    const rtc = link?.rtc;
    if (rtc && !rtc.canPlaybackAudio)
      void rtc
        .startAudio()
        .then(render)
        .catch(() => {});
  }
  function retry() {
    if (link?.state === 'failed') void connect();
    else playAudio();
  }
  window.addEventListener(
    'online',
    () => {
      if (link?.state === 'failed') void connect();
    },
    { signal },
  );
  document.addEventListener('click', playAudio, { capture: true, signal });
  document.addEventListener('keydown', playAudio, { capture: true, signal });
  window.addEventListener('pagehide', stop, { signal });
  window.addEventListener(
    'pageshow',
    (event) => {
      if (event.persisted) sync();
    },
    { signal },
  );
  signal.addEventListener(
    'abort',
    () => {
      scan++;
      stop();
    },
    { once: true },
  );
  return { sync, switchGame, render, mix, silence, toggleMic, retry, selectInput };
}
