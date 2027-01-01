# Play an ONVO game on your own domain

Use this option when players should sign in with ONVO. ONVO can host the page and manage HTTPS through Oblien, or you can serve the page yourself. The game, sign-in window, permissions, storage and play grants stay on ONVO. For your own user accounts and a private room server instead, see [multiplayer](quickstart.md).

Interactive games open a separate ONVO window for setup. Each personal link opens on ONVO so its owner can return to private results. The embedding site receives no account token, setup data or responses.

## Host on Oblien

1. Open **My games**, choose a game and open **Custom domain → Manage**. Select the Store release or an existing play link. A private draft cannot be used.
2. Select **Host on Oblien**. Enter the exact hostname, for example `play.example.com`. Choose **Get DNS records**.
3. At your DNS provider, add the displayed CNAME and the ONVO TXT record. Some providers append your zone automatically. In the `example.com` zone, the relative names are `play` and `_onvo.play`.
4. Choose **Verify domain**. After you prove control of the hostname, ONVO sets up an isolated static Page. If Oblien requests an additional ownership TXT record, add it exactly as shown, keep the first two records and verify again.
5. If the certificate is pending, choose **Check HTTPS** after a few minutes. Open the website when it is ready. No server, HTML upload or deployment token is needed.

Keep all verification records in place. ONVO rechecks DNS on launch after 24 hours. An absent ONVO record pauses access until the creator verifies again. A bare domain and `www` are separate origins. Use a subdomain if your DNS provider cannot set the required record on the bare domain.

## Use your own host

Choose **Use my own host** and verify the ONVO TXT record. Download `index.html` and serve it at the root of your HTTPS website. Allow `frame-src https://onvo.me` if you already have a content security policy. A cross-origin isolation policy that severs popup openers can break sign-in. Test in an actual browser.

Each game has one domain. Each verified hostname can serve one game. Only the signed-in owner can change a binding. Enabling a domain for a play link makes that link accessible to everyone visiting your site. If you turn the link off, the domain disconnects. Creating another link requires a new verification. Replace the HTML file on manual sites. Removing a Store release pauses playback until that game is available in the Store again. Disconnecting a domain leaves the underlying release intact.

## Use the SDK

The following example assumes the owner has signed in to a trusted creator tool. Keep `ownerAccessToken` there. Never include it in the uploaded HTML. The key authenticating a self-hosted room server cannot manage hosted games.

```js
import { createPlatform } from 'onvo-multiplayer/api'

const platform = createPlatform({ getAccessToken: () => ownerAccessToken })
const project = 'my-game'
const binding = await platform.domains.prepare(project, 'play.example.com', 'link', 'oblien')
console.log(binding.cname, binding.txt)
// After DNS has propagated, use the same binding ID.
const verified = await platform.domains.verify(project, binding.id)
if (verified.ownership) console.log(verified.ownership)
if (verified.tls_pending) console.log('Check HTTPS again shortly')
if (verified.verified) console.log('Ready', verified.domain)
```

For manual hosting, pass `'manual'` or omit the fourth argument for compatibility. Import `gameSiteDocument` from `onvo-multiplayer/api` and write `gameSiteDocument(verified, 'My Game')` to `index.html` after verification.

Read setup status with `await platform.domains.get(project)`. To replace a site call `await platform.domains.disconnect(project, binding.id)` first. Remove the old DNS records and any manually hosted HTML file after disconnecting.

## Player experience

Players can continue with ONVO in a separate first-party window. After signing in, they see the game, domain and account before continuing. Only the ONVO player frame receives a short-lived grant for that game. The enclosing website and sandboxed game do not receive the account cookie or play grant. Guest play follows the same game and entry rules as the original release. If a browser blocks the popup, use **Open on ONVO**.

For a smoke test, open the site signed out, approve in the ONVO window, then verify the game starts. Try a guest if enabled. Host the file on another origin to confirm the browser refuses the embed. Disconnect and reload to verify the old page cannot start a new session.
