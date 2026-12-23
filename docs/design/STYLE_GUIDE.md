# Wedding Website Style Guide

The look and feel for the wedding site: **Sage, Lilac and Autumn** (direction "B2 Autumn").
Any UI change should follow this guide. When the code and this guide disagree, fix the code or update this guide in the same PR. The decision behind it is D12 in `docs/decisions.md`.

- **Source mockups:** [Wedding Look and Feel canvas](https://claude.ai/artifact/6a7UuQxTuwgnoCPhBTxqdm). The "B2 Autumn" row (style tile, Home, RSVP) is the reference.
- **Mood:** light, airy, elegant and softly romantic, warmed with November color. Sage and lilac are the base; terracotta, marigold and fig are the autumn accents.
- **Hard no:** dark or dark-green page backgrounds. The page is always light. The fig footer is the only dark band. There is no dark mode.
- **No real data in the repo:** names, venue and menu items in examples are placeholders like `[Venue name]` (see CLAUDE.md).

---

## 1. Color tokens

Use tokens only. Never hard-code a hex value in a component. A lint rule enforces this (hex colors and arbitrary color values like `bg-[#fff]` fail `pnpm lint`).

### Base

| Token | Hex | Use |
|---|---|---|
| `--color-bg` | `#F7F3F2` | Page background (warm mist) |
| `--color-surface` | `#FFFFFF` | Form fields, cards, table rows, picture backgrounds |
| `--color-ink` | `#2E2A36` | Body text and headings ("plum ink"). Never pure black. |
| `--color-ink-muted` | `#5F5A68` | Secondary text and help text |
| `--color-ink-muted-warm` | `#4F4A57` | Secondary text on the apricot wash |
| `--color-line` | `#DDD3CF` | Header, form and section separators |
| `--color-field-border` | `#857E92` | Input, select and textarea borders |

### Sage and lilac

| Token | Hex | Use |
|---|---|---|
| `--color-lilac` | `#C3B1E1` | Primary button fill, selected states |
| `--color-lilac-hover` | `#B39DD8` | Primary button hover |
| `--color-lilac-deep` | `#6E5B8C` | The "&" between the names, focus ring |
| `--color-lilac-wash` | `#ECE6F4` | The home page's Registry card, row and control hover. Not gift cards. |
| `--color-lilac-light` | `#D9C9F0` | The "&" on the fig footer |
| `--color-sage` | `#A3B8A0` | Hairline rules and dividers only. **Not for text.** |
| `--color-sage-deep` | `#4F6B4C` | Eyebrow labels, form labels, event names |
| `--color-sage-wash` | `#E3EAE1` | Travel card, photo placeholders |

### Autumn

| Token | Hex | Use |
|---|---|---|
| `--color-terracotta` | `#A9573A` | Date line, text links, secondary buttons, RSVP deadline |
| `--color-terracotta-deep` | `#7E3F28` | Terracotta text on a wash (event times, labels, links) |
| `--color-marigold` | `#D19A45` | Short title rules, the current-page underline in the nav. **Not for text.** |
| `--color-fig` | `#6B2D3E` | Footer background, final "Send RSVP" button, error marker |
| `--color-fig-hover` | `#7D3A4C` | Final "Send RSVP" button hover |
| `--color-apricot-wash` | `#F4E2D3` | Schedule band, name-lookup panel, Questions card |

**Signature stripe:** a 6px band under the header in five equal segments, left to right: sage, lilac, marigold, terracotta, fig.

### shadcn/ui variables

shadcn components read semantic variables (`--primary`, `--background`, `--border`...). These are not a second palette. In `frontend/src/index.css` each one points at a token above, so components stay on-palette and a newly added shadcn component needs little editing.

| shadcn variable | Token |
|---|---|
| `--background` | `--color-bg` |
| `--foreground` | `--color-ink` |
| `--card`, `--popover` | `--color-surface` |
| `--primary` / `--primary-foreground` | `--color-lilac` / `--color-ink` |
| `--secondary`, `--accent` | `--color-lilac-wash` |
| `--secondary-foreground`, `--accent-foreground` | `--color-ink` |
| `--muted` | `--color-sage-wash` |
| `--muted-foreground` | `--color-ink-muted` |
| `--border` | `--color-line` |
| `--input` | `--color-field-border` |
| `--ring` | `--color-lilac-deep` |
| `--destructive` | `--color-fig` |

Add to the mapping when a new component needs a variable that isn't listed. Do not add new colors.

### Contrast (checked, WCAG 2.1)

Safe text pairings:

| Text on background | Ratio |
|---|---|
| ink on bg | 12.7 |
| ink on surface (form fields) | 14.0 |
| ink-muted on bg | 6.1 |
| ink-muted on surface (placeholders) | 6.7 |
| sage-deep on bg | 5.4 |
| sage-deep on surface (select group labels) | 5.9 |
| lilac-deep on bg | 5.4 |
| lilac-deep on surface | 5.9 |
| terracotta on bg | 4.6 |
| terracotta on surface (secondary buttons and links in rows and on cards) | 5.1 |
| terracotta-deep on bg | 7.2 |
| terracotta-deep on surface (hovered links on cards) | 8.0 |
| ink on lilac (button) | 7.1 |
| ink on lilac-hover (button hover) | 5.8 |
| ink on apricot-wash | 11.1 |
| ink on lilac-wash | 11.5 |
| ink on sage-wash | 11.4 |
| ink-muted on lilac-wash | 5.5 |
| ink-muted on sage-wash | 5.4 |
| terracotta-deep on apricot-wash | 6.3 |
| terracotta-deep on lilac-wash (links in hovered rows) | 6.5 |
| terracotta-deep on sage-wash (links in note panels) | 6.5 |
| ink-muted-warm on apricot-wash | 6.8 |
| sage-deep on apricot-wash | 4.7 |
| sage-deep on sage-wash | 4.8 |
| lilac-deep on lilac-wash | 4.9 |
| bg on fig | 9.2 |
| bg on fig-hover | 7.4 |
| lilac-light on fig | 6.6 |

Control borders (3 or more):

| Border on background | Ratio |
|---|---|
| field-border on surface (fields) | 3.9 |
| field-border on bg ("Pause photos" toggle) | 3.5 |
| field-border on lilac-wash (toggle hover) | 3.2 |
| field-border on apricot-wash (name lookup fields) | 3.09 |

Rules that follow from this:

- `--color-sage` (1.9) and `--color-marigold` (2.3) are **decorative only**: rules, borders, frames and the stripe, never text or meaningful icons.
- One exception: the marigold underline under the current page in the guest and admin navs, 2.3 on bg (below the 3 that UI borders otherwise need). The link must also be weight 600 and carry `aria-current="page"`, so the line is never the only cue.
- Text on a lilac button is always `--color-ink`, never white.
- On a wash, terracotta text must be `--color-terracotta-deep`. Plain terracotta fails on lilac-wash (4.2), apricot-wash (4.1) and sage-wash (4.2).
- Field borders use `--color-field-border` (3.9 on white), not a light grey.
- A new pairing that isn't in the table needs its ratio computed (4.5 or more for text, 3 or more for large text and UI borders) and added here in the same PR.

---

## 2. Typography

Two families, **self-hosted** with `@fontsource` (installed with pnpm, imported in `frontend/src/index.css`). Do not link Google Fonts: it sends every guest's IP address to a third party and adds a blocking request.

- **Bodoni Moda**: regular and italic (the italic is for the ampersand).
- **Jost**: weights 400, 500 and 600.

| Role | Family | Weight | Size (desktop / mobile) | Color and details |
|---|---|---|---|---|
| Display (couple names on Home) | Bodoni Moda | 400 | 88px / 52px | ink, line-height 0.98 |
| H1 (page titles, e.g. "RSVP") | Bodoni Moda | 400 | 72px / 44px | ink, line-height 1 |
| H2 (section titles) | Bodoni Moda | 400 | 48px / 34px | ink, line-height 1.1 |
| H3 / card titles / household name | Bodoni Moda | 400 | 30–32px / 24px | ink |
| Event time numerals | Bodoni Moda | 400 | 40px / 32px | terracotta-deep (on the apricot band) |
| Date line | Jost | 500 | 16px | UPPERCASE, letter-spacing 0.3em, terracotta |
| Eyebrow label | Jost | 500–600 | 12–13px | UPPERCASE, letter-spacing 0.24–0.3em, sage-deep |
| Body | Jost | 400 | 16px | ink, line-height 1.6–1.7 |
| Small / help text | Jost | 400 | 14–15px | ink-muted |
| Price | Jost | 500 | 16px | ink |
| Nav links | Jost | 500 (600 for the current page) | 12px | UPPERCASE, letter-spacing 0.24em, ink |
| Buttons | Jost | 600 | 13px (12px small) | UPPERCASE, letter-spacing 0.24em |

In Tailwind these are `font-display` (Bodoni Moda) and `font-body` (Jost). Body text is `font-body` by default.

Signature details:

- The ampersand between the names is **Bodoni Moda italic** in `--color-lilac-deep`: `Partner A <em class="amp">&amp;</em> Partner B`.
- Dates are written `Saturday · 11.20.2027` in tracked Jost capitals, in terracotta.
- The RSVP deadline ("October 23, 2027") is bold terracotta wherever it appears in body text.
- Use sentence case for headings. Only eyebrows, nav, dates, buttons, form labels and tags are uppercase.
- No other fonts. Never Inter, Roboto, Arial, Geist or a script font.

---

## 3. Layout and spacing

- **Content width:** `max-width: 1200px`, centered, with 24px side padding (16px under 480px). The RSVP form column is at most 720px of readable width. On desktop guest pages the content is the middle column of the page layout below.
- **Page layout (guest pages, D19):** on desktop (1024px and up), three columns: a 20% photo-collage pane, the page, and another 20% pane (`GuestLayout`). The header with its stripe and the fig footer stay full width. The panes are sticky, so they stay in view while the page scrolls, and a 1px `--color-line` hairline separates each from the page. Phones and admin pages get a single column with no collage. So do desktop guest pages until there are photos (#54): one centered column, up to the content width.
- **Spacing scale (px):** 4, 8, 12, 16, 20, 24, 32, 40, 48, 56, 72, 88. Section padding is 72px top and bottom on desktop, 48px on mobile.
- **Corners:** square. `border-radius: 0` on buttons, inputs, cards and photos. This is part of the look. `--radius` is 0, so `rounded-sm` through `rounded-4xl` all resolve to 0. Don't add them, and never use `rounded-full` or an arbitrary radius.
- **Rules:** 1px hairlines in `--color-line`. A short 80px × 2px marigold rule sits under hero and page titles.
- **Shadows and gradients:** none. The Tailwind shadow scale is reset, so `shadow-*` classes do nothing.
- **Hero:** one column with no photo: the date line (14px on phones, tracking 0.24em), then one `h1` holding the couple's names at the display size and "are getting married" below them at the H2 size, the marigold rule, and the venue's address as a text link to Google Maps. The collage panes carry the photos (D19). The reply-by line and an RSVP button join it when RSVP opens.
- **Schedule:** full-width apricot band with three event columns. Each event's 2px top border rotates sage, marigold, lilac.
- **Info cards:** equal cards, one per wash color, each an H3-size title, a line of text and one small lilac button along the bottom. For now there are two: Your address on sage-wash, then Registry on lilac-wash. Travel and Questions (apricot-wash) come with their pages. Minimum 180px tall. They sit side by side once their column is 576px wide, and stack below that. A line under a hairline says what is still to come. Lilac-wash is this Registry card's color only: gift cards on the registry page are white (section 4).
- **Mobile first:** everything must work at 360px wide with no horizontal scroll. The nav wraps (or collapses to a menu) and never overflows.

---

## 4. Components

Components live in `frontend/src/components/ui/` (shadcn/ui, restyled to this guide) and `frontend/src/components/layout/` (header, footer, section heading). Use them before writing a one-off. The shadcn style is `base-nova` in `frontend/components.json`, so components are built on **Base UI** primitives (D11). Don't change that style: it would switch the primitives to Radix. When you add a shadcn component (`pnpm dlx shadcn@latest add <name>`), restyle it to this guide in the same PR, and check the CLI left `index.css` and `components.json` alone.

### Header and nav
- Monogram on the left: `Charlie & Catie` in Bodoni Moda 24px, with the italic lilac-deep ampersand.
- Links on the right in ink: Your address, then Registry. Once there is an RSVP page, RSVP joins them as a small primary button.
- The current page has `aria-current="page"`, weight 600 and a 2px marigold underline.
- The five-color signature stripe sits directly under the header on every page.

### Buttons
| Variant | Fill | Text | Border |
|---|---|---|---|
| Primary (RSVP, Find me) | `--color-lilac` | `--color-ink` | none |
| Secondary (Plan your trip, Travel) | transparent | `--color-terracotta` | 1px `--color-terracotta` |
| Final submit ("Send RSVP") | `--color-fig` | `--color-bg` | none |

- Minimum height 52px (56px for the final submit), horizontal padding 28–48px.
- Small (`size="sm"`), for cards, nav and admin rows: 44px tall, 12px text, 20px horizontal padding.
- Hover: primary uses `--color-lilac-hover`; secondary fills with `--color-apricot-wash` and its text and border switch to `--color-terracotta-deep` (plain terracotta on the wash is 4.1, which fails); final submit changes to `--color-fig-hover`.
- Use a real `<button>` for actions and `<a>` for navigation.

### Links, text links and text buttons
- Inline text links are terracotta with an underline; hover darkens to `--color-terracotta-deep`.
- On any wash, and in a hovered table row, links are terracotta-deep.

- A link or button that stands alone is at least 44px tall. Links inside a sentence aren't.
- While the request a button started is out, it's `pending`: a 16px spinner and "Saving…" ("Removing…", "Looking…", "Logging in…") replace its label, at 50% opacity, `aria-disabled` so it keeps focus, and it takes no clicks. Use `Button`'s `pending` prop. The spinner turns only with `motion-safe`.
- A form holds its fields while its save is out, so nothing typed is thrown away: read-only (a select ignores changes), `aria-disabled` and faded to 60%, so they keep focus.
- A text button (Cancel, Undo, Edit) looks like a text link. Underline offset is 4px; disabled is 50% opacity.
- `<a>` navigates, `<button>` acts. The shared components are `TextLink` and `TextButton`.

### Error note
- Text in `--color-ink`, a 2px `--color-fig` left marker with 12px of padding, and a lucide `CircleAlert` icon. Don't use bright red; it fights the palette. `--destructive` maps to `--color-fig`.
- A field's error sits under the field and is linked with `aria-describedby`. An error that appears after an action or a failed load has `role="alert"`.
- The shared component is `ErrorNote`.

Known gap, not planned: the address page's load error has no `role="alert"`.

### Note panel
- `--color-sage-wash` fill, ink text, 16px by 12px padding, an optional leading icon. Links in it are terracotta-deep.
- For something worth knowing that isn't an error. At most one per page. The shared component is `Note`.

### Dialog
- For claiming and undoing on the registry, including their confirm steps, and for the admin's short household and guest forms (five fields at most) and their remove confirmations. Those focus the first field on open, not the title, and can't be closed while saving. Longer forms get a page. Removing an item on the admin registry is confirmed inline in its row, not in a dialog.
- `--color-bg` fill, 1px `--color-field-border`, square, at most 480px wide. Padding is 24px, 32px from 480px up.
- Title in Bodoni Moda, 24px (30px from 768px). A 44px close button in the top right corner, with an `aria-label`.
- The backdrop is pale: `--color-bg` at 85%. It and the dialog fade in and out together, with no other motion.
- A dialog taller than the screen scrolls inside, with the close button staying put. Focus moves in on open, Escape closes, and focus returns to the trigger.
- Each step focuses its title, with no focus ring since it isn't a control. If the trigger is gone on close, focus goes to the card's other action, its heading, or the page title.

### Form fields
- Label above the field: Jost 12px, uppercase, tracked, `--color-sage-deep`. Every field has a `<label>`.
- Field: white fill, 1px `--color-field-border`, square corners, 52px tall, 16px text (16px stops iOS from zooming).
- The name lookup has its own panel (see "Name lookup" below).
- Attending / Can't make it is a pair of radio buttons styled as joined segments. The selected one fills with `--color-lilac` and ink text. They stay real radios (Base UI `RadioGroup`) inside a `<fieldset>` with a `<legend>` naming the guest.
- Checkbox (`ui/checkbox`): a native `<input type="checkbox">`, square 20px, 1px `--color-field-border` on white, filled `--color-lilac` with an `--color-ink` check when ticked. The label is the hit area and is at least 44px tall. While its row is waiting on the server it is `aria-disabled`, not `disabled`: faded to 60% like a disabled one, still focusable, and its tick can't change.
- Errors use the error note above, linked with `aria-describedby`.

### Photos
- Square corners, `object-fit: cover`. Placeholders use `--color-sage-wash` with a centered uppercase caption. Registry gift pictures are the exception: they show whole (below).

### Registry gift card
- One per row on phones, two from 768px, and three once their column is 1024px wide (a wide screen with no photo panes).
- `--color-surface` with a 1px `--color-line` border.
- Picture: the whole picture (`object-contain`) in a 4:3 box with a hairline below. With no picture, or one that fails to load: sage-wash with a gift icon and "No picture" in ink-muted.
- Name in Bodoni Moda 24px at all widths. Price in Jost 500. Note in ink-muted.
- "N of M still needed" (ink-muted) when more than one is wanted and some are left.
- A tag sits at the picture's bottom left, 12px tracked capitals in ink with a check icon: "Yours (N)" on lilac when the household has claimed it (always with the count), otherwise "Purchased" on sage-wash once all are claimed.
- Actions, along the bottom: a small lilac button, "I'll get this" or "Get another", only while some are left; an "Undo" text button on your own claim; "View at store", a terracotta text link that opens a new tab.
- A signed-out guest gets the claim button too, and no Undo. The claim dialog asks their name first.
- An admin browser gets no "Yours (N)" tag or Undo, and the note "You're signed in to the admin dashboard, so claims are hidden here."
- If a household's claims don't load: an error note "Couldn't load your claims. Try again." with a secondary "Try again" button.

### Quantity picker and claim steps
- Claiming and undoing happen in a dialog, one step at a time, with at most one lilac button per step.
- Quantity picker, shown only when more than one is left: a "How many?" label, 44px minus and plus buttons (white, 1px field border, `aria-label` "One fewer" and "One more") around the number, and "N still needed". It stops at 1 and at the number left, where the button is at 50% opacity.
- A guest who isn't signed in starts with the name lookup (below), under the title "First, who are you?", then goes on to confirm the same gift. So does a guest whose claim is refused because the sign-in ended.
- Confirm: titled with the gift's name. "Claiming as [household name]" (ink-muted) with a "Not you?" text button beside it, the picker, "The couple will see it's covered, but not who it's from, until the wedding day.", "Yes, I'll get this" (lilac) and a "Cancel" text button. If someone else got there first, an error note says "Only N left". With none left, the picker and lilac button go, and an error note says "Someone else got there first. This gift is covered." If the household's own claims are on the gift, it says "This gift is covered, and N of it is yours." instead.
- "Not you?" signs the browser out and goes back to the name lookup. It's `aria-disabled` at 50% opacity, so it keeps focus, while a claim is on its way or it's signing out. If it fails, an error note says "Couldn't sign you out. Try again."
- While a request is out, its button reads "Saving…" and it, like the picker buttons, is `aria-disabled` at 50% opacity, so it keeps focus.
- A dialog reopened while its request is still out follows it: a claim goes on to Done or shows why it failed, and an undo closes the dialog once it has worked.
- Steps that can only be closed have a "Back to the registry" text button: the gift is gone ("This gift is no longer on the registry."), the name was accepted but the browser didn't keep the sign-in ("We couldn't sign you in on this browser. Please open your personal link."), or the browser is an admin's ("You're signed in to the admin dashboard. Use Mark covered there instead."). Other failures say "Something went wrong. Try again." and stay on the step. All these messages have `role="alert"`.
- Done: titled "Thank you!". "Go to store", a link styled as the lilac button that opens a new tab, and a "Back to the registry" text button.
- Undo asks first, titled "Undo [item]?": a secondary "Undo" button and a "Keep it" text button. When the household has claimed more than the latest claim: "This undoes your latest claim of 2. 1 stays yours." ("stay" for more than one). If it's refused: "You're no longer signed in, so nothing was undone.", or the admin message, with "Back to the registry".

### Name lookup
- The claim dialog's first step, and the address page's, when the guest isn't signed in.
- A line saying why the name is needed ("Tell us your name, so we know who's getting this gift.", or on the address page "…so we know whose address this is."), then First name and Last name in an apricot-wash panel with terracotta-deep labels, and a lilac "Find me" button that reads "Looking…" while the request is out. The fields take autofill (`given-name`, `family-name`) and 100 characters.
- An empty field gets its own error note under it: "Enter your first name." or "Enter your last name.", and focus goes to the first of them.
- Other errors are error notes below the panel. No match asks the guest to contact the couple (the server's wording). Otherwise: "Too many attempts. Please try again later.", "Check both names and try again." or "Something went wrong. Try again."
- Several matches: "Which household are you in?" (the radios' legend) with stacked radios, joined, sentence case, 16px Jost 400, at least 52px tall each, with long names wrapping. Focus goes to the first. Then "Continue" ("Choose your household" if none is picked) and a "That's not me" text button, which goes back to the names as typed.

### Address form
- Title "Your address", with the greeting and "Where should we send your invitation?" below it.
- A guest who isn't signed in gets the title and the name lookup (above) first. So does a guest whose sign-in ends before they send, with a fresh form afterwards. If the browser didn't keep the sign-in, an error note says "We couldn't sign you in on this browser. Please open your personal link." Focus goes to the title at each change, with no focus ring since it isn't a control.
- When an address is on file, a note panel says so and asks for a new one only if it changed. It never shows the address.
- City, state and ZIP share one row from 640px. Below that, city has its own row and state and ZIP share one.
- The fieldset keeps its `<legend>`, visually hidden.

### Photo collage
- Each desktop guest page has a collage of the couple's photos in both side panes (`PhotoCollage`): full-width tiles alternating with pairs of stacked columns of matched height, so there are no gaps. 12px gaps, square tiles.
- The left pane drifts up and the right pane drifts down, one loop every 90s, starting at different photos (with three or more; fewer photos repeat, and both panes start on the same one).
- A "Pause photos" toggle sits at the bottom of the left pane: a real `<button aria-pressed>` with a lucide pause/play icon, Jost 12px uppercase tracked in ink, a `--color-bg` fill, a 1px `--color-field-border` border and 44px tall. Hover fills it with `--color-lilac-wash`. It pauses both panes. Hovering the panes doesn't.
- The panes are decorative: `aria-hidden`, with `alt=""` on their photos, lazy-loaded.
- A photo that is still loading, or fails to load, shows as a plain `--color-sage-wash` tile.
- Photos are served from R2 (D29) and never committed to the repo. `collagePhotos.json` lists their object keys and `VITE_PHOTO_BASE_URL` says where they are served from. With an empty list, or the setting at `none`, there are no panes (section 3).

### Footer
- Full-width `--color-fig` band with `--color-bg` text.
- Monogram on the left with a `--color-lilac-light` ampersand; `11.20.2027 · Berthoud, Colorado` on the right in tracked uppercase 12px.

---

## 5. Admin pages

The admin dashboard (guest list, registry, RSVPs) is used by the couple, not guests, and is data-heavy. It uses the **same tokens, fonts, square corners, no shadows and light page** as the guest site, so it never looks like a different product. It differs only in density:

- Body and table text 14–15px; table headers are Jost 12px uppercase tracked in `--color-sage-deep`.
- Tighter spacing: use the lower end of the spacing scale (8–24px), and section padding of 32–48px.
- Tables: white `--color-surface` rows with 1px `--color-line` row separators, no zebra shading. A selected or hovered row uses `--color-lilac-wash`, and its links turn terracotta-deep.
- Controls (buttons, fields) keep their guest-site look and a 44px minimum touch target, but may drop to 44px tall from 52px.
- Page titles use Bodoni Moda at the H2 size. Don't use the display or H1 sizes.
- The signature stripe and the fig footer still appear. The five-color stripe sits under the header on every page, admin included.
- All accessibility rules in section 6 apply unchanged.

### Nav
- Monogram and "Admin" on the left. "Households" and "Registry" (nav link type) and a small secondary "Log out" button on the right, wrapping at 360px.
- The current section has `aria-current="page"`, weight 600 and a 2px marigold underline. Pages reached from the households list count as Households.

### Page title with actions
- Title and its marigold rule on the left, the page's actions on the right as small buttons, wrapping under the title when narrow.
- On the households list the actions are the two imports, as secondary buttons.

### Summary strip
- Counts between two 1px `--color-line` hairlines, under the title: households, guests, and households waiting for an address.
- The number is Jost 500 ink, its label ink-muted. Counts cover the whole list, whatever the search or filter shows.

### Search and filter
- A 44px search field labelled "Find a household", and joined radio segments "All", "Waiting", "On file" (44px, 12px, legend "Address").
- Search ignores case and combines with the filter. No matches shows "No households match." in the table.
- The search text stays in the browser and out of the URL, since it can hold names.

### Status
- Always an icon and text. "Waiting" (clock icon, ink, Jost 500) stands out; "On file" (check icon, ink-muted) recedes.

### Tables
- Below 480px the Guests column is hidden and the count ("2 guests", ink-muted) sits under the household name.
- Row links turn terracotta-deep when the row is hovered (`group/row` on the row, `group-hover/row:text-terracotta-deep` on the link).

### Household page and back link
- Back link: a text link with an arrow and the page's name ("Households"), above the title. The household page and both import pages use the same one.
- From 768px, two columns at 3:2: guests on the left, address and personal link on the right. One column below.
- The "Guests", "Address" and "Personal link" headings are Bodoni Moda 24px at all widths.

### Household address form
- Opens in place in the Address section, from a small secondary button: "Enter address", or "Replace address" when one is on file. The stored address stays above it.
- The same fields, checks and error notes as the guest's address form, in the narrow layout at every width: city on its own row, state and ZIP side by side. Autofill is off (`autocomplete="off"`), or the browser would offer the admin's own address.
- Pre-filled when replacing, and refilled with a newer stored address until the admin edits or saves.
- Saving an untouched form closes it and sends nothing, unless a lost answer or failed read leaves the stored address in doubt. Once edited or submitted, it's always sent.
- A small lilac "Save address" button and a "Cancel" text button.
- While the save is out, the button reads "Saving…" and is `aria-disabled` at 50% opacity. The fields are read-only (the state select ignores changes), `aria-disabled` and faded to 60%, so they keep focus. "Cancel", which can't have focus then, is disabled.
- Focus goes to the street address on opening, to the first invalid field on a rejected submit, and back to the opening button on "Cancel" or once saved. After another failure it stays put, and an error note (`role="alert"`) says "Couldn't save the address. Try again." or "That household is no longer on the list." The page is read again behind it (not after a 422), and the form keeps the edits.
- Leaving the page while the save is out is held: a note panel (`role="status"`) says "Saving the address. You'll leave this page when it's done.", with a "Leave without waiting" text button. It goes on once saved and stays if the save fails. Closing the tab brings up the browser's prompt.
- "Address saved" is announced (`role="status"`). The date under the address reads "Updated [date]".

### History panel
- On the household page, below both columns, under a "History" heading in Bodoni 24px. It lists what the audit log holds for the household, newest first.
- Filters: "What", "Action" and "Changed by" (`ui/select`), then "From" and "To" date fields, all 44px. One column, two from 480px, three from 768px. A "Clear filters" text button is always there, and no filter is ever disabled.
- "From" and "To" are whole days in the browser's time zone, which times are also shown in. From after To is an error note under the filters, linked from both fields. A date that isn't finished asks for nothing and shows no rows.
- White rows with hairline separators. First line: what and action (Jost 500), then who it's about. Second: who changed it and when, in ink-muted. Then a line for each field: an update reads old (ink-muted) → new (ink), and "changed to" for screen readers.
- Secrets show no values: "Personal link changed (not shown)".
- Until the reveal, a line with a lock icon says when gift claims appear, and "What" has no "Gift claim" option. It isn't a note panel, since the address form has the page's one.
- "Loading…", "No changes recorded yet.", "No changes match these filters." and the offline line are announced (`role="status"`).
- "Show older" is a small secondary button. It's `aria-disabled` at 50% opacity while the list is being read, so it keeps focus. When the last page removes it, focus goes to the first new row.
- A failure is an error note (`role="alert"`) and keeps the rows already shown: above the list, or under it for "Show older".

### Registry list
- White rows with hairline separators. Each has a 64px picture (whole, with the gift card's "No picture" placeholder), the name in Bodoni 20px, the note, the price, and "N of M claimed".
- 44px up and down buttons (ink arrows, no border) reorder; the up arrow on the first row and the down arrow on the last are disabled, at 30% opacity. "Mark covered" (only while some are left), "Edit" and "Remove" are text buttons. "Remove" is confirmed inline in the row, not in a dialog: "Remove [name]?", then a small lilac "Confirm" and a "Cancel" text button. When households have claimed some of it, the question adds "Its claims are kept, but you won't see who they're from here." "Mark covered" asks inline in the row, one question open on the page at a time: the quantity picker when more than one is left, or "Mark [name] as covered?" for the last one, then "Mark covered" and "Cancel". If the list changes so nothing is left, it says "This gift is already covered." with "Cancel" only.
- Each mark an admin made is its own line, "N marked by you" with a "Remove mark" text button. With two or more, the lines are numbered: "N marked by you (mark 1 of 2)".
- More claimed than wanted is an error note: "N more claimed than you asked for".
- Before the reveal, a note panel with a lock icon above the list: "Who claimed what appears on [date]. Until then, you only see how many are covered."
- After the reveal the banner goes, and each item lists its claimers under a hairline and a "From" eyebrow: name, quantity, date.

### Item form
- At most 720px wide. Fields are 44px tall; price and quantity sit side by side from 640px. Optional fields say "(optional)" in the label.
- Help text (ink-muted, 14px) and then any error note sit under their field, both linked with `aria-describedby`.
- A small lilac submit button and a "Cancel" text button.

---

## 6. Accessibility checklist

- Every text pairing comes from the contrast table above.
- Visible focus on everything interactive: `outline: 2px solid var(--color-lilac-deep); outline-offset: 2px`. On the fig footer, use `--color-lilac-light`.
- Touch targets at least 44 × 44px.
- Semantic HTML: one `<h1>` per page, `<nav aria-label="Main">` (`"Admin"` on admin pages), forms built from `<label>`, `<fieldset>` and `<legend>`.
- Icons are stroke icons in `currentColor`: inline SVG, or lucide (the project's icon library, `iconLibrary` in `components.json`, which draws stroke icons). Icon-only buttons have an `aria-label`. No emoji in the UI.
- Respect `prefers-reduced-motion`. Animation is subtle fades only, with two exceptions: the spinner on a pending button, and the photo collage's drift (D19). It has a visible pause toggle (WCAG 2.2.2), and under `prefers-reduced-motion` it stands still and the toggle isn't shown.

---

## 7. Tokens in code

Tokens are defined once, in `frontend/src/index.css`, using Tailwind v4 `@theme` with the names from section 1. That gives utilities such as `bg-lilac`, `text-ink`, `font-display`, `bg-apricot-wash` and `text-terracotta-deep`. Read that file for the exact values, which match the tables above.

- `--radius` is 0, so the `rounded-*` scale is square, and the shadow scale is reset, so `shadow-*` classes do nothing.
- shadcn's semantic variables are mapped onto the tokens (see "shadcn/ui variables" in section 1).
- `.signature-stripe` draws the five-segment stripe with hard color stops (five solid blocks, not a gradient).
- `animate-drift-up` and `animate-drift-down` (90s, linear, infinite) move the collage tracks. They're only for the photo collage.
- The default focus ring is set globally on `:focus-visible`.
- There is no `.dark` theme.

If you change a token's value, change the table in section 1 and the contrast table in the same PR.

---

## 8. Review checklist for PRs

Copy into the PR description for any UI change (it is also in the PR template):

- [ ] Colors come from tokens; no new hex values in components
- [ ] Only Bodoni Moda (headings, names, times) and Jost (everything else)
- [ ] Square corners, no shadows, no gradients (the stripe's hard stops excepted)
- [ ] Page background is light; the fig footer is the only dark band
- [ ] Sage and marigold used only for lines and decoration, never text
- [ ] Terracotta text on a wash uses terracotta-deep
- [ ] Every text/background pairing is in the contrast table
- [ ] Works at 360px wide with no horizontal scroll
- [ ] Visible focus states, 44px touch targets, labelled form fields
- [ ] Motion is subtle fades only; the photo collage keeps its pause toggle and stands still under reduced motion
- [ ] Placeholder copy only; no real guest data
