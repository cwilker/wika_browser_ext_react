---
name: Wika Wallet
description: A self-custodial browser wallet that turns the page you are reading into something you can like, claim and earn from.
colors:
  wika-sky: "#2eabe1"
  wika-sky-deep: "#1878a8"
  lagoon: "#2b6d96"
  link: "#1a72a0"
  link-dark: "#6cc4ee"
  page: "#f6f8fb"
  surface: "#ffffff"
  ink: "#0f1b2d"
  muted: "#5b6b80"
  line: "#e1e7ef"
  danger: "#c23b3b"
  warn: "#855800"
  ok: "#136c34"
  page-dark: "#0d1520"
  surface-dark: "#16212f"
  ink-dark: "#e8eef6"
  muted-dark: "#93a3b8"
  line-dark: "#263446"
  danger-dark: "#f07171"
  warn-dark: "#f0b84a"
  ok-dark: "#4cc488"
typography:
  display:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "30px"
    fontWeight: 700
    lineHeight: 1.2
  headline:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "24px"
    fontWeight: 700
    lineHeight: 1.33
  title:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.5
  body:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.43
  label:
    fontFamily: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.33
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.33
rounded:
  sm: "8px"
  md: "12px"
  lg: "16px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.wika-sky-deep}"
    textColor: "{colors.surface}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "10px 16px"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    padding: "10px 16px"
  button-ghost:
    textColor: "{colors.link}"
    rounded: "{rounded.md}"
    padding: "4px 8px"
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "10px 16px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "10px 12px"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "16px"
  balance-strip:
    backgroundColor: "{colors.wika-sky-deep}"
    textColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "12px 16px"
  page-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "16px"
  network-badge:
    textColor: "{colors.warn}"
    rounded: "{rounded.full}"
    padding: "1px 6px"
  network-pill:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "4px 12px"
  notice-info:
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    padding: "8px 12px"
  bottom-nav-item:
    textColor: "{colors.muted}"
    typography: "{typography.label}"
    padding: "12px 0"
---

# Design System: Wika Wallet

## Overview

**Creative North Star: "The Bright Receipt"**

Every action in Wika is a payment that splits on-chain, so the wallet behaves like a receipt you are glad to read: bright where something good happened, exact everywhere else. Brightness is reserved for moments: the balance strip, a primary commit, a confirmed like. The receipt is literal: before a like is signed, the review lists every recipient and their share. Everything else is calm and precise: white cards on a cool grey page, small labels, right-aligned tabular numbers, addresses in monospace.

The popup is a 360 × 600 px tool used mid-browse, so density is high and type is small (12 to 14 px for almost everything). Hierarchy comes from weight and position, not size. One sans-serif family (the platform's system UI font) carries the whole interface, and monospace marks anything a user might compare character by character.

Light and dark themes are first-class and mirror each other token for token; the brand blues are the same in both.

**Key Characteristics:**
- One blue family (Wika Sky Deep → Lagoon), used as a gradient only for brightness moments, deep enough that white text clears 4.5:1.
- The current page leads Home; the balance follows it.
- Flat, bordered surfaces; shadows appear only on things that float (menus, dialogs).
- Receipts as rows: label left in muted ink, value right in tabular figures.
- Generous rounding (8 / 12 / 16 px) on a tight spacing grid (4 px steps).
- Full-height screens with a fixed header, a scrolling body and a pinned footer action.

## Colors

A cool, near-monochrome neutral base with a single blue voice and three status colors.

### Primary
- **Wika Sky** (`wika-sky`): the brand's signature hue, used only where nothing sits on it as text: 10% tints behind info notices, ghost hovers and selected rows, the repayment meter, hover rings.
- **Wika Sky Deep → Lagoon** (`wika-sky-deep` → `lagoon`): the brand gradient (135°) behind the primary button, the balance strip and the logo. White reads at 4.89:1 or better across the whole sweep.
- **Link** (`link` / `link-dark`): text-weight brand blue for links, ghost buttons, focus outlines and focused input borders: 5.3:1 on Surface in light, 8.3:1 in dark.

### Neutral
- **Page** (`page` / `page-dark`): the popup background behind cards.
- **Surface** (`surface` / `surface-dark`): cards, header, footer, inputs and menus.
- **Ink** (`ink` / `ink-dark`): primary text.
- **Muted** (`muted` / `muted-dark`): labels, hints, secondary values and inactive nav.
- **Line** (`line` / `line-dark`): 1 px borders and dividers.

### Status
- **Danger** (`danger`): error text, invalid input borders, the danger button and alert notices.
- **Warn** (`warn`): connecting/reconnecting dots and caution notices (such as "Wika cannot recover this password").
- **OK** (`ok`): the connected dot, completed transaction steps and success notices.

Status notices use the status color at 40% for the border and 10% for the fill, with body text in Ink, never colored body text.

### Named Rules
**The Brightness-Is-Earned Rule.** The Wika Sky Deep → Lagoon gradient (135°) marks a moment, not a style. It belongs on the balance strip, the logo and the one primary action of a screen. It never appears on decoration, headers or secondary buttons.

**The Same-Blue Rule.** The gradient and Wika Sky do not change between light and dark themes; only neutrals, status colors and Link (which must stay readable) do.

**The 4.5 Rule.** Every text color, badges included, clears 4.5:1 on the surface it sits on, in both themes. Status badges use a 10% tint so their text can.

## Typography

**Body Font:** the system UI stack (`ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto`).
**Mono Font:** the system monospace stack, for addresses, recovery phrases, ownership marks and raw hex.

**Character:** The platform's own font, so the wallet feels native to the browser it lives in. Monospace signals "check this exactly."

### Hierarchy
- **Display** (700, 20 to 24 px): the page's like count on the page card, the balance on the balance strip, the earnings total.
- **Headline** (700, 20 to 24 px): welcome and unlock screen titles.
- **Title** (600, 16 px): the screen title in the header bar.
- **Body** (400 to 600, 14 px): card titles (600), inputs, buttons (600), receipt rows.
- **Label** (600, 12 px, Muted): field labels, hints, notices, bottom-nav items, the network pill.

### Named Rules
**The Tabular-Money Rule.** Every amount, count and fee uses tabular figures and sits right-aligned, so columns of numbers on a receipt line up.

**The Exact-Characters Rule.** Anything the user might paste, compare or verify (an address, a phrase word, the ownership mark) is set in monospace. Shortened addresses keep the first six and last six characters.

## Layout

A fixed 360 × 600 px frame. Each screen is a vertical stack:

1. A **header bar** (Surface, 1 px Line bottom border). On Home it holds the logo, the network pill and the account identicon. Elsewhere it holds a back arrow and the screen title.
2. A **scrolling body** on Page with 16 px padding (12 px on Home) and 12 to 16 px gaps between cards.
3. An optional **footer** (Surface, 1 px Line top border, 12 px padding) holding the screen's commit action as a full-width button, or a Back + primary pair.

Home adds a four-column **bottom nav** (Like · Send · Claim · Activity). Spacing follows a 4 px grid, with 8, 12 and 16 px the working steps. Dialogs are centered at full width minus 32 px.

## Elevation & Depth

Flat by default. Depth comes from tone (Surface cards on a Page background) and 1 px Line borders, not from shadows. Shadows are reserved for things that float above the frame.

### Shadow Vocabulary
- **Lift** (Tailwind `shadow-sm`): the primary button, and the selected segment of a segmented tab control.
- **Float** (Tailwind `shadow-lg`): dropdown menus (network switcher, account menu).
- **Overlay** (Tailwind `shadow-xl` over a 40% black scrim): confirmation dialogs.

### Named Rules
**The Only-What-Floats Rule.** A shadow means "this sits above the page." Cards, inputs and notices never take one.

## Shapes

Generous, consistent rounding on a strict three-step scale: 8 px for small interactive items inside menus and segmented controls, 12 px for buttons, inputs and notices, and 16 px for cards, the balance strip and dialogs. Pills (the network switcher, network badges) and identicons are fully round. Borders are always 1 px Line, and a 1 px Link border marks a selected or focused item.

## Components

Calm and precise: components are quiet tools, and only the commit action and the balance speak in blue.

### Buttons
- **Shape:** 12 px radius, 10 × 16 px padding, 14 px semibold label, optional leading spinner while busy.
- **Primary:** the brand gradient with white text and a Lift shadow; hover brightens by 5%. One per screen.
- **Secondary:** Surface fill, 1 px Line border, Ink text; hover fills with Page. Used for Back, Done, Import and Lock.
- **Ghost:** no fill, Link text, Wika Sky 10% tint on hover. Used for inline actions such as Copy, Remove and Copy mark.
- **Danger:** a solid danger fill (`--danger-fill`, the same deep red in both themes so white text holds) only inside confirmation dialogs. Every removal (Remove endpoint, Revoke site, Forget account) is a quiet ghost button that opens one.
- **Focus / Disabled:** a 2 px Link outline with 2 px offset; disabled is 50% opacity with a not-allowed cursor.

### Cards / Containers
- **Corner Style:** 16 px.
- **Background:** Surface on Page, 1 px Line border, no shadow.
- **Internal Padding:** 16 px.
- **Receipt card:** a card of `StatRow`s (Muted label left, tabular value right, 4 px vertical rhythm), with a 1 px Line divider before the totals and the total row in semibold.

### Inputs / Fields
- **Style:** Surface fill, 1 px Line border, 12 px radius, 10 × 12 px padding, 14 px text, placeholder in Muted at 70%.
- **Label:** 12 px semibold Muted, 4 px above the field. Hint text below in 12 px Muted.
- **Focus:** the border shifts to Link with a 1 px Link ring (2 px total); no glow.
- **Error:** the border turns Danger and a 12 px Danger message replaces the hint (`role="alert"`).
- **Textarea:** same style, monospace, not resizable (recovery phrases).

### Notices
12 px text in a 12 px-radius box with a status-tinted border (40%) and fill (10%), in info (Wika Sky), warn, danger and ok tones.

### Navigation
- **Header:** back arrow (a ghost square, 8 px radius) and a 16 px semibold title.
- **Header (Home):** the logo and "Wika", the network pill, a settings icon button and the account identicon.
- **Bottom nav:** four text-only columns (Earnings · Send · Claim · Activity) of 12 px medium labels in Muted, turning Link on hover.
- **Network pill:** a full-round Surface pill with a 1 px Line border, an 8 px status dot (OK / Warn / Danger) and the network name truncated to 112 px. It opens a Float menu of networks.

### Page Card (signature)
Home's lead: the page's host as the title with its path below, the like count large on the right, then the owner (a verified shield, or "Unclaimed · Claim it"), then either the inline like form (count, live cost, Like, and the referring page) or, once liked, the account's stake with its repayment meter. A quiet link below offers liking any page by address.

### Where It Goes (signature)
A list on every like review, one row per recipient: role and percentage on the left, the amount on the right, and who actually receives it underneath ("Unclaimed · held in the owners' pot", "Your own page · no self-referral"). The repayment line follows: "Up to X back", always with "Not guaranteed".

### Balance Strip
The one gradient surface on Home, compact, below the page card: account name, short monospace address and Copy on one line, the balance in Display weight on the next. Fiat is deliberately absent until a price source exists.

### Network Badge
A small uppercase pill (10 px, semibold) naming the network's kind: Testnet (warn tint), Local and Custom (muted tint), Mainnet (ok tint). It sits in the network switcher and as the first row of every review and signing screen.

### Icons
One authored set in `v2/src/ui/icons.tsx`: 24 px grid, 2 px round stroke. No Unicode glyphs as icons. The logo is the toolbar's thumbs-up, white on the brand gradient.

### Transaction Stepper (signature)
Three steps (Sending → In block → Finalized), each with a 24 px round marker: numbered and outlined when pending, a spinner when active, an OK-filled check when done. A status notice follows the result.

## Do's and Don'ts

### Do:
- **Do** put the screen's commit action in the pinned footer as a full-width primary button.
- **Do** name the network, with its badge, as the first row of anything the user signs.
- **Do** show a like's recipients before it is signed, and mark every earnings figure "not guaranteed" or "≈".
- **Do** show money as a receipt: Muted labels left, tabular values right, a divider before the total, and the total in semibold.
- **Do** set every address, phrase word and ownership mark in monospace.
- **Do** define every new color as a token pair (light and dark) in `v2/src/ui/styles.css`, and reference it through Tailwind's `bg-*` / `text-*` / `border-*` utilities.
- **Do** keep tint fills at 10% and tint borders at 40% of the status or brand color.

### Don't:
- **Don't** use the brand gradient on more than one action per screen, or on anything that isn't the balance, the logo or a commit.
- **Don't** set text in Wika Sky; use Link.
- **Don't** add shadows to cards, inputs or notices.
- **Don't** introduce a second typeface; hierarchy comes from weight and position.
- **Don't** show fiat values or projected earnings that the chain can't back.
- **Don't** use radii outside 8 / 12 / 16 px and full.
