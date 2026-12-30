// Full-wrap paperback cover: [bleed | back panel | spine | front panel | bleed] as one image.
// Layout follows KDP's cover template: 0.125" bleed on every outside edge, no bleed at the spine.
import sharp from 'sharp';
import { buildStrip, STRIP_HEIGHT_IN } from './strip.js';

export const COVER_DPI = 300;
export const COVER_BLEED_IN = 0.125;
const STRIP_INSET_IN = 0.5; // strip content starts this far inside the back trim edge
// KDP's barcode (2 × 1.2 in) sits at the lower right of the back cover, its left edge 2.25 in from the spine fold
// and its bottom 0.25 in above the trim, i.e. beside the strip text. Keep ~0.35 in of clearance.
const BARCODE_KEEPOUT_IN = 2.6;

// KDP spine width per page, by ink + paper type (inches/page). Spine = page count × rate.
// Cover width = bleed + back width + spine + front width + bleed; height = bleed + trim height + bleed.
// Source: https://kdp.amazon.com/en_US/help/topic/G201953020 (cover calculator).
export const SPINE_IN_PER_PAGE = {
  white: 0.002252, // black & white ink, white paper (0.0572 mm)
  cream: 0.0025, // black & white ink, cream paper (0.0635 mm)
  'premium-color': 0.002347, // premium color (0.0596 mm)
  'standard-color': 0.002252, // standard color (0.0572 mm)
};

/** Spine width (in) KDP expects for a page count and paper type. */
export function spineWidthForPages(pages, paper = 'white') {
  return pages * (SPINE_IN_PER_PAGE[paper] ?? SPINE_IN_PER_PAGE.white);
}

/**
 * Compute the cover geometry in inches and pixels. Panel edges are rounded to the nearest
 * pixel so back and front panels come out the same size; the total width is rounded up so
 * no fractional inch of the right bleed is lost (8.5" square + 0.18016" spine → 5230 × 2625).
 */
export function coverLayout({ trimW = 8.5, trimH = 8.5, spineIn, bleedIn = COVER_BLEED_IN, dpi = COVER_DPI }) {
  const px = (inches) => Math.round(inches * dpi);
  const widthIn = 2 * bleedIn + 2 * trimW + spineIn;
  const heightIn = 2 * bleedIn + trimH;
  const widthPx = Math.ceil(widthIn * dpi - 1e-6);
  const heightPx = Math.ceil(heightIn * dpi - 1e-6);

  const spineStart = px(bleedIn + trimW);
  const spineEnd = px(bleedIn + trimW + spineIn);

  return {
    dpi,
    inches: {
      width: widthIn,
      height: heightIn,
      backPanel: [bleedIn, bleedIn + trimW],
      spine: [bleedIn + trimW, bleedIn + trimW + spineIn],
      frontPanel: [bleedIn + trimW + spineIn, bleedIn + 2 * trimW + spineIn],
    },
    widthPx,
    heightPx,
    // Pixel regions each image fills, including its outer bleed (top, bottom and outside edge).
    back: { left: 0, width: spineStart },
    spine: { left: spineStart, width: spineEnd - spineStart },
    front: { left: spineEnd, width: widthPx - spineEnd },
  };
}

// Scale-and-crop an image to fill a region exactly (centered), flattening transparency.
function fill(buffer, width, height) {
  return sharp(buffer)
    .rotate() // honour EXIF orientation from phone/camera exports
    .flatten({ background: '#ffffff' })
    .resize(width, height, { fit: 'cover', position: 'centre' })
    .png()
    .toBuffer();
}

/**
 * Build the full-wrap cover PNG.
 * @param {object} p
 * @param {Buffer} p.front   front-cover art
 * @param {Buffer} p.back    back-cover art
 * @param {number} p.spineIn spine width in inches
 * @param {string} [p.spineColor] CSS hex color for the spine, e.g. '#ffffff'
 * @param {object} [p.strip] bottom info strip on the back cover: { publisher, handle, age, bg, fg }; omitted if all text is empty
 * @returns {Promise<{png: Buffer, layout: object}>}
 */
export async function buildCover({ front, back, spineIn, spineColor = '#ffffff', trimW = 8.5, trimH = 8.5, strip }) {
  const layout = coverLayout({ trimW, trimH, spineIn });
  const { widthPx, heightPx } = layout;

  const [backPng, frontPng] = await Promise.all([
    fill(back, layout.back.width, heightPx),
    fill(front, layout.front.width, heightPx),
  ]);

  const composites = [
    { input: backPng, left: layout.back.left, top: 0 },
    { input: frontPng, left: layout.front.left, top: 0 },
  ];

  // Info strip sits on top of the back art, from the left edge to the spine fold, bleeding off the bottom.
  if (strip) {
    const stripH = Math.round(STRIP_HEIGHT_IN * layout.dpi);
    const trimRightPx = layout.back.width; // spine fold = right edge of the back trim
    const stripPng = await buildStrip({
      ...strip,
      width: layout.back.width,
      height: stripH,
      left: Math.round((COVER_BLEED_IN + STRIP_INSET_IN) * layout.dpi),
      maxRight: trimRightPx - Math.round(BARCODE_KEEPOUT_IN * layout.dpi),
      dpi: layout.dpi,
    });
    if (stripPng) composites.push({ input: stripPng, left: 0, top: heightPx - stripH });
  }

  const png = await sharp({
    create: { width: widthPx, height: heightPx, channels: 3, background: spineColor },
  })
    .composite(composites)
    .removeAlpha() // print files should be opaque RGB
    .png()
    .withMetadata({ density: layout.dpi })
    .toBuffer();

  return { png, layout };
}
