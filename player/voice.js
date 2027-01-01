import { createVoice } from './controllers/voice.js';

// Use the hosted player's media lifecycle and permission checks with a site's
// own controls. Keep the WebRTC dependency off the room and chat paths.
const connections = new WeakMap();
const noop = () => {};
export function connectVoice(room, events = {}) {
  if (connections.has(room)) throw Error('Voice is already connected for this room');
  const controller = new AbortController();
  const { signal } = controller;
  const current = () => !signal.aborted && room.getSnapshot().status !== 'closed' ? room : null;
  if (!current()) throw Error('Cannot connect voice to a closed room');
  let state;
  const listeners = new Set();
  const voice = createVoice({
    getRoom: current, signal, loadVoice: () => import('./livekit.js'),
    ui: {
      update(value) {
        if (state && Object.keys(value).every(key => value[key] === state[key])) return;
        state = Object.freeze(value);
        for (const listener of listeners) listener();
      },
      speakers: events.onSpeakers ?? noop,
      hint: events.onHint ?? noop,
      inputs: events.onInputs ?? noop,
      selected: events.onSelected ?? noop,
      level: events.onLevel,
    },
  });
  const unsubscribe = room.subscribe(() => {
    if (!current()) return destroy();
    voice.sync();
  });
  function destroy() {
    if (signal.aborted) return;
    unsubscribe();
    connections.delete(room);
    controller.abort();
    listeners.clear();
  }
  const client = {
    getSnapshot: () => state,
    subscribe(listener) {
      if (!signal.aborted) listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    toggleMic: () => { if (current()) voice.toggleMic(); },
    retry: () => { if (current()) voice.retry(); },
    toggleMute: id => { if (current()) voice.silence(id); },
    selectInput: async id => { if (current()) await voice.selectInput(id); },
    mix: positions => { if (current()) voice.mix(positions); },
    destroy,
  };
  connections.set(room, client);
  try { voice.sync(); } catch (error) { destroy(); throw error; }
  return client;
}
