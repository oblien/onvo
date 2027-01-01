import { BlobReader, ZipReader, type FileEntry } from '@zip.js/zip.js/lib/zip-core-native.js';
import { sha256 } from '@noble/hashes/sha2';

import { gameLimit, fileLimit } from './limits.js';
export { gameLimit, fileLimit };
import type { Declaration, ListedFile, GameFile } from './upload.js';
export type GameArchive = Omit<Declaration, 'key_sha256'> & { url: string; key: string };
export const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('');

export function validateFiles(files: ListedFile[]) {
  const paths = new Set<string>();
  let total = 0;
  if (!files.length || files.length > fileLimit) throw Error('game_size');
  const first = files[0]!;
  if (!first.bytes || (first.path !== 'index.html' && !(first.path === 'game.js' && files.length === 1)))
    throw Error('game_entry');
  for (const { path, bytes } of files) {
    if (paths.has(path) || path.length > 256 || /[\\?#%:\u0000-\u001f]/.test(path) ||
        path.split('/').some((s) => !s || s === '.' || s === '..')) throw Error('game_path');
    paths.add(path);
    if (!Number.isSafeInteger(bytes) || bytes < 0 || (total += bytes) > gameLimit) throw Error('game_size');
  }
  return total;
}

export async function hashBlob(blob: Blob) {
  const hash = sha256.create();
  for (let i = 0; i < blob.size; i += 4 * 1024 * 1024)
    hash.update(new Uint8Array(await blob.slice(i, i + 4 * 1024 * 1024).arrayBuffer()));
  return hex(hash.digest());
}

// Enforce actual output as well as the ZIP directory's advertised sizes.
export async function readEntry(entry: FileEntry, limit: number, password?: string) {
  if (entry.uncompressedSize !== limit || entry.encrypted !== !!password) throw Error('game_size');
  const chunks: Blob[] = [];
  let size = 0;
  await entry.getData(new WritableStream<Uint8Array>({
    write(bytes) {
      if ((size += bytes.byteLength) > limit) throw Error('game_size');
      chunks.push(new Blob([new Uint8Array(bytes)]));
    },
  }), { password, checkSignature: true, useWebWorkers: false });
  if (size !== limit) throw Error('game_size');
  return new Blob(chunks);
}

export async function extractArchive(pack: GameArchive, blob: Blob): Promise<GameFile[]> {
  const total = validateFiles(pack.files);
  if (pack.size <= total || pack.size > total + 1024 || blob.size !== pack.size ||
      !/^[a-f0-9]{64}$/.test(pack.key) || await hashBlob(blob) !== pack.sha256) throw Error('wrong_release');
  const reader = new ZipReader(new BlobReader(blob));
  try {
    let entry: FileEntry | undefined;
    for await (const item of reader.getEntriesGenerator()) {
      if (entry || item.directory || item.filename !== 'data' || !item.encrypted || item.zipCrypto ||
          item.compressionMethod !== 0) throw Error('game_entry');
      entry = item;
    }
    if (!entry) throw Error('game_entry');
    const data = await readEntry(entry, total, pack.key);
    let offset = 0;
    return pack.files.map(({ path, bytes }) => ({ path, data: data.slice(offset, offset += bytes) }));
  } finally {
    await reader.close();
  }
}
