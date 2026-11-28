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

// ON/OFF: a plain button that says its state, fixed width, filled when ON.
function check(key) {
  const on = !!val(key);
  return h('button', {
    class: `onoff${on ? ' on' : ''} ${mark(key)}`,
    'aria-pressed': on ? 'true' : 'false',
    onclick: e => { e.stopPropagation(); set(key, on ? 0 : 1); },
  }, on ? 'ON' : 'OFF');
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
  const out = h('output', {}, e.show(v));
  return h('div', { class: `slider ${mark(key)}` },
    h('input', {
      type: 'range', min, max, step: 1, value: v,
      oninput: ev => { out.textContent = e.show(Number(ev.target.value)); },
      onchange: ev => set(key, Number(ev.target.value)),
    }),
    out);
}

function field(label, ctl, opts = {}) {
  return h('div', { class: `field${opts.off ? ' off' : ''}` },
    h('label', {}, label, opts.guess ? h('sup', { title: 'Range or display not confirmed' }, '?') : null),
    ctl);
}

function paramField(key, p, fxName, opts = {}) {
  if (!has(key)) return null;
  const e = enc(p, fxName);
  const onOff = e.labels && e.labels.length === 2 && e.labels[0] === 'OFF' && e.labels[1] === 'ON';
  const ctl = onOff ? check(key) : e.labels && e.labels.length <= 12 ? choice(key, e.labels) : slider(key, e);
  return field(p.name, ctl, { ...opts, guess: e.guess });
}

const panel = (title, ...body) => h('section', { class: 'panel' }, h('h3', {}, title), ...body);

// ---------------------------------------------------------------- views
function fxView(ctx) {
  const start = val(`${ctx}/SETUP|A`);
  const bank = S.bank[ctx] ?? BANKS[start] ?? 'A';
  const slot = S.slot[ctx];

  // Like the unit: the [A]-[D] buttons pick the bank, and the selected bank lights blue.
  const bankBar = h('div', { class: 'banks' },
    h('span', { class: 'banklabel' }, 'BANK'),
    BANKS.map(b => h('button', {
      class: b === bank ? 'sel' : '',
      onclick: () => { S.bank[ctx] = b; render(); },
    }, b)));

  const bankPanel = panel(`Bank ${bank}`,
    field('SW', check(`${ctx}/${bank}|A`)),
    field('MODE', choice(`${ctx}/${bank}|B`, ['SINGLE', 'MULTI'])),
    field('FX TARGET', choice(`${ctx}/${bank}|C`, BANKS)),
    field('BANK AT LOAD', choice(`${ctx}/SETUP|A`, BANKS)));

  const types = FX_TYPES[ctx].map(([i, n]) => [i, pretty(n)]);
  const slotsPanel = panel('FX',
    h('div', { class: 'slots' }, BANKS.map(s => {
      const base = `${ctx}/${bank}${s}`;
      const t = val(`${base}|C`);
      const pick = () => { S.slot[ctx] = s; render(); };
      return h('div', { class: `slot${s === slot ? ' sel' : ''}${val(`${base}|A`) ? ' on' : ''}`, onclick: pick },
        // pink = FX TARGET, the FX the [INPUT FX]/[TRACK FX] knob controls (as on the unit)
        h('button', {
          class: `letter${BANKS[val(`${ctx}/${bank}|C`)] === s ? ' target' : ''}`,
          title: BANKS[val(`${ctx}/${bank}|C`)] === s ? 'FX TARGET' : '',
          onclick: pick,
        }, s),
        check(`${base}|A`),
        h('select', {
          class: mark(`${base}|C`),
          onclick: e => e.stopPropagation(),
          onchange: e => set(`${base}|C`, Number(e.target.value)),
        }, types.map(([i, n]) => h('option', { value: i, selected: i === t }, n))));
    })));

  const base = `${ctx}/${bank}${slot}`;
  const tname = typeName(ctx, val(`${base}|C`));
  const fxPanel = panel(`FX ${slot} · ${pretty(tname)}`,
    field('SW MODE', choice(`${base}|B`, ['TOGGLE', 'MOMENT'])),
    field('INSERT', choice(`${base}|D`, INSERT[ctx])),
    h('hr'),
    (FX_PARAMS[tname] ?? []).map(p => paramField(`${ctx}/${bank}${slot}_${tname}|${p.tag}`, p, tname)));

  const seqKey = `${ctx}/${bank}${slot}_${tname}_SEQ`;
  const seqPanel = FX_PARAMS[`${tname}_SEQ`] && has(`${seqKey}|A`)
    ? panel(`FX ${slot} · Sequencer`, FX_PARAMS[`${tname}_SEQ`].map(p => {
      // steps past SEQ MAX are not played
      const step = /^STEP (\d+)$/.exec(p.name);
      return paramField(`${seqKey}|${p.tag}`, p, `${tname}_SEQ`,
        { off: step && Number(step[1]) > val(`${seqKey}|F`) + 1 });
    }))
    : null;

  return [
    bankBar,
    h('div', { class: `grid${seqPanel ? '' : ' noseq'}` },
      h('div', { class: 'stack' }, slotsPanel, bankPanel),
      fxPanel,
      seqPanel),
  ];
}

function nameOf(no) {
  return Array.from('ABCDEFGHIJKL', t => String.fromCharCode(val(`mem/NAME|${t}`, no) ?? 32)).join('');
}

function memoryView() {
  const nameChanged = [...'ABCDEFGHIJKL'].some(t => changed(`mem/NAME|${t}`));
  const nameIn = h('input', {
    type: 'text', value: nameOf(S.sel).trimEnd(), maxLength: 12, class: nameChanged ? 'chg' : '',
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
  return h('div', { class: 'grid noseq' },
    panel('Memory',
      field('NAME', nameIn),
      field('TEMPO', h('div', {}, tempoIn, recorded ? h('span', { class: 'note' }, 'Has recorded phrases') : null))),
    panel('Track FX', [1, 2, 3, 4, 5].map(t => field(`TRACK ${t}`, check(`mem/TRACK${t}|H`)))));
}

function list() {
  return h('nav', {}, [...S.mems.keys()].map(no => {
    const n = nameOf(no).trimEnd();
    const unused = n === `Memory${String(no).padStart(2, '0')}`;
    return h('button', {
      class: `${no === S.sel ? 'sel' : ''}${unused ? ' unused' : ''}`,
      onclick: () => { S.sel = no; S.bank = { ifx: null, tfx: null }; render(); },
    }, h('span', { class: 'num' }, String(no).padStart(2, '0')), h('span', { class: 'nm' }, n),
    S.edits.has(no) ? h('span', { class: 'dot', title: 'Changed' }) : null);
  }));
}

function confirmPanel() {
  return h('div', { class: 'confirm' },
    h('strong', {}, 'Write these files?'),
    h('ul', {}, plan().map(x => h('li', {},
      `${String(x.no).padStart(2, '0')} ${nameOf(x.no).trimEnd()} → ${x.target} (${x.e.size} values, count ${x.count.toString(16).toUpperCase().padStart(4, '0')})`))),
    h('div', { class: 'actions' },
      h('button', { class: 'primary', onclick: save }, 'Write'),
      h('button', { onclick: () => { S.confirm = false; render(); } }, 'Cancel')));
}

function render() {
  const app = document.getElementById('app');
  const n = S.edits.size;
  const header = h('header', {},
    h('div', { class: 'brand' }, 'RC-505mkII Editor'),
    h('button', { onclick: openFolder }, S.dir ? `Folder: ${S.dir.name}` : 'Open folder'),
    h('span', { class: 'msg' }, S.msg),
    h('button', { disabled: !n, onclick: () => { S.edits.clear(); render(); } }, 'Revert'),
    h('button', { class: 'primary', disabled: !n || S.demo, onclick: () => { S.confirm = true; render(); } },
      n ? `Save (${n})` : 'Save'));
  if (!S.mems.size) {
    app.replaceChildren(header, h('div', { class: 'empty' }, 'Open the ROLAND folder of the RC-505mkII.'));
    return;
  }
  const tabs = h('div', { class: 'tabs' }, [['ifx', 'Input FX'], ['tfx', 'Track FX'], ['mem', 'Memory']].map(([k, l]) =>
    h('button', { class: S.tab === k ? 'sel' : '', onclick: () => { S.tab = k; render(); } }, l)));
  const body = !mem() ? h('p', {}, 'No such memory.') : S.tab === 'mem' ? memoryView() : fxView(S.tab);
  // keep the scroll positions across a re-render
  const navTop = app.querySelector('nav')?.scrollTop ?? 0;
  const mainTop = app.querySelector('main')?.scrollTop ?? 0;
  app.replaceChildren(header, h('div', { class: 'layout' }, list(),
    h('main', {},
      S.confirm ? confirmPanel() : null,
      h('div', { class: 'title' },
        h('span', { class: 'num' }, String(S.sel).padStart(2, '0')),
        h('h2', {}, nameOf(S.sel).trimEnd())),
      tabs, body)));
  app.querySelector('nav').scrollTop = navTop;
  app.querySelector('main').scrollTop = mainTop;
}

const demo = new URLSearchParams(location.search).get('demo');
if (demo) openDemo(demo); else render();
