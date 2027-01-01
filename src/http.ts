import type { QueuePosition } from './index.js';

export class PlatformError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly queue?: QueuePosition,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'PlatformError';
  }
}

export function requests(endpoint: string, getAccessToken?: () => string | Promise<string>) {
  const base = new URL(endpoint);
  if (
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    (base.protocol !== 'https:' &&
      !(base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)))
  )
    throw Error('Expected HTTPS or a local API');
  return async function request<T>(
    path: string,
    method = 'GET',
    body?: unknown,
    auth = true,
    query?: object,
  ): Promise<T> {
    const url = new URL(base.href.replace(/\/+$/, '') + path);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const headers = new Headers();
    if (auth) {
      const token = await getAccessToken?.();
      if (!token) throw new PlatformError(401, 'account_required', 'An account access token is required');
      headers.set('authorization', 'Bearer ' + token);
    }
    if (body !== undefined) headers.set('content-type', 'application/json');
    const r = await fetch(url, {
      headers,
      method,
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    const result = (await r.json().catch(() => null)) as {
      data: T;
      error?: { code: string; message: string; details?: QueuePosition };
    } | null;
    if (!r.ok || !result || !('data' in result))
      throw new PlatformError(
        r.status,
        result?.error?.code ?? 'request_failed',
        result?.error?.message ?? 'ONVO request failed',
        result?.error?.code === 'room_queued' ? result.error.details : undefined,
        r.status === 429 && result?.error?.code === 'rate_limited'
          ? result.error.details?.retryAfterMs
          : undefined,
      );
    return result.data;
  };
}
