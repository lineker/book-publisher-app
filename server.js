// Local web server for the KDP coloring-book interior PDF generator.
import express from 'express';
import multer from 'multer';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

import { analyze, effectiveDpi, isBelowMinDpi, MIN_DPI } from './lib/images.js';
import { buildInteriorPdf } from './lib/pdf.js';
import { complianceWarnings, minGutterForPages } from './lib/kdp.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const OUTPUT_DIR = join(__dirname, 'output');

const app = express();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024, // 100MB per image
    files: 1000, // up to 1000 pages
    fieldSize: 10 * 1024 * 1024,
  },
});

// Wrap multer so busboy/multer errors (e.g. "Unexpected end of form" when a browser
// upload is interrupted, or a limit is exceeded mid-stream) are returned as clean JSON
// instead of surfacing as an unhandled request error. Returns the matched files or null.
function receiveImages(req, res) {
  return new Promise((resolve) => {
    upload.array('images')(req, res, (err) => {
      if (err) {
        const code = err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT' ? 413 : 400;
        const msg =
          err.message === 'Unexpected end of form'
            ? 'Upload was interrupted before it finished. This usually means the connection dropped or the total size was too large — try again, or generate in smaller batches.'
            : String(err.message || err);
        if (!res.headersSent) res.status(code).json({ error: msg });
        return resolve(null);
      }
      resolve(req.files || []);
    });
  });
}

app.use(express.static(join(__dirname, 'public')));

// Parse the trim + options JSON that the UI sends alongside the files.
function parseOptions(body) {
  const trim = {
    wIn: Number(body.trimW) || 8.5,
    hIn: Number(body.trimH) || 8.5,
  };
  return {
    trim,
    marginIn: body.marginIn != null ? Number(body.marginIn) : 0.25,
    gutterIn: body.gutterIn != null ? Number(body.gutterIn) : 0.375,
    blankBacks: body.blankBacks === 'true' || body.blankBacks === true,
  };
}

// Analyze uploaded images and report DPI at the chosen trim, so the UI can warn before generating.
app.post('/api/analyze', async (req, res) => {
  try {
    const files = await receiveImages(req, res);
    if (files === null) return; // error already sent
    const opts = parseOptions(req.body);
    const results = [];
    for (const f of files) {
      const meta = await analyze(f.buffer);
      // No-bleed: the image is printed inside the content box (trim minus margins/gutter).
      const printedW = opts.trim.wIn - 2 * opts.marginIn - opts.gutterIn;
      const printedH = opts.trim.hIn - 2 * opts.marginIn;
      const dpi = effectiveDpi(meta.widthPx, meta.heightPx, printedW, printedH);
      results.push({
        name: f.originalname,
        widthPx: meta.widthPx,
        heightPx: meta.heightPx,
        format: meta.format,
        dpiAtTrim: dpi,
        warnBelow300: isBelowMinDpi(dpi),
      });
    }
    res.json({ minDpi: MIN_DPI, images: results, ...bookCompliance(opts, files.length) });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: String(err.message || err) });
  }
});

// Book-level KDP compliance (page count + margin/gutter minimums) for the current options.
function bookCompliance(opts, imageCount) {
  const pages = opts.blankBacks ? imageCount * 2 : imageCount;
  return {
    pages,
    requiredGutter: minGutterForPages(pages),
    warnings: complianceWarnings({ pages, marginIn: opts.marginIn, gutterIn: opts.gutterIn }),
  };
}

// Generate the interior PDF. Images are embedded in the exact order they are received.
app.post('/api/generate', async (req, res) => {
  try {
    const files = await receiveImages(req, res);
    if (files === null) return; // error already sent
    const opts = parseOptions(req.body);
    if (files.length === 0) {
      return res.status(400).json({ error: 'No images uploaded.' });
    }
    const images = files.map((f) => ({ buffer: f.buffer }));
    const pdfBytes = await buildInteriorPdf(images, opts);

    await mkdir(OUTPUT_DIR, { recursive: true });
    const outPath = join(OUTPUT_DIR, 'coloring-book-interior.pdf');
    await writeFile(outPath, pdfBytes);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="coloring-book-interior.pdf"'
    );
    res.send(Buffer.from(pdfBytes));
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: String(err.message || err) });
  }
});

app.listen(PORT, () => {
  console.log(`\n  Coloring Book PDF Generator`);
  console.log(`  → http://localhost:${PORT}\n`);
});
