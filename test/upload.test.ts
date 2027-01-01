import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractArchive, hashBlob, validateFiles } from '../src/archive.js';
import { gameFolder, gameLimit, packGame, readGameZip, stageWithAgent, transferGame } from '../src/upload.js';
import { BlobReader, BlobWriter, ZipWriter } from '@zip.js/zip.js/lib/zip-core-native.js';

const html = '<canvas>private game bytes</canvas>';
const files = [
  { path: 'index.html', data: new Blob([html]) },
  { path: 'images/one.bin', data: new Blob([Uint8Array.of(0, 1, 200, 255)]) },
];
const edge = 'https://cdn.oblien.com/api/uploads';

test('ZIP, folder and script imports check the combined decoded limit, path and entry', async () => {
  const writer = new ZipWriter(new BlobWriter(), { useWebWorkers: false });
  for (const f of [...files].reverse()) await writer.add('dist/' + f.path, new BlobReader(f.data));
  const result = await readGameZip(await writer.close());
  assert.equal(await result[0]!.data.text(), html);
  assert.equal(result[1]!.path, 'images/one.bin');
  assert.equal(gameFolder(files)[0]!.path, 'index.html');
  assert.throws(() => gameFolder([...files, files[1]!]), /game_path/);
  assert.throws(() => gameFolder([{ path: '../index.html', data: new Blob(['x']) }]), /game_path/);
  assert.equal(validateFiles([{ path: 'index.html', bytes: gameLimit }]), 536870912);
  assert.throws(() => validateFiles([{path:'index.html',bytes:gameLimit},{path:'extra',bytes:1}]), /game_size/);
  const many = [{ path: 'index.html', bytes: 1 }, ...Array.from({ length: 2047 }, (_, i) =>
    ({ path: 'a' + i, bytes: 1 }))];
  assert.equal(validateFiles(many), 2048);
  assert.throws(() => validateFiles([...many, { path: 'extra', bytes: 0 }]), /game_size/);
  await assert.rejects(packGame([{path:'game.js',data:new Blob(['invalid'])}]), /game_script/);
});

test('rejects corrupt or unauthenticated assets before gameplay', async () => {
  const { blob, declaration, key } = await packGame(files);
  const manifest = { ...declaration, key, url: 'https://cdn.oblien.com/test.zip' };
  const decoded = await extractArchive(manifest, blob);
  assert.equal(await decoded[0]!.data.text(), html);
  assert.deepEqual(await decoded[1]!.data.arrayBuffer(), await files[1]!.data.arrayBuffer());
  assert.equal((await blob.text()).includes('private game bytes'), false);
  await assert.rejects(extractArchive({ ...manifest, key: '0'.repeat(64) }, blob));
  await assert.rejects(extractArchive(manifest, blob.slice(1)), /wrong_release/);
  const damaged = new Blob(['X', blob.slice(1)]);
  await assert.rejects(extractArchive(manifest, damaged), /wrong_release/);
  await assert.rejects(extractArchive({ ...manifest, files: [{ path: 'index.html', bytes: 1 }] }, blob));
});

test('delegated upload keeps the agent key and game bytes on separate origins and stages only a receipt', async (t) => {
  const agent = 'https://api.onvo.me/v3/mcp/actions/games_';
  const grant = { upload_url: edge, upload_id: 'job-1', upload_token: 'permit-only' };
  const data: Blob[] = [];
  let size = 0;
  let digest = '';
  let received = 0;
  const job = (status: string) => Response.json({
    upload: { status, id: 'job-1', chunkBytes: 120, files: [{ name: 'game.zip', id: 'obj', received, size }] },
  });
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    if (url.startsWith(agent)) {
      assert.equal(headers.get('authorization'), 'Bearer creator');
      assert.ok(typeof init.body === 'string' && !init.body.includes(html));
      const body = JSON.parse(init.body);
      assert.equal(body.game, 'hello');
      if (url === agent + 'stage_upload') {
        size = body.size;
        digest = body.sha256;
        assert.equal(body.key, undefined);
        return Response.json({ data: grant });
      }
      assert.equal(url, agent + 'stage');
      assert.equal(body.upload.upload_id, grant.upload_id);
      assert.equal(await hashBlob(new Blob([body.upload.key])), body.upload.key_sha256);
      assert.equal(body.upload.sha256, digest);
      assert.equal(body.upload.upload_token, undefined);
      return Response.json({ data: { version: 5 } });
    }
    assert.equal(headers.get('authorization'), 'Bearer permit-only');
    if (url === edge) return job('receiving');
    if (url === edge + '/job-1/complete') return job('queued');
    if (url === edge + '/job-1') return job('ready');
    assert.equal(url, edge + '/job-1/files/obj');
    assert.equal(init.method, 'PUT');
    assert.ok(init.body instanceof Blob);
    assert.equal(headers.get('upload-offset'), String(received));
    assert.equal(headers.get('upload-checksum'), await hashBlob(init.body));
    data.push(init.body);
    received += init.body.size;
    return Response.json({ received });
  });
  const result = await stageWithAgent('hello', files, { token: 'creator' });
  assert.equal(result.version, 5);
  assert.equal(received, size);
  assert.equal(await hashBlob(new Blob(data)), digest);
  await assert.rejects(transferGame({ ...grant, upload_url: 'https://wrong.invalid' }, new Blob()), /invalid_game_permit/);
});
