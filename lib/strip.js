// Info strip along the bottom of the back cover:
//   Published by / <publisher>  │  [instagram] Follow us / @handle  │  <age text>
// Content is left-aligned and stops short of KDP's barcode area at the lower right.
import sharp from 'sharp';
import opentype from 'opentype.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const FONT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'fonts');
// Glyph outlines are drawn straight from the bundled font files, so the output is identical on every
// host (no dependence on fontconfig / system fonts, which Render's Linux image lacks).
const fontCache = new Map();
function loadFont(file) {
  if (!fontCache.has(file)) {
    const b = readFileSync(join(FONT_DIR, file));
    fontCache.set(file, opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  }
  return fontCache.get(file);
}
const BOLD = 'Nunito-Bold.ttf';
const EXTRA_BOLD = 'Nunito-ExtraBold.ttf';

export const STRIP_HEIGHT_IN = 0.77; // includes the 0.125 in bottom bleed
export const STRIP_DEFAULT_BG = '#fef5e6';
export const STRIP_DEFAULT_FG = '#1b1f6b';

// Design units are pixels at 300 DPI; everything scales with `unit = dpi / 300` and a fit factor.
const BASE_DPI = 300;
const CONTENT_CENTER_Y = 64; // text block centre, measured from the strip top (clears the 0.25 in safe line)
const LABEL_PX = 35;
const MAIN_PX = 44;
const AGE_PX = 58;
const ICON_PX = 84;
const LINE_GAP_PX = -12; // line boxes include ascent + descent, so overlap them a little
const DIVIDER_W_PX = 4;
const DIVIDER_H_PX = 90;
const BLOCK_GAP_PX = 55; // either side of a divider
const ICON_GAP_PX = 14;

// One line of text as a transparent PNG sized to its advance width and ascent + descent.
async function textLine(text, { font: file, px, color }) {
  const font = loadFont(file);
  const scale = px / font.unitsPerEm;
  const ascent = font.ascender * scale;
  const width = Math.ceil(font.getAdvanceWidth(text, px)) + 2;
  const height = Math.ceil(ascent - font.descender * scale);
  const d = font.getPath(text, 1, ascent, px).toPathData({ flipY: false, decimalPlaces: 2 });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><path d="${d}" fill="${color}"/></svg>`;
  const { data, info } = await sharp(Buffer.from(svg)).png().toBuffer({ resolveWithObject: true });
  return { input: data, width: info.width, height: info.height };
}

function instagramIcon(size) {
  const s = size;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 100 100">
    <defs><linearGradient id="g" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="#feda75"/><stop offset=".25" stop-color="#fa7e1e"/>
      <stop offset=".5" stop-color="#d62976"/><stop offset=".75" stop-color="#962fbf"/>
      <stop offset="1" stop-color="#4f5bd5"/>
    </linearGradient></defs>
    <rect width="100" height="100" rx="24" fill="url(#g)"/>
    <rect x="20" y="20" width="60" height="60" rx="18" fill="none" stroke="#fff" stroke-width="7"/>
    <circle cx="50" cy="50" r="14" fill="none" stroke="#fff" stroke-width="7"/>
    <circle cx="69" cy="31" r="4.5" fill="#fff"/>
  </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// Stack text lines, centred horizontally on each other. Returns the block's size and pieces.
async function stack(lines, k, unit, color) {
  const rendered = [];
  for (const [text, font, px] of lines) {
    rendered.push(await textLine(text, { font, px: px * k * unit, color }));
  }
  const gap = LINE_GAP_PX * k * unit;
  const width = Math.max(...rendered.map((r) => r.width));
  const height = rendered.reduce((h, r) => h + r.height, 0) + gap * (rendered.length - 1);
  return { rendered, width, height, stackHeight: height, gap };
}

/**
 * Render the strip. Returns a PNG buffer of `width` × `height`, or null if there is nothing to draw.
 * @param {object} p
 * @param {number} p.width       strip width in px (back panel + left bleed)
 * @param {number} p.height      strip height in px
 * @param {number} p.left        x where content starts
 * @param {number} p.maxRight    x content must not pass (keeps KDP's barcode area clear)
 * @param {string} [p.publisher]
 * @param {string} [p.handle]    Instagram handle, with or without the leading @
 * @param {string} [p.age]       e.g. "Ages 4+"
 */
export async function buildStrip({
  width,
  height,
  left,
  maxRight,
  publisher = '',
  handle = '',
  age = '',
  bg = STRIP_DEFAULT_BG,
  fg = STRIP_DEFAULT_FG,
  dpi = BASE_DPI,
}) {
  publisher = publisher.trim();
  handle = handle.trim().replace(/^@*/, '');
  age = age.trim();
  if (!publisher && !handle && !age) return null;

  const unit = dpi / BASE_DPI;
  const handleText = handle ? `@${handle}` : '';

  // Lay everything out at scale k; shrink k if the row is wider than the space available.
  async function layout(k) {
    const blocks = [];
    if (publisher) {
      blocks.push({ ...(await stack([['Published by', BOLD, LABEL_PX], [publisher, EXTRA_BOLD, MAIN_PX]], k, unit, fg)) });
    }
    if (handle) {
      const text = await stack([['Follow us', EXTRA_BOLD, MAIN_PX], [handleText, EXTRA_BOLD, MAIN_PX]], k, unit, fg);
      const iconSize = Math.round(ICON_PX * k * unit);
      const iconGap = ICON_GAP_PX * k * unit;
      blocks.push({
        ...text,
        icon: { input: await instagramIcon(iconSize), size: iconSize },
        iconGap,
        width: iconSize + iconGap + text.width,
        height: Math.max(iconSize, text.height),
      });
    }
    if (age) {
      blocks.push({ ...(await stack([[age, EXTRA_BOLD, AGE_PX]], k, unit, fg)) });
    }
    const gap = BLOCK_GAP_PX * k * unit;
    const dividerW = Math.max(1, Math.round(DIVIDER_W_PX * k * unit));
    const total = blocks.reduce((w, b) => w + b.width, 0) + (blocks.length - 1) * (2 * gap + dividerW);
    return { blocks, gap, dividerW, total };
  }

  const avail = Math.max(1, maxRight - left);
  let k = 1;
  let l = await layout(k);
  if (l.total > avail) {
    k = Math.max(0.35, avail / l.total);
    l = await layout(k);
  }

  const composites = [];
  const centerY = CONTENT_CENTER_Y * unit;
  let x = left;
  l.blocks.forEach((b, i) => {
    if (i > 0) {
      const h = Math.round(DIVIDER_H_PX * k * unit);
      x += l.gap;
      composites.push({
        input: { create: { width: l.dividerW, height: h, channels: 3, background: fg } },
        left: Math.round(x),
        top: Math.round(centerY - h / 2),
      });
      x += l.dividerW + l.gap;
    }
    let textX = x;
    if (b.icon) {
      composites.push({ input: b.icon.input, left: Math.round(x), top: Math.round(centerY - b.icon.size / 2) });
      textX = x + b.icon.size + b.iconGap;
    }
    const textW = b.icon ? b.width - b.icon.size - b.iconGap : b.width;
    let y = centerY - b.stackHeight / 2;
    for (const r of b.rendered) {
      composites.push({ input: r.input, left: Math.round(textX + (textW - r.width) / 2), top: Math.round(y) });
      y += r.height + b.gap;
    }
    x += b.width;
  });

  return sharp({ create: { width, height, channels: 3, background: bg } })
    .composite(composites)
    .png()
    .toBuffer();
}
