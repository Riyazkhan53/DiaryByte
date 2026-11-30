// Import stock holdings from a demat / broker statement: an Excel (.xlsx) or
// CSV holdings file exported from the broker (Zerodha Console / Kite, Groww,
// Upstox, Angel One, ICICI Direct, HDFC Securities, ...), pasted text, or
// Zerodha Kite's holdings API. Columns are found by their headings, so any
// broker's layout works as long as it has a stock (symbol / name / ISIN) and
// a quantity. ISINs and names are matched to NSE symbols with NSE's equity
// list. No dependencies: .xlsx is read with Node's zlib.

const zlib = require('zlib');
const { shared } = require('./ipoFeed');

const { UA } = shared;
const MAX_BYTES = 5 * 1024 * 1024;

// ---------------- .xlsx (zip of XML) ----------------

/** Files inside a zip: { name: Buffer } for the names `want(name)` accepts. */
function unzip(buf, want) {
  const out = {};
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a valid .xlsx file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!want(name)) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    out[name] = method === 8 ? zlib.inflateRawSync(data) : data;
  }
  return out;
}

const decodeXml = (s) =>
  String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
const textOf = (xml) => decodeXml((String(xml).match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));
const colIndex = (ref) => [...String(ref).replace(/\d+/g, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** Rows (arrays of cell text) of the first worksheet of an .xlsx file. */
function xlsxRows(buf) {
  const files = unzip(buf, (n) => n === 'xl/sharedStrings.xml' || n === 'xl/workbook.xml' || n === 'xl/_rels/workbook.xml.rels' || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const strings = files['xl/sharedStrings.xml'] ? (files['xl/sharedStrings.xml'].toString('utf8').match(/<si>[\s\S]*?<\/si>/g) || []).map(textOf) : [];
  // The first sheet in the workbook's order.
  let sheetPath = Object.keys(files).filter((n) => n.startsWith('xl/worksheets/')).sort()[0];
  const wb = files['xl/workbook.xml']?.toString('utf8');
  const rels = files['xl/_rels/workbook.xml.rels']?.toString('utf8');
  const firstRid = wb && (wb.match(/<sheet\b[^>]*r:id="([^"]+)"/) || [])[1];
  const target = rels && firstRid && (rels.match(new RegExp(`<Relationship\\b[^>]*Id="${firstRid}"[^>]*Target="([^"]+)"`)) || rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${firstRid}"`)) || [])[1];
  if (target) {
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    if (files[path]) sheetPath = path;
  }
  if (!sheetPath) throw new Error('No worksheet found in the file');
  const xml = files[sheetPath].toString('utf8');
  return (xml.match(/<row\b[\s\S]*?<\/row>/g) || []).map((row) => {
    const cells = [];
    (row.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []).forEach((c, i) => {
      const ref = (c.match(/\br="([A-Z]+\d+)"/) || [])[1];
      const type = (c.match(/\bt="([^"]+)"/) || [])[1];
      const v = (c.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let val = '';
      if (type === 's') val = strings[Number(v)] ?? '';
      else if (type === 'inlineStr') val = textOf(c);
      else val = decodeXml(v ?? '');
      cells[ref ? colIndex(ref) : i] = String(val).trim();
    });
    return Array.from(cells, (x) => x ?? '');
  });
}

// ---------------- CSV / pasted text ----------------

/** Rows from CSV, TSV or a pasted table (tabs, commas, semicolons or 2+ spaces). */
function textRows(text) {
  const lines = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .filter((l) => l.trim());
  const sample = lines.slice(0, 10).join('\n');
  const delim = sample.includes('\t') ? '\t' : (sample.match(/,/g) || []).length >= (sample.match(/;/g) || []).length && sample.includes(',') ? ',' : sample.includes(';') ? ';' : null;
  return lines.map((line) => {
    if (!delim) return line.trim().split(/\s{2,}/);
    const out = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else quoted = !quoted;
      } else if (ch === delim && !quoted) {
        out.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  });
}

// ---------------- holdings from rows ----------------

const num = (v) => {
  const m = String(v ?? '').replace(/[,₹\s]/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
};
const H = {
  symbol: /^(symbol|trading ?symbol|tradingsymbol|instrument|scrip|scrip code|scrip symbol|stock symbol|nse symbol|ticker|security id)$/,
  name: /^(stock|company|security|scrip|instrument|share)? ?name$|^(stock|company|security|scrip|share)$|^scrip name$|^stock name$/,
  isin: /isin/,
  qty: /^(qty\.?|quantity|quantity available|available qty|total qty\.?|total quantity|holding qty\.?|holdings? quantity|free qty\.?|net qty\.?|current qty\.?|no\.? of shares|shares|units|balance|qty available|demat qty\.?|dp qty\.?)$/,
  avg: /(avg|average).*(price|cost|rate)|^avg\.? cost$|^buy avg|average buy price|^buy price$|^purchase price$|cost price/,
  invested: /^(buy value|invested|invested value|investment|investment value|total cost|cost value|purchase value|amount invested)$/,
  ltp: /^(ltp|cmp|last price|last traded price|closing price|close price|current price|market price|previous closing price|prev\.? close)$/,
};

/** Find the heading row and the columns that matter: { at, cols } or null. */
function findHeader(rows) {
  for (let r = 0; r < Math.min(rows.length, 40); r += 1) {
    const head = rows[r].map((c) => String(c || '').toLowerCase().replace(/\s+/g, ' ').trim());
    const pick = (re, skip = []) => head.findIndex((c, i) => c && re.test(c) && !skip.includes(i));
    const qty = pick(H.qty);
    const symbol = pick(H.symbol);
    const isin = pick(H.isin);
    const name = pick(H.name, [symbol]);
    if (qty >= 0 && (symbol >= 0 || isin >= 0 || name >= 0)) {
      return { at: r, cols: { qty, symbol, isin, name, avg: pick(H.avg), invested: pick(H.invested), ltp: pick(H.ltp) } };
    }
  }
  return null;
}

/** Holdings from table rows: [{ symbol?, name?, isin?, quantity, avgPrice?, ltp? }]. */
function holdingsFromRows(rows) {
  const h = findHeader(rows);
  if (!h) throw new Error('Couldn’t find the holdings table: it needs a stock (symbol, name or ISIN) column and a quantity column.');
  const { cols } = h;
  const cell = (row, i) => (i >= 0 ? String(row[i] ?? '').trim() : '');
  const out = [];
  rows.slice(h.at + 1).forEach((row) => {
    const quantity = num(cell(row, cols.qty));
    const symbol = cell(row, cols.symbol).replace(/-(EQ|BE|BZ|SM|ST)$/i, '').replace(/\.(NS|BO)$/i, '').toUpperCase();
    const isin = (cell(row, cols.isin).match(/IN[A-Z0-9]{10}/i) || [])[0]?.toUpperCase() || null;
    const name = cell(row, cols.name);
    if (!(quantity > 0) || (!symbol && !isin && !name)) return;
    if (/^total/i.test(symbol || name)) return;
    let avgPrice = num(cell(row, cols.avg));
    const invested = num(cell(row, cols.invested));
    if (!(avgPrice > 0) && invested > 0) avgPrice = invested / quantity;
    const ltp = num(cell(row, cols.ltp));
    out.push({ symbol: /^[A-Z0-9&-]{1,20}$/.test(symbol) ? symbol : null, name: name || null, isin, quantity, avgPrice: avgPrice > 0 ? Math.round(avgPrice * 100) / 100 : null, ltp: ltp > 0 ? ltp : null });
  });
  // Same stock on several rows (e.g. long-term + short-term lots): add them up.
  const merged = new Map();
  out.forEach((x) => {
    const key = x.isin || x.symbol || x.name.toLowerCase();
    const old = merged.get(key);
    if (!old) return merged.set(key, { ...x });
    const qty = old.quantity + x.quantity;
    old.avgPrice = old.avgPrice && x.avgPrice ? Math.round(((old.avgPrice * old.quantity + x.avgPrice * x.quantity) / qty) * 100) / 100 : old.avgPrice || x.avgPrice;
    old.quantity = qty;
    return null;
  });
  return [...merged.values()];
}

// ---------------- NSE symbols for ISINs / names ----------------

let equityList = null; // { at, byIsin: Map, byName: Map }
const normName = (n) =>
  String(n || '')
    .toLowerCase()
    .replace(/\b(limited|ltd|the|india|co|company|corporation|corp|inc|pvt|private)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** NSE's list of listed equities (symbol, name, ISIN), kept a day. */
async function nseEquities(fetchImpl = globalThis.fetch) {
  if (equityList && Date.now() - equityList.at < 24 * 3600 * 1000) return equityList;
  const res = await fetchImpl('https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv', { headers: { 'User-Agent': UA, Accept: 'text/csv' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`NSE list answered ${res.status}`);
  const rows = textRows(await res.text());
  const head = rows[0].map((c) => c.trim().toUpperCase());
  const iSym = head.indexOf('SYMBOL');
  const iName = head.findIndex((c) => c.startsWith('NAME'));
  const iIsin = head.findIndex((c) => c.includes('ISIN'));
  const byIsin = new Map();
  const byName = new Map();
  const bySymbol = new Map();
  rows.slice(1).forEach((r) => {
    if (!r[iSym]) return;
    const e = { symbol: r[iSym].trim(), name: (r[iName] || '').trim() };
    if (r[iIsin]) byIsin.set(r[iIsin].trim().toUpperCase(), e);
    byName.set(normName(e.name), e);
    bySymbol.set(e.symbol.toUpperCase(), e);
  });
  equityList = { at: Date.now(), byIsin, byName, bySymbol };
  return equityList;
}

/**
 * Give every holding an NSE symbol where possible (from ISIN, then name; a
 * Yahoo search as the last try). Adds { nseSymbol: 'TCS.NS' | null, name }.
 */
async function resolveSymbols(holdings, { fetchImpl = globalThis.fetch, searchFn } = {}) {
  let list = null;
  try {
    list = await nseEquities(fetchImpl);
  } catch (_e) {
    // symbols from the file / search only
  }
  const search = searchFn || ((q) => require('./quotes').searchSymbols(q, 'IN'));
  for (const h of holdings) {
    const hit = (h.isin && list?.byIsin.get(h.isin)) || (h.name && list?.byName.get(normName(h.name))) || (h.symbol && list?.bySymbol.get(h.symbol)) || null;
    if (hit) {
      h.nseSymbol = `${hit.symbol}.NS`;
      if (!h.name || h.name.toUpperCase() === hit.symbol) h.name = hit.name;
    } else if (h.symbol) {
      h.nseSymbol = `${h.symbol}.NS`;
    } else if (h.name) {
      const r = await search(h.name).catch(() => []);
      h.nseSymbol = r?.[0]?.symbol || null;
      if (r?.[0]?.name && !h.name) h.name = r[0].name;
    } else h.nseSymbol = null;
    if (!h.name) h.name = (h.nseSymbol || h.isin || '').replace(/\.(NS|BO)$/, '');
  }
  return holdings;
}

/**
 * Parse an uploaded statement: { fileBase64?, fileName?, text? } →
 * { holdings: [...], count, unmatched }.
 */
async function parseStatement({ fileBase64, fileName, text }, opts = {}) {
  let rows;
  if (fileBase64) {
    const buf = Buffer.from(String(fileBase64).replace(/^data:[^,]*,/, ''), 'base64');
    if (buf.length > MAX_BYTES) throw new Error('The file is over 5 MB');
    if (buf.readUInt32LE(0) === 0x04034b50) rows = xlsxRows(buf);
    else if (buf.readUInt32LE(0) === 0xe011cfd0) throw new Error('Old .xls files aren’t supported: save it as .xlsx or CSV in your broker’s download, or Excel / Sheets.');
    else if (buf.subarray(0, 5).toString() === '%PDF-') throw new Error('PDF statements aren’t supported yet: download the holdings as Excel or CSV from your broker instead.');
    else rows = textRows(buf.toString('utf8'));
  } else rows = textRows(text);
  const holdings = await resolveSymbols(holdingsFromRows(rows), opts);
  if (!holdings.length) throw new Error('No holdings with a quantity were found in it.');
  return { holdings, count: holdings.length, unmatched: holdings.filter((h) => !h.nseSymbol).length, fileName: fileName || null };
}

/** Kite (Zerodha) holdings API rows → holdings. */
function fromKiteHoldings(list) {
  return (list || [])
    .map((k) => ({
      symbol: String(k.tradingsymbol || '').replace(/-(EQ|BE)$/i, ''),
      name: k.tradingsymbol,
      isin: k.isin || null,
      quantity: (Number(k.quantity) || 0) + (Number(k.t1_quantity) || 0),
      avgPrice: Number(k.average_price) || null,
      ltp: Number(k.last_price) || null,
      nseSymbol: k.exchange === 'BSE' ? `${String(k.tradingsymbol).replace(/-(EQ|BE)$/i, '')}.BO` : `${String(k.tradingsymbol).replace(/-(EQ|BE)$/i, '')}.NS`,
    }))
    .filter((h) => h.quantity > 0);
}

module.exports = { parseStatement, fromKiteHoldings, _test: { unzip, xlsxRows, textRows, holdingsFromRows, findHeader, resolveSymbols, normName } };
