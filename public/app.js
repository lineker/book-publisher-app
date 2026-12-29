// Client logic: manage the image list, show DPI warnings, reorder, and call the API.

const state = {
  items: [], // { id, file, url, info }
  warnings: [], // book-level KDP compliance warnings from the server
};

const el = {
  dropzone: document.getElementById('dropzone'),
  fileInput: document.getElementById('fileInput'),
  pickBtn: document.getElementById('pickBtn'),
  thumbs: document.getElementById('thumbs'),
  trim: document.getElementById('trim'),
  marginIn: document.getElementById('marginIn'),
  gutterIn: document.getElementById('gutterIn'),
  blankBacks: document.getElementById('blankBacks'),
  pageCount: document.getElementById('pageCount'),
  dpiSummary: document.getElementById('dpiSummary'),
  complianceWarnings: document.getElementById('complianceWarnings'),
  generateBtn: document.getElementById('generateBtn'),
  status: document.getElementById('status'),
  noteTrim: document.getElementById('noteTrim'),
};

let nextId = 1;

function trimParts() {
  const [w, h] = el.trim.value.split('x').map(Number);
  return { wIn: w, hIn: h };
}

// --- file intake -----------------------------------------------------------

el.pickBtn.addEventListener('click', () => el.fileInput.click());
el.fileInput.addEventListener('change', (e) => addFiles(e.target.files));

['dragenter', 'dragover'].forEach((ev) =>
  el.dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    el.dropzone.classList.add('drag');
  })
);
['dragleave', 'drop'].forEach((ev) =>
  el.dropzone.addEventListener(ev, (e) => {
    e.preventDefault();
    el.dropzone.classList.remove('drag');
  })
);
el.dropzone.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));

function addFiles(fileList) {
  const files = [...fileList].filter((f) => f.type.startsWith('image/'));
  for (const file of files) {
    state.items.push({ id: nextId++, file, url: URL.createObjectURL(file), info: null });
  }
  render();
  analyze();
}

// --- rendering -------------------------------------------------------------

function render() {
  el.thumbs.innerHTML = '';
  state.items.forEach((item, i) => {
    const li = document.createElement('li');
    li.className = 'thumb';
    li.draggable = true;
    li.dataset.id = item.id;

    const dpi = item.info
      ? `<div class="dpi ${item.info.warnBelow300 ? 'bad' : 'ok'}">${item.info.dpiAtTrim} DPI${item.info.warnBelow300 ? ' ⚠' : ' ✓'}</div>`
      : `<div class="dpi">…</div>`;

    li.innerHTML = `
      <span class="idx">${i + 1}</span>
      <button class="remove" title="Remove" data-remove="${item.id}">×</button>
      <img src="${item.url}" alt="" />
      <div class="meta">
        <div class="name" title="${item.file.name}">${item.file.name}</div>
        ${dpi}
      </div>`;
    el.thumbs.appendChild(li);
  });

  bindDnd();
  updateSummary();
}

el.thumbs.addEventListener('click', (e) => {
  const id = e.target.getAttribute('data-remove');
  if (!id) return;
  const idx = state.items.findIndex((it) => String(it.id) === id);
  if (idx >= 0) {
    URL.revokeObjectURL(state.items[idx].url);
    state.items.splice(idx, 1);
    render();
  }
});

// --- drag-to-reorder -------------------------------------------------------

let dragId = null;
function bindDnd() {
  el.thumbs.querySelectorAll('.thumb').forEach((node) => {
    node.addEventListener('dragstart', () => {
      dragId = node.dataset.id;
      node.classList.add('dragging');
    });
    node.addEventListener('dragend', () => {
      dragId = null;
      node.classList.remove('dragging');
    });
    node.addEventListener('dragover', (e) => e.preventDefault());
    node.addEventListener('drop', (e) => {
      e.preventDefault();
      const targetId = node.dataset.id;
      if (!dragId || dragId === targetId) return;
      const from = state.items.findIndex((it) => String(it.id) === dragId);
      const to = state.items.findIndex((it) => String(it.id) === targetId);
      const [moved] = state.items.splice(from, 1);
      state.items.splice(to, 0, moved);
      render();
    });
  });
}

// --- summary + settings ----------------------------------------------------

function updateSummary() {
  const n = state.items.length;
  const pages = el.blankBacks.checked ? n * 2 : n;
  el.pageCount.textContent = n
    ? `${n} image${n === 1 ? '' : 's'} → ${pages} page${pages === 1 ? '' : 's'}${el.blankBacks.checked ? ' (incl. blank backs)' : ''}.`
    : 'No images added yet.';

  const below = state.items.filter((it) => it.info?.warnBelow300).length;
  if (!n) {
    el.dpiSummary.textContent = '';
    el.dpiSummary.className = 'dpi-summary';
  } else if (below > 0) {
    el.dpiSummary.textContent = `⚠ ${below} image${below === 1 ? '' : 's'} below 300 DPI at this trim — may print fuzzy. Use higher-resolution art or a smaller trim size.`;
    el.dpiSummary.className = 'dpi-summary bad';
  } else if (state.items.every((it) => it.info)) {
    el.dpiSummary.textContent = '✓ All images are 300 DPI or higher at this trim size.';
    el.dpiSummary.className = 'dpi-summary ok';
  } else {
    el.dpiSummary.textContent = 'Checking resolution…';
    el.dpiSummary.className = 'dpi-summary';
  }

  el.generateBtn.disabled = n === 0;
  el.noteTrim.textContent = el.trim.options[el.trim.selectedIndex].textContent.replace(/\s*\(.*\)/, '');

  // Book-level KDP compliance warnings (page count, margin/gutter minimums).
  el.complianceWarnings.innerHTML = '';
  for (const w of state.warnings) {
    const li = document.createElement('li');
    li.textContent = '⚠ ' + w;
    el.complianceWarnings.appendChild(li);
  }
}

[el.trim, el.marginIn, el.gutterIn].forEach((n) =>
  n.addEventListener('change', () => {
    analyze(); // DPI depends on trim/margins
    updateSummary();
  })
);
el.blankBacks.addEventListener('change', updateSummary);

// --- API calls -------------------------------------------------------------

function baseForm() {
  const t = trimParts();
  const fd = new FormData();
  fd.append('trimW', t.wIn);
  fd.append('trimH', t.hIn);
  fd.append('marginIn', el.marginIn.value);
  fd.append('gutterIn', el.gutterIn.value);
  fd.append('blankBacks', el.blankBacks.checked);
  return fd;
}

let analyzeToken = 0;
let analyzeController = null;
async function analyze() {
  if (state.items.length === 0) return;
  const token = ++analyzeToken;
  if (analyzeController) analyzeController.abort();
  analyzeController = new AbortController();
  const signal = analyzeController.signal;
  const fd = baseForm();
  state.items.forEach((it) => fd.append('images', it.file, it.file.name));
  try {
    const res = await fetch('/api/analyze', { method: 'POST', body: fd, signal });
    const data = await res.json();
    if (token !== analyzeToken) return; // a newer analyze superseded this one
    // Map results back by order (server preserves upload order).
    data.images.forEach((info, i) => {
      if (state.items[i]) state.items[i].info = info;
    });
    state.warnings = data.warnings || [];
    render();
  } catch (err) {
    if (err.name === 'AbortError') return;
    el.status.textContent = 'Could not analyze images: ' + err.message;
  }
}

el.generateBtn.addEventListener('click', async () => {
  if (state.items.length === 0) return;
  // Cancel any in-flight analyze so it doesn't compete for memory/bandwidth.
  if (analyzeController) { analyzeController.abort(); analyzeController = null; }
  el.generateBtn.disabled = true;
  const stopTimer = startTimer((t) => { el.status.textContent = `Generating PDF… ${t}`; });
  const fd = baseForm();
  state.items.forEach((it) => fd.append('images', it.file, it.file.name));
  try {
    const res = await fetch('/api/generate', { method: 'POST', body: fd });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || `Generation failed (HTTP ${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'coloring-book-interior.pdf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    el.status.textContent = `✓ Downloaded coloring-book-interior.pdf — took ${stopTimer()}.`;
  } catch (err) {
    el.status.textContent = `✗ ${err.message} (after ${stopTimer()})`;
  } finally {
    stopTimer();
    el.generateBtn.disabled = false;
  }
});

updateSummary();
