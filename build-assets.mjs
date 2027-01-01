import { execFileSync } from 'node:child_process';
import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { browserBundle, src } from './bundles.mjs';

// Build the server as an isolated Node entry. The browser and React SDKs never
// load the server, and an offline install needs no workspace or peer dependencies.
async function buildServer() {
  const result = await build({
    entryPoints: { server: src('server/index.ts') }, outdir: src('dist'),
    splitting: true, chunkNames: 'server-[name]',
    bundle: true, minify: true, platform: 'node', target: 'node22', format: 'esm', metafile: true,
    banner: { js: "import {createRequire as nodeRequire} from 'node:module';const require=nodeRequire(import.meta.url);" },
    define: { 'process.env.ONVO_CHECKPOINT_TOKEN': 'undefined', 'process.env.ONVO_ROOM_RATES': 'undefined' },
    // Resolve shared engine imports against the SDK lock even when the API
    // workspace has its own node_modules with a different version.
    absWorkingDir: src('.'),
    alias: { hono: 'hono', ws: 'ws', '@sinclair/typebox': '@sinclair/typebox' },
    external: ['bufferutil', 'utf-8-validate', 'livekit-server-sdk'],
  });
  await writeNotices(result, 'dist/server-licenses.txt');
}

async function writeNotices(result, output) {
  const deps = new Set(Object.keys(result.metafile.inputs)
    .map(path => /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(path)?.[1]).filter(Boolean));
  const require = createRequire(import.meta.url);
  const notices = [];
  for (const dep of [...deps].sort()) {
    let dir = dirname(require.resolve(dep));
    while (!dir.endsWith('/' + dep)) {
      if (dirname(dir) === dir) throw new Error('Missing license for ' + dep);
      dir = dirname(dir);
    }
    const license = await readFile(join(dir, dep === '@sinclair/typebox' ? 'license' : 'LICENSE'), 'utf8');
    notices.push(dep + '\n' + license);
  }
  await writeFile(src(output), notices.join('\n'));
}

await Promise.all([
  buildServer(),
  copyFile(src('server/api.d.ts'), src('dist/server.d.ts')),
  // Keep the creator-only archive writer out of the platform module until staging.
  build(browserBundle('src/upload.ts', 'dist/upload.js')),
  build({ ...browserBundle('src/index.ts', 'dist/browser.js'), metafile: true })
    .then(result => writeNotices(result, 'dist/browser-licenses.txt')),
  build(browserBundle('player/index.js', 'dist/player.js')),
  build({ ...browserBundle('player/voice.js', 'dist/voice.js'), external: ['./livekit.js'] }),
  copyFile(src('player/voice.d.ts'), src('dist/voice.d.ts')),
  copyFile(join(dirname(createRequire(import.meta.url).resolve('livekit-client')), '../LICENSE'), src('dist/livekit-license.txt')),
  build(browserBundle('player/entry.js', 'dist/player-host.js', 'iife')),
  build(browserBundle('player/launch/index.js', 'dist/launch.js')),
  copyFile(src('player/index.d.ts'), src('dist/player.d.ts')),
  copyFile(src('player/launch/index.d.ts'), src('dist/launch.d.ts')),
  copyFile(src('player/shared/public/logo.svg'), src('dist/logo.svg')),
  build(browserBundle('player/profiles.js','dist/social.js')),
  build(browserBundle('player/livekit.js', 'dist/livekit.js')),
]);
// Use npm's publish allowlist so the offline starter gets the same public SDK.
// The tarball stays outside that allowlist and contains no workspace credentials.
const [{ filename, files }] = JSON.parse(execFileSync('npm', [
  'pack', '--workspaces=false', '--ignore-scripts', '--json', '--pack-destination', 'dist',
], { cwd: src('.'), encoding: 'utf8' }));
const packed = new Set(files.map(file => file.path));
for (const path of ['LICENSE', 'dist/browser-licenses.txt', 'dist/server-licenses.txt', 'dist/livekit-license.txt']) {
  if (!packed.has(path)) throw Error('Missing SDK license file in npm package: ' + path);
}
await rename(src('dist/' + filename), src('dist/onvo-sdk.tgz'));
