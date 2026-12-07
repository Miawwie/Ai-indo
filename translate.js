/*
 * translate.js — terjemahkan teks UI Mandarin -> Indonesia tanpa merusak kode.
 *
 *   node translate.js extract   -> bikin zh_part1.json, zh_part2.json, ... (+ skipped.txt, locations.json)
 *   node translate.js gemini    -> terjemahkan otomatis via Gemini API (butuh GEMINI_API_KEY)
 *   node translate.js html      -> bikin tr_1.html, tr_2.html ... untuk diterjemahkan lewat Chrome
 *   node translate.js import    -> baca hasil terjemahan Chrome (jawab*.txt) -> id_partN.json
 *   node translate.js auto      -> terjemahkan semua zh_partN.json otomatis jadi id_partN.json
 *   node translate.js apply     -> baca id_part*.json lalu tulis balik ke file kode
 *
 * Hanya memakai paket "typescript" yang sudah ada di project Next.js ini.
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const SK = ts.SyntaxKind;

// ====== PENGATURAN (boleh diubah) ======
const DIRS = ['.'];                      // '.' = SELURUH repo (kecuali folder yang dikecualikan di bawah)
const SKIP_PATH = [/prompt/i];           // file yang namanya cocok dilewati (biasanya prompt AI)
const MAX_LEN = 200;                     // string lebih panjang dari ini dianggap prompt -> dilewati
const CHUNK = 250;                       // jumlah string per file zh_partN.json
// Istilah yang harus selalu diterjemahkan persis begini (isi teks UTUH). Tambah sesukamu.
const GLOSSARY = {
  '朋友圈': 'Momen', '世界书': 'Lorebook', '角色卡': 'Kartu Karakter', '预设': 'Preset',
  '设置': 'Pengaturan', '确定': 'OK', '取消': 'Batal', '保存': 'Simpan', '删除': 'Hapus',
};
// =======================================

const CJK = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const ATTR_SKIP = new Set(['key', 'id', 'className', 'href', 'src', 'name', 'type', 'value', 'htmlFor', 'role', 'variant', 'size', 'rel', 'target', 'method']);
const LOGIC_CALL = /\.(includes|indexOf|lastIndexOf|startsWith|endsWith|match|matchAll|test|search|split|replace|replaceAll|localeCompare)$/;
const CMP = new Set([SK.EqualsEqualsEqualsToken, SK.ExclamationEqualsEqualsToken, SK.EqualsEqualsToken, SK.ExclamationEqualsToken]);

function listFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.next' || e.name === 'android-shell' || e.name === 'public' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts') && !SKIP_PATH.some(r => r.test(p))) out.push(p);
  }
  return out;
}

function templateOwner(node) {
  let n = node.parent;
  if (n && n.kind === SK.TemplateSpan) n = n.parent;
  return n && n.parent;
}

function skipReason(node, sf) {
  const p = node.parent;
  if (!p) return null;
  switch (p.kind) {
    case SK.ImportDeclaration: case SK.ExportDeclaration: return 'import/export';
    case SK.LiteralType: return 'tipe TypeScript';
    case SK.CaseClause: return 'case switch';
    case SK.ComputedPropertyName: return 'key objek';
    case SK.ElementAccessExpression: if (p.argumentExpression === node) return 'obj["..."]'; break;
    case SK.BinaryExpression: if (CMP.has(p.operatorToken.kind)) return 'perbandingan (===)'; break;
    case SK.PropertyAssignment: case SK.PropertySignature: case SK.PropertyDeclaration:
    case SK.MethodDeclaration: case SK.EnumMember:
      if (p.name === node) return 'nama properti'; break;
    case SK.TaggedTemplateExpression: return 'tagged template';
    case SK.CallExpression: {
      const e = p.expression.getText(sf);
      if (LOGIC_CALL.test(e) || e === 'RegExp') return 'fungsi logika';
      if (e.startsWith('console.')) return 'console';
      break;
    }
    case SK.NewExpression:
      if (p.expression.getText(sf) === 'RegExp') return 'RegExp';
      break;
    case SK.ArrayLiteralExpression: {
      const g = p.parent;
      if (g && g.kind === SK.PropertyAccessExpression && /^(includes|indexOf)$/.test(g.name.getText(sf))) return 'array pembanding';
      break;
    }
    case SK.JsxAttribute: {
      const n = p.name.getText(sf);
      if (ATTR_SKIP.has(n) || n.startsWith('data-')) return 'atribut JSX ' + n;
      break;
    }
  }
  if (node.kind === SK.TemplateHead || node.kind === SK.TemplateMiddle || node.kind === SK.TemplateTail || node.kind === SK.NoSubstitutionTemplateLiteral) {
    const o = node.kind === SK.NoSubstitutionTemplateLiteral ? null : templateOwner(node);
    if (o && o.kind === SK.TaggedTemplateExpression) return 'tagged template';
  }
  return null;
}

const jsxEsc = t => t.replace(/[{}<>]/g, c => ({ '{': '{"{"}', '}': '{"}"}', '<': '&lt;', '>': '&gt;' })[c]);

function collect(file, text) {
  const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const items = [], skipped = [];
  const lineOf = pos => sf.getLineAndCharacterOfPosition(pos).line + 1;

  function add(start, end, key, enc, node) {
    if (!CJK.test(key)) return;
    const line = lineOf(node.getStart(sf));
    const reason = skipReason(node, sf) || (key.length > MAX_LEN ? 'terlalu panjang (mungkin prompt)' : null);
    if (reason) skipped.push({ file, line, reason, text: key.slice(0, 80) });
    else items.push({ start, end, key, enc, line });
  }

  function visit(node) {
    const k = node.kind;
    if (k === SK.StringLiteral) {
      const s = node.getStart(sf), e = node.end, q = text[s];
      if (node.parent.kind === SK.JsxAttribute) {
        const ent = q === '"' ? '&quot;' : '&apos;';
        add(s + 1, e - 1, text.slice(s + 1, e - 1), t => t.split(q).join(ent), node);
      } else {
        add(s + 1, e - 1, node.text, t => t.replace(/\\/g, '\\\\').split(q).join('\\' + q).replace(/\r?\n/g, '\\n'), node);
      }
    } else if (k === SK.NoSubstitutionTemplateLiteral || k === SK.TemplateHead || k === SK.TemplateMiddle || k === SK.TemplateTail) {
      const s = node.getStart(sf), e = node.end;
      const a = s + 1, b = (k === SK.NoSubstitutionTemplateLiteral || k === SK.TemplateTail) ? e - 1 : e - 2;
      const padL = k === SK.TemplateMiddle || k === SK.TemplateTail;   // menempel ke ${...} di kiri
      const padR = k === SK.TemplateHead || k === SK.TemplateMiddle;   // menempel ke ${...} di kanan
      add(a, b, text.slice(a, b), t => {
        t = t.replace(/(?<!\\)`/g, '\\`').replace(/(?<!\\)\$\{/g, '\\${');
        if (padL && !/^\s/.test(t)) t = ' ' + t;   // bahasa Mandarin tanpa spasi, Indonesia butuh spasi
        if (padR && !/\s$/.test(t)) t = t + ' ';
        return t;
      }, node);
    } else if (k === SK.JsxText) {
      const raw = text.slice(node.pos, node.end);
      const m = raw.match(/^(\s*)([\s\S]*?)(\s*)$/);
      const a = node.pos + m[1].length, b = a + m[2].length;
      const sib = node.parent.children || [];
      const i = sib.indexOf(node);
      const padL = i > 0 && !/^[ \t]+$/.test(m[1]);                 // ada elemen/{...} di kiri, tanpa spasi sebaris
      const padR = i >= 0 && i < sib.length - 1 && !/^[ \t]+$/.test(m[3]);
      add(a, b, m[2].replace(/\s*\n\s*/g, ' '),
        t => (padL ? '{" "}' : '') + jsxEsc(t.trim()) + (padR ? '{" "}' : ''), node);
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return { items, skipped };
}

function extract() {
  const files = DIRS.flatMap(d => listFiles(d));
  const keys = new Map(), locs = {}, skippedAll = [];
  for (const f of files) {
    const { items, skipped } = collect(f, fs.readFileSync(f, 'utf8'));
    skippedAll.push(...skipped);
    for (const it of items) {
      if (!keys.has(it.key)) keys.set(it.key, true);
      (locs[it.key] = locs[it.key] || []).push(`${f}:${it.line}`);
    }
  }
  const all = [...keys.keys()];
  for (const f of fs.readdirSync('.')) if (/^zh_part\d+\.json$/.test(f)) fs.unlinkSync(f);
  let n = 0;
  for (let i = 0; i < all.length; i += CHUNK) {
    const obj = {};
    for (const k of all.slice(i, i + CHUNK)) obj[k] = k;
    fs.writeFileSync(`zh_part${++n}.json`, JSON.stringify(obj, null, 1), 'utf8');
  }
  fs.writeFileSync('locations.json', JSON.stringify(locs, null, 1), 'utf8');
  fs.writeFileSync('skipped.txt', skippedAll.map(s => `${s.file}:${s.line}  [${s.reason}]  ${s.text}`).join('\n'), 'utf8');
  console.log(`File discan : ${files.length}`);
  console.log(`String unik : ${all.length}  -> ${n} file zh_partN.json`);
  console.log(`Dilewati    : ${skippedAll.length} (lihat skipped.txt)`);
}

function apply() {
  const map = {};
  const jf = fs.readdirSync('.').filter(f => /^id(_part\d+)?\.json$/.test(f));
  if (!jf.length) { console.error('Tidak ada id_partN.json / id.json di folder ini.'); process.exit(1); }
  for (const f of jf) Object.assign(map, JSON.parse(fs.readFileSync(f, 'utf8')));
  console.log(`Terjemahan dimuat: ${Object.keys(map).length} string dari ${jf.length} file`);

  const files = DIRS.flatMap(d => listFiles(d));
  let changedFiles = 0, replaced = 0, failed = [];
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const { items } = collect(f, text);
    const edits = items.filter(it => typeof map[it.key] === 'string' && map[it.key].trim() && map[it.key] !== it.key)
      .sort((a, b) => b.start - a.start);
    if (!edits.length) continue;
    let out = text;
    for (const it of edits) out = out.slice(0, it.start) + it.enc(map[it.key]) + out.slice(it.end);
    const diag = ts.transpileModule(out, {
      reportDiagnostics: true, fileName: f,
      compilerOptions: { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ES2020 },
    }).diagnostics || [];
    if (diag.length) { failed.push(f + ' -> ' + ts.flattenDiagnosticMessageText(diag[0].messageText, '\n')); continue; }
    fs.writeFileSync(f, out, 'utf8');
    changedFiles++; replaced += edits.length;
  }
  console.log(`Selesai: ${replaced} teks diganti di ${changedFiles} file.`);
  if (failed.length) {
    console.log('\nFile ini TIDAK diubah karena hasilnya error sintaks (kirim ke Claude):');
    failed.forEach(x => console.log(' - ' + x));
  }
}

function sortedParts() {
  return fs.readdirSync('.').filter(f => /^zh_part\d+\.json$/.test(f)).sort((a, b) => parseInt(a.match(/\d+/)) - parseInt(b.match(/\d+/)));
}
function loadCache() {
  const c = fs.existsSync('id_cache.json') ? JSON.parse(fs.readFileSync('id_cache.json', 'utf8')) : {};
  for (const k of Object.keys(c)) if (c[k] === k) delete c[k];   // buang hasil gagal
  return c;
}
function writeParts(parts, cache) {
  for (const f of parts) {
    const o = {};
    for (const k of Object.keys(JSON.parse(fs.readFileSync(f, 'utf8')))) o[k] = cache[k] != null ? cache[k] : k;
    fs.writeFileSync(f.replace('zh_', 'id_'), JSON.stringify(o, null, 1), 'utf8');
  }
}

// ---- mode "html": bikin halaman HTML untuk diterjemahkan lewat Chrome ----
const ROWS = 400;   // baris per halaman
function html() {
  const parts = sortedParts();
  if (!parts.length) { console.error('Jalankan dulu: node translate.js extract'); process.exit(1); }
  const cache = loadCache();
  const all = parts.flatMap(f => Object.keys(JSON.parse(fs.readFileSync(f, 'utf8'))));
  const map = {}, todo = [];
  all.forEach((k, i) => {
    const id = i + 1;
    map[id] = k;
    if (GLOSSARY[k.trim()]) cache[k] = GLOSSARY[k.trim()];
    if (!(k in cache)) todo.push(id);
  });
  fs.writeFileSync('id_cache.json', JSON.stringify(cache), 'utf8');
  fs.writeFileSync('tr_map.json', JSON.stringify(map), 'utf8');
  for (const f of fs.readdirSync('.')) if (/^tr_\d+\.html$/.test(f)) fs.unlinkSync(f);
  const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r?\n/g, ' ');
  let n = 0;
  for (let i = 0; i < todo.length; i += ROWS) {
    const rows = todo.slice(i, i + ROWS).map(id => `<tr><td>${String(id).padStart(5, '0')}</td><td>${esc(map[id])}</td></tr>`).join('\n');
    fs.writeFileSync(`tr_${++n}.html`, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>tr_${n}</title></head><body><table border="1" cellpadding="4">\n${rows}\n</table></body></html>`, 'utf8');
  }
  console.log(`Perlu diterjemahkan: ${todo.length} string (sudah selesai: ${Object.keys(cache).length})`);
  console.log(`Dibuat ${n} halaman: tr_1.html ... tr_${n}.html`);
}

// ---- mode "import": baca hasil terjemahan Chrome yang kamu paste ke jawab*.txt ----
function importTr() {
  if (!fs.existsSync('tr_map.json')) { console.error('Jalankan dulu: node translate.js html'); process.exit(1); }
  const map = JSON.parse(fs.readFileSync('tr_map.json', 'utf8'));
  const files = fs.readdirSync('.').filter(f => /^jawab.*\.txt$/.test(f));
  if (!files.length) { console.error('Tidak ada file jawab*.txt di folder ini.'); process.exit(1); }
  const cache = loadCache();
  let got = 0, bad = 0;
  for (const f of files) {
    for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const m = line.match(/^\s*(\d{1,6})\s+(\S[\s\S]*?)\s*$/);
      const key = m && map[parseInt(m[1], 10)];
      if (!key) { bad++; continue; }
      const lead = (key.match(/^\s*/) || [''])[0], trail = (key.match(/\s*$/) || [''])[0];
      cache[key] = lead + m[2].trim() + trail;
      got++;
    }
  }
  fs.writeFileSync('id_cache.json', JSON.stringify(cache), 'utf8');
  const parts = sortedParts();
  writeParts(parts, cache);
  const all = parts.flatMap(f => Object.keys(JSON.parse(fs.readFileSync(f, 'utf8'))));
  const left = all.filter(k => !(k in cache)).length;
  console.log(`Terbaca: ${got} baris dari ${files.length} file. Baris tak dikenali: ${bad}.`);
  console.log(left ? `Masih belum diterjemahkan: ${left}. Jalankan 'node translate.js html' lagi untuk halaman sisanya.` : 'Semua sudah diterjemahkan. Sekarang jalankan: node translate.js apply');
}

// ---- mode "gemini": terjemahan otomatis lewat Gemini API (gratis, butuh API key dari aistudio.google.com) ----
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function gemini() {
  const KEY = process.env.GEMINI_API_KEY;
  const MODEL = process.env.GEMINI_MODEL || 'gemini-flash-lite-latest';
  if (!KEY) { console.error('API key belum diisi. Ketik dulu:  export GEMINI_API_KEY="isi-key-kamu"'); process.exit(1); }
  const parts = sortedParts();
  if (!parts.length) { console.error('Jalankan dulu: node translate.js extract'); process.exit(1); }
  const cache = loadCache();
  const todo = [];
  for (const f of parts) for (const k of Object.keys(JSON.parse(fs.readFileSync(f, 'utf8')))) {
    if (GLOSSARY[k.trim()]) cache[k] = GLOSSARY[k.trim()];
    else if (!(k in cache)) todo.push(k);
  }
  const save = () => fs.writeFileSync('id_cache.json', JSON.stringify(cache), 'utf8');
  save();
  console.log(`Model: ${MODEL}`);
  console.log(`Perlu diterjemahkan: ${todo.length} string (sudah selesai: ${Object.keys(cache).length})`);

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
  async function translateBatch(list) {
    const prompt = 'Translate each item of this JSON array from Chinese to Indonesian. They are UI texts of a phone-simulator / chat app ' +
      '(menus, buttons, labels, messages). Keep code-like parts unchanged ({...}, \\n, &nbsp;, HTML tags, emoji, English words, numbers). ' +
      'Be short and natural, no explanations. Return ONLY a JSON array of strings with exactly ' + list.length + ' items, same order.\n\n' +
      JSON.stringify(list.map(x => x.trim()));
    const body = JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'ARRAY', items: { type: 'STRING' } }, temperature: 0.2 },
    });
    for (let attempt = 0; attempt < 4; attempt++) {
      let res;
      try {
        res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY }, body, signal: AbortSignal.timeout(60000) });
      } catch (e) { console.log(`  koneksi gagal (${e.message}), coba lagi...`); await sleep(5000); continue; }
      if (res.status === 429 || res.status === 503) {
        const wait = 20 * (attempt + 1);
        console.log(`  server sibuk / kena limit (${res.status}), menunggu ${wait} detik...`);
        await sleep(wait * 1000); continue;
      }
      if (!res.ok) {
        const msg = (await res.text()).slice(0, 400);
        console.error(`\nERROR dari Gemini (${res.status}):\n${msg}`);
        if (res.status === 404) console.error('Nama model tidak ketemu. Cek nama model di aistudio.google.com lalu:  export GEMINI_MODEL="nama-model"');
        if (res.status === 400 || res.status === 403) console.error('Cek API key-nya sudah benar dan tidak ada spasi/kutip yang kelebihan.');
        save(); process.exit(1);
      }
      const j = await res.json();
      const txt = ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).map(p => p.text || '').join('');
      try {
        const arr = JSON.parse(txt);
        if (Array.isArray(arr) && arr.length === list.length && arr.every(x => typeof x === 'string')) return arr;
      } catch (e) { /* jatuh ke pemecahan batch */ }
      if (list.length > 1) {   // jumlah tidak cocok -> pecah jadi dua
        const h = Math.ceil(list.length / 2);
        return [...await translateBatch(list.slice(0, h)), ...await translateBatch(list.slice(h))];
      }
      return [null];
    }
    throw new Error('QUOTA');
  }

  const BATCH = 40;
  let done = 0, skipped = 0;
  try {
    for (let i = 0; i < todo.length; i += BATCH) {
      const keys = todo.slice(i, i + BATCH);
      const out = await translateBatch(keys);
      keys.forEach((k, j) => {
        if (out[j] == null || !out[j].trim()) { skipped++; return; }
        const lead = (k.match(/^\s*/) || [''])[0], trail = (k.match(/\s*$/) || [''])[0];
        cache[k] = lead + out[j].trim() + trail;
      });
      done += keys.length;
      save();
      console.log(`  ${Math.min(done, todo.length)}/${todo.length} (${Math.round(100 * done / todo.length)}%)`);
      await sleep(4000);   // jeda supaya tidak kena limit per menit
    }
  } catch (e) {
    if (e.message !== 'QUOTA') throw e;
    save();
    console.log('\nBerhenti: kena limit terus. Kemungkinan kuota gratis hari ini habis.');
    console.log(`Progres AMAN: ${Object.keys(cache).length} string tersimpan. Jalankan lagi nanti / besok: node translate.js gemini`);
    return;
  }
  writeParts(parts, cache);
  console.log(skipped ? `\nSelesai, ${skipped} string dilewati. Jalankan sekali lagi untuk mengulangnya.` : '\nSelesai semua. Sekarang jalankan: node translate.js apply');
}

// ---- mode "auto": terjemahkan otomatis (layanan gratis, tanpa API key) ----
async function gt(text) {
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=id&dt=t&q=' + encodeURIComponent(text);
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const out = j[0].map(x => x[0]).join('');
      if (out) return out;
    } catch (e) { await new Promise(r => setTimeout(r, 1500 * (i + 1))); }
  }
  return null;
}

async function auto() {
  const parts = fs.readdirSync('.').filter(f => /^zh_part\d+\.json$/.test(f)).sort((a, b) => parseInt(a.match(/\d+/)) - parseInt(b.match(/\d+/)));
  if (!parts.length) { console.error('Jalankan dulu: node translate.js extract'); process.exit(1); }
  const cache = fs.existsSync('id_cache.json') ? JSON.parse(fs.readFileSync('id_cache.json', 'utf8')) : {};
  for (const k of Object.keys(cache)) if (cache[k] === k) delete cache[k];   // buang hasil gagal dari run sebelumnya
  const todo = [];
  for (const f of parts) for (const k of Object.keys(JSON.parse(fs.readFileSync(f, 'utf8')))) if (!(k in cache)) todo.push(k);
  console.log(`Perlu diterjemahkan: ${todo.length} string (sudah selesai sebelumnya: ${Object.keys(cache).length})`);
  let done = 0, idx = 0, streak = 0, blocked = false;
  const save = () => fs.writeFileSync('id_cache.json', JSON.stringify(cache), 'utf8');
  async function worker() {
    while (idx < todo.length && !blocked) {
      const k = todo[idx++];
      const lead = (k.match(/^\s*/) || [''])[0], trail = (k.match(/\s*$/) || [''])[0];
      let t = GLOSSARY[k.trim()] || await gt(k.trim());
      if (t == null) {                       // gagal: JANGAN disimpan, biar dicoba lagi nanti
        if (++streak >= 8) blocked = true;
        continue;
      }
      streak = 0;
      cache[k] = lead + t.trim() + trail;
      if (++done % 20 === 0) { process.stdout.write(`\r  ${done}/${todo.length}   `); }
      if (done % 100 === 0) save();
      await new Promise(r => setTimeout(r, 100));
    }
  }
  await Promise.all([1, 2].map(worker));
  save();
  console.log('');
  if (blocked) {
    console.log('\nLayanan terjemahan memblokir sementara (terlalu banyak permintaan).');
    console.log(`Progres AMAN: ${Object.keys(cache).length} string sudah tersimpan.`);
    console.log('Tunggu 15-30 menit, lalu jalankan lagi: node translate.js auto  (dia lanjut dari yang tersisa)');
    return;
  }
  const fail = todo.length - done;
  writeParts(parts, cache);
  console.log(fail ? `Selesai, tapi ${fail} string gagal. Jalankan 'node translate.js auto' sekali lagi untuk mengulang yang gagal.` : 'Selesai semua. Sekarang jalankan: node translate.js apply');
}

const mode = process.argv[2];
if (mode === 'extract') extract();
else if (mode === 'auto') auto();
else if (mode === 'gemini') gemini();
else if (mode === 'html') html();
else if (mode === 'import') importTr();
else if (mode === 'apply') apply();
else console.log('Pakai: node translate.js extract | gemini | html | import | auto | apply');
