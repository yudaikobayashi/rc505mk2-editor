import { parse, write, bytesToText, textToBytes, pickCurrent } from './rc0.js';
import { FX_TYPES, FX_PARAMS } from './fxdefs.js';
import { enc } from './enc.js';

// ---------------------------------------------------------------- state
const S = {
  dir: null,          // DATA folder handle
  mems: new Map(),    // no -> { cur: {name,text,doc}, other }
  edits: new Map(),   // no -> Map(key -> number)
  sel: 1,
  tab: 'ifx',
  bank: { ifx: null, tfx: null }, // shown bank; null = the memory's start bank
  slot: { ifx: 'A', tfx: 'A' },
  confirm: false,
  msg: '',
};

const BANKS = ['A', 'B', 'C', 'D'];
const INSERT = {
  ifx: ['ALL', 'MIC1', 'MIC2', 'INST1-L', 'INST1-R', 'INST2-L', 'INST2-R'],
  tfx: ['ALL', 'TRACK1', 'TRACK2', 'TRACK3', 'TRACK4', 'TRACK5'],
};
const typeName = (ctx, i) => (FX_TYPES[ctx].find(t => t[0] === i)?.[1] ?? `?${i}`);
const pretty = n => n.replace(/_V505V2$/, ' 1').replace(/_/g, ' ');

// ---------------------------------------------------------------- values
const mem = () => S.mems.get(S.sel);
function orig(no, key) {
  return S.mems.get(no)?.cur.doc.fields.get(key)?.value;
}
function val(key, no = S.sel) {
  const e = S.edits.get(no);
  return e && e.has(key) ? e.get(key) : orig(no, key);
}
const has = key => mem()?.cur.doc.fields.has(key);
function put(key, v, no = S.sel) {
  if (!S.edits.has(no)) S.edits.set(no, new Map());
  const e = S.edits.get(no);
  if (v === orig(no, key)) e.delete(key); else e.set(key, v);
  if (!e.size) S.edits.delete(no);
}
function set(key, v, no = S.sel) {
  put(key, v, no);
  render();
}
const changed = key => S.edits.get(S.sel)?.has(key);

// ---------------------------------------------------------------- files
async function readPair(dir, no) {
  const base = `MEMORY${String(no).padStart(3, '0')}`;
  const load = async n => {
    try {
      const f = await (await dir.getFileHandle(n)).getFile();
      const text = bytesToText(new Uint8Array(await f.arrayBuffer()));
      return { name: n, text, doc: parse(text) };
    } catch (e) {
      if (e.name === 'NotFoundError') return null;
      throw new Error(`${n}: ${e.message}`);
    }
  };
  const p = pickCurrent(await load(base + 'A.RC0'), await load(base + 'B.RC0'));
  return p.cur ? p : null;
}

async function openFolder() {
  let dir;
  try {
    dir = await window.showDirectoryPicker({ mode: 'readwrite' });
  } catch {
    return;
  }
  try { dir = await dir.getDirectoryHandle('DATA'); } catch { /* picked DATA itself */ }
  if (!dir.name.toUpperCase().includes('DATA') && !(await hasMemory(dir))) {
    S.msg = 'ROLAND か DATA フォルダーを選んでください';
    return render();
  }
  S.dir = dir;
  S.mems.clear();
  S.edits.clear();
  S.msg = '読み込み中…';
  render();
  for (let no = 1; no <= 99; no++) {
    const p = await readPair(dir, no);
    if (p) S.mems.set(no, p);
  }
  S.msg = '';
  if (!S.mems.has(S.sel)) S.sel = [...S.mems.keys()][0] ?? 1;
  render();
}

// Read-only preview: ?demo=<path of a DATA folder under this server>
async function openDemo(base) {
  S.msg = '読み込み中…';
  render();
  for (let no = 1; no <= 99; no++) {
    const files = await Promise.all(['A', 'B'].map(async c => {
      const n = `MEMORY${String(no).padStart(3, '0')}${c}.RC0`;
      const r = await fetch(`${base}/${n}`);
      if (!r.ok) return null;
      const text = bytesToText(new Uint8Array(await r.arrayBuffer()));
      return { name: n, text, doc: parse(text) };
    }));
    const p = pickCurrent(...files);
    if (p.cur) S.mems.set(no, p);
  }
  S.msg = '確認用（読み取り専用）';
  S.demo = true;
  render();
}

async function hasMemory(dir) {
  try { await dir.getFileHandle('MEMORY001A.RC0'); return true; } catch { return false; }
}

function partnerName(name) {
  return name.replace(/([AB])\.RC0$/i, (_, c) => (c.toUpperCase() === 'A' ? 'B' : 'A') + '.RC0');
}

function plan() {
  return [...S.edits.entries()].map(([no, e]) => {
    const p = S.mems.get(no);
    const count = Math.max(p.cur.doc.count, p.other?.doc.count ?? 0) + 1;
    return { no, e, p, count, target: p.other ? p.other.name : partnerName(p.cur.name) };
  });
}

async function save() {
  const done = [];
  try {
    for (const { no, e, p, count, target } of plan()) {
      const text = write(p.cur.text, p.cur.doc, e, count);
      parse(text); // must still read back
      const w = await (await S.dir.getFileHandle(target, { create: true })).createWritable();
      await w.write(textToBytes(text));
      await w.close();
      S.mems.set(no, await readPair(S.dir, no));
      S.edits.delete(no);
      done.push(target);
    }
    S.msg = `保存しました: ${done.join(', ')}`;
  } catch (err) {
    S.msg = `保存に失敗: ${err.message}（保存済み: ${done.join(', ') || 'なし'}）`;
  }
  S.confirm = false;
  render();
}

// ---------------------------------------------------------------- DOM helpers
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}

function toggle(key, labels = ['OFF', 'ON']) {
  const v = val(key);
  return h('button', {
    class: `tog${v ? ' on' : ''}${changed(key) ? ' chg' : ''}`,
    onclick: e => { e.stopPropagation(); set(key, v ? 0 : 1); },
  }, labels[v] ?? v);
}

function choice(key, labels, cls = '') {
  const v = val(key);
  const opts = labels.map((l, i) => h('option', { value: i, selected: i === v }, l));
  if (v >= labels.length) opts.push(h('option', { value: v, selected: true }, `?${v}`));
  return h('select', {
    class: `${cls}${changed(key) ? ' chg' : ''}`,
    onclick: e => e.stopPropagation(),
    onchange: e => set(key, Number(e.target.value)),
  }, opts);
}

function segmented(key, labels) {
  const v = val(key);
  return h('div', { class: `seg${changed(key) ? ' chg' : ''}` },
    labels.map((l, i) => h('button', { class: i === v ? 'on' : '', onclick: () => set(key, i) }, l)));
}

function numberCtl(key, e) {
  const v = val(key);
  const max = Math.max(e.max, v);
  const out = h('span', { class: 'shown' }, e.show(v));
  const range = h('input', {
    type: 'range', min: e.min, max, step: 1, value: v,
    oninput: ev => { out.textContent = e.show(Number(ev.target.value)); },
    onchange: ev => set(key, Number(ev.target.value)),
  });
  return h('div', { class: `num${changed(key) ? ' chg' : ''}` }, range, out,
    e.guess ? h('span', { class: 'guess', title: '範囲・表示は未確認' }, '?') : null);
}

function paramRow(key, p) {
  if (!has(key)) return null;
  const e = enc(p.enc);
  return h('div', { class: 'row' },
    h('label', {}, p.name),
    e.labels ? choice(key, e.labels) : numberCtl(key, e));
}

// ---------------------------------------------------------------- views
function fxView(ctx) {
  const start = val(`${ctx}/SETUP|A`);
  const bank = S.bank[ctx] ?? BANKS[start] ?? 'A';
  const slot = S.slot[ctx];

  const bankTabs = h('div', { class: 'banks' }, BANKS.map((b, i) =>
    h('button', {
      class: `bank${b === bank ? ' sel' : ''}${val(`${ctx}/${b}|A`) ? '' : ' off'}`,
      onclick: () => { S.bank[ctx] = b; render(); },
    }, `BANK ${b}`, i === start ? h('span', { class: 'start', title: 'メモリーを呼び出したときのバンク' }, '●') : null)));

  const bankRow = h('div', { class: 'bankrow' },
    h('span', {}, 'SW'), toggle(`${ctx}/${bank}|A`),
    h('span', {}, 'MODE'), segmented(`${ctx}/${bank}|B`, ['SINGLE', 'MULTI']),
    h('span', {}, 'FX TARGET'), segmented(`${ctx}/${bank}|C`, BANKS),
    BANKS.indexOf(bank) === start ? h('span', { class: 'muted' }, '呼び出し時のバンク')
      : h('button', { class: 'link', onclick: () => set(`${ctx}/SETUP|A`, BANKS.indexOf(bank)) }, '呼び出し時のバンクにする'));

  const types = FX_TYPES[ctx].map(([i, n]) => [i, pretty(n)]);
  const cards = h('div', { class: 'cards' }, BANKS.map(s => {
    const base = `${ctx}/${bank}${s}`;
    const t = val(`${base}|C`);
    const typeSel = h('select', {
      class: changed(`${base}|C`) ? 'chg' : '',
      onclick: e => e.stopPropagation(),
      onchange: e => set(`${base}|C`, Number(e.target.value)),
    }, types.map(([i, n]) => h('option', { value: i, selected: i === t }, n)));
    return h('div', {
      class: `card${s === slot ? ' sel' : ''}${val(`${base}|A`) ? ' on' : ''}`,
      onclick: () => { S.slot[ctx] = s; render(); },
    }, h('div', { class: 'cardtop' }, h('b', {}, s), toggle(`${base}|A`)), typeSel);
  }));

  const base = `${ctx}/${bank}${slot}`;
  const tname = typeName(ctx, val(`${base}|C`));
  const params = FX_PARAMS[tname] ?? [];
  const seq = FX_PARAMS[`${tname}_SEQ`] && has(`${ctx}/${bank}${slot}_${tname}_SEQ|A`)
    ? h('details', {}, h('summary', {}, 'SEQUENCER'),
      FX_PARAMS[`${tname}_SEQ`].map(p => paramRow(`${ctx}/${bank}${slot}_${tname}_SEQ|${p.tag}`, p)))
    : null;
  const detail = h('div', { class: 'detail' },
    h('h3', {}, `${bank}-${slot}  ${pretty(tname)}`),
    h('div', { class: 'row' }, h('label', {}, 'SW MODE'), segmented(`${base}|B`, ['TOGGLE', 'MOMENT'])),
    h('div', { class: 'row' }, h('label', {}, 'INSERT'), choice(`${base}|D`, INSERT[ctx])),
    h('hr'),
    params.map(p => paramRow(`${ctx}/${bank}${slot}_${tname}|${p.tag}`, p)),
    seq);

  return [bankTabs, bankRow, cards, detail];
}

function nameOf(no) {
  return Array.from('ABCDEFGHIJKL', t => String.fromCharCode(val(`mem/NAME|${t}`, no) ?? 32)).join('');
}

function memoryView() {
  const name = nameOf(S.sel);
  const nameIn = h('input', {
    class: `name${'ABCDEFGHIJKL'.split('').some(t => changed(`mem/NAME|${t}`)) ? ' chg' : ''}`,
    value: name.trimEnd(), maxLength: 12,
    onchange: e => {
      const s = e.target.value.replace(/[^\x20-\x7e]/g, '').padEnd(12, ' ').slice(0, 12);
      [...'ABCDEFGHIJKL'].forEach((t, i) => put(`mem/NAME|${t}`, s.charCodeAt(i)));
      render();
    },
  });
  const tempo = val('mem/MASTER|A');
  const tempoIn = h('input', {
    type: 'number', min: 40, max: 300, step: 0.1, value: (tempo / 10).toFixed(1),
    class: changed('mem/MASTER|A') ? 'chg' : '',
    onchange: e => {
      const t = Math.round(Number(e.target.value) * 10);
      if (!(t >= 400 && t <= 3000)) return render();
      // B = samples per 4/4 measure at 44.1 kHz; matches A in every memory without a recording
      put('mem/MASTER|B', Math.round(44100 * 240 * 10 / t));
      set('mem/MASTER|A', t);
    },
  });
  const recorded = [1, 2, 3, 4, 5].some(t => val(`mem/TRACK${t}|W`));
  return [
    h('div', { class: 'row' }, h('label', {}, 'NAME'), nameIn),
    h('div', { class: 'row' }, h('label', {}, 'TEMPO'), tempoIn,
      recorded ? h('span', { class: 'warn' }, '録音のあるメモリーです。テンポの変更は録音に合わないことがあります') : null),
    h('div', { class: 'row' }, h('label', {}, 'TRACK FX'),
      h('div', { class: 'tracks' }, [1, 2, 3, 4, 5].map(t => h('span', {}, `${t}`, toggle(`mem/TRACK${t}|H`))))),
  ];
}

function list() {
  return h('nav', { class: 'list' }, [...S.mems.keys()].map(no => {
    const n = nameOf(no).trimEnd();
    const dflt = n === `Memory${String(no).padStart(2, '0')}`;
    return h('button', {
      class: `item${no === S.sel ? ' sel' : ''}${dflt ? ' dim' : ''}`,
      onclick: () => { S.sel = no; S.bank = { ifx: null, tfx: null }; render(); },
    }, h('span', { class: 'no' }, String(no).padStart(2, '0')), h('span', {}, n),
    S.edits.has(no) ? h('span', { class: 'dot' }, '●') : null);
  }));
}

function confirmPanel() {
  const items = plan();
  return h('div', { class: 'confirm' },
    h('p', {}, '次のファイルに書き込みます。'),
    h('ul', {}, items.map(x => h('li', {}, `${String(x.no).padStart(2, '0')} ${nameOf(x.no).trimEnd()} → ${x.target}（${x.e.size}項目）`))),
    h('button', { class: 'primary', onclick: save }, '書き込む'),
    h('button', { onclick: () => { S.confirm = false; render(); } }, 'やめる'));
}

function render() {
  const app = document.getElementById('app');
  const n = S.edits.size;
  const header = h('header', {},
    h('button', { onclick: openFolder }, S.dir ? `📁 ${S.dir.name}` : 'フォルダーを開く'),
    h('span', { class: 'msg' }, S.msg),
    n ? h('button', { onclick: () => { S.edits.clear(); render(); } }, '変更を取り消す') : null,
    h('button', { class: 'primary', disabled: !n || S.demo, onclick: () => { S.confirm = true; render(); } }, n ? `保存（${n}）` : '保存'));
  if (!S.mems.size) {
    app.replaceChildren(header, h('main', { class: 'empty' }, 'RC-505mkII の ROLAND フォルダーを開いてください'));
    return;
  }
  const m = mem();
  const tabs = h('div', { class: 'tabs' }, [['ifx', 'INPUT FX'], ['tfx', 'TRACK FX'], ['mem', 'MEMORY']].map(([k, l]) =>
    h('button', { class: S.tab === k ? 'sel' : '', onclick: () => { S.tab = k; render(); } }, l)));
  const body = !m ? h('p', {}, 'このメモリーはありません')
    : S.tab === 'mem' ? memoryView() : fxView(S.tab);
  app.replaceChildren(header, h('div', { class: 'layout' }, list(),
    h('main', {},
      S.confirm ? confirmPanel() : null,
      h('h2', {}, h('span', { class: 'no' }, String(S.sel).padStart(2, '0')), nameOf(S.sel).trimEnd()),
      tabs, h('section', {}, body))));
}

const demo = new URLSearchParams(location.search).get('demo');
if (demo) openDemo(demo); else render();
