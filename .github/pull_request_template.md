## What & why

<!-- One or two sentences. What does this change, and why? -->

Closes #

## How it was tested

<!-- Tests added (written first for logic), commands run, manual checks. -->

## Checklist

- [ ] Branch is named `<type>/<issue#>-<slug>` and commits follow Conventional Commits
- [ ] Logic changes have tests written first; all tests pass locally
- [ ] Lint, format, and typecheck are clean
- [ ] **No PII or secrets** added (code, tests, fixtures, docs, screenshots); new settings added to `.env.example` with placeholders
- [ ] Code review run (`/code-review`) and findings addressed
- [ ] Screenshots attached for UI changes (fake data only)

### UI changes only (see `docs/design/STYLE_GUIDE.md`)

- [ ] Colors come from tokens; no new hex values in components
- [ ] Only Bodoni Moda (headings, names, times) and Jost (everything else)
- [ ] Square corners, no shadows, no gradients (the stripe's hard stops excepted)
- [ ] Page background is light; the fig footer is the only dark band
- [ ] Sage and marigold used only for lines and decoration, never text
- [ ] Terracotta text on the apricot wash uses terracotta-deep
- [ ] Every text/background pairing is in the contrast table
- [ ] Works at 360px wide with no horizontal scroll
- [ ] Visible focus states, 44px touch targets, labelled form fields
- [ ] Motion is subtle fades only; the photo collage keeps its pause toggle and stands still under reduced motion
