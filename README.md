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
5. Click **Generate interior PDF**. It downloads `coloring-book-interior.pdf` and also saves a copy
   to the app's `output/` folder.

## Uploading to KDP

1. In KDP, create a new **Paperback**.
2. Under **Print Options**, choose the **same trim size** you used here (e.g. 8.5 × 8.5 in),
   **no bleed**, white paper.
3. Upload this `coloring-book-interior.pdf` as your **manuscript / interior**.
4. Design your **cover** separately with KDP's Cover Creator (this app does not make covers).
5. Always open the **KDP Print Previewer** and review every page before publishing.

Reference: [KDP Paperback Submission Guidelines](https://kdp.amazon.com/en_US/help/topic/G201857950/).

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
output/          generated PDFs
```
