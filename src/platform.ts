import { readers, writers } from './storage.js';
import type { InstanceView, InstanceReceipt, InstanceResults, LoadingScene, PlayerOptions, PublishedPlayerOptions } from './game.js';
import type { Category, GameLocale, GameMode, GameOptions, LinkAction } from './game-options.js';
export * from './game-options.js';
export * from './embed.js';

/** Creator API for browsers, scripts and CI. Keep account tokens outside the game. */
export type GameLanguages = {
  /** Language of the main title and description. Defaults to English. */
  default_locale?: GameLocale;
  /** Complete alternate listings, excluding the default locale. Send {} to remove. */
  translations?: Partial<Record<GameLocale, { title: string; description: string }>>;
  /** Languages supported by the game itself. An empty list means unspecified. */
  languages?: GameLocale[];
};
export type PersonalLink = {
  id: string; game: string; title: string; paused: boolean; count: number; updated_at: string;
  available: boolean; game_title: string | null; image: string | null;
};
export type PersonalGame = InstanceView & { id: string; game: string; updated_at: string };
export function personalGamePath(game: string, instance: string) {
  return '/g/' + id(game) + '/i/' + instanceId(instance);
}
function instanceId(value: string) {
  if (!/^[a-f0-9]{32}$/.test(value)) throw Error('Invalid personal link');
  return value;
}
export type GameInput = GameLanguages & {
  game: string;
  title: string;
  category: Category;
  description?: string;
  mode?: GameMode;
  link_action?: LinkAction;
  online?: boolean;
  capacity?: number;
  min_players?: number;
  guests?: boolean;
  pointer_lock?: boolean;
  player?: Omit<PlayerOptions, 'loading'> & {
    loading?: {
      scene?: LoadingScene;
      color?: string | null;
      logo?: string | null;
      page?: import('./upload.js').CompletedUpload | null;
    };
  };
  image_ids?: string[];
};
type Manifest = GameLanguages &
  Required<Omit<GameInput, keyof GameLanguages | 'mode' | 'link_action' | 'image_ids' | 'min_players' | 'player'>> & {
    mode?: GameMode;
    link_action?: LinkAction;
    player: PublishedPlayerOptions;
    images: string[];
    min_players?: number;
  };
export type BuildReview = {
  version: number;
  decision: 'pending' | 'approved' | 'changes_requested';
  issues: string[];
  /** A reviewer can explain the decision in their own words. */
  note?: string;
  submitted_at: string;
  reviewed_at: string | null;
};
export type PlayLink = { id: string; version: number; guests: boolean };
export type Draft = Manifest & {
  /** HTTPS base of the active public files. Use the ONVO URL for play. */
  page_url?: string;
  latest: number;
  /** Store publication and the unlisted game page point to independent versions. */
  live: number | null;
  play_link?: PlayLink;
  updated_at: string;
  draft_changed?: boolean;
  latest_review?: BuildReview;
  /** Status of the visible Store release, even when a newer private build exists. */
  live_review?: BuildReview;
};
export type Release = Manifest & {
  version: number;
  sha256: string;
  created_at: string;
  review?: BuildReview;
};
export type DraftUpdate = Partial<Omit<GameInput, 'game' | 'image_ids'>> &
  (
    | { image_ids?: string[]; expected_update?: string; gallery?: never }
    | { gallery: ({ existing: number } | { file_id: string })[]; expected_update: string; image_ids?: never }
  );
export type CreatorBadgeStyle = 'creator' | 'arcade' | 'crown' | 'play' | 'plus';
export type GameCard = Release & {
  page_url?: string;
  creator: string;
  creator_profile?: {
    membership_badge?: 'plus' | 'creator';
    creator_badge?: CreatorBadgeStyle;
    badges?: ('crew' | 'arcade' | 'crown' | 'play')[];
    account_type?: 'business';
    affiliation?: { id: string; username: string; display_name: string | null; avatar_url: string };
    id: string;
    display_name: string | null;
    avatar_url: string | null;
    is_verified: boolean;
  };
  plays?: number;
  pinned?: boolean;
  /** What the creator wrote next to the pin on their profile. */
  pin_note?: string;
  saved?: boolean;
  rating_distribution?: number[];
  published_at: string | null;
  rating_average: number | null;
  rating_count: number;
  reply_count: number;
  public_rooms: number | null;
  players_online: number | null;
};
export type Search = {
  /** Comma-separated Store IDs, up to 24 games. */
  games?: string;
  sort?: 'latest' | 'rating' | 'popular';
  creator?: string;
  solo?: boolean;
  mode?: GameMode;
  q?: string;
  online?: boolean;
  category?: Category;
  offset?: number;
  limit?: number;
};
export type Page<T> = { items: T[]; has_more: boolean };
export type RoomControl =
  | { type: 'countries'; countries: string[] }
  | { type: 'decide'; request: string; value: boolean }
  | { type: 'lock' | 'approval' | 'listed' | 'chatPolicy' | 'voicePolicy'; value: boolean }
  | { type: 'channels'; channels: Channels }
  | { type: 'assign'; member: string; group: string | null }
  | { type: 'mute'; member: string; value: boolean; medium?: 'text' | 'voice' }
  | { type: 'moderator'; member: string; value: boolean; permissions?: Permission[] }
  | { type: 'role'; member: string; role: string | null }
  | { type: 'kick' | 'ban' | 'unban' | 'transfer'; member: string }
  | { type: 'end' };
import type {
  Channels,
  Permission,
  Listing,
  RoomOptions,
  RoomView,
  RoomBenefits,
} from './index.js';

import { requests, PlatformError } from './http.js';
export { PlatformError };
const id = (s: string) => {
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(s)) throw Error('Invalid game or room ID');
  return s;
};
export function createPlatform({
  endpoint = 'https://api.onvo.me/v3',
  getAccessToken,
}: {
  endpoint?: string;
  getAccessToken?: () => string | Promise<string>;
} = {}) {
  const request = requests(endpoint, getAccessToken);
  const game = (key: string) => '/games/' + id(key);
  async function stageFiles(key: string, files: import('./upload.js').GameFile[], options?: import('./upload.js').TransferOptions) {
    const builds = game(key) + '/builds';
    const { stageFiles: transfer } = await import('./upload.js');
    return transfer<Release>(files,
      input => request<import('./upload.js').Permit>(builds + '/upload', 'POST', input),
      upload => request<Release>(builds, 'POST', { upload }), options);
  }
  const personal = (key: string, token: string) => game(key) + '/instances/' + instanceId(token);
  type Upload = { file_id?: string; url?: string; ready?: boolean };
  return {
    /** Discover the server's current choices. Use gameOptions for the bundled snapshot. */
    gameOptions: () => request<GameOptions>('/games/discover/options', 'GET', undefined, false),
    instances: {
      list: (query?: { before?: number; limit?: number; q?: string }) =>
        request<{ items: PersonalLink[]; next: number | null }>('/games/library/links', 'GET', undefined, true, query),
      create: (key: string, input: { version: number; request_id: string; title: string; config: import('./index.js').Json; answer_key?: string[] }) =>
        request<PersonalGame>(game(key) + '/instances', 'POST', input),
      get: (key: string, token: string) =>
        request<PersonalGame>(personal(key, token), 'GET', undefined, !!getAccessToken),
      submit: (key: string, token: string, input: { version: number; request_id: string; data: import('./index.js').Json; answers?: string[] }) =>
        request<InstanceReceipt>(personal(key, token) + '/responses', 'POST', input, !!getAccessToken),
      results: (key: string, token: string, query?: { before?: number; limit?: number }) =>
        request<InstanceResults>(personal(key, token) + '/responses', 'GET', undefined, true, query),
      pause: (key: string, token: string, paused: boolean) =>
        request<{ ok: true }>(personal(key, token), 'PATCH', { paused }),
      remove: (key: string, token: string) => request<{ ok: true }>(personal(key, token), 'DELETE'),
    },
    domains: {
      get: (key: string) => request<import('./embed.js').GameDomain | null>(game(key) + '/domain'),
      prepare: (key: string, domain: string, source: 'store' | 'link', hosting?: import('./embed.js').GameHosting) =>
        request<import('./embed.js').GameDomain>(game(key) + '/domain', 'POST', { domain, source, hosting }),
      verify: (key: string, binding: string) =>
        request<import('./embed.js').GameDomain>(game(key) + '/domain/verify', 'POST', { id: id(binding) }),
      disconnect: (key: string, binding: string) =>
        request<{ disconnected: true }>(game(key) + '/domain/' + id(binding), 'DELETE'),
    },
    /** Public runtime configuration, only while the game is published. */
    shared: (key: string) =>
      readers((suffix, method) => request(game(key) + '/shared' + suffix, method, undefined, false)),
    /** Owner only. Writes become public immediately for a live game. */
    data: (key: string) =>
      writers((suffix, method, body) => request(game(key) + '/data' + suffix, method, body)),
    list: (q?: Search) => request<Page<GameCard>>('/games', 'GET', undefined, false, q),
    get: (key: string) =>
      request<GameCard>(
        game(key) + (/^link_[a-f0-9]{40}$/.test(key) ? '/live' : ''),
        'GET',
        undefined,
        false,
      ),
    mine: (p?: Pick<Search, 'offset' | 'limit'> & { state?: 'published' | 'unpublished' }) =>
      request<Page<Draft>>('/games/mine', 'GET', undefined, true, p),
    library: (q?: Search) => request<Page<GameCard>>('/games/library', 'GET', undefined, true, q),
    played: (q?: Search) => request<Page<GameCard>>('/games/library/played', 'GET', undefined, true, q),
    saved: (key: string) => request<{ saved: boolean }>(game(key) + '/library'),
    save: (key: string, saved = true) =>
      request<{ saved: boolean }>(game(key) + '/library', 'PUT', { saved }),
    register: (input: GameInput) => request<Draft>('/games', 'POST', input),
    draft: (key: string) => request<Draft>(game(key) + '/draft'),
    update: (key: string, patch: DraftUpdate) => request<Draft>(game(key), 'PATCH', patch),
    stageFiles,
    stage: (key: string, bundle: string) => stageFiles(key, [{ path: 'game.js', data: new Blob([bundle]) }]),
    reuseBuild: (key: string, version: number) =>
      request<Release>(game(key) + '/builds/reuse', 'POST', { version }),
    /** Submit this immutable version. If the result is pending, check reviewStatus() later. */
    review: (key: string, version: number) =>
      request<BuildReview>(game(key) + '/review', 'POST', { version }),
    /** Read a submitted version's current decision without submitting or publishing it. */
    reviewStatus: (key: string, version: number) =>
      request<BuildReview>(game(key) + '/review', 'GET', undefined, true, { version }),
    versions: (key: string, p?: Pick<Search, 'offset' | 'limit'>) =>
      request<Page<Release>>(game(key) + '/builds', 'GET', undefined, true, p),
    preview: (key: string, version: number) =>
      request<Release & { archive: import('./upload.js').GameArchive }>(game(key) + '/builds/' + id(String(version))),
    /** Create or update /games/{id} immediately. Store publication is separate. */
    goLive: (key: string, version: number) =>
      request<PlayLink>(game(key) + '/play-link', 'POST', { version }),
    /** Retire the shared page. Existing Store releases remain available. */
    takeOffline: (key: string) => request<{ disabled: true }>(game(key) + '/play-link', 'DELETE'),
    impact: (key: string) =>
      request<{ live: number | null; rooms: number | null; players: number | null }>(
        game(key) + '/impact',
        'GET',
      ),
    /** Publish only after ONVO approves this exact version. This also applies to rollbacks. */
    publish: (
      key: string,
      version: number,
      options: { expectedLive?: number | null; onUpdate?: 'notify' | 'reload' } = {},
    ) =>
      request<Draft & { notified?: number | null }>(game(key) + '/publish', 'POST', { version, ...options }),
    unpublish: (key: string) => request<Draft>(game(key) + '/unpublish', 'POST'),
    rooms: (key: string) => request<Listing[]>(game(key) + '/rooms', 'GET', undefined, false),
    roomBenefits: (key: string) => request<RoomBenefits>(game(key) + '/rooms/benefits', 'GET'),
    cancelRoomQueue: (key: string) => request<{ ok: true }>(game(key) + '/rooms/queue/cancel', 'POST', {}),
    prepareRoom: (key: string, options: RoomOptions = {}) =>
      request<{ roomId: string; claim_seconds: number }>(game(key) + '/rooms', 'POST', options),
    roster: (key: string, room: string) =>
      request<
        Pick<
          RoomView,
          | 'members'
          | 'creatorCountry'
          | 'allowedCountries'
          | 'policy'
          | 'rates'
          | 'channels'
          | 'audience'
          | 'hostId'
          | 'banned'
          | 'listed'
          | 'requiresApproval'
          | 'requests'
          | 'chat'
          | 'voiceAvailable'
          | 'voice'
          | 'locked'
        >
      >(game(key) + '/rooms/' + id(room)),
    control: (key: string, room: string, action: RoomControl) =>
      request<{ ok: true }>(game(key) + '/rooms/' + id(room) + '/control', 'POST', { action }),
    playGrant: async (key: string, version?: number) =>
      (await request<{ token: string }>('/play/' + id(key) + '/account', 'POST', { version })).token,
    async uploadImage(file: Blob, name = 'cover.jpg') {
      const permit = await request<{ upload_url: string; upload_token: string; upload_id: string }>(
        '/uploads/permit',
        'POST',
        { kind: 'game_image', file: { name, size: file.size, mime: file.type } },
      );
      const form = new FormData();
      form.append('file', file, name);
      const response = await fetch(permit.upload_url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + permit.upload_token },
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(60000),
      });
      if (!response.ok) throw new PlatformError(response.status, 'upload_failed', 'Game image upload failed');
      const result = (await response.json().catch(() => ({}))) as Upload & { data?: Upload };
      let item: Upload = response.status === 202 ? { ready: false } : (result.data ?? result);
      for (let i = 0; item.ready === false && i < 20; i++) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        item = await request<Upload>('/uploads/status/' + encodeURIComponent(permit.upload_id));
      }
      if (!item.file_id || !item.url) throw Error('Image did not finish processing');
      return { file_id: item.file_id, url: item.url };
    },
  };
}
