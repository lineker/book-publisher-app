// Core PDF builder: turns an ordered list of images into a KDP-ready interior PDF.
import {
  PDFDocument,
  rgb,
  pushGraphicsState,
  popGraphicsState,
  concatTransformationMatrix,
  drawObject,
} from 'pdf-lib';
import { deflate } from 'node:zlib';
import { promisify } from 'node:util';
import { toEmbeddable, toRawPixels } from './images.js';

const deflateAsync = promisify(deflate);

const PT_PER_IN = 72;
const WHITE = rgb(1, 1, 1);

/**
 * Add one image to the document and return { width, height, place(page, x, y, w, h) }.
 *
 * Fast path: sharp gives us raw pixels and Node's native zlib compresses them off the main
 * thread. pdf-lib's own embedPng would instead decode a PNG we just encoded and re-compress it
 * with a pure-JS deflate — about 2.5x the CPU, all of it blocking the event loop (which on a
 * small host makes health checks time out). The embedded pixel data is identical either way.
 * Anything the fast path doesn't cover falls back to embedPng.
 */
async function embedImage(doc, source) {
  const raw = await toRawPixels(source);
  if (raw) {
    const { context } = doc;
    const compressed = await deflateAsync(raw.data);
    const ref = context.register(
      context.stream(compressed, {
        Type: 'XObject',
        Subtype: 'Image',
        Width: raw.width,
        Height: raw.height,
        BitsPerComponent: 8,
        ColorSpace: raw.channels === 1 ? 'DeviceGray' : 'DeviceRGB',
        Filter: 'FlateDecode',
      }),
    );
    return {
      width: raw.width,
      height: raw.height,
      place(page, x, y, w, h) {
        const name = page.node.newXObject('Image', ref);
        page.pushOperators(
          pushGraphicsState(),
          concatTransformationMatrix(w, 0, 0, h, x, y),
          drawObject(name),
          popGraphicsState(),
        );
      },
    };
  }

  const { data } = await toEmbeddable(source);
  const image = await doc.embedPng(data);
  // pdf-lib normally defers embedding to save(), keeping every image's fully decoded pixels in
  // memory until then (~w*h*3 bytes each). Embedding now lets it release them per image.
  await image.embed();
  return {
    width: image.width,
    height: image.height,
    place: (page, x, y, w, h) => page.drawImage(image, { x, y, width: w, height: h }),
  };
}

/**
 * Build a print-ready interior PDF for a no-bleed coloring book.
 *
 * @param {Array<{buffer:Buffer}>} images  images in the desired page order
 * @param {object} options
 * @param {{wIn:number,hIn:number}} options.trim  trim size in inches (== PDF page size, no bleed)
 * @param {number} options.marginIn   outer/top/bottom safe margin in inches
 * @param {number} options.gutterIn   extra spine-side margin in inches
 * @param {boolean} options.blankBacks insert a blank page after each image (prevents
 *   marker bleed-through onto the next illustration)
 * @returns {Promise<Uint8Array>}
 */
export async function buildInteriorPdf(images, options) {
  const { trim, marginIn, gutterIn, blankBacks } = options;
  const pageW = trim.wIn * PT_PER_IN;
  const pageH = trim.hIn * PT_PER_IN;
  const margin = marginIn * PT_PER_IN;
  const gutter = gutterIn * PT_PER_IN;

  const doc = await PDFDocument.create();

  const addWhitePage = () => {
    const page = doc.addPage([pageW, pageH]);
    page.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: WHITE });
    return page;
  };

  for (const img of images) {
    const pageIndex = doc.getPageCount(); // 0-based index this image will occupy
    const page = addWhitePage();

    // Hand sharp the file path (or buffer) — it reads from disk on demand, so only one image
    // is decoded at a time and we don't also keep the raw source bytes in memory.
    let embedded;
    try {
      embedded = await embedImage(doc, img.path ?? img.buffer);
    } catch (e) {
      const label = img.name ? `"${img.name}"` : `image ${images.indexOf(img) + 1}`;
      throw new Error(`Could not process ${label}: ${e.message}. Only JPEG and PNG are supported.`);
    }

    // Gutter goes on the binding (spine) edge. KDP page 1 is a recto (right-hand page), so
    // 0-based even indices are rectos with the spine on the LEFT; odd indices are versos with
    // the spine on the RIGHT. We intentionally keep this margin ASYMMETRIC (larger on the spine
    // side) rather than centering on the flat page: once the book is bound, the binding absorbs
    // part of the spine-side margin, so the asymmetric layout is what reads as centered in the
    // physical book. It looks offset in a flat PDF previewer — that is expected and correct.
    const isRecto = pageIndex % 2 === 0;
    const leftMargin = isRecto ? margin + gutter : margin;
    const rightMargin = isRecto ? margin : margin + gutter;

    const boxW = pageW - leftMargin - rightMargin;
    const boxH = pageH - 2 * margin;

    // Contain: scale to fit inside the content box without distorting aspect ratio.
    const scale = Math.min(boxW / embedded.width, boxH / embedded.height);
    const drawW = embedded.width * scale;
    const drawH = embedded.height * scale;
    const x = leftMargin + (boxW - drawW) / 2;
    const y = margin + (boxH - drawH) / 2;

    embedded.place(page, x, y, drawW, drawH);

    // Blank back: a blank page after each image keeps markers from bleeding onto the next
    // illustration, and in a spread it faces the image so your hand rests on blank paper while
    // coloring.
    if (blankBacks) {
      addWhitePage();
    }
  }

  return doc.save();
}

export { PT_PER_IN };
