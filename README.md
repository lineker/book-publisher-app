# Coloring Book → KDP Interior PDF Generator

A small local web app that turns your coloring-book images into a **print-ready interior PDF**
for Amazon KDP paperbacks.

It handles the parts that are easy to get wrong:

- Sets the **PDF page size to your exact trim size** (KDP requirement for no-bleed interiors).
- Puts **one image per page**, centered inside a safe white margin (no bleed).
- Adds a **blank back page** after each image (optional) so markers don't bleed through.
- Adds a larger **gutter/spine margin** on the binding edge, alternating by page.
- **Warns when an image is below 300 DPI** at your chosen trim size (KDP's minimum).

## Requirements

- Node.js 18+ (tested on Node 22)

## Install & run

```bash
npm install
npm start
```

Then open <http://localhost:3000>.

## How to use

1. **Add images** — drag & drop JPEG/PNG files, or browse. Each image becomes one page.
2. **Reorder** — drag the thumbnails into the order you want the pages to appear.
3. **Settings:**
   - **Trim size** — defaults to **8.5 × 8.5 in (square)**. Must match the trim you pick in KDP.
   - **Outer margin** — white space on the top/bottom/outer edges (default 0.25 in).
   - **Gutter** — extra margin on the spine side so art isn't lost in the binding (default 0.375 in).
   - **Blank backs** — on by default; recommended for coloring books.
4. Watch the **DPI badge** on each thumbnail. Green = 300 DPI or better. Red = too low; use a
   higher-resolution image or a smaller trim size.
5. Click **Generate interior PDF**. It downloads `coloring-book-interior.pdf` (when run locally, a copy
   is also saved to the app's `output/` folder).

## Cover page

Open <http://localhost:3000/cover.html> (or click the **Cover** tab).

1. Drop a **back** image and a **front** image. Each is scaled to fill its panel plus bleed, then centre-cropped.
2. Set the **spine width** in inches, or enter a **page count + paper type** to calculate it
   (page count × rate: B&W white 0.002252 in/page, B&W cream 0.0025, premium color 0.002347,
   standard color 0.002252).
3. Optionally fill in the **back-cover strip**: publisher, Instagram handle and age range, plus strip and text
   colors. It is drawn over the bottom of your back image (about 0.77 in tall, from the left edge to the spine fold),
   with the text left-aligned so the lower-right corner stays clear for KDP's barcode. Empty fields are left out, and
   long text shrinks to fit. Text is drawn from the bundled Nunito font (`assets/fonts`, SIL OFL), so it looks the same locally and on Render.
4. Pick a **spine color** and click **Generate cover image**. It downloads `coloring-book-cover.png`
   (300 DPI, RGB); locally a copy is also saved to `output/`.

Layout, measured from the left edge (8.5 × 8.5 in trim, 0.18016 in spine → **5230 × 2625 px**):

| Region      | Inches               |
|-------------|----------------------|
| Left bleed  | 0 – 0.125            |
| Back panel  | 0.125 – 8.625        |
| Spine       | 8.625 – 8.80516      |
| Front panel | 8.80516 – 17.30516   |
| Right bleed | 17.30516 – 17.43016  |

Total width is `2 × 0.125 + 2 × trim width + spine`, so it changes with the spine width. The height is the trim height plus 0.25 in.

## Uploading to KDP

1. In KDP, create a new **Paperback**.
2. Under **Print Options**, choose the **same trim size** you used here (e.g. 8.5 × 8.5 in),
   **no bleed**, white paper.
3. Upload this `coloring-book-interior.pdf` as your **manuscript / interior**.
4. Make your **cover** on the app's **Cover** page (see below).
5. Always open the **KDP Print Previewer** and review every page before publishing.

Reference: [KDP Paperback Submission Guidelines](https://kdp.amazon.com/en_US/help/topic/G201857950/).

## KDP spec rules the app checks

These come from KDP's [Trim Size, Bleed, and Margins](https://kdp.amazon.com/en_US/help/topic/GVBQ3CMEQW3W2VL6)
page and are enforced as warnings before you generate (see `lib/kdp.js`):

- **Page size** = trim size exactly (no-bleed interiors).
- **Outside margin** (top/bottom/outer): at least **0.25 in**.
- **Inside/gutter margin** grows with page count:

  | Page count | Min gutter |
  |------------|-----------|
  | 24–150     | 0.375 in  |
  | 151–300    | 0.5 in    |
  | 301–500    | 0.625 in  |
  | 501–700    | 0.75 in   |
  | 701–828    | 0.875 in  |

- **Page count**: minimum **24**, maximum **828** (8.5 × 8.5 allows up to 590).
- **Image resolution**: at least **300 DPI** at the printed size.

The margin is intentionally **asymmetric** (larger on the spine side). It looks offset in a flat
PDF previewer, but the binding absorbs the extra spine margin, so the art reads as centered in the
physical book.

## What this app does *not* do

- Covers (use KDP Cover Creator).
- Full-bleed / edge-to-edge art (this build is no-bleed only).
- ISBN, pricing, categories, and other metadata (set those in the KDP dashboard).

## Project layout

```
server.js        Express server + /api/analyze + /api/generate
lib/pdf.js       buildInteriorPdf() — the PDF assembly
lib/images.js    sharp helpers: dimensions, DPI math, normalize to embeddable PNG
public/          browser UI (index.html, app.js, style.css)
output/          local copies of generated files (disable with SAVE_OUTPUT=false)
render.yaml      Render Blueprint (free web service)
```

## Deploy to Render (free tier)

1. Push this repo to GitHub.
2. In Render: **New → Blueprint**, pick the repo. `render.yaml` defines a free Node web service.
3. When prompted, set **`APP_PASSWORD`**. The whole site then asks for a password (HTTP Basic; any
   username). Leave it unset only for local use.
4. Open the `onrender.com` URL and log in.

Free-tier limits to know about: 512 MB RAM / 0.1 CPU, so keep books small (the Blueprint caps uploads
at 60 images of 30 MB each); the service sleeps after 15 idle minutes and takes about a minute to wake;
the disk is ephemeral, so nothing is kept between runs — download your files right away.

Optional environment variables: `APP_PASSWORD`, `MAX_FILES` (default 1000), `MAX_FILE_MB`
(default 100), `MAX_CONCURRENT_BUILDS` (default 1), `SAVE_OUTPUT` (default true).
