# Wika Wallet (v2)

A Manifest V3 browser extension wallet for the [Wika Network](https://github.com/randombishop/wika_node): like the page you are on, send WIKA, claim pages you own, and sign for Wika web apps. This is the rebuild described in the review and rebuild spec; the old Snowpack prototype still lives at the repo root.

## Commands

```sh
npm ci                 # also runs `wxt prepare`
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
    popup/  approval/      React apps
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

- The background service worker owns keys, the chain connection and transaction state. The popup and approval window talk to it over a `runtime.Port`; web pages reach it only through the content script, and only for `dapp.*` requests, tagged with the sender tab's origin by the background.
- The vault is AES-256-GCM (WebCrypto) under a scrypt key (N=32768, r=8, p=1). The derived key sits in `storage.session` so a worker restart does not force a re-unlock; it is cleared on lock, on the auto-lock alarm, and on browser exit. Wrong passwords back off 1 s, 2 s, 4 s … up to 60 s.
- Every transaction is written to the activity log before it is submitted and reconciled from its block's events if the worker restarts mid-flight. Finalized and failed transactions raise a system notification.
- One chain connection per worker, reconnecting with exponential backoff (1 s → 30 s). Subscriptions are reference-counted across ports. The popup never waits on the network to paint; the last known balance is cached.
- A like's review shows where every share goes before signing: owner, referrer, earlier likers and the pot, with the percentages read from the chain (`likeTerms`). Earnings come from the same storage. For each page liked from this wallet, `likes.likes` gives how many likes' worth of repayment are still owed.
- The referrer is the active tab's `document.referrer`, read by the content script when the popup asks. It stays on the device until the user signs the like, where it becomes the `url_ref` argument.
- Legacy like/URL-summary reads use hash buckets to avoid directly naming the page key. URL-keyed storage (`likes.urls`, `likes.likes`, `owners.*`) is read by hash bucket (`src/background/bucket.ts`). The wallet sends the map prefix plus the first 2 bytes of the URL's Blake2 hash, reads every entry in that bucket at one block, and keeps its own. These reads repeat on each new block rather than using a storage subscription, because a subscription would name the key. Native safe-claim controls use direct, coherent node reads for the explicitly entered page; that RPC server can see its URL. Proof signing and claim transactions necessarily name the page.
- Users of the pre-2.0 extension get a one-time Upgrade screen: phrases are decrypted with crypto-js (bundled only in `migration.ts`), checked against the stored address, and moved into the vault. Records that fail (wrong password, or double-encrypted by the old Rename bug) are kept for another attempt or import by phrase.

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

Every financial action gets an explicit fee/bond review; the background re-quotes before signing and rejects a greater total, wrong genesis or changed network. Keys remain in the background vault. `claims.*` requests are unavailable to websites. Native operations persist up to 200 local intent/result records, visible under Earnings with links back to the page. A restart without a saved receipt marks the operation unknown; no automatic retry occurs. This local list is not a full owner portfolio or a background website-monitoring service. Challenge notices require opening the page controls; website-verification completion notifications are not promised.

Shared packages ship as checked-in tarballs under `vendor/`, with lockfile integrity, so building this repository does not need a sibling checkout or unpublished npm packages. Refresh them from reviewed core/React source with `node scripts/refresh-wika-packages.mjs` (optional `WIKA_PLUGIN_CHECKOUT`), then run typecheck, tests and compatibility. Node fixtures check the shipped proof encoding and page identity.

The compatibility suite includes lint, Chrome/Firefox builds, the 400 KB initial-popup gzip budget, live background safe claims/withdrawals, and Chromium UI flows. Install `wika_node/verifier` dependencies and Playwright Chromium (`npx playwright install chromium`) first. On older macOS, set `CHROME_PATH` to a compatible Chromium or Chrome for Testing executable. Live scenarios require isolated development chains, never public endpoints.


### Signed host payments (runtime 403)

The official wallet independently verifies `likes.likeWithReferral` signatures, authorized key generation, ownership period, payer, chain, expiry, replay state and quoted runtime terms. Approval displays target, source, verified owner, actual recipient, allocation, cost and estimated fee. The browser's current top-level tab URL must match the exact source page. Cross-origin frames and other paths are rejected. Page context and current terms are checked again before signing. The `tabs` permission supports this browser-owned page check, including SPA navigation.

Transaction signing now requires the configured chain to be connected and decodable. Unsupported or stale runtime versions require refreshing. Normal popup likes send no unsigned referral; use registered host controls to request referral credit. Reload the unpacked extension after building.

Shared protocol fixtures are in `tests/fixtures/host-referral-v1.json`. Linux/browser release validation and calibrated runtime weights remain separate production gates. No new percentage split is selected by this feature.

## Page payout policies

The native claim form uses the shared owner payout editor. Website requests for custom registration, policy configuration and terms-bound direct payments receive independently decoded economic approvals. Gross payment, retained allocation, debit, split and protocol destination are shown; stale terms fail before signing. Unknown native claim/configuration results remain guarded and can be reconciled from saved signing method/nonce/hash. Reload the unpacked `.output/chrome-mv3` build after updating.

Custom settings require explicit network activation; development example percentages are not production defaults. See the [release guide](../../docs/page-economics-implementation.html).
