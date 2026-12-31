// Finds invoice numbers and groups pages. No DOM and no network, so it can be tested in Node.
const LABEL = /^(?:tax\s+)?(?:invoice|credit\s*note)\s*(?:number|num\.?|no\.?|#)\s*[:#]?\s*(.*)$/i;
const DATE = /^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}$/;
const GUESS = /\b(?:INV|CN|CRN)[-_/ ]?\d{2,}[A-Za-z0-9-]*/i;

export function asNumber(text) {
  const t = text.trim().replace(/^#\s*/, '').replace(/[.,;:]+$/, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,39}$/.test(t) || !/\d/.test(t) || DATE.test(t)) return null;
  return t;
}

// Joins text pieces that sit on one baseline with only a small gap between them.
export function segments(items) {
  const it = items.filter(i => i.s.trim()).sort((a, b) => Math.abs(a.y - b.y) > 2 ? b.y - a.y : a.x - b.x);
  const out = [];
  for (const i of it) {
    const p = out[out.length - 1];
    const gap = p && i.x - (p.x + p.w);
    if (p && Math.abs(p.y - i.y) <= 2 && gap > -2 && gap < Math.max(p.h, i.h) * 0.7) {
      p.s += (gap > i.h * 0.12 && !p.s.endsWith(' ') ? ' ' : '') + i.s; p.w = i.x + i.w - p.x;
    } else out.push({ ...i });
  }
  return out.map(o => ({ ...o, s: o.s.replace(/\s+/g, ' ').trim() }));
}

export function readPage(items, prefix = '') {
  const segs = segments(items), text = segs.map(s => s.s).join('\n');
  const pm = text.match(/\bpage\s+(\d+)\s*(?:of|\/)\s*(\d+)/i);
  const page = { number: null, how: 'none', others: [], pageNo: pm ? +pm[1] : null, hasText: !!text };
  const found = [];
  if (prefix) {
    const re = new RegExp('(?<![A-Za-z0-9])' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '[A-Za-z0-9._/-]*', 'gi');
    for (const m of text.matchAll(re)) { const n = asNumber(m[0]); if (n) found.push(n); }
    page.how = found.length ? 'prefix' : 'none';
  } else {
    for (const L of segs) {
      const m = L.s.match(LABEL); if (!m) continue;
      if (m[1]) { const n = asNumber(m[1]) || asNumber(m[1].split(' ')[0]); if (n) found.push(n); continue; }
      const right = segs.filter(s => s !== L && Math.abs(s.y - L.y) <= 3 && s.x > L.x && s.x - (L.x + L.w) < 220)
        .sort((a, b) => a.x - b.x)[0];
      const below = segs.filter(s => s.y < L.y - 2 && L.y - s.y < Math.max(L.h, s.h) * 2.6 && s.x < L.x + L.w && s.x + s.w > L.x - 2)
        .sort((a, b) => b.y - a.y)[0];
      const n = (right && asNumber(right.s)) || (below && asNumber(below.s));
      if (n) found.push(n);
    }
    if (found.length) page.how = 'label';
    else { const g = text.match(GUESS); if (g) { found.push(g[0]); page.how = 'guess'; } }
  }
  const uniq = [...new Set(found)];
  page.number = uniq[0] || null; page.others = uniq.slice(1);
  return page;
}

export function groupPages(pages, counts = null) {
  const groups = [];
  if (counts) {
    // The export itself records how many pages each invoice has.
    let at = 0;
    for (const c of counts) {
      const idx = Array.from({ length: c }, (_, i) => at + i), ps = idx.map(i => pages[i]); at += c;
      const best = ps.find(p => p.number && p.how !== 'guess') || ps.find(p => p.number);
      const g = { number: best?.number || null, pages: idx, flags: new Set() };
      if (!best) g.flags.add(ps.some(p => p.hasText) ? 'no invoice number found' : 'no readable text (scanned page?)');
      else if (best.how === 'guess') g.flags.add('number was guessed');
      if (ps.some(p => p.others.length || (p.number && p.how !== 'guess' && p.number !== g.number))) g.flags.add('more than one invoice number in this file');
      groups.push(g);
    }
  } else pages.forEach((p, i) => {
    const cur = groups[groups.length - 1];
    const restart = p.pageNo === 1;
    if (cur && ((p.number && p.number === cur.number && !restart) || (!p.number && !restart))) {
      cur.pages.push(i);
      if (!p.number && !(p.pageNo > 1)) cur.flags.add('page without a number was joined to this invoice');
      if (p.others.length) cur.flags.add('more than one invoice number on a page');
      return;
    }
    const g = { number: p.number, pages: [i], flags: new Set() };
    if (!p.number) g.flags.add(p.hasText ? 'no invoice number found' : 'no readable text (scanned page?)');
    if (p.how === 'guess') g.flags.add('number was guessed');
    if (p.others.length) g.flags.add('more than one invoice number on a page');
    groups.push(g);
  });
  const seen = new Map();
  for (const g of groups) if (g.number) {
    if (seen.has(g.number)) { g.flags.add('same number appears twice'); seen.get(g.number).flags.add('same number appears twice'); }
    else seen.set(g.number, g);
  }
  return groups.map((g, k) => ({ name: safeName(g.number || `unknown-${k + 1}`), number: g.number, pages: g.pages, flags: [...g.flags] }));
}

export function safeName(s) {
  let t = String(s).normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+|[. ]+$/g, '').slice(0, 120);
  if (!t) t = 'invoice';
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(t) ? t + '_' : t;
}

export function uniqueNames(names) {
  const used = new Set();
  return names.map(n => {
    const b = safeName(n.replace(/\.pdf$/i, '')); let t = b, i = 2;
    while (used.has(t.toLowerCase())) t = `${b} (${i++})`;
    used.add(t.toLowerCase()); return t + '.pdf';
  });
}

export const toItems = tc => tc.items.filter(i => typeof i.str === 'string')
  .map(i => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: i.height || Math.abs(i.transform[3]) || 10 }));

export async function splitPdf(PDFDocument, bytes, groups, limit = Infinity) {
  const src = await PDFDocument.load(bytes, { updateMetadata: false });
  const all = groups.flatMap(g => g.pages).sort((a, b) => a - b);
  if (all.length !== src.getPageCount() || all.some((p, i) => p !== i)) throw new Error('Every page must belong to exactly one file.');
  const names = uniqueNames(groups.map(g => g.name)), files = {};
  for (const [k, g] of groups.slice(0, limit).entries()) {
    const d = await PDFDocument.create();
    (await d.copyPages(src, g.pages)).forEach(p => d.addPage(p));
    files[names[k]] = await d.save();
  }
  return files;
}

// Combined exports from Xero keep one branch of the page tree per document and list the
// document ids in their metadata. Both counts must agree, otherwise null is returned.
export function exportCounts(lib, doc) {
  try {
    const { PDFName, PDFDict, PDFArray, PDFNumber, PDFRawStream, decodePDFRawStream } = lib;
    const meta = doc.catalog.lookup(PDFName.of('Metadata'));
    if (!(meta instanceof PDFRawStream)) return null;
    const ids = new TextDecoder().decode(decodePDFRawStream(meta).decode()).match(/<xero:oii>([^<]*)<\/xero:oii>/);
    if (!ids) return null;
    const kids = doc.catalog.lookup(PDFName.of('Pages'), PDFDict).lookup(PDFName.of('Kids'), PDFArray), counts = [];
    for (let i = 0; i < kids.size(); i++) {
      const k = kids.lookup(i, PDFDict);
      counts.push(k.lookup(PDFName.of('Type')) === PDFName.of('Pages') ? k.lookup(PDFName.of('Count'), PDFNumber).asNumber() : 1);
    }
    const listed = ids[1].split(',').filter(s => s.trim()).length;
    const ok = counts.every(c => Number.isInteger(c) && c > 0) && counts.reduce((a, b) => a + b, 0) === doc.getPageCount();
    return ok && listed === counts.length ? counts : null;
  } catch { return null; }
}
