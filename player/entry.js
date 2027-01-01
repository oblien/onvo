import { createPlayer } from './index.js';
import { embedLauncher } from './embed.js';

const gate = document.getElementById('onvo-embed');
if (gate) embedLauncher(gate, createPlayer);
else {
  const config = document.getElementById('onvo-config');
  const options = JSON.parse(config.textContent);
  config.remove();
  createPlayer(options);
  document.getElementById('onvo-start')?.remove();
}
