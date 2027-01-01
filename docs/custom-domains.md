# Play an ONVO game on your own domain

Use this option when players should sign in with ONVO. Your website serves a small HTML file. The game, sign-in window, permissions, storage and play grants stay on ONVO. For your own user accounts and a private room server instead, see [multiplayer](quickstart.md).

## Set up the site

1. Choose a domain you control, for example `play.example.com`. Set up HTTPS hosting there. You can use Oblien or any host that serves an HTML document. DNS verification does not provision hosting, issue a certificate or redirect traffic.
2. Open **My games**, choose the game and open **Custom domain → Manage**. Select the Store release or an existing play link. A private draft cannot be used. The domain follows the version behind the selected release.
3. Enter just the hostname. Choose **Get DNS record**. Add the provided TXT value at `_onvo.play.example.com`. Some DNS providers append the zone automatically. In the `example.com` zone the relative name is `_onvo.play`.
4. Wait for the TXT record to resolve publicly, then choose **Verify domain**. Keep the record in place. ONVO rechecks it on launch after 24 hours. An absent record pauses access until the creator verifies again.
5. Download `index.html`, serve it at the root of your site and open the exact verified URL. The bare domain and `www` are separate origins. If you have an existing CSP, allow `frame-src https://onvo.me`. A global cross-origin isolation policy that severs popup openers can break sign-in. Test in an actual browser.

Each game has one domain. Each verified hostname can serve one game. Only the signed-in owner can change a binding. Enabling a domain for a play link makes that link accessible to everyone visiting your site. If you turn the link off, the domain disconnects. Creating another link requires a new verification and a fresh HTML file. Removing a Store release pauses playback until that game is available in the Store again. Disconnecting a domain leaves the underlying release intact.

## Use the SDK

The following example assumes the owner has signed in to a trusted creator tool. Keep `ownerAccessToken` there. Never include it in the uploaded HTML. The key authenticating a self-hosted room server cannot manage hosted games.

```js
import { writeFile } from 'node:fs/promises'
import { createPlatform, gameSiteDocument } from 'onvo-multiplayer'

const platform = createPlatform({ getAccessToken: () => ownerAccessToken })
const project = 'my-game'
const binding = await platform.domains.prepare(project, 'play.example.com', 'link')
console.log(binding.txt.name, binding.txt.value)
// After DNS has propagated, use the same binding ID.
const verified = await platform.domains.verify(project, binding.id)
await writeFile('index.html', gameSiteDocument(verified, 'My Game'))
```

Read setup status with `await platform.domains.get(project)`. To replace a site call `await platform.domains.disconnect(project, binding.id)` first. Remove your old HTML file and TXT record after disconnecting.

## Player experience

Players can continue with ONVO in a separate first-party window. After signing in, they see the game, domain and account before continuing. Only the ONVO player frame receives a short-lived grant for that game. The enclosing website and sandboxed game do not receive the account cookie or play grant. Guest play follows the same game and entry rules as the original release. If a browser blocks the popup, use **Open on ONVO**.

For a smoke test, open the site signed out, approve in the ONVO window, then verify the game starts. Try a guest if enabled. Host the file on another origin to confirm the browser refuses the embed. Disconnect and reload to verify the old page cannot start a new session.
