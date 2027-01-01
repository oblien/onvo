import { createPlayer } from './index.js';
const config = document.getElementById('onvo-config');
const options = JSON.parse(config.textContent);
config.remove();
createPlayer(options);
document.getElementById('onvo-start')?.remove();
