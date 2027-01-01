import { setTimeout as sleep } from 'node:timers/promises';
import { createClient } from 'onvo-multiplayer';
import { createRoomServer } from 'onvo-multiplayer/server';

// Exercise the installed package on loopback. Never read deployment credentials,
// call a site's server, or write test data to an existing room.
export async function check(json) {
  const gameId = 'local-check';
  const server = createRoomServer({ games: [gameId], origins: ['http://127.0.0.1'] });
  const passed = [];
  let step = 'listen';
  const wait = async predicate => {
    const deadline = Date.now() + 4000;
    while (!predicate()) {
      if (Date.now() >= deadline) throw Error('Timed out');
      await sleep(15);
    }
  };
  try {
    const { port } = await server.listen();
    passed.push(step);
    const player = userId => {
      const { token } = server.issueGrant({ gameId, userId });
      return createClient({ endpoint: 'http://127.0.0.1:' + port + '/v3', gameId, getToken: () => token });
    };
    step = 'create';
    const host = await player('host').rooms.create({ capacity: 2 });
    passed.push(step);
    step = 'join';
    const peer = await player('peer').rooms.join(host.id);
    await wait(() => host.getSnapshot().members.length === 2);
    passed.push(step);
    step = 'chat';
    let received = false;
    host.onChat(message => { received = message.text === 'ready' && message.from === peer.getSnapshot().selfId; });
    await peer.chat('ready');
    await wait(() => received);
    passed.push(step);
    step = 'state';
    await host.setState({ score: 1 }, host.getSnapshot().version);
    await wait(() => peer.getSnapshot().state?.score === 1);
    passed.push(step);
    step = 'teardown';
    await host.end();
    await wait(() => peer.getSnapshot().status === 'closed' && server.stats().rooms === 0);
    passed.push(step);
  } catch (error) {
    const code = error?.code ?? 'check_failed';
    process.exitCode = 1;
    console.log(json ? JSON.stringify({ ok: false, passed, step, code })
      : 'Local multiplayer check failed at ' + step + ' (' + code + ')');
    return;
  } finally {
    await server.close();
  }
  console.log(json ? JSON.stringify({ ok: true, passed })
    : 'Two local players passed ' + passed.join(', ') + '.');
}
