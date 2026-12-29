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
