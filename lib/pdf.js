// Core PDF builder: turns an ordered list of images into a KDP-ready interior PDF.
import { PDFDocument, rgb } from 'pdf-lib';
import { toEmbeddable } from './images.js';

const PT_PER_IN = 72;
const WHITE = rgb(1, 1, 1);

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
    let data;
    try {
      ({ data } = await toEmbeddable(img.path ?? img.buffer));
    } catch (e) {
      const label = img.name ? `"${img.name}"` : `image ${images.indexOf(img) + 1}`;
      throw new Error(`Could not process ${label}: ${e.message}. Only JPEG and PNG are supported.`);
    }
    const embedded = await doc.embedPng(data);
    // pdf-lib normally defers embedding to save(), keeping every image's fully decoded pixels
    // in memory until then (~w*h*3 bytes each). Embedding now compresses this image into the
    // document and lets pdf-lib release the decoded pixels, so peak memory no longer grows
    // with page count.
    await embedded.embed();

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

    page.drawImage(embedded, { x, y, width: drawW, height: drawH });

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
