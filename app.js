import * as pdfjs from './vendor/pdf.min.mjs';
import * as pdfLib from './vendor/pdf-lib.esm.min.js';
import { zip, strToU8 } from './vendor/fflate.js';
import { readPage, groupPages, splitPdf, toItems, uniqueNames, exportCounts } from './core.js';
import sample from './sample.js';
import { FREE_FILES, checkLicence } from './licence.js';
pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
const { PDFDocument } = pdfLib;
const $ = id => document.getElementById(id);
let licensed = false, bytes = null, doc = null, items = [], counts = null, groups = [], sel = -1, job = 0, base = 'invoices', pvJob = 0;
const say = (t, bad) => { $('status').textContent = t; $('status').className = bad ? 'bad' : ''; };
const range = p => p.length === 1 ? `${p[0] + 1}` : `${p[0] + 1}–${p[p.length - 1] + 1}`;

async function open(buf, name) {
  const me = ++job; $('result').hidden = true; groups = []; sel = -1; $('pv').replaceChildren(); $('pvname').textContent = 'Select a row to preview it.';
  doc?.loadingTask.destroy(); doc = null; bytes = null; say('Reading…');
  try {
    const b = new Uint8Array(buf);
    const d = await pdfjs.getDocument({ data: b.slice(), isEvalSupported: false }).promise;
    if (me !== job) return d.loadingTask.destroy();
    const its = [];
    for (let i = 1; i <= d.numPages; i++) {
      its.push(toItems(await (await d.getPage(i)).getTextContent()));
      if (me !== job) return d.loadingTask.destroy();
      if (i % 20 === 0) say(`Reading page ${i} of ${d.numPages}…`);
    }
    const c = await PDFDocument.load(b, { updateMetadata: false }).then(x => exportCounts(pdfLib, x), () => null);
    if (me !== job) return d.loadingTask.destroy();
    bytes = b; doc = d; items = its; counts = c; base = name.replace(/\.pdf$/i, '') || 'invoices'; analyse();
  } catch (e) {
    if (me !== job) return;
    say(e.name === 'PasswordException' ? 'This PDF has a password. Save a copy without the password, then try again.' : 'This file could not be read as a PDF.', true);
  }
}
function analyse() { groups = groupPages(items.map(i => readPage(i, $('prefix').value.trim())), counts); sel = -1; say(''); $('result').hidden = false; draw(); preview(0); }

function draw() {
  const n = groups.filter(g => g.flags.length).length;
  $('summary').textContent = `${groups.length} ${groups.length === 1 ? 'file' : 'files'} from ${items.length} pages` + (n ? `, ${n} to check` : '');
  const over = !licensed && groups.length > FREE_FILES; $('limit').hidden = !over;
  $('limittext').textContent = `The free version saves the first ${FREE_FILES} files. This PDF has ${groups.length}. Check the whole list here before you decide to buy.`;
  $('save').textContent = over ? `Download first ${FREE_FILES} files` : 'Download ZIP';
  $('rows').replaceChildren(...groups.map((g, k) => {
    const tr = document.createElement('tr'); tr.className = k === sel ? 'sel' : '';
    const cell = (...c) => { const td = document.createElement('td'); td.append(...c); tr.append(td); };
    const btn = (t, label, off, f) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.setAttribute('aria-label', `${label} ${g.name}`); b.disabled = off; b.onclick = e => { e.stopPropagation(); f(); }; return b; };
    const inp = document.createElement('input'); inp.value = g.name; inp.setAttribute('aria-label', `File name for pages ${range(g.pages)}`);
    inp.oninput = () => { g.name = inp.value; }; inp.onfocus = () => { if (sel !== k) preview(k); };
    cell(inp); cell(range(g.pages));
    if (g.flags.length) { const s = document.createElement('span'); s.className = 'flag'; s.textContent = g.flags.join('; '); cell(s); } else cell('OK');
    cell(btn('Join up', 'Join to the file above:', k === 0, () => join(k)), btn('Split', 'Split into single pages:', g.pages.length < 2, () => split(k)));
    tr.onclick = () => preview(k); return tr;
  }));
}
function join(k) { const a = groups[k - 1], b = groups[k]; a.pages.push(...b.pages); a.flags = []; groups.splice(k, 1); sel = -1; draw(); preview(k - 1); }
function split(k) { const g = groups[k]; groups.splice(k, 1, ...g.pages.map((p, i) => ({ ...g, name: i ? `${g.name}-p${i + 1}` : g.name, pages: [p], flags: [] }))); sel = -1; draw(); preview(k); }

async function preview(k) {
  const me = ++pvJob, g = groups[k], d = doc; if (!g || !d) return;
  sel = k; [...$('rows').children].forEach((r, i) => { r.className = i === k ? 'sel' : ''; });
  $('pvname').textContent = `${g.pages.length > 1 ? 'Pages' : 'Page'} ${range(g.pages)}` + (g.pages.length > 5 ? ' (first 5 shown)' : ''); $('pv').replaceChildren();
  try { for (const p of g.pages.slice(0, 5)) {
    const pg = await d.getPage(p + 1); if (me !== pvJob) return;
    const v = pg.getViewport({ scale: 600 / pg.getViewport({ scale: 1 }).width }), c = document.createElement('canvas'); c.width = v.width; c.height = v.height;
    await pg.render({ canvas: c, viewport: v }).promise; if (me !== pvJob) return; $('pv').append(c);
  } } catch { if (me === pvJob) $('pvname').textContent = 'This page cannot be previewed.'; }
}
const csv = v => { let s = String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
$('save').onclick = async () => {
  const me = job; $('save').disabled = true; say('Making the files…');
  try {
    const list = groups.map(g => ({ name: g.name, pages: [...g.pages], flags: [...g.flags] })), names = uniqueNames(list.map(g => g.name)), limit = licensed ? list.length : Math.min(FREE_FILES, list.length);
    const files = await splitPdf(PDFDocument, bytes, list, limit);
    files['_summary.csv'] = strToU8('\ufeffFile,Pages,Check\r\n' + list.slice(0, limit).map((g, i) => [names[i], range(g.pages), g.flags.join('; ')].map(csv).join(',')).join('\r\n'));
    const out = await new Promise((ok, no) => zip(Object.fromEntries(Object.entries(files).map(([n, f]) => [n, [f, { level: 0 }]])), { consume: false }, (e, d) => e ? no(e) : ok(d)));
    if (me !== job) return;
    const a = document.createElement('a'), u = URL.createObjectURL(new Blob([out], { type: 'application/zip' })); a.href = u; a.download = `${base}-split.zip`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 60000);
    say(`Saved ${limit} of ${list.length} PDFs in one ZIP.`);
  } catch (e) { if (me === job) say(/encrypt/i.test(e.message) ? 'This PDF is protected against copying pages. Export it again without protection.' : `The files could not be made: ${e.message}`, true); }
  finally { $('save').disabled = false; }
};
const take = async f => { if (f) open(await f.arrayBuffer(), f.name); };
$('file').onchange = e => { take(e.target.files[0]); e.target.value = ''; };
addEventListener('dragover', e => { e.preventDefault(); $('drop').classList.add('over'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
addEventListener('drop', e => { e.preventDefault(); $('drop').classList.remove('over'); take(e.dataTransfer.files[0]); });
$('prefix').onchange = () => { if (doc) analyse(); };
$('sample').onclick = () => open(Uint8Array.from(atob(sample), c => c.charCodeAt(0)).buffer, 'sample.pdf');

const store = { get: () => { try { return localStorage.getItem('licence'); } catch { return null; } }, set: v => { try { localStorage.setItem('licence', v); } catch { /* private window: works until the tab closes */ } } };
async function unlock(code, quiet) {
  const mail = await checkLicence(code || '');
  if (mail) { licensed = true; store.set(code); $('licstate').textContent = `Unlocked for ${mail}.`; $('licform').hidden = true; if (groups.length) draw(); }
  else if (!quiet) $('licstate').textContent = 'That licence code is not valid. Copy the whole code from the email and try again.';
}
$('licform').onsubmit = e => { e.preventDefault(); unlock($('lic').value); };
if (store.get()) unlock(store.get(), true);
