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
    S.msg = 'Pick the ROLAND or DATA folder.';
    return render();
  }
  S.dir = dir;
  S.mems.clear();
  S.edits.clear();
  S.msg = 'Loading...';
  render();
  const pairs = await Promise.all(Array.from({ length: 99 }, (_, i) => readPair(dir, i + 1)));
  pairs.forEach((p, i) => p && S.mems.set(i + 1, p));
  S.msg = '';
  if (!S.mems.has(S.sel)) S.sel = [...S.mems.keys()][0] ?? 1;
  render();
}

// Read-only preview: ?demo=<path of a DATA folder under this server>
async function openDemo(base) {
  S.msg = 'Loading...';
  render();
  const pairs = await Promise.all(Array.from({ length: 99 }, async (_, i) => {
    const files = await Promise.all(['A', 'B'].map(async c => {
      const n = `MEMORY${String(i + 1).padStart(3, '0')}${c}.RC0`;
      const r = await fetch(`${base}/${n}`);
      if (!r.ok) return null;
      const text = bytesToText(new Uint8Array(await r.arrayBuffer()));
      return { name: n, text, doc: parse(text) };
    }));
    return pickCurrent(...files);
  }));
  pairs.forEach((p, i) => p.cur && S.mems.set(i + 1, p));
  S.msg = 'Preview (read-only)';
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
    S.msg = `Saved: ${done.join(", ")}`;
  } catch (err) {
    S.msg = `Save failed: ${err.message} (saved: ${done.join(", ") || "none"})`;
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

// ---------------------------------------------------------------- controls (plain HTML only)
const mark = key => (changed(key) ? 'chg' : '');

function check(key) {
  return h('input', {
    type: 'checkbox', checked: !!val(key), class: mark(key),
    onclick: e => e.stopPropagation(),
    onchange: e => set(key, e.target.checked ? 1 : 0),
  });
}

function choice(key, labels) {
  const v = val(key);
  const opts = labels.map((l, i) => h('option', { value: i, selected: i === v }, l));
  if (v >= labels.length) opts.push(h('option', { value: v, selected: true }, `?${v}`));
  return h('select', {
    class: mark(key),
    onclick: e => e.stopPropagation(),
    onchange: e => set(key, Number(e.target.value)),
  }, opts);
}

// A plain <input type=range> with the shown value next to it.
function slider(key, e) {
  const v = val(key);
  const min = Math.min(e.min, v), max = Math.max(e.max, v);
  const out = h('span', { class: 'val' }, e.show(v));
  return h('span', { class: 'slider' },
    h('input', {
      type: 'range', min, max, step: 1, value: v, class: mark(key),
      oninput: ev => { out.textContent = e.show(Number(ev.target.value)); },
      onchange: ev => set(key, Number(ev.target.value)),
    }),
    out,
    e.guess ? h('span', { class: 'muted', title: 'Range or display not confirmed' }, ' (?)') : '');
}

function row(label, ctl) {
  return h('tr', {}, h('th', {}, label), h('td', {}, ctl));
}

function paramRow(key, p, fxName) {
  if (!has(key)) return null;
  const e = enc(p, fxName);
  return row(p.name, e.labels && e.labels.length <= 12 ? choice(key, e.labels) : slider(key, e));
}

// ---------------------------------------------------------------- views
function fxView(ctx) {
  const start = val(`${ctx}/SETUP|A`);
  const bank = S.bank[ctx] ?? BANKS[start] ?? 'A';
  const slot = S.slot[ctx];

  const bankBar = h('div', { class: 'bar' }, BANKS.map((b, i) =>
    h('button', {
      class: b === bank ? 'sel' : '',
      onclick: () => { S.bank[ctx] = b; render(); },
    }, `BANK ${b}${i === start ? ' (LOAD)' : ''}`)));

  const bankTable = h('table', {},
    row('SW', check(`${ctx}/${bank}|A`)),
    row('MODE', choice(`${ctx}/${bank}|B`, ['SINGLE', 'MULTI'])),
    row('FX TARGET', choice(`${ctx}/${bank}|C`, BANKS)),
    row('LOAD BANK', BANKS.indexOf(bank) === start ? 'Yes'
      : h('button', { onclick: () => set(`${ctx}/SETUP|A`, BANKS.indexOf(bank)) }, 'Make this the load bank')));

  const types = FX_TYPES[ctx].map(([i, n]) => [i, pretty(n)]);
  const slots = h('table', { class: 'slots' },
    h('tr', {}, h('th', {}, 'FX'), h('th', {}, 'SW'), h('th', {}, 'TYPE')),
    BANKS.map(s => {
      const base = `${ctx}/${bank}${s}`;
      const t = val(`${base}|C`);
      return h('tr', { class: s === slot ? 'sel' : '', onclick: () => { S.slot[ctx] = s; render(); } },
        h('td', {}, h('button', { onclick: () => { S.slot[ctx] = s; render(); } }, s)),
        h('td', {}, check(`${base}|A`)),
        h('td', {}, h('select', {
          class: mark(`${base}|C`),
          onclick: e => e.stopPropagation(),
          onchange: e => set(`${base}|C`, Number(e.target.value)),
        }, types.map(([i, n]) => h('option', { value: i, selected: i === t }, n)))));
    }));

  const base = `${ctx}/${bank}${slot}`;
  const tname = typeName(ctx, val(`${base}|C`));
  const seqKey = `${ctx}/${bank}${slot}_${tname}_SEQ`;
  const seq = FX_PARAMS[`${tname}_SEQ`] && has(`${seqKey}|A`)
    ? h('div', { class: 'col' }, h('h3', {}, `FX ${slot} SEQUENCER`),
      h('table', { class: 'params' }, FX_PARAMS[`${tname}_SEQ`].map(p => {
        const r = paramRow(`${seqKey}|${p.tag}`, p, `${tname}_SEQ`);
        // steps past SEQ MAX are not played
        const step = /^STEP (\d+)$/.exec(p.name);
        if (r && step && Number(step[1]) > val(`${seqKey}|F`) + 1) r.className = 'unused';
        return r;
      })))
    : null;

  return [
    bankBar,
    h('div', { class: 'cols' },
      h('div', { class: 'col' },
        h('h3', {}, `BANK ${bank}`), bankTable,
        h('h3', {}, `BANK ${bank}: FX A-D`), slots),
      h('div', { class: 'col' },
        h('h3', {}, `FX ${slot}: ${pretty(tname)}`),
        h('table', { class: 'params' },
          row('SW MODE', choice(`${base}|B`, ['TOGGLE', 'MOMENT'])),
          row('INSERT', choice(`${base}|D`, INSERT[ctx])),
          (FX_PARAMS[tname] ?? []).map(p => paramRow(`${ctx}/${bank}${slot}_${tname}|${p.tag}`, p, tname)))),
      seq ?? h('div', { class: 'col' })),
  ];
}

function nameOf(no) {
  return Array.from('ABCDEFGHIJKL', t => String.fromCharCode(val(`mem/NAME|${t}`, no) ?? 32)).join('');
}

function memoryView() {
  const nameChanged = [...'ABCDEFGHIJKL'].some(t => changed(`mem/NAME|${t}`));
  const nameIn = h('input', {
    value: nameOf(S.sel).trimEnd(), maxLength: 12, size: 14, class: nameChanged ? 'chg' : '',
    onchange: e => {
      const s = e.target.value.replace(/[^\x20-\x7e]/g, '').padEnd(12, ' ').slice(0, 12);
      [...'ABCDEFGHIJKL'].forEach((t, i) => put(`mem/NAME|${t}`, s.charCodeAt(i)));
      render();
    },
  });
  const tempo = val('mem/MASTER|A');
  const tempoIn = h('input', {
    type: 'number', min: 40, max: 300, step: 0.1, value: (tempo / 10).toFixed(1), class: mark('mem/MASTER|A'),
    onchange: e => {
      const t = Math.round(Number(e.target.value) * 10);
      if (!(t >= 400 && t <= 3000)) return render();
      // B = samples per 4/4 measure at 44.1 kHz; equals this in every memory without a recording
      put('mem/MASTER|B', Math.round(44100 * 240 * 10 / t));
      set('mem/MASTER|A', t);
    },
  });
  const recorded = [1, 2, 3, 4, 5].some(t => val(`mem/TRACK${t}|W`));
  return h('table', {},
    row('NAME', nameIn),
    row('TEMPO', [tempoIn, recorded ? h('span', { class: 'muted' }, ' Has recorded phrases') : '']),
    [1, 2, 3, 4, 5].map(t => row(`TRACK${t} FX`, check(`mem/TRACK${t}|H`))));
}

function list() {
  return h('nav', {}, [...S.mems.keys()].map(no => {
    const n = nameOf(no).trimEnd();
    const unused = n === `Memory${String(no).padStart(2, '0')}`;
    return h('div', {},
      h('button', {
        class: no === S.sel ? 'sel' : unused ? 'unused' : '',
        onclick: () => { S.sel = no; S.bank = { ifx: null, tfx: null }; render(); },
      }, `${String(no).padStart(2, '0')} ${n}${S.edits.has(no) ? ' *' : ''}`));
  }));
}

function confirmPanel() {
  return h('div', { class: 'confirm' },
    h('p', {}, 'Write these files:'),
    h('ul', {}, plan().map(x => h('li', {},
      `${String(x.no).padStart(2, '0')} ${nameOf(x.no).trimEnd()} -> ${x.target} (${x.e.size} values, count ${x.count.toString(16).toUpperCase().padStart(4, '0')})`))),
    h('button', { onclick: save }, 'Write'), ' ',
    h('button', { onclick: () => { S.confirm = false; render(); } }, 'Cancel'));
}

function render() {
  const app = document.getElementById('app');
  const n = S.edits.size;
  const header = h('header', {},
    h('button', { onclick: openFolder }, S.dir ? `Folder: ${S.dir.name}` : 'Open folder'), ' ',
    h('button', { disabled: !n || S.demo, onclick: () => { S.confirm = true; render(); } }, `Save (${n})`), ' ',
    h('button', { disabled: !n, onclick: () => { S.edits.clear(); render(); } }, 'Revert'), ' ',
    h('span', { class: 'muted' }, S.msg));
  if (!S.mems.size) {
    app.replaceChildren(header, h('p', {}, 'Open the ROLAND folder of the RC-505mkII.'));
    return;
  }
  const tabs = h('div', { class: 'bar tabs' }, [['ifx', 'INPUT FX'], ['tfx', 'TRACK FX'], ['mem', 'MEMORY']].map(([k, l]) =>
    h('button', { class: S.tab === k ? 'sel' : '', onclick: () => { S.tab = k; render(); } }, l)));
  const body = !mem() ? h('p', {}, 'No such memory.') : S.tab === 'mem' ? memoryView() : fxView(S.tab);
  // keep the scroll positions across a re-render
  const navTop = app.querySelector('nav')?.scrollTop ?? 0;
  const mainTop = app.querySelector('main')?.scrollTop ?? 0;
  app.replaceChildren(header, h('div', { class: 'layout' }, list(),
    h('main', {},
      S.confirm ? confirmPanel() : null,
      h('h2', {}, `MEMORY ${String(S.sel).padStart(2, '0')}: ${nameOf(S.sel).trimEnd()}`),
      tabs, body)));
  app.querySelector('nav').scrollTop = navTop;
  app.querySelector('main').scrollTop = mainTop;
}

const demo = new URLSearchParams(location.search).get('demo');
if (demo) openDemo(demo); else render();
