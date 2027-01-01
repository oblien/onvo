FROM node:24-bookworm-slim
WORKDIR /app
COPY onvo-multiplayer-*.tgz /tmp/
RUN npm install --omit=dev --ignore-scripts --no-audit --no-fund /tmp/onvo-multiplayer-*.tgz livekit-server-sdk@2.21.0
ENV HOST=0.0.0.0 PORT=4179 ONVO_API_KEY_FILE=/run/oblien-secrets/ONVO_API_KEY
CMD ["node", "/app/node_modules/onvo-multiplayer/server/cli.mjs"]
