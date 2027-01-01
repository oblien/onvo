import { BlobReader, BlobWriter, ZipReader, ZipWriter, type FileEntry } from '@zip.js/zip.js/lib/zip-core-native.js';
import { gameLimit as limit, fileLimit as count, validateFiles, hashBlob, hex, readEntry, extractArchive } from './archive.js';
import type { Release } from './platform.js';
import { zipInputLimit } from './limits.js';

export type ListedFile = { path: string; bytes: number };
export type GameFile = { path: string; data: Blob };
export type Declaration = { files: ListedFile[]; size: number; sha256: string; key_sha256: string };
export const gameLimit = limit;
export const fileLimit = count;
export { zipInputLimit };
export type GameArchive = Omit<Declaration, 'key_sha256'> & { url: string; key: string; file_id: string };
export type Permit = { upload_url: string; upload_token: string; upload_id: string };
export type CompletedUpload = Declaration & { key: string; upload_id: string };
export type TransferOptions = { signal?: AbortSignal; onProgress?: (sent: number, total: number) => void };
const edge = 'https://cdn.oblien.com/api/uploads';
const list = (files: GameFile[]) => files.map(({ path, data }) => ({ path, bytes: data.size }));
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const visible = (path: string) => !path.endsWith('/') &&
  !path.split('/').some(s => s === '__MACOSX' || /^\.[^.]/.test(s));

function ordered<T extends {path:string; bytes:number}>(files: T[]) {
  const name = 'index.html';
  const first = files.find(f => f.path === name || (f.path.endsWith('/' + name) &&
    files.every(e => e.path.startsWith(f.path.slice(0, -name.length)))));
  if (!first) throw Error('game_entry');
  const root = first.path.slice(0, -name.length);
  if (root && (/[\\?#%:\u0000-\u001f]/.test(root) || root.split('/').slice(0,-1).some(p => !p || p === '.' || p === '..')))
    throw Error('game_path');
  const result = [first, ...files.filter(f => f !== first)].map(f => ({ ...f, path: f.path.slice(root.length) }));
  validateFiles(result);
  return result;
}

export async function readGameZip(file: Blob) {
  if (file.size > zipInputLimit) throw Error('game_size');
  const reader = new ZipReader(new BlobReader(file));
  try {
    const source: { path: string; entry: FileEntry; bytes: number }[] = [];
    let records = 0;
    for await (const entry of reader.getEntriesGenerator()) {
      if (++records > 4096) throw Error('game_size');
      if (entry.directory || !visible(entry.filename)) continue;
      if (entry.encrypted) throw Error('game_zip');
      source.push({ path: entry.filename, entry, bytes: entry.uncompressedSize });
      if (source.length > fileLimit) throw Error('game_size');
    }
    const files: GameFile[] = [];
    for (const { path, entry, bytes } of ordered(source))
      files.push({ path, data: await readEntry(entry, bytes) });
    return files;
  } finally {
    await reader.close();
  }
}

export function gameFolder(files: GameFile[]) {
  return ordered(files.filter(f => visible(f.path)).map(f => ({ ...f, bytes: f.data.size })));
}

export async function checkExport(files: GameFile[]) {
  validateFiles(list(files));
  const first = files[0]!;
  // Only inspect entry text. Never run creator code in the uploader.
  const text = await first.data.text();
  if (first.path === 'game.js') {
    if (!/(?:var|const|let)\s+OnvoGame\s*=/.test(text) || !/\bmount\b/.test(text)) throw Error('game_script');
  } else if (text.includes('\0') || !/<[a-z][\w:-]*(?:\s|\/?>)/i.test(text)) throw Error('game_html');
}

// One opaque ZIP member also keeps filenames private. Authenticated access to
// the descriptor unlocks the bytes. A CDN URL alone reveals no playable build.
export async function packGame(files: GameFile[]) {
  await checkExport(files);
  const key = hex(crypto.getRandomValues(new Uint8Array(32)));
  const writer = new ZipWriter(new BlobWriter('application/zip'), {
    level: 0, password: key, encryptionStrength: 3, useWebWorkers: false,
  });
  await writer.add('data', new BlobReader(new Blob(files.map(f => f.data))));
  const blob = await writer.close();
  const declaration: Declaration = {
    files: list(files), size: blob.size, sha256: await hashBlob(blob), key_sha256: await hashBlob(new Blob([key])),
  };
  return { blob, key, declaration };
}

type Job = {
  id: string; status: string; chunkBytes: number;
  files: { id: string; received: number; size: number; name: string; chunks?: Record<string, { bytes: number; sha256: string }> }[];
};
const checksum = async (data: Blob) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', await data.arrayBuffer())));

// Oblien CDN's resumable protocol. Use only a single-file permit, never a
// platform credential. Retry a lost acknowledgement with identical bytes.
export async function transferGame(permit: Permit, blob: Blob, options: TransferOptions = {}) {
  const { signal, onProgress } = options;
  if (permit.upload_url !== edge || !permit.upload_token || !/^[\w-]{1,160}$/.test(permit.upload_id))
    throw Error('invalid_game_permit');
  async function send(path: string, method: 'PUT' | 'GET' | 'POST', data?: Blob, offset?: number) {
    const headers: Record<string, string> = { Authorization: 'Bearer ' + permit.upload_token };
    if (data) {
      headers['Content-Type'] = 'application/octet-stream';
      headers['Upload-Offset'] = String(offset);
      headers['Upload-Checksum'] = await checksum(data);
    } else if (method === 'POST') headers['Content-Type'] = 'application/json';
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(120000);
      const response = await fetch(edge + path, {
        method, headers, body: data ?? (method === 'POST' ? '{}' : undefined),
        redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      }).catch(() => undefined);
      if (response?.ok) return await response.json() as { upload: Job; received?: number };
      await response?.body?.cancel();
      if (attempt >= 2 || (response && response.status < 500 && ![408,429].includes(response.status)))
        throw Error('game_upload_failed');
      await wait(350 * 2 ** attempt);
    }
  }
  const path = '/' + permit.upload_id;
  let job = (await send('', 'POST')).upload;
  const file = job.files[0];
  if (job.id !== permit.upload_id || job.files.length !== 1 || !file || file.name !== 'game.zip' ||
      file.size !== blob.size || !Number.isSafeInteger(file.received) || file.received < 0 || file.received > blob.size ||
      !Number.isSafeInteger(job.chunkBytes) || job.chunkBytes < 1 || job.chunkBytes > 32 * 1024 * 1024)
    throw Error('invalid_game_permit');
  for (const [offset, chunk] of Object.entries(file.chunks ?? {})) {
    if (await checksum(blob.slice(Number(offset), Number(offset) + chunk.bytes)) !== chunk.sha256)
      throw Error('game_upload_changed');
  }
  if (job.status === 'receiving') {
    for (let start = file.received; start < blob.size; start += job.chunkBytes) {
      const chunk = blob.slice(start, start + job.chunkBytes);
      const result = await send(path + '/files/' + encodeURIComponent(file.id), 'PUT', chunk, start);
      if (result.received !== start + chunk.size) throw Error('game_upload_changed');
      onProgress?.(result.received, blob.size);
    }
    await send(path + '/complete', 'POST');
  }
  const until = Date.now() + 180000;
  while (job.status !== 'ready') {
    if (job.id !== permit.upload_id || ['failed','expired','canceled','cleaning'].includes(job.status) || Date.now() >= until)
      throw Error('game_upload_failed');
    await wait(500);
    job = (await send(path, 'GET')).upload;
  }
  if (job.id !== permit.upload_id) throw Error('invalid_game_permit');
}

export async function stageFiles<T>(
  files: GameFile[],
  permit: (input: Declaration) => Promise<Permit>,
  commit: (upload: CompletedUpload) => Promise<T>,
  options: TransferOptions = {},
) {
  const { blob, key, declaration } = await packGame(files);
  options.signal?.throwIfAborted();
  const grant = await permit(declaration);
  await transferGame(grant, blob, options);
  return commit({ ...declaration, upload_id: grant.upload_id, key });
}

/** Reads a stored loading page again, for a preview. */
export async function readPage(pack: Omit<GameArchive, 'file_id'>, signal?: AbortSignal) {
  const url = new URL(pack.url);
  if (url.protocol !== 'https:' || !/^(?:[a-z0-9-]+\.)*cdn\.oblien\.com$/.test(url.host)) throw Error('invalid_source');
  const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  if (!response.ok) throw Error('missing');
  return (await extractArchive(pack, await response.blob()))[0]!.data.text();
}

// Called from a trusted local script. Only the small reservation and receipt
// travel through the authorized MCP action. Never put secrets in a prompt.
export async function stageWithAgent(
  game: string, files: GameFile[], options: TransferOptions & { token: string; endpoint?: string },
): Promise<Release> {
  const url = new URL(options.endpoint ?? 'https://api.onvo.me/v3/mcp');
  if (!options.token || url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))))
    throw Error('invalid_agent_endpoint');
  async function call<T>(action: string, body: object): Promise<T> {
    const r = await fetch(url.href.replace(/\/$/, '') + '/actions/' + action, {
      method: 'POST', credentials: 'omit', redirect: 'error', signal: options.signal,
      headers: { authorization: 'Bearer ' + options.token, 'content-type': 'application/json' },
      body: JSON.stringify({ game, ...body }),
    });
    const result = await r.json().catch(() => null);
    if (!r.ok || !result?.data) throw Error(result?.error?.code ?? 'game_action_failed');
    return result.data;
  }
  return stageFiles<Release>(files, input => call<Permit>('games_stage_upload', input),
    upload => call<Release>('games_stage', { upload }), options);
}
