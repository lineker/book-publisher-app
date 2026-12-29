// Image helpers: dimensions, DPI math, and normalization to a pdf-lib-embeddable buffer.
import sharp from 'sharp';

// Memory tuning for small hosts (e.g. Render's 512 MB free instance). libvips keeps a cache of
// recent operations/decoded images by default and spreads work over every CPU thread; both
// raise peak memory. Turn the cache off and let SHARP_CONCURRENCY cap the thread count
// (0 / unset = libvips default, so local runs stay fast).
sharp.cache(false);
sharp.concurrency(Number(process.env.SHARP_CONCURRENCY) || 0);

const MIN_DPI = 300;

/**
 * Read pixel dimensions and format from an image (file path or buffer).
 * @returns {Promise<{widthPx:number, heightPx:number, format:string, hasAlpha:boolean}>}
 */
export async function analyze(input) {
  const meta = await sharp(input).metadata();
  return {
    widthPx: meta.width ?? 0,
    heightPx: meta.height ?? 0,
    format: meta.format ?? 'unknown',
    hasAlpha: Boolean(meta.hasAlpha),
  };
}

/**
 * Effective print resolution: image pixels divided by the inches it will be printed at.
 * Uses the smaller of the two axes so a warning fires if either dimension is too coarse.
 */
export function effectiveDpi(widthPx, heightPx, printedWidthIn, printedHeightIn) {
  const dpiW = printedWidthIn > 0 ? widthPx / printedWidthIn : 0;
  const dpiH = printedHeightIn > 0 ? heightPx / printedHeightIn : 0;
  return Math.floor(Math.min(dpiW, dpiH));
}

export function isBelowMinDpi(dpi) {
  return dpi < MIN_DPI;
}

export { MIN_DPI };

/**
 * Fast path for the common case: plain 8-bit grayscale or sRGB artwork. Returns the flattened
 * (transparency onto white) raw pixel bytes so the PDF builder can compress them straight into
 * the PDF — no PNG encode/decode round trip, which is most of the CPU cost per page.
 * Returns null for anything else (16-bit, CMYK, Lab, ...), and the caller falls back to the
 * PNG path so those images are still handled exactly as before.
 * @returns {Promise<{data:Buffer, width:number, height:number, channels:1|3}|null>}
 */
export async function toRawPixels(input) {
  const meta = await sharp(input).metadata();
  if (meta.depth !== 'uchar' || (meta.space !== 'srgb' && meta.space !== 'b-w')) return null;
  const { data, info } = await sharp(input)
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 1 && info.channels !== 3) return null;
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/**
 * Normalize any supported image to a buffer pdf-lib can embed.
 * Flattens transparency onto white (coloring-book pages are white) and returns PNG bytes
 * along with the format tag pdf-lib needs.
 * @returns {Promise<{data:Buffer, kind:'png'}>}
 */
export async function toEmbeddable(input) {
  // `input` may be a file path or a Buffer; a path lets libvips read straight from disk
  // instead of us holding the whole source file in memory as well.
  // Flatten alpha onto white, strip metadata, emit PNG. PNG keeps crisp line art lossless.
  const data = await sharp(input)
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .png()
    .toBuffer();
  return { data, kind: 'png' };
}
