# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Crypto-native early adopters of the Wika Network: people already comfortable with seed phrases, SS58 addresses, block explorers and switching RPC endpoints, joining while the network is on testnet. They use the wallet while browsing, to like the page they are reading, to claim and earn from pages they own, to send WIKA, and to sign for Wika web apps. They expect power features to be reachable, not hidden behind beginner flows.

## Product Purpose

Wika Wallet is the browser extension through which most people use the Wika Network. It holds the user's keys (self-custodial) and turns the page in the current tab into something they can act on: like it, see its like count and owner, or claim it.

Success means early adopters can find good pages, like them in a couple of clicks, and see what their likes and owned pages have earned, with no doubt about where their WIKA went.

## Positioning

Discovery that pays. On Wika a like is a payment that is split on-chain: a share to the page's verified owner, a share to the owner of the page that referred the user, and a share that repays earlier likers of the same page, front of the queue first. Each liker is owed four likes' worth of the earlier-likers share for every like they give (about 1.32× what they paid, at the default 33%), repaid from later likes, so liking good pages early is rewarded. Earnings are a headline feature, not a footnote.

Ownership is proven, not asserted: a page owner publishes a mark (`wika.network/author/<64-hex public key>`) on the page, and verifier nodes check it with a commit-and-reveal vote before the chain records the owner.

## Operating Context

- Lives in a 360 × 600 px browser-action popup in Chrome and Firefox (Manifest V3). A separate approval window handles dapp connection and signing requests.
- Used mid-browse: the user is reading a page and opens the popup about that page. Sessions are short.
- The network is on testnet now and mainnet is planned. The wallet must clearly show which network it is on, and must be built with real-value care now so nothing is redone at launch.
- Users of the 2022 prototype extension are migrated through a one-time Upgrade screen that moves their recovery phrases into the new vault.

## Capabilities and Constraints

- **Accounts:** create (recovery phrase), import by phrase or JSON keystore, multiple accounts, password-protected vault with auto-lock, change password, reset.
- **Like:** like the current page with 1 to 100 likes (1 WIKA each by default, read from chain). One like per account per URL; a second attempt fails with `AlreadyInQueue`. The referring page (`url_ref`) is the page the user came from (the tab's `document.referrer`), editable before signing. A liker who owns the referring page earns no referral share for their own like.
- **Page info:** total likes, owner, pending claim and its result, and the user's own position (likes before mine, my likes, likes still owed to me). Lookups are privacy-preserving: the node only learns a hash bucket of the URL, never the URL.
- **Claim:** request an ownership check (5 WIKA by default, paid to the owners' pot whether or not it passes) after placing the mark on the page; the vote takes about 12 blocks (around 72 seconds on a dev chain).
- **Send:** transfer WIKA (keep-alive transfers), with balance validation before review.
- **Dapps:** connect with approval, sign messages and transactions, manage connected sites.
- **Activity:** transaction log reconciled from chain events; system notifications on finalization or failure.
- **Earnings:** repayment progress for pages liked from this wallet, read from chain storage. Referral and owner income aren't itemized yet (that needs an indexer); they arrive directly in the balance.
- **Units:** WIKA, 12 decimals, SS58 prefix 42.
- **Undecided:**
  - Production RPC endpoints (`wss://testnode3.wika.network:443` is a placeholder); no mainnet entry yet.
  - The canonical URL normalization rule, which decides which page gets credit.
  - A WIKA/USD price source; fiat stays hidden until there is one.
  - The floating on-page widget and a toolbar like-count badge, which would need to be opt-in.

## Brand Commitments

- Product name: **Wika Wallet**. Network: **Wika Network** (wika.network). Token: **WIKA**.
- The extension's existing look (brand blue carried over from the original 2022 design) is the incumbent; no visual element has been made binding.

## Evidence on Hand

- No user research, testimonials, usage numbers, press or price data exist. Do not invent any of these, nor yields, returns or earnings examples presented as real.
- Real, verifiable facts: the on-chain payment split (33% owner, 33% referrer, 33% previous likers, 1% pot by default), the repayment rule (4 likes' worth of the earlier-likers share per like), and the claim process, from the `wika_node` pallets.
- Existing assets: the thumbs-up toolbar icon (`v2/public/icon/`), now also the in-app mark; `v2/src/assets/icons/`. The 2022 `gettingStarted.png` is retired: it promised a "daily lottery" the chain doesn't have.

## Product Principles

1. **Show where every WIKA goes.** Before and after a like, send or claim, the user can see the exact split and recipients. Earnings are promoted, but they depend on later likes and are never presented as guaranteed.
2. **Designed for people who know crypto.** Use correct terms (address, network, block, finalized) and keep power features reachable; don't pad flows with beginner explanations.
3. **Real-value care on testnet.** Treat every irreversible action as if WIKA had market value: clear review steps, unambiguous network labeling, and recoverable errors.
4. **The current page comes first.** Opening the popup should answer, at a glance, what this page is on Wika (likes, owner, my stake) and what I can do with it.
5. **Private by default.** Browsing data stays on the device unless the user opts in.
