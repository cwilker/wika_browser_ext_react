# Wika Wallet (v2)

The wallet is part of the [Wika shared workspace](../../README.md). Install from the workspace root; protocol helpers and feed preferences come from `packages/shared`. Native popup, signing and storage remain extension-specific.


A Manifest V3 browser extension wallet for the [Wika Network](https://github.com/randombishop/wika_node): like the page you are on, send WIKA, claim pages you own, and sign for Wika web apps. This is the rebuild described in the review and rebuild spec; the old Snowpack prototype still lives at the repo root.

## Commands

```sh
(cd ../.. && npm ci)    # root lockfile; also runs `wxt prepare`
npm run dev            # Chrome with HMR (npm run dev:firefox for Firefox)
npm run build          # .output/chrome-mv3   (build:firefox → .output/firefox-mv3)
npm run zip            # store-ready zips     (zip:firefox)
npm run typecheck
npm run lint
npm test               # unit, background integration, component
npm run test:coverage  # fails under 90% lines on src/background and src/shared
npm run size           # fails if the popup's initial load exceeds 400 KB gzipped
npm run test:e2e       # Playwright against the built extension (build first)
```

Load the unpacked extension from `.output/chrome-mv3` via `chrome://extensions` → Developer mode → Load unpacked. Dev builds include `debug.html` (connection state, the last 50 messages, and storage with secrets redacted).

### End-to-end tests

The suite loads `.output/chrome-mv3` into Chromium. Playwright's bundled Chromium does not run on macOS 12; there, point `CHROME_PATH` at a Chrome for Testing build that matches your OS:

```sh
npx @puppeteer/browsers install chrome@150 --path ~/.cache/cft
CHROME_PATH=".../Google Chrome for Testing" npm run test:e2e
```

Live-chain specs run only when `WIKA_NODE_URL` points at a `wika-node --dev` instance (wika_node 4.x, on the Polkadot SDK). They cover:

- a like;
- a duplicate like, stopped by the form before signing (the chain would reject it with `likes.AlreadyInQueue`);
- a signed page claim approved by the external development verifier, using a local signed-head fixture;
- a send.

CI starts a node when the `WIKA_NODE_IMAGE` repository variable names an image built with wika_node's Dockerfile.

```sh
# in a wika_node checkout
cargo build --release && ./target/release/wika-node --dev
# here
WIKA_NODE_URL=ws://127.0.0.1:9944 CHROME_PATH=... npm run test:e2e
```

## Layout

```
src/
  entrypoints/
    background.ts          registers router, alarms, startup migration
    content.ts             relays dapp.* between the page and the background
    injected.content.ts    window.injectedWeb3.wika (MAIN world)
    popup/                 React toolbar popup
    debug/                 dev builds only
  background/
    router.ts              zod-validated dispatch, ports, subscriptions, origin checks
    vault.ts  keyring.ts   the only modules that see secrets
    accounts.ts  autolock.ts  migration.ts  sites.ts  tx.ts  chain.ts  storage.ts
    wika-api.ts            typed view of the likes/owners pallets
  shared/                  messages (schemas), url, units, networks, types, errors
  popup/                   routes, screens, UI store
  ui/                      design-system components, Port client, hooks
tests/
  unit/  integration/  component/  e2e/
```

## How it works

- The background service worker owns keys, the chain connection and transaction state. The toolbar popup talks to it over a `runtime.Port`; web pages reach it only through the content script, and only for `dapp.*` requests, tagged with the sender tab's origin by the background.
- The vault is AES-256-GCM (WebCrypto) under a scrypt key (N=32768, r=8, p=1). The derived key sits in `storage.session` so a worker restart does not force a re-unlock; it is cleared on lock, on the auto-lock alarm, and on browser exit. Wrong passwords back off 1 s, 2 s, 4 s … up to 60 s.
- In Settings, **Auto-lock after → When browser closes** keeps the vault unlocked for the browser session. The manual **Lock wallet** action still clears the session key.
- Reopen the popup within five seconds to return to the last supported screen. After five seconds it opens Home. Draft fields remain available for the same account and network. Transfer and like drafts return to the editable form, and submitted transactions are available in Activity.
- Every transaction is written to the activity log before it is submitted and reconciled from its block's events if the worker restarts mid-flight. Finalized and failed transactions raise a system notification.
- One chain connection per worker, reconnecting with exponential backoff (1 s → 30 s). Subscriptions are reference-counted across ports. The popup never waits on the network to paint; the last known balance is cached.
- A like's review shows where every share goes before signing: owner, referrer, earlier likers and the pot, with the percentages read from the chain (`likeTerms`). Earnings come from the same storage. For each page liked from this wallet, `likes.likes` gives how many likes' worth of repayment are still owed.
- The referrer is the active tab's `document.referrer`, read by the content script when the popup asks. It stays on the device until the user signs the like, where it becomes the `url_ref` argument.
- Legacy like/URL-summary reads use hash buckets to avoid directly naming the page key. URL-keyed storage (`likes.urls`, `likes.likes`, `owners.*`) is read by hash bucket (`src/background/bucket.ts`). The wallet sends the map prefix plus the first 2 bytes of the URL's Blake2 hash, reads every entry in that bucket at one block, and keeps its own. These reads repeat on each new block rather than using a storage subscription, because a subscription would name the key. Native safe-claim controls use direct, coherent node reads for the explicitly entered page; that RPC server can see its URL. Proof signing and claim transactions necessarily name the page.
- Users of the pre-2.0 extension get a one-time Upgrade screen: phrases are decrypted with crypto-js (bundled only in `migration.ts`), checked against the stored address, and moved into the vault. Records that fail (wrong password, or double-encrypted by the old Rename bug) are kept for another attempt or import by phrase.

### Wallet action presentation

Website actions that need a connection, signature, or confirmation must use
the normal Wika Wallet toolbar popup via `browser.action.openPopup`. Keep
pending approval attached to the requesting tab so the toolbar icon can
resume it if Chrome blocks or dismisses the popup. Do not create a separate
browser window or tab for approval. Actions explicitly authorized for
automatic signing complete inline without opening the popup.

## Chain facts (from `randombishop/wika_node`)

4.x storage is `OptionQuery` (unset is None), while 2.x was `ValueQuery` (unset is zeros). The decoder accepts both.

| Item | Value |
| --- | --- |
| SS58 prefix | 42 |
| Token | WIKA, 12 decimals: declared in 4.x chain specs; 2.x declared nothing, so it is also the wallet's fallback |
| `likes.like(url, url_ref, num_likes: u32)` | `url_ref` is the referring **page**; its owner earns the referrer share. At most 100 likes per call, and one like per account per URL (`AlreadyInQueue`) |
| `likes.urls(url)` | `(u64 likes, AccountId, AccountId)` |
| `likes.likes(account, url)` | `(u64 likesBefore, u32 numLikes, u32 rounds, AccountId)` |
| `owners.requests(url)` | `(BlockNumber, AccountId)` |
| `owners.results(url)` | `(BlockNumber, votes, yes, majority, intro, mark, approved)` |
| Ownership proof (runtime 402) | A signed `wika-claim-v1` envelope in exactly one `wika-claim` meta tag in the server-delivered HTML head. Public HTTPS port 443, no redirects. |
| URL length | under 255 bytes |

## Where this differs from the spec

- **npm, not a pnpm workspace.** pnpm was not available here; switching is mechanical.
- **No typegen output yet.** `@polkadot/typegen` needs a running node. `background/wika-api.ts` holds hand-written types taken from the pallet source, with runtime checks that each call exists. Run typegen against a dev node and replace it when one is available.
- **Session storage holds the derived key, not the decrypted vault.** Same exposure, and it lets the worker re-encrypt the vault when accounts change without asking for the password again.
- **JSON-imported accounts** are stored as an unencrypted keystore JSON inside the vault (no seed exists for them), instead of `seedHex`.
- **Clipboard clearing** after 60 s happens only while the popup stays open; an MV3 worker cannot write the clipboard without an offscreen document.
- **Identicons** use `@polkadot/ui-shared` (the same Polkadot algorithm as `react-identicon`, without its styled-components dependency).
- **Extra messages** beyond the spec's list: `account.preview`, `account.select`, `prefs.update`, `chain.retry`, `vault.changePassword`, `vault.reset`, `legacy.*`, `approval.resolve`, `debug.snapshot`.
- **The bundle budget** is measured on the popup's initial load; the password-strength dictionary loads lazily on password screens.

## Still open

- Default RPC endpoints: `wss://testnode3.wika.network:443` is a placeholder until confirmed. There is no mainnet entry.
- URL identity v1 is shared with node/core fixtures; query strings and trailing slashes stay significant.
- WIKA/USD price source: fiat stays hidden until there is one.
- The floating on-page widget.
- The external audit of `vault.ts` and the signer.

## Node compatibility checks

This repository declares its node requirements in `compatibility/node-contract.json` (at the repository root). The accompanying `suite.json` defines its build, regression, and live behavior checks. Node changes are tested against these requirements in the node CI consumer matrix; this repository's `Node compatibility` workflow also tests consumer changes against its configured node revision.

From the package directory, with an isolated development node running:

```sh
WIKA_NODE_URL=ws://127.0.0.1:9944 npm run test:compatibility
```

Install dependencies in the sibling `wika_node/compatibility` directory first. Set `WIKA_NODE_CHECKOUT` if the node checkout is elsewhere. This command fails when required configuration is missing; live checks cannot silently skip. Reports go to `compatibility/reports` at the repository root. The node's [compatibility guide](https://github.com/randombishop/wika_node/blob/polkadot-sdk-upgrade/compatibility/README.md) documents the full local runner, supported contracts, and the initial cross-repository CI rollout. The workflow files must be committed and pushed to the configured refs before remote checks become active.


## Native page claims and author rewards

The Claim screen now uses shared `@wika/core`/`@wika/react` controls inside the popup: signed proof generation, publishing instructions, paid claim reviews, verification freshness, current earnings withdrawals, pending replacement alerts/deadlines, approval/objection/cancel/final-check/expiry and eligible no-quorum retries. Earlier ownership earnings are read in batches of five periods and can only be withdrawn by the original wallet. Critical state comes from the node, independently of any ETL.

Every financial action gets an explicit fee/bond review; the background re-quotes before signing and rejects a greater total, wrong genesis or changed network. Keys remain in the background vault. `claims.*` requests are unavailable to websites. Activity shows pending payments and transfers and keeps up to 200 local claim and reward records, with links back to the page. A page claim shows inclusion, pending verification, and the finalized verification outcome. Open Activity after leaving the popup to see the current status. If the worker restarts before saving the transaction receipt, the operation shows as unknown and the wallet does not automatically resubmit.

Shared packages ship as checked-in tarballs under `vendor/`, with lockfile integrity, so building this repository does not need a sibling checkout or unpublished npm packages. Refresh them from reviewed core/React source with `node scripts/refresh-wika-packages.mjs` (optional `WIKA_PLUGIN_CHECKOUT`), then run typecheck, tests and compatibility. Node fixtures check the shipped proof encoding and page identity.

The compatibility suite includes lint, Chrome/Firefox builds, the 400 KB initial-popup gzip budget, live background safe claims/withdrawals, and Chromium UI flows. Install `wika_node/verifier` dependencies and Playwright Chromium (`npx playwright install chromium`) first. On older macOS, set `CHROME_PATH` to a compatible Chromium or Chrome for Testing executable. Live scenarios require isolated development chains, never public endpoints.


### Signed host payments (runtime 403)

The official wallet independently verifies `likes.likeWithReferral` signatures, authorized key generation, ownership period, payer, chain, expiry, replay state and quoted runtime terms. Approval displays target, source, verified owner, actual recipient, allocation, cost and estimated fee. The browser's current top-level tab URL must match the exact source page. Cross-origin frames and other paths are rejected. Page context and current terms are checked again before signing. The `tabs` permission supports this browser-owned page check, including SPA navigation.

Transaction signing now requires the configured chain to be connected and decodable. Unsupported or stale runtime versions require refreshing. Normal popup likes send no unsigned referral; use registered host controls to request referral credit. Reload the unpacked extension after building.

Shared protocol fixtures are in `tests/fixtures/host-referral-v1.json`. Linux/browser release validation and calibrated runtime weights remain separate production gates. No new percentage split is selected by this feature.

## Page payout policies

The native claim form uses the shared owner payout editor. Website requests for custom registration, policy configuration and terms-bound direct payments receive independently decoded economic approvals. Gross payment, retained allocation, debit, split and protocol destination are shown; stale terms fail before signing. Unknown native claim/configuration results remain guarded and can be reconciled from saved signing method/nonce/hash. Reload the unpacked `.output/chrome-mv3` build after updating.

Custom settings require explicit network activation; development example percentages are not production defaults. See the [release guide](../../docs/page-economics-implementation.html).

### Automatic likes on registered referral pages

Use the wallet provider's `reviewSharedLike` method for a single paid like. Obtain a fresh
host referral envelope for the payer through the site's existing Wika integration after
the payer has connected their account. The envelope must cover this exact source page,
target, network and payer. Prepare it before the click, and call the wallet directly
from the marked button's click handler.

```js
button.dataset.wikaLike = target;
button.addEventListener('click', async () => {
  const result = await window.injectedWeb3.wika.reviewSharedLike({
    url: target,
    genesisHash,
    hostReferral: envelope,
  });
  if (result.submitted) showStatus('Like requested. Follow it in Wika Wallet Activity.');
  else if (!result.opened) showStatus('Open Wika Wallet from the toolbar to review.');
});
```

Refresh expired envelopes before the next click. A `submitted` response means the wallet
owns the submission and reconciliation. Its Activity view reports the finalized outcome.
Wallet settings apply by payer and genesis hash. Automatic signing requires a network
that implements `AutoLikeApi_fee_bound` and has the terms-bound Like calls active.

### Page tags and comment types

The Claim screen shows an active page's owner declarations and lets its owner
replace up to three topics and the separate content label. Review the current
network fee, then approve saving. Background submission records `pageTags`
Activity entries and continues while the popup is closed. Refresh after an
ownership/revision conflict. New ownership periods start with empty declarations.
Unknown future vocabulary values disable editing until the wallet is updated.

Configured Discovery can call `submitPageTags(payload)` for the typed
`owners.setPageTags` call. The background checks the chain/runtime, finalized
owner/period/revision and bounded IDs before approval, then checks again before
signing. It uses the normal toolbar popup and reports finality through Activity.
The `tags.get`, `tags.quote`, and `tags.submit` requests are native-only.

`authorizeCommentUpload` accepts optional `type` (null or question/critique/
correction/extension/kudos). When present, the reviewed fingerprint covers the
versioned text/type envelope described in Discovery's README. When omitted,
legacy plain-text fingerprints remain supported. Display the complete text and
type in the approval; no type grants community-verified status.

### Comments for the current page

Choose **Comments** on Page to read the active page's discussion inside the
wallet. Discovery discussion pages explicitly publish their linked article in
`link[rel="wika-discussion"]`; the wallet recognizes this only on its configured
Discovery origin. Both Page and Comments use that article identity, including
reads, drafts, quotes and submissions. The `?page=` route remains authoritative
and works before metadata renders or when a content script is unavailable.
The browser document address remains separate, so sharing never signs the
Discovery discussion URL as though it were the article. The discussion header
shows the article address to make this relationship visible.

Read comments inside the normal toolbar popup. Comments, replies, editing, deleting and optional comment
types use the selected wallet and network. The compact list shows two steps of
indentation; deeper replies retain their parent reference. Pagination keeps all
replies accessible. **Open full discussion** opens the matching Discovery
discussion in an ordinary browser tab. Signing never creates another window or tab.

Page identity v1 preserves query strings. For example, `/eci` and
`/eci?view=graph&tab=release-date` have separate discussions and economic state.
Do not silently collapse query parameters or trust arbitrary HTML canonical tags:
that would change which page receives likes, ownership claims and comments.

The native composer shows the exact text/type, page, account, network and a live
posting-charge/estimated-fee breakdown. **Sign & post**, **Sign & reply** or
**Sign & save** both approves and signs; there is no second review screen.
The price is bound to the exact draft, quote, parent/revision and wallet/network.
A higher fee or changed transaction is rejected before upload/signing and requires
a new click at the updated price. Approval authenticates the upload and submits
the bounded, mortal transaction in the background. Activity
tracks finalization even if the popup closes. Quotes cannot authorize changed
text or costs, stale edits, deleted parents or a different network. The native
`discussion.get`, `discussion.quote` and `discussion.submit` requests are
inaccessible to websites. Comment reads independently check current finalized
chain authorship, page, parent, revision and exact body/type fingerprint.

An unsent composer draft (including type and reply/edit target) stays in private
session storage, scoped to its page and the current account/network workspace.
The existing five-second reset returns to Page. Returning to Comments for that
page restores the draft; a finalized submission clears its matching draft even
if the popup was closed. Drafts are not uploaded until explicit approval.

The build grants host access only to the configured Discovery hostname for
native API requests. Reading and posting comments do not require any Discovery
webpage to remain open. Discovery's backend must still be running, and its HTTPS
certificate must be trusted by the browser. Signed native uploads retain the
short-lived signature over their exact bytes and the existing network checks.

For this Linux LAN pilot, run `../../devnet/trust-lan-certificate.sh` using the
locally provisioned certificate, then restart Chrome if it was already running.
The helper uses Chromium's per-user NSS store and `P,,` SSL-peer trust for the
exact certificate, rather than granting general certificate-authority trust.
It prints the fingerprint and removal command. It requires `certutil` from
libnss3-tools (or `WIKA_CERTUTIL` pointing to it). Never import a certificate
obtained from an unverified remote endpoint. Other test laptops need their own
trust setup using a verified copy of the public server certificate; never copy
`server.key`. Certificate replacement requires updating trust. This certificate
expires February 18, 2027. A normal public deployment should use publicly trusted
HTTPS and does not need this LAN setup.

An already-open same-origin Discovery tab remains a compatibility fallback for
untrusted development setups, not a requirement for normal operation. No relay
creates a tab or window automatically. A website interstitial exception alone
is not equivalent to trusting extension HTTPS requests.

`node devnet/discussion-direct-browser.mjs` from the workspace root verifies
native reading, authenticated staging, finalized posting and readback with zero
Discovery tabs and normal TLS validation. It creates a disposable wallet, funds
it only on the pinned Development chain after checking sudo identity, and posts
one labeled test comment. It never uses a user's wallet. Build the LAN extension
and provision peer trust first. The older
`devnet/discussion-lan-certificate-browser.mjs` covers only the legacy relay
workaround and assumes a Linux user without the trusted certificate.

### Page, Wallet and Activity design

The LAN pilot implements `../../docs/discovery-wallet-design-spec.html`.
A stable bottom navigation separates the current **Page**, **Wallet** balances
and financial tools, and **Activity** receipts. Existing deep routes remain
supported. Page shows the tab title and inspectable exact URL, one paid Like
beside Comments, quieter signed sharing and contextual claim/tag management.
Manual quantity selection is secondary. Page status reads finalized blocks;
a known finalized receipt can also establish the account's checked orange Liked.

Comments begin with the thread and a bottom Write a comment control. Reply and
Edit open a focused editor with the account, network, posting charge, estimated
network fee and total beside one **Sign & post/reply/save** button. Going back
keeps the draft; deletion retains an explicit confirmation and fee display. Replacing an unsent draft requires an explicit discard.
Drafts are retained independently by page and account/network in trusted private
session storage. Closing before approval does not send a transaction. After
approval the existing background watcher continues even if the popup closes.
Author links and the expand control open normal Discovery tabs only on request.

The wallet adapts down to 320×480 with independently scrolling content and stable
navigation. Secondary screens name their Back destination, status announcements
include text, themes share semantic colors, and reduced-motion preferences disable
animation. Review amounts retain the network's full decimal precision.

The Discovery status bridge supplies granted account scope, unit price, finalized
likes and pending/unknown requests in batches. It grants no signing permissions.
Repeated reviews reuse their existing request; unresolved payments block another
request. A displayed-price mismatch returns an automatic action to manual review.
The existing automatic-like fee bounds, limits and click checks are preserved.
Regression coverage includes one-click composer approval, draft replacement/recovery, scope
switches, finalized status reads and toolbar-only handoffs.

Toolbar popup sizing is established before React renders: the popup entrypoint
marks native toolbar views with `toolbar-popup`, whose document and shell have
explicit 360×600 dimensions. Viewport-relative width/height limits must not be
used to determine a native popup's intrinsic size; Chrome can collapse that
circular calculation to 25×25 pixels. Ordinary extension tabs retain responsive
layout, including the 320×480 preview. Run
`HEADED=1 npx playwright test tests/e2e/popup-size.spec.ts` against the production
build to check actual toolbar dimensions while locked, during a pending approval
and after unlocking. A tab with a preset viewport does not cover this regression.

### Wika Explore

Discovery's **Explore ↗** directly opens a publisher tab with the floating
Previous / Next / Like / Comments bar. There is no intermediate website screen.
`@wika/shared/explore` owns selection, shuffle, deduplication, bounded pagination,
history and preferences; the extension supplies the browser adapter and wallet
security boundary. The source feed remains available. Browsing needs no wallet
setup or unlock, and helper navigation works with Discovery closed.

Ordinary browsing is **off by default**. Opt in under **Settings → Show floating
toolbar while browsing** to get Like, Comments and wallet access without a queue.
The setting takes effect in existing website tabs. Turning it off removes only
ordinary browsing bars; explicitly launched Explore sessions continue. Close
hides the toolbar for that tab across navigation until the browser restarts or
the setting is re-enabled. Restricted browser pages cannot show the toolbar.

Following links in the same Explore tab keeps the queue position and toolbar.
Its source icon becomes **Back to article** while away from the selected queue
page; use it to return in place, then the source shortcut is available again.
Like and Comments always use the current page. Ordinary browsing never inherits
Discovery automatic-like consent or a referral from a different page.

The independent `dapp.openExplore` API lets HTTPS sites (or HTTP localhost during
development) launch fixed, ordered playlists with a genuine marked-button click.
`@wika/core/explore` provides a standalone SDK binding and React-compatible call.
Generic playlists show their source hostname, have no Discovery-specific feed
settings, never inherit Discovery automatic signing, grant no account/site
permissions and do not attribute likes to Discovery by default. Navigation does
not contact Discovery; comments still use the configured comment service.
See the [public SDK developer guide](../../wika_plugins_react/docs/floating-toolbar.html).

Only a real top-frame marked-button click can start a session. Discovery feed
launches remain restricted to the configured Discovery origin; generic playlist
launches are separately validated against their own live source document. The isolated bar uses
a closed shadow root; synthetic website clicks cannot activate its controls.
Raw exploration actions are not exposed through the dapp provider. Background
authorization binds every action to its tab and current top-level document.
Action targets come from the actual browser URL, including after SPA changes.
Redirects use the landed page's identity. Explore honors the existing Discovery automatic-like setting for the exact queued
page in a live Discovery session. It binds the displayed account/network scope
and price, and retains spend limits, fee bounds and active-page checks. Missing
permission or any failed check opens native review. Redirected/manual destinations
outside the exact queue identity and personal referral tags use review. Article
websites receive no automatic-signing grant.

Drag the six-dot grip to move the bar. Its position follows the Explore session
through Next and reloads, and stays within the viewport when resized. Keyboard
users can focus the grip and use arrow keys (Shift for larger steps), or Home
to reset to the bottom center.

Queue/collapse/position state stays in trusted session storage, with a 45-minute lifetime
and 500-page bound. Tab closure and browser exit clear it. Account/network changes
clear displayed payment state; unsupported URL identities disable page actions
without blocking navigation. Native comments preserve their route through unlock.
No action creates a detached signing window or signing tab.

Design and checks: [Wika Explore specification](../../docs/wika-explore-spec.html).
The workspace's `devnet/stumble-browser.mjs` uses fixture articles with framing
forbidden and real native toolbar views; its TLS fixture exception is not transport
evidence. The separate LAN certificate regression can exercise Explore with
`WIKA_TEST_EXPLORE=1`, without TLS bypass flags or intercepted requests.

Explore's Discovery navigation control uses a grid icon; the thumbs-up is the
paid Like button. Like never focuses or navigates to the Discovery tab.
`WIKA_TEST_EXPLORE_AUTO=1 node devnet/stumble-browser.mjs` (workspace root)
checks a real automatic like with a disposable account funded on the exact LAN
Development chain, including live finalized Liked state and no popup/navigation.
Default fixture checks send no payments.

## Dedicated purchases (LAN runtime 410)

`window.injectedWeb3.wika.purchase(order)` accepts the versioned commerce order
from the merchant server. The background validates the immutable terms/reference,
origin, account, genesis and expiry, requests the native toolbar approval, rechecks
context/fee, then signs and monitors independently of the website. Automatic-like
permissions never authorize checkout. Generic signPayload refuses purchase calls
without the dedicated complete-order review. Repeated/unknown orders cannot be
silently resubmitted; Activity lists purchases and links back to the merchant for
access recovery. Approvals never open a detached window or signing tab.

The [local Studio and merchant toolkit](../../wika_commerce/README.md) demonstrate
article/video unlocks, prepaid membership, game credits and an inventory item.
Implementation remains a development pilot; calibrated runtime weights and a
production security/operations review are separate release gates.


### Comment on selected text

Reload the extension, refresh an ordinary HTTP(S) article, select text and choose
**Comment on Wika** from its right-click menu. The normal toolbar popup opens a
page-bound draft with a separate expandable, read-only quote box. Add a response,
review the quote/target/fees and approve normally. No automatic signing and no
new approval window/tab are introduced. If popup opening is refused, the quote
stays queued and a notification asks you to click the toolbar icon.

Quotes use at most 1,000 UTF-8 bytes including the explicit omission marker and
last one/two words. Long selections are automatically clipped. “Clip to opening
passage” only retains source characters; there is no editable quote input.
“Remove quote” is available before publishing. Published response/type edits
preserve the original quote. Quote plus response share the 4,096-byte limit.

The `WIKA-COMMENT/2` envelope signs response, type and quote metadata together.
Source/prefix/suffix/omission, original normalized length and SHA-256 fingerprint
are committed in the body hash. Version 1 and legacy bodies remain readable.
Use `node devnet/sync-comment-content.mjs [--check]` from the workspace root to
keep Discovery’s generated helpers byte-identical to the typed wallet helpers.

Pending requests are capped at five, expire in 24 hours and stay scoped to the
selected account/network. Session drafts survive popup closure/unlock, not browser
exit. Existing work requires an explicit conflict choice. Editable fields,
subframes, restricted browser pages and selections on Discovery itself are
unsupported; open the original article first.

**Jump to quote** is explicit navigation, available in native and Discovery quote
boxes. It selects/scrolls only one uniquely matching original span. Shortened
quotes require matching the omitted span’s fingerprint as well, rather than
just a unique prefix. Missing/ambiguous/too-large/inaccessible pages do not jump.
The source is inspected locally; no surrounding article text is uploaded.

`DISPLAY=:91 node devnet/selection-comments-browser.mjs` exercises the real native
menu and toolbar, signed posting and exact/duplicate/changed-source navigation
on a dedicated X11 display. Provide a running Xvfb (or other test display),
Python3 and the trusted LAN certificate. Optional desktop screenshots require Pillow and `WIKA_SELECTION_SCREENSHOTS=1` on a dedicated display. It uses only a newly generated
wallet funded on the pinned Development chain, never a user’s wallet. See
`../../docs/selection-comments-spec.html` for the detailed design and limits.

### Discussion ranking

The native Comments screen offers Oldest, Newest, Active and Most discussed, using Discovery's full indexed discussion rather than reordering only the loaded slice. Most discussed includes rolling day/week/month/year/all periods. Active uses recent replies from distinct other wallets with decay; neither activity order claims endorsement or verification. Threads remain grouped with chronological replies. Pagination forwards the opaque snapshot cursor and selected period, and switching order preserves the draft. No new reaction, signing flow, node upgrade or browsing telemetry is involved. Explore continuation also preserves Hot / Top and the selected Top period. Reload the extension and refresh Discovery after updating both builds.

### Compact personal share links

New links use a self-contained `#wika-ref=c1.…` token of 187 characters, about 52% smaller than the previous token for the Epoch ECI example. It uses Base64url and omits the destination already present in the surrounding link. The original signature still binds the destination, full network identity, wallet and exact expiry. No Discovery lookup or node upgrade is needed. Existing hex links remain readable. Compact links require an updated reader extension.

The SDK expands the compact URL transport to the original SCALE authorization before review, caching or payment, preserving receipt digests and saved-referral/Forget identity across both formats. Malformed referral tags block automatic likes. See [the transport layout](../../docs/personal-referrals-spec.html#compact-links).

### Remembered personal referrals

The wallet captures signed `#wika-ref` links at top-level navigation, before website scripts can remove them. Verified authorizations are saved locally for the exact canonical article and chain, for up to seven days or signed expiry. They stop applying when the active tab leaves that page and return on Back, reload or another visit. Server redirects do not transfer the signature to a different target. Website history/hash mutations cannot replace an observed referral. Existing hash-based website routes retain the Discovery fallback; the wallet does not guess that different addresses represent the same article.

The normal review shows the recipient and allocation. Restored personal referrals require manual approval in the popup, Explore and Discovery; existing runtime/SDK checks still enforce signatures, network, page, expiry and payer eligibility. **Pay without personal referral** applies to one transaction; **Forget this page’s saved referral** suppresses future restoration of that authorization, clears pending share reviews and survives browser restart. A different explicitly navigated valid share may replace it.

`personalReferrals` is extension-local metadata, separate from keys and signing permissions, capped at 500 records. Expired entries are pruned on writes and by a daily alarm. Resolve/forget requests are extension-only and excluded from diagnostic request logging. This requires the `webNavigation` permission; reload the unpacked extension and revisit a signed link to test early capture. No node upgrade, fees or synthetic likes are involved. See [the updated spec](../../docs/personal-referrals-spec.html#remembered-referrals) and `devnet/referral-cache-browser.mjs` for the real-browser regression.

### Immediate action feedback

Approved likes and native/Discovery comment actions display optimistically with orange pending, green confirmed, or red failed status. The background Activity journal survives popup closure; comment previews match the signed fingerprint. Unknown outcomes remain pending and protected against duplicate payment. See [cross-app behavior](../../docs/optimistic-actions.html).

The composer debounces read-only price checks by 300 ms and refreshes visible quotes every 15 seconds. Changed text/quotes, account, page or network immediately invalidate the previous price. Double submits are guarded; unknown transaction outcomes remain pending rather than reopening a payable retry. Discovery-started requests retain their separate single toolbar review.

Read-only built-extension check: `CHROME_PATH=/path/to/Chromium node devnet/comment-composer-browser.mjs` from the workspace root. It creates an unfunded wallet in a disposable profile, fetches a real LAN quote and checks 320/360px layout and draft reopening without clicking Sign. See [composer validation](../../docs/release-evidence/extension-comment-composer-validation.json).


## Wikapilot public test deployment

Use **https://discover.wikapilot.com** and select **Wika Pilot Testnet** (`wss://rpc.wikapilot.com`). The older Wika Testnet and Local entries are retained; existing wallet/network preferences are preserved. New installations default to the pilot.

Public build: `WXT_DISCOVERY_URL=https://discover.wikapilot.com WXT_DISCOVERY_NODE_URL=wss://rpc.wikapilot.com npm run zip`. The current unpacked build is `.output/chrome-mv3`; the public installer archive is **https://discover.wikapilot.com/download/wika-wallet-chrome.zip**. Extract it and Load unpacked in Chrome Developer mode. Reload an existing unpacked installation after rebuilding. The archive contains code only, no test wallets or keys.

### Wallet-linked saved pages

Page → Save page, Saved in the header, and the floating bookmark button share a
private server-side reading list with Discovery and mobile. One explicit device
approval lasts 90 days and authorizes only bookmark reads/edits. Routine saves
use a limited credential and never sign a transaction. The native Saved screen
and Discovery's `/?saved=1` list support removal and revocation; Explore saved
uses a fixed playlist of up to 200 pages.

`window.injectedWeb3.wika.bookmarks({action:'list'|'enable'|'set'|'collection'|'revoke', ...})`
is restricted to the configured Discovery top frame and the selected account
shared with it. It returns views, never tokens. Web enable requests use the
normal toolbar approval; no detached windows. Local credentials/caches are
restricted to trusted extension contexts and redacted from debug snapshots.
Native cache reads do not require a signing-key unlock after device approval.
See [the coordinated design](../../docs/wallet-bookmarks-spec.html).

Save now opens the collection picker after keeping the article in All saved.
Choose multiple collections or create one inline, then Done. Clicking Saved
organizes the page; removal is explicit. The floating toolbar opens the same
picker in the normal toolbar popup, never a detached window. Saved supports
collection filters, rename/delete, and Explore collection. Native adapters use
`bookmarks.collection`; all collection payloads are redacted like bookmark data.

### Connection and draft recovery

`window.injectedWeb3.wika.getCompatibility()` is a read-only, rate-limited background handshake. Protocol/build identity and capabilities are independent of the manifest version and chain runtime. It never opens the wallet, requests accounts or signs. An instance change can simply mean a worker restart.

Popup workspaces and queued selected quotes now persist encrypted inside the existing vault; restoring them after a browser restart requires unlock. Existing session drafts migrate on their next read, retaining the original session copy. A quote captured while locked is session-only until opened after unlock, with a notice. Unknown newer workspace schemas are retained and reported. Signed comment submissions mark matching drafts before broadcast; unknown/pending outcomes are non-sendable, finalization removes restored drafts, and Activity remains authoritative. Vault mutations and password changes are serialized to preserve concurrent account and draft edits.

No automatic update distribution is provided for unpacked installations. Reload the extension and refresh open pages after replacing its build. No detached signing windows or automatic write replay are permitted. Shared contract tests, `tests/integration/update-recovery.test.ts`, and `../../devnet/extension-updates-browser.mjs` cover recovery. Real store-update and Firefox validation remain release gates; see `../../docs/extension-updates-spec.html`.

## Public website API V1 (2.1.0)

Ordinary HTTPS sites can request a manual Like, native Comments, or private Save without a Discovery registration or persistent account-sharing grant. The optional `@wika/core/browser` facade and self-hosted vanilla bundle are documented in [the website toolkit guide](../../wika_plugins_react/WEBSITE-TOOLKIT.md). Inline posting/purchases use explicit account sharing; reading personal likes adds a separate permission. Private saved-library access stays Discovery-only. Native approvals never create a separate window or approval tab.

Intent hashes are journaled before review, sensitive details use session/encrypted vault storage, Activity binds the operation before broadcast, and retries reconcile the original ID. Never automatically re-sign or resend unknown transactions. Real Chrome coverage: `node devnet/website-toolkit-browser.mjs` from the workspace root; no funds needed.

Pilot patch 2.1.1 preserves API V1 and fixes popup focus during accepted requests and confirmed comment edit revision results.

Pilot patch 2.1.2 binds manual approval to the exact displayed quote token; a concurrent refresh invalidates an older quote before signing.

Pilot patch 2.1.3 retains transaction identity independently of the rolling Activity history, awaiting that record before broadcast. Unresolved entries remain visible, including after history compaction. New journals can prove an interrupted request never reached broadcast; older uncertain journals remain conservative.

### Profile and wallet navigation (2.1.19)

The header avatar opens the active wallet’s public profile. **Switch wallets** is available there, and a small pencil beside the profile identity opens editing. App **Settings** opens from the home header gear. In the wallet list, cards view profiles without changing the signing account; **Use this wallet** switches explicitly. The ⋯ menu retains private-label renaming, backup/export and removal. Missing public pictures use the deterministic Polkadot identicon shared with mobile.

### Search · 2.1.21

Profile and Accounts offer Find a profile: public name or exact wallet-address search opens the chosen profile inside the extension. It never selects a signing wallet or opens a tab/window. Page has no general Discovery/content search shortcut. Public lookup checks Discovery against the selected chain and requests no signature. Saved pages has a local search field matching title, description, URL and collection names, within the selected collection. Wallet selection keeps the private library scoped to its owner. No new permissions or blockchain operations are required.
