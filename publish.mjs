import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// npm also invokes "publish" as a lifecycle hook after a direct npm publish.
// Only an explicit npm run command should start a release.
if (['run', 'run-script'].includes(process.env.npm_command)) {
  const cwd = fileURLToPath(new URL('.', import.meta.url));
  const npm = (...args) => {
    const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], {
      cwd,
      stdio: 'inherit',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  };

  // The SDK tests compile the release files first. Skip npm's automatic
  // lifecycle hooks on the inner command to avoid a second build or publish.
  npm('test', '--workspaces=false');
  npm('publish', '--workspaces=false', '--ignore-scripts', ...process.argv.slice(2));
}
