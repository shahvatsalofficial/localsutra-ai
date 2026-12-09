# LocalSutra AI - logo and brand specification (v1.0)

**Repo / product:** shahvatsalofficial/localsutra-ai (LocalSutra AI). Files: Google Drive, Work / Open-Source / LocalSutra AI (svg, png, jpeg, ico, brand-kit.html, tokens). Same family as VigilSutra, RachnaSutra, PramanaSutra and ArchSutra: a rounded square with a stitched seam and a thread idea.

## Concept
LocalSutra = software that stays **local**. The mark is a rounded screen frame with a **stitched (dashed) seam** like a sewn label. Inside: a bold white **L** drawn as one line, and beside it a **ring with a dot** (a node, a machine, an "o" - together they read "Lo"). The ring is **deliberately not joined** to the L: the small gap is the **air gap**. Nothing leaves, nothing connects. It reads at 16 px, looks friendly and precise, and avoids cloud, lock, shield, magnifier and robot clichés.

## Geometry (64 x 64 grid, pixel-aligned)
- Frame: 64 x 64, corner radius 15, gradient 135 degrees from Indigo #2B3A9E to Violet #4F55D6.
- Seam: inset 4.5, 55 x 55, radius 11, 1.2 stroke, dash 2.6 / 3.4, Sky at 50% opacity (round caps).
- L: path M20 15 V46 H31.5, stroke 5, round caps and joins, white.
- Ring: centre (46.5, 40), radius 7, stroke 3.2, Sky. Dot: radius 2.4, Sky. Gap between L foot cap and ring: about 3.4 units. Ring bottom and L foot share one baseline.
- Small-size version (favicon, below 24 px): stroke 6 and 4, no seam, no dot, same positions.
- Glyph-only version (no frame) for use inside your own shapes: viewBox 10 10 48 42.

## Files (all SVG sources have text converted to outlines; no font needed)
| File | Use |
|---|---|
| svg/logo-mark.svg | Full-colour mark (gradient Indigo to Violet, white L, Sky ring) |
| svg/logo-mark-on-dark.svg | Inverted mark for dark backgrounds (Sky to Glow square, Deep L, Indigo ring) |
| svg/logo-mark-mono.svg | One colour via currentColor (print, stamps) |
| svg/logo-mark-white.svg | White knock-out mark for Indigo or photo backgrounds |
| svg/logo-glyph-indigo / -white / -black / -on-dark.svg | Glyph only, transparent, no frame |
| svg/logo-horizontal-light / -dark / -white.svg | Mark + wordmark lockups |
| svg/favicon.svg, favicon.ico (16/32/48), png/apple-touch-icon-180.png | Small sizes |
| svg/icon-maskable.svg, png/icon-192.png, png/icon-512-maskable.png | PWA and Android (content inside the 80 percent safe zone) |
| svg/social-card.svg, png/ and jpeg/ 1200x630, github-social-preview 1280x640 | Open Graph, Twitter, GitHub |
| png/ | Transparent PNG: marks 256, 512, 1024; glyphs 1024 (indigo, white, black, on-dark); lockups 600 and 1200 (light, dark, white) |
| jpeg/ | No transparency: mark on Paper, white, Deep, Indigo (1024); lockups on matching backgrounds (1200) |
| brand-tokens.css / .json | Colours and theme tokens for Pages and reports |
| brand-kit.html | Visual brand kit (open in any browser, works offline) |

## Colours (same tokens as the report themes)
| Name | Hex | Use | Contrast |
|---|---|---|---|
| Local Indigo | #2B3A9E | Primary; links and buttons on light | 8.99:1 on Paper; white on Indigo 9.54:1 |
| Thread Violet | #4F55D6 | Gradient end; large graphics | white on Violet 5.83:1 |
| Sutra Sky | #C4D2FF | Ring and thread accent; light mark on dark | 12.51:1 on Deep |
| Glow | #9DB0FF | Accent text on dark | 9.01:1 on Deep |
| Ink | #14161F | Text on light | 17.00:1 on Paper |
| Paper | #F7F8FC | Light background | |
| Deep | #0E1120 | Dark background, Mix hero, code panels | |
| Fog | #EDEFF9 | Text on dark | 16.36:1 on Deep |
Never use Indigo text on Deep (1.97:1); use Glow. Severity colours (critical, high, medium, low, info) are separate and never used for the logo.

## Wordmark
"Local" Inter Bold 700 in Ink (light) or Fog (dark); "Sutra" Inter Regular 400 in Indigo (light) or Glow (dark); tracking -0.6 at 34 px; all white for the white lockup. One word, capital L and S. In text write "LocalSutra AI", never "Localsutra" or "LOCALSUTRA".

## Themes: Auto, Light, Dark, Mix
Auto follows the device. Light = Paper background, Ink text, Indigo accents. Dark = Deep background, Fog text, Glow accents. **Mix** = dark header, summary and code panels (Deep) over a light Paper reading area. Use the light logo on Light and Mix content, the dark logo on Dark and on the Mix header. The choice is remembered on the device. Tokens: brand-tokens.css.

## Usage rules
- Clear space: one quarter of the mark height on every side. Minimum: mark 16 px (favicon version below 24 px), horizontal logo 96 px wide.
- Allowed backgrounds: Paper, white, Ink, Deep, Indigo (white version). Not on busy photos or on red or orange.
- Do not rotate, stretch, outline, add shadows, recolour, close the gap between L and ring, remove the seam (except favicon), or put text inside the frame.
- Alt text: "LocalSutra AI"; empty alt when the name is written next to it.

## Apply it (acceptance)
1. README header: `<picture>` with light and dark horizontal logos.
2. GitHub Pages: inline SVG header logo that follows the theme, favicon set, Open Graph card, /brand page with downloads, colours and rules, theme switch (Auto, Light, Dark, Mix), mobile-first.
3. HTML reports: logo in the top bar, favicon as data URI, four themes, one-colour logo in print.
4. CLI: plain-text banner on --version (honours NO_COLOR).
5. npm page, GitHub social preview, VS Code extension icon, GitHub Action branding.
6. shahvatsal.com/open-source/localsutra-ai uses the same files.
7. Checks: crisp at 16, 32, 64, 256 px; right on light, dark and mix; colour-blind simulation; SVG valid, no external references, no scripts.
Licence: project licence. Forks should use their own name and logo.
