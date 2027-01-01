# Use the ONVO API

Use `onvo-multiplayer/api` when ONVO hosts the game. ONVO handles player identity, the game frame and multiplayer rooms. For a site with its own accounts, [run the room server on Oblien](oblien.md) or [self-host](self-hosted.md).

## Read the catalog

Install the SDK with `npm install onvo-multiplayer`. The client defaults to `https://api.onvo.me/v3`. Both requests below are public and require no account or deployment key.

```js
import { createPlatform, gameOptions } from 'onvo-multiplayer/api'

const api = createPlatform()
const choices = await api.gameOptions()
const games = await api.list({ mode: 'interactive', limit: 10 })
console.log(choices.categories, choices.locales, games.items)
```

Use `gameOptions` for the snapshot included in your installed SDK. Reading it makes no network request. Use `api.gameOptions()` to get the current choices from the server when building a form or preparing a submission. The API validates the selected values on save.

## Manage a private build

Use a trusted backend or creator tool for account operations. Supply the owner's ONVO access token through `getAccessToken`. Keep it out of the game, shared links and client bundles. An Oblien deployment token and a private room server's `ONVO_API_KEY` have separate roles.

```js
import { createPlatform } from 'onvo-multiplayer/api'

const owner = createPlatform({
  getAccessToken: () => process.env.ONVO_ACCESS_TOKEN,
})
const draft = await owner.draft('wish-tree')
console.log(draft.title, draft.latest)
```

Use an existing project ID in place of `wish-tree`. For a new game, [register the draft and prepare the build](https://onvo.me/docs/creator). Choose `offline` for solo play, `online` for live rooms or `interactive` for personal links.

- `owner.stageFiles(game, files)` saves a private version.
- `owner.goLive(game, version)` enables the unlisted play link. A Store listing has its own review and publication steps.
- `owner.review(game, version)` submits that version to the Store. Check `owner.reviewStatus(game, version)` before publishing an approved version.

## Inside the game

Use the [injected game interface](https://onvo.me/docs/gameplay) in `mount(root, game)`. For [interactive games](https://onvo.me/docs/interactive-links), use `game.instance` to create a personal link, accept a response or show the owner their results. Trusted clients can use `api.instances` with the signed-in player's session. Each person owns their own links.

To use your own address with ONVO sign-in and the same player, [connect a custom domain](custom-domains.md).
