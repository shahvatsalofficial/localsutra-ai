# LocalSutra AI brand assets

Canonical files live in **`brand/`** at the repo root. A mirror for the documentation site is under **`docs/brand/`** (same layout). Drive is the design master; the repo is what code and CI use.

## Light vs dark

| Surface | Horizontal lockup |
|--------|-------------------|
| Light backgrounds (Paper, white) | `brand/svg/logo-horizontal-light.svg` |
| Dark backgrounds (Deep, Mix header) | `brand/svg/logo-horizontal-dark.svg` |
| Mark only | `brand/svg/logo-mark.svg` |

GitHub social preview: `brand/png/github-social-preview-1280x640.png`.

Full geometry, file table, and themes: [`docs/brand/brand-spec.md`](brand/brand-spec.md). Tokens: `brand/brand-tokens.css`, `brand/brand-tokens.json`. Visual kit: open `brand/brand-kit.html` offline.

## README-style `<picture>` example

Use relative paths only (no CDN).

```html
<picture>
  <source srcset="brand/svg/logo-horizontal-dark.svg" media="(prefers-color-scheme: dark)" />
  <img src="brand/svg/logo-horizontal-light.svg" alt="LocalSutra AI" width="248" height="64" />
</picture>
```

## Air gap

The mark is an **L** and a **ring** that **never touch**. The gap between them is the air gap: data stays local.

## Colours

| Name | Hex |
|------|-----|
| Local Indigo | `#2B3A9E` |
| Thread Violet | `#4F55D6` |
| Sutra Sky | `#C4D2FF` |
| Glow | `#9DB0FF` |
| Ink | `#14161F` |
| Paper | `#F7F8FC` |
| Deep | `#0E1120` |
| Fog | `#EDEFF9` |

**Never** use Indigo text on Deep (fails contrast); use Glow on dark instead.

## Do not

- Recolour, redraw, stretch, or close the gap between the L and the ring.
- Put Indigo text on Deep backgrounds.
- Load **external fonts** in pages that ship these assets (wordmarks in SVG are outlined; use system or bundled fonts in UI).
- Embed `<script>` or remote `http://` / `https://` resources inside SVG (except the standard `xmlns` on the root `<svg>`).