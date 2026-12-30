// Cover page: collect front/back art, compute the spine layout, and request the full-wrap PNG.

const slots = { front: null, back: null }; // File per slot

const el = {
  trim: document.getElementById('trim'),
  spineIn: document.getElementById('spineIn'),
  pages: document.getElementById('pages'),
  paper: document.getElementById('paper'),
  spineColor: document.getElementById('spineColor'),
  layoutInfo: document.getElementById('layoutInfo'),
  diagram: document.getElementById('diagram'),
  generateBtn: document.getElementById('generateBtn'),
  status: document.getElementById('status'),
  result: document.getElementById('result'),
};

// --- image slots -----------------------------------------------------------

document.querySelectorAll('.cover-drop').forEach((zone) => {
  const slot = zone.dataset.slot;
  const input = zone.querySelector('input[type=file]');
  zone.querySelector('.pick').addEventListener('click', () => input.click());
  input.addEventListener('change', () => setSlot(zone, slot, input.files[0]));

  ['dragenter', 'dragover'].forEach((ev) =>
    zone.addEventListener(ev, (e) => {
      e.preventDefault();
      zone.classList.add('drag');
    })
  );
  ['dragleave', 'drop'].forEach((ev) =>
    zone.addEventListener(ev, (e) => {
      e.preventDefault();
      zone.classList.remove('drag');
    })
  );
  zone.addEventListener('drop', (e) => setSlot(zone, slot, e.dataTransfer.files[0]));
});

function setSlot(zone, slot, file) {
  if (!file || !file.type.startsWith('image/')) return;
  slots[slot] = file;
  const img = zone.querySelector('.slot-preview');
  if (img.src) URL.revokeObjectURL(img.src);
  img.src = URL.createObjectURL(file);
  img.hidden = false;
  img.onload = () => {
    zone.querySelector('.slot-info').textContent = `${file.name} · ${img.naturalWidth} × ${img.naturalHeight} px`;
  };
  zone.querySelector('.slot-empty').innerHTML = 'Replace: <button type="button" class="link pick">browse</button>';
  zone.querySelector('.pick').addEventListener('click', () => zone.querySelector('input[type=file]').click());
  refresh();
}

// --- layout ----------------------------------------------------------------

function params() {
  const [w, h] = el.trim.value.split('x').map(Number);
  const p = new URLSearchParams({ trimW: w, trimH: h, spineIn: el.spineIn.value });
  if (el.pages.value) {
    p.set('pages', el.pages.value);
    p.set('paper', el.paper.value);
  }
  return p;
}

let layoutToken = 0;
async function refresh() {
  el.generateBtn.disabled = !(slots.front && slots.back);
  const token = ++layoutToken;
  try {
    const res = await fetch('/api/cover/layout?' + params());
    const data = await res.json();
    if (token !== layoutToken) return;
    if (!res.ok) throw new Error(data.error);
    // When derived from page count, show the computed width in the spine field.
    if (data.pages) el.spineIn.value = data.spineIn.toFixed(5);
    renderLayout(data);
  } catch (err) {
    el.layoutInfo.textContent = '✗ ' + err.message;
    el.diagram.innerHTML = '';
  }
}

const fmt = (n) => Number(n.toFixed(5));

function renderLayout(l) {
  const i = l.inches;
  el.layoutInfo.innerHTML =
    `Output: <strong>${l.widthPx} × ${l.heightPx} px</strong> at ${l.dpi} DPI ` +
    `(${fmt(i.width)} × ${fmt(i.height)} in). Spine ${fmt(l.spineIn)} in = ${l.spine.width} px` +
    (l.pages ? ` (${l.pages} pages × ${(l.spineIn / l.pages).toFixed(6)} in, ${el.paper.selectedOptions[0].textContent.replace(/\s*\(.*\)/, '')}).` : '.');

  // Proportional strip: bleed | back | spine | front | bleed
  const parts = [
    ['bleed', i.backPanel[0], 'Bleed', `0 – ${fmt(i.backPanel[0])}`],
    ['back', i.backPanel[1] - i.backPanel[0], 'Back', `${fmt(i.backPanel[0])} – ${fmt(i.backPanel[1])}`],
    ['spine', i.spine[1] - i.spine[0], 'Spine', `${fmt(i.spine[0])} – ${fmt(i.spine[1])}`],
    ['front', i.frontPanel[1] - i.frontPanel[0], 'Front', `${fmt(i.frontPanel[0])} – ${fmt(i.frontPanel[1])}`],
    ['bleed', i.width - i.frontPanel[1], 'Bleed', `${fmt(i.frontPanel[1])} – ${fmt(i.width)}`],
  ];
  el.diagram.innerHTML = parts
    .map(
      ([cls, w, label, range]) =>
        `<div class="seg ${cls}" style="flex:${w} 0 0" title="${label}: ${range} in">` +
        (cls === 'back' || cls === 'front' ? `<span>${label}<br><small>${range} in</small></span>` : '') +
        `</div>`
    )
    .join('');
  el.diagram.querySelector('.seg.spine').style.background = el.spineColor.value;
}

el.pages.addEventListener('input', refresh);
el.paper.addEventListener('change', refresh);
el.trim.addEventListener('change', refresh);
el.spineColor.addEventListener('input', refresh);
el.spineIn.addEventListener('input', () => {
  el.pages.value = ''; // typing a width directly overrides the page-count calculation
  refresh();
});

// --- back-cover strip -----------------------------------------------------

const stripEls = {
  enabled: document.getElementById('stripEnabled'),
  publisher: document.getElementById('stripPublisher'),
  handle: document.getElementById('stripHandle'),
  age: document.getElementById('stripAge'),
  bg: document.getElementById('stripBg'),
  fg: document.getElementById('stripFg'),
};
const STRIP_KEY = 'coverStrip';

// Remember the last values, since the same imprint is usually reused across books.
try {
  const saved = JSON.parse(localStorage.getItem(STRIP_KEY) || '{}');
  for (const [k, input] of Object.entries(stripEls)) {
    if (!(k in saved)) continue;
    if (k === 'enabled') input.checked = !!saved[k];
    else input.value = saved[k];
  }
} catch {}

function syncStrip() {
  const on = stripEls.enabled.checked;
  document.getElementById('stripFields').style.opacity = on ? '' : '0.5';
  for (const [k, input] of Object.entries(stripEls)) if (k !== 'enabled') input.disabled = !on;
  const values = {};
  for (const [k, input] of Object.entries(stripEls)) values[k] = k === 'enabled' ? input.checked : input.value;
  try { localStorage.setItem(STRIP_KEY, JSON.stringify(values)); } catch {}
}
Object.values(stripEls).forEach((input) => input.addEventListener('input', syncStrip));
syncStrip();

// --- generate --------------------------------------------------------------

el.generateBtn.addEventListener('click', async () => {
  if (!(slots.front && slots.back)) return;
  el.generateBtn.disabled = true;
  const stopTimer = startTimer((t) => { el.status.textContent = `Generating cover… ${t}`; });
  const fd = new FormData();
  for (const [k, v] of params()) fd.append(k, v);
  fd.append('spineColor', el.spineColor.value);
  fd.append('stripEnabled', stripEls.enabled.checked);
  fd.append('stripPublisher', stripEls.publisher.value);
  fd.append('stripHandle', stripEls.handle.value);
  fd.append('stripAge', stripEls.age.value);
  fd.append('stripBg', stripEls.bg.value);
  fd.append('stripFg', stripEls.fg.value);
  fd.append('front', slots.front, slots.front.name);
  fd.append('back', slots.back, slots.back.name);
  try {
    const res = await fetch('/api/cover', { method: 'POST', body: fd });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || `Generation failed (HTTP ${res.status})`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    if (el.result.src) URL.revokeObjectURL(el.result.src);
    el.result.src = url;
    el.result.hidden = false;
    const a = document.createElement('a');
    a.href = url;
    a.download = 'coloring-book-cover.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
    const stripDrawn = stripEls.enabled.checked && [stripEls.publisher, stripEls.handle, stripEls.age].some((i) => i.value.trim());
    el.status.textContent =
      `✓ Downloaded coloring-book-cover.png (${res.headers.get('X-Cover-Size')} px) — took ${stopTimer()}. ` +
      (stripDrawn ? 'Back-cover strip added.' : '⚠ No back-cover strip was added: it is off or all its text fields are empty.');
  } catch (err) {
    el.status.textContent = `✗ ${err.message} (after ${stopTimer()})`;
  } finally {
    stopTimer();
    el.generateBtn.disabled = false;
  }
});

refresh();
