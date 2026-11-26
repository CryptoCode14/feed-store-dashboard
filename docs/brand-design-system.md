# West Slope Farm & Ranch Delta — Brand Design System

**Single source of truth for the v2 feed-store order-board + scale-capture dashboard rebuild.**
**Status:** v2, written 2026-11-21 from the live site. **Stack note (Westin's call, 2026-11-21):** Next.js App Router + React, hosted on Vercel. Supabase is the sync/backend layer (local-first this round — no Supabase project exists yet). The Pi stays the local brain, with a local fallback copy of the dashboard if the internet dies. **No deployment yet** — v2 is built and tested first for plug-and-play readiness (Pi arrival = plug in cables, run one setup script, done); the Vercel deploy comes later and needs his Vercel account connected. The build agent themes components from the tokens in §3 — it does not re-derive colours from the website.

> **Pass 43 audit note (2026-11-25, DESIGN.md §58): this document is the SITE-derived brand system as of 2026-11-21, and it is still true for the site — but it is NOT the shipped dashboard spec any more.** The dashboard as built diverged from §3 in Passes 5, 7, 9, and 10 (see §3.0 below for the mapping). The shipped tokens live in `app/globals.css` `@theme` and DESIGN.md §20/§22; that is the source of truth for dashboard work, not §3.2's copy-paste block. The two biggest divergences: the TV is LIGHT, not dark (§3.3 is wrong — Westin redirected it 2026-11-24 23:20 MST), and no card carries a left border (§6.2 is wrong — Westin killed left borders). Do not copy §3 hexes into dashboard code without checking §3.0 first.
>
> **Pass 77 audit note (2026-11-25, DESIGN.md §92): the Pass 43 note above still holds, and the divergence list has grown since it was written.** §3.0 now also covers the Pass 68 delivery wash (`delivery-wash` #F1E6C8) and the Pass 68–71 structural divergences (§3.0.1: TV light + no-left-border + bone tags, `.phone-ticket`, the "West Slope Scale Bot" phone header, the settings pill track, the TV 28px header gap). The sections listed in §3.0.1's known-contradiction list (§6.2, §6.5, §6.6, §7, §4.2 TV scale) still describe the SITE system, not the shipped dashboard — they are recorded as known divergences, not rewritten, because this document's job is to stay true for the site.

**How this was made:** homepage HTML + all CSS it loads were downloaded and read on 2026-11-21 (WordPress 7.1.5, Hello Elementor 3.5.2, Elementor 4.4.1). The homepage was screenshotted live in headless Chromium at 1440×900 and 1440×3000. The logo PNG was downloaded and its pixels sampled. Every token below is labelled **SITE** (found in the site's own code, screenshot, or logo) or **EXT** (tasteful extension by the author, because the site does not define it). Nothing here is invented from a generic theme.

**Source files kept with this document:**
- `brand-homepage-hero-1440x900.png` — hero as a visitor sees it
- `brand-homepage-full-1440x3000.png` — full-viewport capture (hero is 100vh, so this is all hero)
- `brand-logo.png` — the real logo file, 640×352
- Raw extraction (HTML/CSS) lived in `/tmp` during the write and is not kept; the values below are the record.

---

## 1. Honest verdict: the brand is thin, but real

Say it plainly: this is **not** a rich designed brand. It is a barebones Hello Elementor starter theme with a small hand-set token set and one strong logo. There is no published brand guide, no colour story page, no icon set, no illustration style.

What IS real and must be honoured:
- **One strong logo** (mountains + WS badge + red banner + grey ribbon) — the whole identity lives here.
- **One dominant colour:** maroon `#862835`, used for the header, buttons, headings, and links.
- **One warm paper:** `#FAF7F2`, with warm greys (`#B3ABA9`, `#E3DCD6`) and warm near-blacks (`#2B2622`, `#141210`).
- **Real photography:** green pasture, grazing cattle, horses, red feed bags, the feed truck — the store's own photos, not stock.
- **A plain, friendly, local voice** (see §9).

What is messy on the site and must NOT be copied:
- **Three heading faces on one homepage** (Roboto 600, Roboto Slab 700, Montserrat 700) plus Lora serif inside the product-feed plugin. The site never settled its type. The dashboard settles it (§4).
- **Plugin-default colours leaking in:** slate `#2C3E50`, Elementor blue `#375EFB`, Bootstrap red `#D9534F`. These are not brand colours. They are banned (§10).
- **Inconsistent radii:** kit buttons 2px, feed cards 8px, header pill 15px, FAQ boxes 5px. The dashboard reconciles to one scale (§7).

Extension rule used throughout: where the site is silent (success/warning/danger states, dark TV surfaces, focus rings), extend from the store's real identity — farm/ranch, historic Delta elevator, local and friendly, feed/grain — warm earthy tones, sturdy simple shapes, plain friendly words. No neon, no corporate blue, no unrelated imagery. Every extension is labelled **EXT**.

## 2. Identity in one paragraph

West Slope Farm & Ranch Delta is a family-owned feed & supply store in Delta, CO, serving the Western Slope since 1974 out of the historic Delta Elevator (built 1918) at 551 West 5th Street. It sells livestock feed, pet supplies, and local pantry goods, mills custom non-GMO feeds from local grain, and delivers locally. The look is: **maroon barn-red, warm cream paper, grey mountain stone, green pasture photography, sturdy sans-serif type, plain words.** It should feel like the store itself — down to earth, welcoming, part of the family — never slick, never corporate, never cute.

---

## 3. Colour

### 3.0 Dashboard divergence (Pass 43 audit, 2026-11-25)

The table in §3.1 records the SITE's tokens. The dashboard deliberately diverged from them in Pass 5 (TV palette), Pass 7 (light TV), Pass 9 (cream killed), and Pass 10 (Palette A2) — all recorded in DESIGN.md §20/§22. Site token → shipped dashboard token:

| Site (§3.1) | Shipped (`app/globals.css`) | Why |
|---|---|---|
| `paper` #FAF7F2 | `#FFFFFF` (paper) | Westin killed cream 2026-11-24 23:43 MST |
| `ink` #2B2622 | `#1A1714` (ink) | Deeper ink for distance readability |
| `ink-soft` #5A534C | `#4A443E` (ink-soft) | Same reason |
| `maroon` #862835 | `#7A1F2B` (maroon) | Site maroon deepened one step |
| `maroon-dark` #6A1D22 | `#5F1D26` (maroon-dark) | Hover/darken step follows the deepened maroon |
| `taupe` #B3ABA9 | `#7A7570` (taupe) | Darker taupe; retired on TV (Pass 5) |
| `line` #E3DCD6 | `#D9DAD6` (line) | Cool stone grey, no warm tint |
| `bone` #EDE7E0 | `#E2E4E2` (bone) | Done column needs a real step from white |
| `bone-dim` #D8CFC2 | `#D9DAD6` (bone-dim) | Same |
| `brass` #C9912F | `#6B4A0B` (brass) | Re-cut deeper, 8.05:1 on white (was 2.77:1) |
| `brass-text` #E8BC63 | `#F0D08A` (brass-text) | Champagne on maroon, 6.85:1 |
| `success` #2E7D32 | `#1F6B33` (success) | Deeper green, 6.54:1 on white |
| `warning` tint #FBF3DC | `#FFFFFF` (warning-tint) | Last beige tint killed in Pass 9 |
| `delivery` #D9A441 | `brass` #6B4A0B, white text | DELIVERY tag is a brass fill now, not gold |
| `input-border` #D5CFC7 | `#C9CAC6` (input-line) | Cool grey, one step darker than line |
| `tv-*` dark tokens | deleted (Pass 43) | TV went light in Pass 7; the dark layer had zero references |
| `delivery-wash` (new token, no site source) | `#F1E6C8` (Pass 68, §83) | Pale brass wash for delivery tickets — ink on it 14.36:1, warm against cream #E7E8E6 and distinct from the oxblood wash #F0E1E1. Locked in `tests/test_design_audit.py` SHIPPED_PALETTE (Pass 77, §92) |

The §3.2 shadcn/Tailwind copy-paste block is superseded by `app/globals.css` `@theme` — do not paste it into new code. `tests/test_design_audit.py` locks the shipped palette hexes and fails if a dead token reappears.

### 3.0.1 Structural divergences since Pass 43 (Pass 77 audit, 2026-11-25)

Token table above is only half the story. These shipped shapes have no token row and no home in §3 — recorded here so nobody re-derives them from the site sections below:

- **TV is LIGHT, section "Orders", no counts strip (Pass 7 redirect, Pass 68 §83).** White board #FFFFFF, stone-grey tickets #E7E8E6, Done column #E2E4E2, 4 ticket columns + 300px Done, fixed 250px rows, 14px gap, 28px breathing room between the header row and the grid (Pass 71 §86, Westin 11:55 MST). The counts strip (TO PULL / NEW / READY / ON THE SCALE / MISSED / DONE) is GONE since Pass 68 — the footer carries the only counts left.
- **No left color borders on any card anywhere; no top borders/rules on any card or panel.** The rule is absolute, not per-surface.
- **Delivery tickets wear the wash + a brass tag (Pass 68 §83).** Delivery wash #F1E6C8 on the ticket, DELIVERY tag brass #6B4A0B with white text. TV tags also use bone #E2E4E2 backgrounds (NEXT UP tag, DELIVERY-on-NEXT-UP tag) — §6.3's gold fill / dark ink describes the old tag, not these.
- **`.phone-ticket` class (Pass 71 §86).** The phone's order cards and summary wear the TV ticket tokens — cream #E7E8E6, radius 10, no border, no shadow — instead of the white bordered `.card`. The front keeps its white `.card`; the phone matches the TV tickets.
- **Phone header is "West Slope Scale Bot" (Pass 71 §86, Westin 11:55 MST).** No "PHONE REMOTE" anywhere on the phone. Row 1 is brand + clock; row 2 is the connection status on its own line, dot + word.
- **Settings role switcher is a pill track (Pass 71 §86).** Bone pill track, 4px inset, maroon pill active — the same shape as the phone bottom nav. The square-cornered container the site sections imply is gone.

**Known contradictions — recorded, not rewritten.** The sections below still describe the SITE system (this document stays true for the site); each of these lines contradicts a locked dashboard rule, so treat the section as site history and the §3.0/§3.0.1 note as the shipped rule:

- §6.2 "Status is a 6px left border + a tag" — contradicts the no-left-border rule (already flagged in the Pass 43 note above; re-confirmed Pass 77).
- §6.5 "TV board header: dark #141210 bar" and "Front tablet header: dark #141210 bar" — shipped headers are light: the TV header sits on the white board, the front header is paper #FFFFFF with a maroon FRONT COUNTER pill.
- §6.6 "6px left border in the status colour" on toasts — shipped `.toast` has a 1px line border and no left border, same rule as cards.
- §7 "TV board: full-bleed 1920×1080 with 48px outer padding, 3 columns with 32px gutters" — shipped TV is 4 ticket columns + 300px Done, 250px rows, 14px gap, 28px header gap (DESIGN.md §28 density lock, §86).
- §4.2 TV type scale (64px board title, 40px customer name, 30px feed, 64px weight) — shipped TV base type is locked by DESIGN.md §28: names 32/34px, feed 22px, wait 44px, tags 18px, ticket padding 18px 20px.

### 3.1 Token table (hex is law; names are for humans)

| Role | Hex | Source | Where it is used |
|---|---|---|---|
| `maroon` / primary | `#862835` | SITE — Elementor kit global primary + accent; header, buttons, headings, links | Primary buttons, header accents, key headings, links, focus rings, active states |
| `maroon-deep` | `#5F1D26` | SITE — site's own `:root` block in kit CSS | Pressed/hover-darken for primary buttons, dark maroon surfaces |
| `maroon-dark` | `#6A1D22` | SITE — product-feed plugin hover/dark | Button hover, maroon gradient end (use flat first) |
| `maroon-btn` (alt) | `#8B252C` / `#8B2332` | SITE — product-feed plugin buttons | Acceptable alternate button maroon; prefer `#862835` for consistency |
| `logo-red` | `#9E2232` | SITE — pixel-sampled from the logo banner (`#9C1C2C` second sample) | ONLY inside/near the logo, and as the dark-surface primary (§3.3). Never as a second competing red on light backgrounds |
| `logo-badge` | `#453737` | SITE — pixel-sampled, WS circle badge | Logo only; do not use as a UI colour |
| `paper` / background | `#FAF7F2` | SITE — site's own `:root` block | App background (light theme: front tablet + phone) |
| `surface` / card | `#FFFFFF` | SITE — cards, text sections | Cards, inputs, sheets, modals on light theme |
| `line` / border | `#E3DCD6` | SITE — site's own `:root` block | Card borders, dividers, table rules |
| `taupe` | `#B3ABA9` | SITE — kit global secondary; logo mountains (`#A49E99` / `#BFB8B3` sampled) | Secondary text on dark, muted fills, mountain-grey accents. **RETIRED ON TV (Pass 5, 2026-11-24):** reads as faded plastic at distance; TV uses `bone` instead. Still a site token on light. |
| `ink` / text | `#2B2622` | SITE — site's own `:root` block | Headings + body text on light |
| `ink-soft` / muted text | `#5A534C` | SITE — site's own `:root` block | Secondary text on light |
| `footer-ink` / dark surface | `#141210` | SITE — footer background, also the logo's footer home | TV board background, dark headers, dark photo bands. **Pass 5:** the TV board deepened to `#100E0D` (night token) and cards to `#241E1A` so cards lift off the board; the site footer itself stays `#141210`. |
| `footer-muted` | `#8A837E` | SITE — footer body text | Muted text on dark surfaces |
| `grey-muted` | `#707070` | SITE — plugin text greys | Tertiary text on light only where `#5A534C` is too dark a jump; prefer `ink-soft` |
| `grey-light` | `#F0F0F0` | SITE — plugin light greys | Hover fills on light, zebra rows |
| `grey-bg` | `#F8F9FA` | SITE — plugin light greys | Alt section background on light (use sparingly; `paper` is default) |
| `tan` / grain | `#91684A` | SITE — product-feed accent | Small grain/wheat accent only (icons, rules, the DELIVERY-adjacent gold family is separate — see EXT below). Never as text on white |
| `faq-red` | `#8B2E3B` | SITE — site CSS comment: "Matches your header red approx." | Do not use; it is an approximation of maroon made by a past editor. Listed so nobody re-discovers it |
| Photo scrim | `linear-gradient(270deg, transparent 0%, rgba(0,0,0,0.61) 100%)` | SITE — hero overlay | Text over photos: darken the side the text sits on, exactly like the hero |
| Story-band scrim | `#000000E8` (≈91% black) | SITE — horses photo band overlay | Full-bleed photo bands with white text |
| Header shadow (scrolled) | `0 4px 20px rgba(0,0,0,0.15)` | SITE — inline header CSS | Sticky header shadow |
| Kit button shadow | `0 0 10px rgba(0,0,0,0.5)` | SITE — Elementor kit | Documented, NOT reused: too heavy for the dashboard (§7 softens it) |
| `success` | `#2E7D32` | **EXT** — pasture green, from the hero fields | Order complete / weighed / done states. Tint `#E6F2E4` |
| `success-deep` | `#1B5E20` | **EXT** | Success text on light tints |
| `warning` | `#B7791F` | **EXT** — wheat amber | Needs-attention states (weight drifting, unconfirmed order). Tint `#FBF3DC` |
| `danger` | `#B3261E` | **EXT** — kept in the red family but distinct from maroon | Destructive actions, errors, failed capture. Tint `#FBECEA` |
| `delivery` | `#D9A441` | **EXT** — wheat gold | DELIVERY tag + delivery left-border on light. Always with dark ink text `#2B2622`, never white on gold. **Pass 5:** on dark the DELIVERY tag uses deeper brass `#C9912F` (reads as brass, not mustard, at distance) |
| `bone` | `#EDE7E0` | **EXT — Pass 5** | Secondary text on TV, replacing taupe. Floor for text on dark. |
| `bone-dim` | `#D8CFC2` | **EXT — Pass 5** | Meta text on TV ("waiting", "done X min ago", footer). |
| `brass` | `#C9912F` | **EXT — Pass 5** | Tag fills on dark (DELIVERY, NEW, NEXT UP accents). Deeper and redder than `delivery` gold. |
| `brass-text` | `#E8BC63` | **EXT — Pass 5** | Gold text on dark (missed waiting times). |
| `info` | — (no blue) | **EXT** — rule, not a colour | There is no info-blue in this brand. Informational states use taupe/ink on `#EFEAE3` |
| `input-border` | `#D5CFC7` | **EXT** — one step darker than `line` | Input borders (needs more edge than cards) |
| `tv-surface` | `#241E1A` | **EXT** — derived from `footer-ink` | TV card background on dark (Pass 5: was `#211C19`; the lift to `#100E0D` background was too small to read) |
| `tv-surface-2` | `#2E2823` | **EXT** | TV raised/hover surface |
| `tv-border` | `#3A332D` | **EXT** | TV card borders / dividers |
| `tv-primary` | `#A63A44` | **EXT** — maroon lightened for dark backgrounds | Primary buttons + key accents ON DARK ONLY. `#862835` is too dark to read on `#141210` |
| `tv-ring` | `#C96A72` | **EXT** | Focus ring on dark |
| `tv-success` | `#7BC47F` | **EXT** — success lightened for dark | Success on dark |
| `tv-warning` | `#E3B341` | **EXT** | Warning on dark |
| `tv-danger` | `#E57373` | **EXT** | Danger on dark |
| `tv-delivery` | `#C9912F` | **EXT — Pass 5** | Delivery tag on dark (dark ink text still). Was `#E4B95B`; the deeper brass reads premium instead of mustard. |

**Banned colours (seen on the site, not the brand):** slate `#2C3E50`, Elementor blue `#375EFB`, Bootstrap red `#D9534F`, link blue `#4F94D4`, WordPress admin greys (`#1D2327`, `#3C434A`, `#646970`, `#8C8F94`, `#C3C4C7`, `#DCDCDE`). If a component ships with one of these as a default, re-theme it before it reaches the user.

### 3.2 shadcn / Tailwind theme tokens (copy-paste)

Light theme = default. Front tablet + phone PWA use light. TV board uses dark (§3.3). These map 1:1 onto shadcn CSS variables and a Tailwind `extend.colors` block; the build agent themes BoardUI/shadcn components from these, it does not invent new values.

```css
/* Light — front tablet + phone (default) */
:root {
  --background: #FAF7F2;            /* paper */
  --foreground: #2B2622;            /* ink */
  --card: #FFFFFF;
  --card-foreground: #2B2622;
  --popover: #FFFFFF;
  --popover-foreground: #2B2622;
  --primary: #862835;               /* maroon */
  --primary-foreground: #FFFFFF;
  --secondary: #EFEAE3;             /* EXT warm neutral */
  --secondary-foreground: #2B2622;
  --muted: #F0EBE4;                 /* EXT */
  --muted-foreground: #5A534C;      /* ink-soft */
  --accent: #F6E8E9;                /* EXT maroon tint */
  --accent-foreground: #862835;
  --destructive: #B3261E;           /* EXT */
  --destructive-foreground: #FFFFFF;
  --success: #2E7D32;               /* EXT */
  --success-foreground: #FFFFFF;
  --warning: #B7791F;               /* EXT */
  --warning-foreground: #FFFFFF;
  --delivery: #D9A441;              /* EXT — dark ink text, never white */
  --delivery-foreground: #2B2622;
  --border: #E3DCD6;                /* line */
  --input: #D5CFC7;                 /* EXT */
  --ring: #862835;
  --radius: 0.5rem;                 /* 8px — cards/inputs (§7) */
  --font-sans: "Roboto", system-ui, sans-serif;
  --font-display: "Roboto Slab", Georgia, serif;
  --font-label: "Montserrat", "Roboto", sans-serif;
}
```

```css
/* Dark — TV board 1920x1080 only */
.dark-tv {
  --background: #141210;            /* SITE footer-ink */
  --foreground: #FAF7F2;
  --card: #211C19;                  /* EXT tv-surface */
  --card-foreground: #FAF7F2;
  --popover: #211C19;
  --popover-foreground: #FAF7F2;
  --primary: #A63A44;               /* EXT tv-primary (lightened maroon) */
  --primary-foreground: #FFFFFF;
  --secondary: #2E2823;             /* EXT tv-surface-2 */
  --secondary-foreground: #FAF7F2;
  --muted: #262019;                 /* EXT */
  --muted-foreground: #B3ABA9;      /* taupe */
  --accent: #3A1E22;                /* EXT deep maroon tint for dark */
  --accent-foreground: #E8B4B8;     /* EXT */
  --destructive: #E57373;           /* EXT tv-danger */
  --destructive-foreground: #141210;
  --success: #7BC47F;               /* EXT tv-success */
  --warning: #E3B341;               /* EXT tv-warning */
  --delivery: #E4B95B;              /* EXT tv-delivery */
  --delivery-foreground: #2B2622;
  --border: #3A332D;                /* EXT tv-border */
  --input: #4A423A;                 /* EXT */
  --ring: #C96A72;                  /* EXT tv-ring */
}
```

```ts
// Tailwind theme (tailwind.config / @theme) — same tokens, same hex
colors: {
  maroon: { DEFAULT: "#862835", deep: "#5F1D26", dark: "#6A1D22", bright: "#9E2232", tv: "#A63A44" },
  paper: "#FAF7F2",
  ink: { DEFAULT: "#2B2622", soft: "#5A534C" },
  taupe: "#B3ABA9",
  line: "#E3DCD6",
  night: "#141210",
  tan: "#91684A",
  delivery: "#D9A441",
  success: "#2E7D32",
  warning: "#B7791F",
  danger: "#B3261E",
},
fontFamily: {
  sans: ["Roboto", "system-ui", "sans-serif"],
  display: ["Roboto Slab", "Georgia", "serif"],
  label: ["Montserrat", "Roboto", "sans-serif"],
},
borderRadius: { card: "8px", button: "6px", pill: "999px" },
```

### 3.3 Light vs dark — which role gets which

- **Front tablet (order entry + scale capture): light.** Paper background, white cards, maroon primary. This matches the website and is the easiest read at arm's length for non-technical users.
- **Phone PWA (remote): light.** Same as tablet.
- **TV board (1920×1080, viewed from across the room): dark.** Near-black `#100E0D` background (Pass 5, was `#141210`), bone text, `tv-surface` `#241E1A` cards, solid maroon `#862835` NEXT UP hero. The site itself proves dark works for this brand: its footer is `#141210` with the logo on it, and its photo bands are near-black with white text. Dark also keeps a bright TV from washing out the room and makes status colours (green/brass) pop at distance. Never put the light theme on the TV; never put the dark theme on the front tablet.
  - *Pass 43 audit (2026-11-25): this bullet is wrong — the TV is LIGHT since the Pass 7 redirect (Westin 2026-11-24 23:20 MST, DESIGN.md §17/§18). White board #FFFFFF, stone-grey tickets #E7E8E6, solid maroon #7A1F2B NEXT UP. The dark-TV tokens were deleted from `app/globals.css` in Pass 43. The "never put the light theme on the TV" line is superseded; the live rule is the reverse.*

### 3.4 Colour usage rules

- Maroon is an **accent**, not a field colour. Headers, primary buttons, one key number per card, active nav. Never a full-screen maroon background, never maroon body text on white for long passages (headings + links only).
- One status colour per card maximum. A card is never green AND gold AND maroon at once.
- Text contrast: body text on light must be `#2B2622` or `#5A534C` (both pass AA on `#FAF7F2` and white). Muted text on dark must be bone `#EDE7E0` or lighter (Pass 5: taupe `#B3ABA9` is retired on TV — it reads as faded plastic at distance). White text on maroon `#862835` passes AA at 18px+ bold and at large sizes; for small white-on-maroon text use bold 600+ or darken to `#6A1D22`.
- The logo red `#9E2232` and the site maroon `#862835` are two different reds. They coexist only because the logo is an image. Do not use `#9E2232` for UI on light backgrounds — it reads as a second, competing brand red.

---

## 4. Typography

Load via `next/font/google` (Roboto, Roboto Slab, Montserrat) — no runtime Google Fonts link, so the Pi fallback copy works offline. Weights to load: Roboto 400/500/700, Roboto Slab 700, Montserrat 600/700. Do not load Lora.

### 4.1 The pairing (settles the site's three-way split)

| Role | Face | Source | Notes |
|---|---|---|---|
| Headings + UI text + body | **Roboto** 600/700 headings, 400 body, 500 buttons | SITE — kit `--font-heading: Roboto; --font-body: Roboto`; hero H1 is Roboto 600; kit primary 600 / text 400 / accent 500 | The site's own stated intent. Default for everything |
| Heritage display (big TV titles, empty-state headlines) | **Roboto Slab** 700 | SITE — 36px white section headings + counter titles on the site | Slab serif = the barn-sign voice. Use sparingly: TV board title, section heroes, never body text |
| Nav / labels / eyebrows / tags | **Montserrat** 600, +0.5px letter-spacing, sentence case | SITE — menu font (15px desktop, 600, 0.5px); product-feed UI | Small caps-style labels, never long text |
| NOT used | Lora | SITE — only inside the product-feed plugin | Serif body face from a plugin. Excluded from the dashboard |

### 4.2 Type scale per device role

Line-height: headings 1.15–1.2, body 1.4–1.5, single-line data (weights, prices) 1.0–1.1. Letter-spacing: headings 0, labels +0.5px, never letterspaced body text.

**TV board — 1920×1080, read from 3–4 m. Minimum text 20px. Nothing smaller exists on the TV.**

| Element | Size / weight | Notes |
|---|---|---|
| Board title (e.g. "ORDERS — TODAY") | 64px / Roboto Slab 700 | One line, top bar |
| Clock + date | 40px / Roboto 700 | Top bar right |
| Column header (INCOMING / WEIGHING / READY) | 28px / Montserrat 700, +0.5px, uppercase | Count badge in maroon pill next to it |
| Customer name / number | 40px / Roboto 700 | e.g. "Customer 16" — per the v1 terminology sheet |
| Feed line | 30px / Roboto 500 | Feed name + quantity |
| Weight number (Full Weight) | 64px / Roboto 700 | The biggest number on the card; unit ("lbs") at 28px |
| Meta (time in, phone, delivery) | 22px / Roboto 400, ink-soft on light / taupe on dark | |
| DELIVERY tag | 22px / Montserrat 700 | Gold pill (§6) |
| Empty-column message | 28px / Roboto 400, taupe | e.g. "No orders waiting" |

**Front tablet — ~1180×820 (Lenovo Tab M11 11"), arm's length, non-technical users. Minimum touch target 48×48px.**

| Element | Size / weight |
|---|---|
| Page title | 32px / Roboto 700 |
| Section title | 24px / Roboto 700 |
| Card title (customer) | 20px / Roboto 700 |
| Body / feed lines | 17px / Roboto 400 |
| Small / meta | 14px / Roboto 400, ink-soft |
| Buttons | 18px / Roboto 600 |
| Inputs | 17px / Roboto 400 |
| Voice transcript text | 18px / Roboto 400 |

**Phone remote — ~390px PWA (iOS + Android). Minimum touch target 48×48px.**

| Element | Size / weight |
|---|---|
| Page title | 26px / Roboto 700 |
| Section title | 22px / Roboto 700 |
| Card title | 18px / Roboto 700 |
| Body | 16px / Roboto 400 |
| Small / meta | 13px / Roboto 400, ink-soft |
| Buttons | 17px / Roboto 600 |

**Site reference values (so the build agent can see where the scale comes from):** hero H1 Roboto 600 at 35px desktop / 29px tablet / 19px mobile, white; section H2 Montserrat 700 at 42px desktop / 28px mobile, maroon, line-height 120%; dark-section heading Roboto Slab 700 at 36px, white; footer headings 20px/700 white; footer body 14px `#8A837E`, line-height 2.6; menu Montserrat 600 at 15px desktop / 16px mobile, 35px gaps; counter numbers Roboto 600 maroon, counter titles Roboto Slab taupe.

### 4.3 Numbers

Weights, prices, quantities, counts: Roboto 700, tabular figures (`font-variant-numeric: tabular-nums`) so columns of numbers line up and don't jitter as the scale updates. Never letterspace numbers. Currency: `$1,234.56` plain, no abbreviations. Weights: `1,240 lbs` with a comma, unit in the same size or one step down, never "lb." with a period.

---

## 5. Logo

**File:** `brand-logo.png` (kept with this doc) — 640×352 PNG, transparent background.
**Live URL:** `https://westslopedeltaelevator.com/wp-content/uploads/2025/05/West-Slope-Farm-and-Ranch-LOGO-PNG.-Copy.png`
**What it is:** grey mountain peaks (warm greys `#A49E99`/`#BFB8B3`) across the top; a dark brown circle badge (`#453737`) with a grey "WS" monogram overlapping the peaks at centre; a big red banner (`#9E2232`) with "WEST SLOPE" in large white bold slab-serif capitals with a dark drop shadow; a grey ribbon below with "FARM & RANCH" in dark brown/black serif capitals. Slightly trapezoidal badge shape with a grey outline. The site's own header `<img>` carries an empty `alt=""` (an accessibility miss) and the og:image alt is "feed store delta co" — the dashboard must use a real alt: `West Slope Farm & Ranch — Delta, CO`.

### Rules

- **Use the real file.** Never retype the wordmark, never redraw the mountains, never recolour the banner.
- **Sizes:** TV header max 320px wide (the file is only 640px — larger will soften); front tablet header ~150px (same as the site header at 1440px); phone header 120px; absolute minimum 96px wide. Footer/login lockup max 260px (same as the site footer).
- **Clear space:** at least the height of the WS badge on all sides. Nothing enters it — no text, no buttons, no card edges.
- **Backgrounds:** paper `#FAF7F2`, white, or dark `#141210` (the site footer proves dark works), or over a photo with the hero scrim (§3.1). **Never** on maroon (red-on-red), never on a busy photo without a scrim, never on gold/tan.
- **Never:** stretch, squash, rotate, add a drop shadow (it has its own), outline it, put it in a circle, or place any other logo within its clear space.
- **Open item:** the only logo file is 640×352. For a crisp TV header or any print use, ask the store for a vector (SVG/AI) or a 2000px+ PNG. Do not upscale the 640px file and call it done.

---

## 6. Components

All components are built from shadcn-style primitives / BoardUI blocks themed with §3 tokens (see §11 for the install list). Values below are the themed values, not the libraries' defaults.

### 6.1 Buttons

- **Primary:** maroon `#862835` bg (dark TV: `tv-primary` `#A63A44`), white text, Roboto 600, radius **6px**, no border. Padding: TV 16px 32px, tablet 14px 28px, phone 14px 24px. Hover: darken to `#6A1D22` (TV: lighten to `#B0525C`, EXT). Active/pressed: `#5F1D26`. Disabled: bg `#D8D2CB`, text `#8A837E`, no shadow.
  - *Site note:* the site's own hover inverts to white bg + maroon text. That inversion is jarring across a board full of buttons, so the dashboard deliberately uses darken-on-hover instead. One deliberate deviation, recorded here.
- **Secondary:** white bg (TV: `tv-surface`), 1.5px maroon border, maroon text (TV: `#E8B4B8` on dark), same radius/padding. Hover: maroon tint fill `#F6E8E9` (TV: `#3A1E22`).
- **Ghost / text button:** transparent, maroon text, underline on hover. For low-risk actions only (Cancel, Change, View all).
- **Danger:** `#B3261E` bg, white text (TV: `#E57373` bg with `#141210` text). Always paired with a confirm step for destructive actions.
- **Focus (all buttons):** 2px solid `#862835` ring + 2px offset (TV: `#C96A72`). Never remove the focus ring; the front tablet is used by keyboard/tab users too.
- **Shadow:** rest `0 1px 3px rgba(43,38,34,0.12)`; hover `0 6px 20px rgba(43,38,34,0.16)`. The site kit's `0 0 10px rgba(0,0,0,0.5)` is documented in §3.1 and explicitly NOT reused.
- **Labels:** verbs first, plain words: "Mark weighed", "Send order", "Start listening", "Call customer". Never "Submit" or "OK" where a verb exists.

### 6.2 Cards (order cards, capture panels, summary cards)

- Light: white bg, 1px `#E3DCD6` border, radius **8px**, padding 24px (tablet) / 32px (TV), shadow `0 1px 3px rgba(43,38,34,0.08)`. Dark TV: `tv-surface` bg, `tv-border` border, same radius/padding.
- **Status is a 6px left border + a tag, never a full-colour card:** incoming = bone-dim `#D8CFC2` on TV (`#B3ABA9` taupe on light only); weighing/in-progress = maroon `#862835` (TV `#A63A44`); ready/done = success `#2E7D32` (TV `#7BC47F`); delivery = brass `#C9912F` on TV, gold `#D9A441` on light. One status per card.
- Hover (tablet/phone only): border darkens to `#D5CFC7`, shadow lifts to `0 6px 20px rgba(43,38,34,0.12)`. **TV cards do not hover** — nobody hovers a TV.
- Order card content order (top to bottom): customer name/number → feed + quantity → Full Weight (big) → meta line (time, phone) → tags row → actions. Same order on all three roles; only sizes change (§4.2).

### 6.3 Tags / pills

- Radius 999px, Montserrat 600, padding 4px 12px (TV: 8px 18px, 22px type). **DELIVERY:** gold `#D9A441` bg, ink `#2B2622` text. **DONE:** success tint bg `#E6F2E4`, success-deep text `#1B5E20`. **WAITING:** taupe tint bg `#EFEAE3`, ink-soft text. **ATTENTION:** warning tint `#FBF3DC`, `#7A5410` text (EXT darkened amber for contrast). Never white text on gold. Never more than two tags on one card.

### 6.4 Inputs, selects, keypad

- Inputs: white bg (TV: `tv-surface-2`), 1px `#D5CFC7` border, radius **8px**, padding 14px 16px, 17px Roboto. Focus: border maroon + `0 0 0 3px rgba(134,40,53,0.25)` ring. Labels above the field, 14px Montserrat 600, ink-soft. Error: border `#B3261E` + 13px error text in `#B3261E` under the field, plain words ("Enter a weight first").
- The scale-capture weight readout is NOT an input — it is a display number (§4.2, 64px TV / 40px tablet) fed by the scale, with a manual-override input beside it clearly labelled "Enter weight by hand".
- On-screen keypad (front tablet): big 64px keys, paper keys with 1px line border, maroon Enter key. Matches the physical iKey keypad flow (Enter confirms).

### 6.5 Header / nav (per role — TV and Front are completely different interfaces, no top tabs)

- **TV board header:** dark `#141210` bar, logo left (max 320px), board title centre or left, live clock + date + counts right. No nav links. No buttons except a small settings gear (opens the role switcher, PIN-gated in future — not this round).
- **Front tablet header:** dark `#141210` bar (same as TV — the site footer proves the logo works on it), logo left, page title, role label ("FRONT COUNTER") in a taupe pill, clock right. Sticky, with the site's scrolled shadow `0 4px 20px rgba(0,0,0,0.15)`.
- **Phone PWA header:** paper bg, logo left (120px), title, hamburger only if needed. The site's mobile menu is white bg + maroon text — same pattern.
- The site's floating pill header (transparent → maroon on scroll, radius 15px, 1140px wide, top 20px) is a website pattern. Do not copy the floating pill into the dashboard; the dashboard headers are full-width bars.

### 6.6 Toasts / confirmations

- Bottom-centre (tablet/phone), top-right (TV — but TV toasts are rare; the board should just update). White card (TV: `tv-surface`), 1px line border, radius 8px, 6px left border in the status colour, 16px text, one action max ("Undo"). Auto-dismiss 4s, pause on hover. Success toast: "Order sent — Customer 16, 2,400 lbs." Plain words, numbers included.

### 6.7 Tables / lists (scheduled orders, history)

- Row height 56px tablet / 72px TV. Row separators 1px `#E3DCD6` (TV: `#3A332D`). Header row: Montserrat 600, 13px, +0.5px, uppercase, ink-soft. Numbers right-aligned, tabular figures. Zebra striping: none — use the 1px rules only (the site's feed tables are plain). Row tap on tablet opens the order; on TV rows are not interactive.

---

## 7. Layout, spacing, radius, shadow, motion basics

- **Container:** max-width 1140px for centred content pages (site value), 24px side gutters (site footer uses 24px). TV board: full-bleed 1920×1080 with 48px outer padding, 3 columns with 32px gutters.
- **Spacing scale (4px base):** 4 / 8 / 12 / 16 / 20 / 24 / 32 / 48 / 64. Site anchors: 20px widget spacing, 24px footer side padding, 48px column gaps, 64px footer top padding. Card gap 16px (tablet/phone), 24px (TV). Section gap 48px.
- **Radius scale:** buttons 6px, cards/inputs/sheets 8px, header pill (website only) 15px, tags/pills 999px. Never 0px on a card, never fully-rounded rectangles on large panels.
- **Shadows:** rest `0 1px 3px rgba(43,38,34,0.08–0.12)`; raised/hover `0 6px 20px rgba(43,38,34,0.12–0.16)`; sticky header `0 4px 20px rgba(0,0,0,0.15)` (site value). No coloured shadows, no long soft shadows, no shadow on every element — flat first, shadow only to lift the thing being touched.
- **Motion basics (detail in §11):** micro-interactions 150–250ms, ease-out; column moves 300ms; `prefers-reduced-motion` disables all non-essential motion. TV: crossfade only, no sliding layout, no continuous animation except a max-2-pulse "new order" flash and the clock.

---

## 8. Imagery

- **Photography is the imagery.** Real photos from the store and the Western Slope: green pasture + cattle (hero), horses, red feed bags, the feed truck unloading, the storefront/elevator building. The hero photo is `Green-Pasture-scaled.webp` (1920×1080): rolling green hills, morning light, cattle grazing, fence line — use it (or a store photo like it) for the login/empty-state backdrop with the site's left-dark scrim.
- **Where photos go:** login/role screen backdrop, empty states ("No orders yet" over a soft pasture photo with scrim), the About/Story corner if the build ever adds one. **Photos never go behind working UI** — never behind the order columns, the capture panel, or the voice bar.
- **Never:** stock photos of cities, offices, or generic warehouses; illustrations of animals; clip-art barns; AI-generated farm scenes; the Conklin/Key-Lix partner logos anywhere except a "Trusted partners" strip if the store asks for one (they appear in the site's logo carousel).
- **Photo treatment:** no filters, no duotone, no heavy vignette beyond the hero scrim. Photos are honest; let them be.

---

## 9. Tone of voice

The store's own words (from the live homepage — quote, don't paraphrase into corporate):

- Tagline: *"Delta County's feed & supply store. Livestock feed, pet supplies, and expert advice from folks who know animals."*
- *"We feed Western Colorado's livestock and pets with good, honest nutrition. Get the quality your animals deserve without the hassle."*
- *"Feed know-how: cattle, horse, poultry, and pet feeds picked by people who raise animals."*
- *"Local Reliability: Serving Delta and the surrounding Western Slope."*
- *"Direct to You: Save time with our scheduled local delivery."*
- Story: *"A family-owned feed store in Delta, CO serving the Western Slope's agricultural community since 1974"* … *"Proudly operating out of the Delta Elevator at 551 West 5th Street, a structure dating back to the 1918 agricultural boom."* … *"We stock non-GMO options alongside our conventional feeds, and feeds made with grain from right here on the Western Slope."*
- Customers say: *"down to earth, welcoming, and make you feel instantly part of the family!"*

### Voice rules for dashboard copy

- **Plain, warm, local, short sentences.** Write like the folks behind the counter talk. "Full Weight" is the official term for the final weight (gross/total/final/capture all map to it — locked in the v1 build).
- **Words to use:** feed, livestock, folks, honest, local, Western Slope, Delta, customer (with number), delivery, weighed, ready.
- **Words to avoid:** submit, utilise, leverage, streamline, ecosystem, seamless, cutting-edge, "AI-powered" (the voice entry just listens — say "Tap to talk", never "Leverage our AI voice agent").
- **Numbers plain:** "Customer 16", "2,400 lbs", "$86.40". No abbreviations, no jargon.
- **Exclamation marks:** the site writes "Product of the Month!!!!" — four of them. That is a site quirk, not a model. Dashboard copy uses at most one, and only for a genuine celebration (never on a button).
- **Errors, plainly:** "Scale didn't answer. Check the cable, then try again." — what happened, what to do, in that order. Never "Error 500" or "An unexpected error occurred."
- **Contact block (use the real one):** (970) 874-7689 · westslopedelta@gmail.com · 551 W Fifth St, Delta, CO. Service areas: Delta, Olathe, Montrose, Hotchkiss, Paonia, Cedaredge.

---

## 10. Do / Don't

**Do**
- Lead with the maroon + paper + ink trio; let green pasture photos do the colour work.
- Use the real logo file, real photos, real phone/address.
- Make the primary action obvious from across the room (TV) and from one tap (tablet).
- Keep one status per card, one primary button per screen, one number that matters per card.
- Test every screen at its real size and distance before calling it done (TV at 1920×1080 from 3 m; tablet held in one hand).

**Don't**
- Don't paint whole screens maroon, and don't use maroon body text for paragraphs.
- Don't use corporate blue, neon, gradients (except the photo scrim), or glass panels over busy content (§11).
- Don't use the plugin-default colours (§3.1 banned list) or Lora.
- Don't retype the wordmark, recolour the logo, or put the logo on maroon.
- Don't add decoration that slows a capture or confuses a non-technical user — if it doesn't help weigh feed or send an order, it doesn't ship.
- Don't copy the site's inconsistencies (three heading faces, mixed radii, "!!!!") into the dashboard. The site is the identity source; this document is the consistency source.

---

## 11. Polish & motion layer

**Principle (unchanged): the website supplies the identity, these libraries supply polish and motion.** Nothing in this section overrides §§1–10. A fancy effect that hurts TV readability or confuses a non-technical front user is still banned, no matter how good the demo looks. Restraint beats novelty on the TV board and at the front counter.

**Stack context (this section was rewritten for the Next.js call, 2026-11-21):** the dashboard is Next.js App Router + React on Vercel, so the real React libraries below ARE installed via npm and themed with §3 tokens. The earlier "translate the look into vanilla CSS/JS in a single HTML file" instruction is void and must not be followed — there is no single-file build. (Supabase is the sync layer; local-first this round, no Supabase project exists yet. The Pi stays the local brain with a local fallback copy if the internet dies.)

**Sources:** Westin's saved Threads posts on UI polish — `~/workspace/your_files/threads-coding-ai-saved.md` (86 entries verified live Nov 10, 2026), plus two newer saves named in the handoff (Nov 15–16): Liquid Glass by @akhi_ai and Kiri by @theultronai. **No fresh live pull of his saved posts was done for this section (Threads rate limits)** — the picks below are as specified in the handoff and as recorded in the Nov 10 file. Two caveats from that file are carried over verbatim: the vanta.supply glass link is a *best-match* (the original post gave no URL), and archisvaze/liquid-glass is a *different creator's* implementation of the same effect. **Kiri was not detailed in the source file** (grep finds no entry) — do not adopt it until someone reads the actual post; it is listed in §11.6 as unverified, not as a pick.

### 11.1 What to install (npm, MIT / free starter tiers)

Install in this priority order. Theme everything from §3 — never ship a library's default palette (most default to black/white/blue).

| # | Library | Install / link | What it is for in THIS dashboard |
|---|---|---|---|
| 1 | **Liquid Glass (CSS)** | Tune at `vanta.supply/tools/glassmorphism-generator` (exports CSS/Tailwind/React, free); reference impl `archisvaze/liquid-glass` on GitHub, demo `liquid-glass-eta.vercel.app` | Frosted-glass panels, nav bars, cards, the voice-entry bar — see §11.2 for the hard limits. Implement as a small component (`backdrop-filter` + layered borders/highlights; SVG displacement filter for true refraction on Chromium). **Safari/iOS PWA matters:** `backdrop-filter` works on iOS Safari; SVG-filter refraction is Chromium-first — test on the actual iPhone PWA and fall back to plain frost (blur + translucent tint, no distortion) where it doesn't render. Never ship a glass effect that only works in one browser |
| 2 | **Transitions** | `transitions.dev` — copy code from the on-site studio (not an npm package) | 43+ ready-made transitions (modals, toasts, toggles, streaming-text states) tuned for AI-built apps. Use for ticket column moves, toast confirmations, toggles, voice-entry streaming text |
| 3 | **Beautiful UI** | `beautifului.dev` — copy-paste primitives (not npm) | Thinking traces, streaming text, approval cards, tool chips, prompt bars, agent screens. Directly relevant to the voice/chat order-entry UI (transcript → review → send) |
| 4 | **React Bits** | `reactbits.dev` — 135+ blocks, MIT | Borrow the MOTION patterns (animated text, backgrounds, cards) for front tablet + phone moments. Theme to maroon/paper; do not import its default dark/neon styling |
| 5 | **beUI** | `beui.dev` — 157+ blocks | Same as React Bits: motion patterns to borrow, not a second design system. Pick one of React Bits / beUI per pattern; never mix both in one screen |
| 6 | **Bencho** | `bencho.dev` — 165+ micro-interactions, free; also has a UI sound-effects section | Preview loaders, chat inputs, drag cards before building them. Sound: **off by default**; one soft tick on capture-confirm on the front tablet only, never on TV, never autoplay (§11.4) |
| 7 | **Border Beam / Liquid Metal / Thinking Orbs** | `libraries.dev` hub; npm `border-beam`, `metal-fx`, `thinking-orbs` — MIT, ~83 KB total | Border Beam: a soft glow riding a border — use on the voice-listening card border only. Liquid Metal: sheen on the primary CTA, sparingly (one button per screen max). Thinking Orbs: animated orbs for "AI is thinking" states in voice entry |
| 8 | **Lucide Motion** | `lucide-motion.aashuu.me` — animated Lucide icons (swap the import from `lucide-react`) | Icons that draw themselves on hover/click/mount. Icons matter a lot for non-technical users — a drawing checkmark says "done" faster than words. **Correction:** the post's "3,700+ icons" claim is wrong; the site says **1,711**. Do not confuse with `lucide-animated`, a different project |
| 9 | **60fps.design** | `60fps.design` — reference feed only, no install | Short clips of delightful UI details. Use as a motion-idea feed when a transition feels dead, then implement it in the libraries above |
| 10 | **BoardUI** | `boardui.com` — `npm boardui@latest add`; free Starter, MIT; 103 components, 19 charts; has an MCP server | The dashboard-system reference AND the component source for board layout: order columns, stat cards, tables, charts (weekly totals). Theme every component from §3 tokens — BoardUI's defaults are not this brand |
| 11 | **Astryx (Meta)** | `github.com/facebook/astryx` — MIT, beta, React 19+ / StyleX, 150+ components | Reference value only. **Do not install as a dependency:** it is beta, it wants StyleX (which fights the Tailwind approach), and its chart packages are canary-only. Read its accessibility patterns, don't depend on it |
| 12 | **Amicons** | `amicons.design` — hand-drawn icons; free pack 300, Pro paid | Warmer, more human feel. Empty states and illustrative moments ONLY (e.g. "No orders yet" with a small hand-drawn feed sack). Never for functional icons — those stay Lucide so every button reads the same |
| 13 | **Magic UI + the 14-repo design-taste list** | `magicuidesign/magicui` + `nextlevelbuilder/ui-ux-pro-max-skill`, `VoltAgent/awesome-design-md`, `nexu-io/open-design`, `Leonxlnx/taste-skill`, `pbakaus/impeccable`, `emilkowalski/skills`, `Nutlope/hallmark`, `google-labs-code/design.md`, `greensock/gsap-skills`, `oso95/scroll-world`, `DavidHDev/canvas-ui`, `enesozturk/dimensional-drawing` | Borrow their *principles* (taste, restraint, motion craft) in this document. Two flags from the source file: the list image's star counts are unreliable, and commenters noted some entries produce obvious AI-looking UI — taste and restraint win. Magic UI motion primitives (border beam, shimmer, animated text) are usable the same way as #7, themed to maroon/paper |
| — | **Material 3 Expressive** | Noted in the source file as wrong for iOS-first designs | **Do NOT use as the PWA direction.** The phone remote is iOS-first; M3E's look fights it. Recorded here so nobody re-proposes it |

**Base layer (not from the saved posts, but required by the stack):** shadcn-style components (via the shadcn CLI, themed with §3.2 variables) as the form/button/card/dialog primitives; `lucide-react` as the icon base that Lucide Motion animates; `next/font/google` for Roboto / Roboto Slab / Montserrat (§4). BoardUI sits on top of shadcn primitives for board-specific layout; it does not replace them.

### 11.2 Liquid Glass — the one effect with a hard gate

Liquid glass is Westin's strongest recurring save, and it is the easiest to get wrong on this dashboard. Rules:

- **Allowed:** the voice-entry bar on the front tablet (glass bar over the paper background, with the transcript above it); the phone PWA's bottom nav / prompt bar; a settings sheet header; the login/role screen over the pasture photo (with the hero scrim behind it).
- **Banned:** anywhere on the TV board; over live order columns; over the scale-capture weight readout; over any text smaller than 17px; over a busy photo without a scrim.
- **Contrast test (mandatory, not optional):** every glass panel ships only after a measured contrast check — text on glass must hit WCAG AA (4.5:1 for body, 3:1 for large text) against the *actual background behind it*, not against a clean swatch. Frosted panels over a busy board are a fail: if the background can't be controlled, use a solid `paper`/`tv-surface` panel instead. Record the measured ratio in the build notes for each glass panel.
- **Recipe (tuned from the generator, then hand-set):** `backdrop-filter: blur(18px) saturate(1.4)`; background `rgba(250,247,242,0.72)` on light / `rgba(33,28,25,0.72)` on dark; 1px border `rgba(255,255,255,0.5)` top highlight + `rgba(43,38,34,0.12)` outer; radius 16px for bars, 12px for cards; subtle inner shadow for the edge-light. Refraction via SVG displacement filter is Chromium-only garnish — the frost must look right with it disabled.
- **Performance:** `backdrop-filter` is expensive on the Pi's fallback copy and on old tablets. One glass panel per screen maximum on the front tablet; zero on TV. If the frame rate drops, the glass goes first.

### 11.3 Allowed / banned zones (the restraint table)

| Effect | TV board | Front tablet | Phone PWA | Notes |
|---|---|---|---|---|
| Liquid glass panels | **BANNED** | Allowed (voice bar, sheets) — §11.2 gate | Allowed (bottom bar) — §11.2 gate | One panel per screen max on tablet |
| Column-move transitions (300ms) | Crossfade only, no sliding | Allowed | Allowed | TV never slides layout; a sliding column from 3 m reads as a glitch |
| Toasts | Top-right, rare | Allowed, bottom-centre | Allowed, bottom-centre | §6.6 |
| Thinking orbs / AI-thinking state | **BANNED** (TV has no AI states) | Allowed, voice entry only | Allowed, voice entry only | Small, next to the transcript; never full-screen |
| Border beam (listening border) | **BANNED** | Allowed, voice-listening card only | Allowed, voice-listening card only | Maroon/gold glow, slow; stops the moment listening stops |
| Liquid-metal sheen on CTA | **BANNED** | One button per screen max | One button per screen max | Subtle; if it distracts from the label, remove it |
| Lucide Motion draw-on icons | Static icons only | Allowed (success check, mic, scale) | Allowed | Draw once on mount/confirm; never loop |
| Streaming text (voice transcript) | N/A | Allowed | Allowed | Word-by-word reveal at speaking pace; full text must land before "Review" enables |
| React Bits / Magic UI animated text | **BANNED** | Allowed on empty states + login only | Allowed on empty states + login only | Never on data, never on buttons |
| Amicons hand-drawn | **BANNED** | Empty states only | Empty states only | |
| Sound effects (Bencho) | **BANNED** | One soft tick on capture-confirm, off by default, user-toggleable | Off | Never autoplay, never on TV |
| Continuous / looping animation | **BANNED** except clock + max-2-pulse new-order flash | Allowed if subtle and stoppable | Allowed if subtle and stoppable | `prefers-reduced-motion` disables all of it |

### 11.4 Motion values

- Micro-interactions (button press, toggle, icon draw): **150–250ms**, `ease-out`.
- Column moves / card state changes: **300ms**, `cubic-bezier(0.22, 1, 0.36, 1)`.
- Toasts/sheets: 250ms in, 200ms out.
- New-order flash on TV: 2 pulses max, 400ms each, then solid. Never a strobe, never infinite.
- **Reduced motion:** `@media (prefers-reduced-motion: reduce)` — all transitions become instant (0ms), all loops stop, streaming text lands whole. This is a requirement, not a nice-to-have; the front counter is used by everyone.
- **Never animate:** layout on the TV, the weight readout (numbers change; the box doesn't move), anything during a capture (the scale loop is sacred — no motion may delay or distract from a weigh).

### 11.5 Voice-entry UI (where #2, #3, #7, #8 meet the brand)

The voice flow is tap-to-talk → transcript streams in → review → send, chat-style. Build it from Beautiful UI primitives (prompt bar, streaming text, approval card, tool chips) with Lucide Motion icons and a Thinking Orb while the model works, all in brand tokens:

- Prompt bar: glass (§11.2) on tablet, solid paper on phone; mic button is a maroon circle, 56px, white mic icon.
- Streaming transcript: 18px Roboto, word-by-word, ink on paper. While streaming, the "Review order" button stays disabled — no sending half a sentence.
- Approval card: white card, 8px radius, the parsed order (customer / feed / quantity / cost) in plain lines, "Send order" primary + "Fix it" ghost. This is the Beautiful UI approval-card pattern, themed.
- Listening state: Border Beam glow on the card border + a small Thinking Orb next to "Listening…". Both stop the instant listening stops.
- Failure state: plain words, no orb: "Didn't catch that. Tap to try again." (Never a spinner that spins forever — 10s timeout, then the plain-words fallback.)

### 11.6 Unverified / not adopted

- **Kiri (by @theultronai, saved Nov 15–16):** named in the handoff, no entry in the Nov 10 source file, no details available. **Not adopted.** Do not install or design around it until someone reads the actual post and records what it is.
- **Liquid Glass by @akhi_ai (saved Nov 15–16):** the handoff names it as a newer save; the Nov 10 file's liquid-glass entries are the vanta.supply best-match and the matanmou/archisvaze implementations (§11.1 #1). Treat @akhi_ai's post as the same effect family, not a separate library, until verified.
- **Star counts on the 14-repo taste list:** unreliable per the source file. Judge the repos by reading them, not by their listed stars.

---

## 12. What could NOT be verified (open items)

1. **No live below-fold screenshot.** The 1440×3000 capture is all hero (the hero is 100vh, so a 3000px-tall viewport shows 3000px of hero). The reviews / product-feed / Our Story / footer sections were verified from HTML + CSS only, not from a rendered screenshot. The colours and copy for those sections are exact (they're in the CSS/HTML); their exact rendered spacing is not.
2. **Logo resolution.** Only a 640×352 PNG exists on the site. Fine for headers; not enough for a large TV lockup or print. Ask the store for a vector/high-res file (§5).
3. **No real price list exists yet** (from the v1 build notes). Prices stay editable in settings, and the list starts empty until the store fills it in; nothing in this document invents a feed price.
4. **Font rendering:** the site loads Montserrat + Lora from Google Fonts and Roboto/Roboto Slab from local Elementor files. The dashboard loads all three faces via `next/font/google` so the Pi fallback copy works offline — verify the three faces render on the Lenovo Tab M11 and the iPhone PWA before sign-off.
5. **Glass on iOS:** the liquid-glass fallback (plain frost where SVG refraction is unsupported) is specified in §11.2 but has not been tested on a real iPhone yet.
6. **Threads picks:** no fresh live pull of Westin's saved posts was done for §11 (Threads rate limits). The Nov 10 file + handoff list is the source; Kiri is unverified (§11.6).
7. **"Product of the Month!!!!"** is the site's literal heading text. Recorded as a quirk in §9; do not imitate it.

---

*End of brand design system. If the website changes (new logo, new colours, new hero), update §3 first and let the tokens flow down — never patch a single component's colour by hand.*
