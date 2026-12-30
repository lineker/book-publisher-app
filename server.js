// Local web server for the KDP coloring-book interior PDF generator.
process.on('uncaughtException', (err) => console.error('Uncaught exception:', err));
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));

import express from 'express';
import multer from 'multer';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createHash, timingSafeEqual } from 'node:crypto';

import { analyze, effectiveDpi, isBelowMinDpi, MIN_DPI } from './lib/images.js';
import { buildInteriorPdf } from './lib/pdf.js';
import { complianceWarnings, minGutterForPages } from './lib/kdp.js';
import { STRIP_DEFAULT_BG, STRIP_DEFAULT_FG } from './lib/strip.js';
import { buildCover, coverLayout, spineWidthForPages, SPINE_IN_PER_PAGE } from './lib/cover.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const OUTPUT_DIR = join(__dirname, 'output');

// Deployment settings. Defaults keep local use unchanged; render.yaml tightens them for the
// 512 MB free instance.
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const MAX_FILE_MB = Number(process.env.MAX_FILE_MB) || 100; // per uploaded image
const MAX_FILES = Number(process.env.MAX_FILES) || 1000; // images per request
const MAX_CONCURRENT_BUILDS = Number(process.env.MAX_CONCURRENT_BUILDS) || 1;
// Keep a copy of each generated file in ./output (handy locally; pointless on an ephemeral host).
const SAVE_OUTPUT = !['0', 'false', 'no'].includes(String(process.env.SAVE_OUTPUT ?? 'true').toLowerCase());

const app = express();
const UPLOAD_TMP = join(tmpdir(), 'kdp-uploads');
await mkdir(UPLOAD_TMP, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_TMP,
    filename: (_req, _file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}`),
  }),
  limits: {
    fileSize: MAX_FILE_MB * 1024 * 1024,
    files: MAX_FILES,
    fieldSize: 10 * 1024 * 1024,
  },
});

// PDF/cover generation holds the whole result in memory, so only allow a few at once.
let activeBuilds = 0;
function tryAcquireBuild() {
  if (activeBuilds >= MAX_CONCURRENT_BUILDS) return false;
  activeBuilds++;
  return true;
}
const BUSY_MESSAGE = 'The server is busy generating another file. Please try again in a minute.';

async function saveOutput(name, data) {
  if (!SAVE_OUTPUT) return;
  await mkdir(OUTPUT_DIR, { recursive: true });
  await writeFile(join(OUTPUT_DIR, name), data);
}

// Render's health check hits this; keep it ahead of the password gate.
app.get('/healthz', (_req, res) => res.type('text').send('ok'));

// Optional shared-password gate (HTTP Basic, any username). Disabled when APP_PASSWORD is unset.
const sha256 = (s) => createHash('sha256').update(s).digest();
if (APP_PASSWORD) {
  const expected = sha256(APP_PASSWORD);
  app.use((req, res, next) => {
    const header = req.headers.authorization || '';
    if (header.startsWith('Basic ')) {
      const decoded = Buffer.from(header.slice(6), 'base64').toString();
      const password = decoded.slice(decoded.indexOf(':') + 1);
      if (timingSafeEqual(sha256(password), expected)) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="Book Publisher", charset="UTF-8"');
    res.status(401).send('Authentication required.');
  });
}

// Wrap multer so busboy/multer errors (e.g. "Unexpected end of form" when a browser
// upload is interrupted, or a limit is exceeded mid-stream) are returned as clean JSON
// instead of surfacing as an unhandled request error. Returns the matched files or null.
function receiveImages(req, res, middleware = upload.array('images')) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      if (err) {
        const code = err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT' ? 413 : 400;
        const msg =
          err.message === 'Unexpected end of form'
            ? 'Upload was interrupted before it finished. This usually means the connection dropped or the total size was too large — try again, or generate in smaller batches.'
            : String(err.message || err);
        if (!res.headersSent) res.status(code).json({ error: msg });
        return resolve(null);
      }
      // upload.fields() yields { field: [file] }; normalize to a flat array for cleanup.
      const files = req.files || [];
      resolve(Array.isArray(files) ? files : Object.values(files).flat());
    };
    req.on('error', finish);
    middleware(req, res, finish);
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

async function cleanupFiles(files) {
  await Promise.all((files || []).map((f) => rm(f.path, { force: true })));
}

// Analyze uploaded images and report DPI at the chosen trim, so the UI can warn before generating.
app.post('/api/analyze', async (req, res) => {
  const files = await receiveImages(req, res);
  if (files === null) return;
  try {
    const opts = parseOptions(req.body);
    const results = [];
    for (const f of files) {
      const meta = await analyze(f.path);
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
  } finally {
    await cleanupFiles(files);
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
  const files = await receiveImages(req, res);
  if (files === null) return;
  let acquired = false;
  try {
    const opts = parseOptions(req.body);
    if (files.length === 0) {
      return res.status(400).json({ error: 'No images uploaded.' });
    }
    if (!(acquired = tryAcquireBuild())) return res.status(503).json({ error: BUSY_MESSAGE });
    // Pass file paths; pdf builder reads each from disk one at a time to stay within memory.
    const images = files.map((f) => ({ path: f.path, name: f.originalname }));
    const pdfBytes = await buildInteriorPdf(images, opts);

    await saveOutput('coloring-book-interior.pdf', pdfBytes);

    // Serve inline. The browser client saves it via a download anchor with the right
    // filename; sending Content-Disposition: attachment here makes Chrome's download
    // manager hijack the fetch() response stream, which rejects the client's res.blob()
    // read as "Failed to fetch".
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', pdfBytes.length);
    res.end(pdfBytes); // pdfBytes is already a Uint8Array; avoid a second full copy in memory
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: String(err.message || err) });
  } finally {
    if (acquired) activeBuilds--;
    await cleanupFiles(files);
  }
});

// Full-wrap cover: front + back art and a configurable spine, rendered as one 300 DPI PNG.
const coverUpload = upload.fields([
  { name: 'front', maxCount: 1 },
  { name: 'back', maxCount: 1 },
]);

app.get('/api/cover/layout', (req, res) => {
  const spine = resolveSpine(req.query);
  if (spine.error) return res.status(400).json({ error: spine.error });
  res.json({ ...coverLayout({ ...coverTrim(req.query), spineIn: spine.spineIn }), ...spine });
});

app.post('/api/cover', async (req, res) => {
  const files = await receiveImages(req, res, coverUpload);
  if (files === null) return;
  let acquired = false;
  try {
    const front = req.files?.front?.[0];
    const back = req.files?.back?.[0];
    if (!front || !back) return res.status(400).json({ error: 'Upload both a front and a back image.' });

    const spine = resolveSpine(req.body);
    if (spine.error) return res.status(400).json({ error: spine.error });
    const spineColor = /^#[0-9a-f]{6}$/i.test(req.body.spineColor || '') ? req.body.spineColor : '#ffffff';

    const strip = parseStrip(req.body);

    if (!(acquired = tryAcquireBuild())) return res.status(503).json({ error: BUSY_MESSAGE });
    const { png, layout } = await buildCover({
      front: await readFile(front.path),
      back: await readFile(back.path),
      spineIn: spine.spineIn,
      spineColor,
      strip,
      ...coverTrim(req.body),
    });

    await saveOutput('coloring-book-cover.png', png);

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('X-Cover-Size', `${layout.widthPx}x${layout.heightPx}`);
    res.send(png);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: String(err.message || err) });
  } finally {
    if (acquired) activeBuilds--;
    await cleanupFiles(files);
  }
});

// Back-cover info strip options; null when disabled or every text field is empty.
function parseStrip(body) {
  if (!(body.stripEnabled === 'true' || body.stripEnabled === true)) return null;
  const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const color = (v, fallback) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : fallback);
  const strip = {
    publisher: text(body.stripPublisher),
    handle: text(body.stripHandle),
    age: text(body.stripAge),
    bg: color(body.stripBg, STRIP_DEFAULT_BG),
    fg: color(body.stripFg, STRIP_DEFAULT_FG),
  };
  return strip.publisher || strip.handle || strip.age ? strip : null;
}

function coverTrim(src) {
  const { wIn, hIn } = parseOptions(src).trim;
  return { trimW: wIn, trimH: hIn };
}

// Spine width either given directly (spineIn) or derived from page count + paper type.
function resolveSpine(src) {
  if (src.pages != null && src.pages !== '') {
    const pages = Number(src.pages);
    const paper = SPINE_IN_PER_PAGE[src.paper] ? src.paper : 'white';
    if (!Number.isFinite(pages) || pages <= 0) return { error: 'Page count must be a positive number.' };
    return { spineIn: spineWidthForPages(pages, paper), pages, paper };
  }
  const spineIn = Number(src.spineIn);
  if (!Number.isFinite(spineIn) || spineIn < 0 || spineIn > 3) {
    return { error: 'Spine width must be between 0 and 3 inches.' };
  }
  return { spineIn };
}

app.listen(PORT, () => {
  console.log(`\n  Coloring Book PDF Generator`);
  console.log(`  → http://localhost:${PORT}\n`);
});
