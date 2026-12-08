
// ---------------------------------------------------------------- state
const S = {
  picked: new Set(),  // memories ticked in the list
  sysTab: 'input',    // tab shown in the System settings
  dir: null,          // DATA folder handle
  mems: new Map(),    // no -> { cur: {name,text,doc}, other }
  edits: new Map(),   // no -> Map(key -> number)
  sel: 1,
  tab: 'ifx',
  view: { ifx: null, tfx: null }, // bank shown for editing; null = the bank in use
  slot: { ifx: 'A', tfx: 'A' },     // FX shown in the parameter panel
  confirm: false,
  msg: '',
};

const VERSION = '0.2.1';
const REPO = 'https://github.com/yudaikobayashi/rc505mk2-editor';
const BANKS = ['A', 'B', 'C', 'D'];
const INSERT = {
  ifx: ['ALL', 'MIC1', 'MIC2', 'INST1-L', 'INST1-R', 'INST2-L', 'INST2-R'],
  tfx: ['ALL', 'TRACK1', 'TRACK2', 'TRACK3', 'TRACK4', 'TRACK5'],
};
const typeName = (ctx, i) => (FX_TYPES[ctx].find(t => t[0] === i)?.[1] ?? `?${i}`);
// Display case: "SW MODE" -> "SW Mode", "D.LEVEL" -> "D.Level", "OSC_BOT" -> "Osc Bot".
// Only ALL-CAPS words change; short codes stay; words with digits (1/4, 4MEAS) and mixed case (kHz) are kept.
const KEEP = new Set(['SW', 'FX', 'EQ', 'SEQ', 'NS', 'USB', 'MIDI', 'PC', 'RX', 'CTL', 'INST1', 'INST2', 'LPF', 'BPF', 'HPF', 'ON', 'OFF', 'MIC', 'INST', 'G2B', 'LFO', 'BPM', 'TR', 'CTL', 'EXP', 'CC']);
const nice = s => String(s).replace(/[A-Za-z0-9][A-Za-z0-9#']*/g, w =>
  /\d/.test(w) || w.length === 1 || w !== w.toUpperCase() || KEEP.has(w) ? w : w[0] + w.slice(1).toLowerCase())
  .replace(/#/g, '♯');   // "#" in note and key names -> ♯
const pretty = n => nice(n.replace(/_V505V2$/, ' 1').replace(/_/g, ' '));

// ---------------------------------------------------------------- values
// A "pair" is the two copies of one file set: a memory (1-99) or the system settings ('sys').
const pairOf = no => (no === 'sys' ? S.sys : S.mems.get(no));
const mem = () => pairOf(S.sel);
function orig(no, key) {
  return pairOf(no)?.cur.doc?.fields.get(key)?.value;
}
function val(key, no = S.sel) {
  const e = S.edits.get(no);
  return e && e.has(key) ? e.get(key) : orig(no, key);
}
const has = key => !!mem()?.cur.doc?.fields.has(key);
function put(key, v, no = S.sel) {
  if (!S.edits.has(no)) S.edits.set(no, new Map());
  const e = S.edits.get(no);
  if (v === orig(no, key)) e.delete(key); else e.set(key, v);
  if (!e.size) S.edits.delete(no);
}
function set(key, v, no = S.sel) {
  if (pairOf(no)?.cur.bad) { S.msg = pairOf(no).cur.bad; return render(); } // unknown format: read-only
  put(key, v, no);
  render();
}
const changed = key => S.edits.get(S.sel)?.has(key);

// ---------------------------------------------------------------- files
// Opening reads only the head (name) and the tail (count) of each file, so
// the list appears at once. A memory is read in full when it is selected.
const ascii = buf => bytesToText(new Uint8Array(buf));

function headName(text) {
  const m = /<NAME>([\s\S]*?)<\/NAME>/.exec(text);
  return m ? String.fromCharCode(...[...m[1].matchAll(/>(\d+)</g)].map(x => Number(x[1]))) : '';
}

async function readCopy(dir, n) {
  let file;
  try {
    file = await (await dir.getFileHandle(n)).getFile();
  } catch (e) {
    if (e.name === 'NotFoundError') return null;
    throw new Error(`${n}: ${e.message}`);
  }
  const tail = ascii(await file.slice(Math.max(0, file.size - 64)).arrayBuffer());
  const c = /<count>([0-9A-Fa-f]+)<\/count>\s*$/.exec(tail);
  if (!c) throw new Error(`${n}: no <count>`);
  const head = ascii(await file.slice(0, 2048).arrayBuffer());
  return { name: n, file, count: parseInt(c[1], 16), title: headName(head) };
}

function pickByCount(a, b) {
  if (!a || !b) return { cur: a || b, other: null };
  return b.count > a.count ? { cur: b, other: a } : { cur: a, other: b };
}

async function readPair(dir, no) {
  const base = `MEMORY${String(no).padStart(3, '0')}`;
  const p = pickByCount(await readCopy(dir, base + 'A.RC0'), await readCopy(dir, base + 'B.RC0'));
  return p.cur ? p : null;
}

// Reads the current copy of a memory (or the system settings) in full (once).
async function ensure(no) {
  const p = pairOf(no);
  if (!p || p.cur.doc) return;
  p.cur.text = ascii(await p.cur.file.arrayBuffer());
  p.cur.doc = parse(p.cur.text);
  p.cur.bad = checkFormat(p.cur.text, p.cur.doc, no === 'sys' ? 'sys' : 'mem');
}

// Only the file format this editor was made for can be edited and saved: the same header and
// exactly the same set of fields as the RC-505mkII files it was checked against (three backups,
// 2026-01/02, all identical). Anything else (e.g. a firmware update that adds fields) opens read-only.
const FORMAT = {
  header: '<database name="RC-505MK2" revision="0">',
  mem: { n: 20863, hash: 'bd539eb' },
  sys: { n: 434, hash: '47faf821' },
};
function fieldHash(doc) {
  let h = 0x811c9dc5;
  const s = [...doc.fields.keys()].join(',');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16);
}
// The hash is slow (~50 ms a file); once one file has passed, the others are compared with its
// field names directly, which is much faster.
const knownKeys = {};
function sameKeys(doc, kind) {
  const k = knownKeys[kind];
  if (!k) return false;
  let i = 0;
  for (const key of doc.fields.keys()) if (key !== k[i++]) return false;
  return i === k.length;
}
function checkFormat(text, doc, kind) {
  const f = FORMAT[kind];
  if (!text.slice(0, 200).includes(FORMAT.header) || doc.fields.size !== f.n)
    return 'Unknown file format (different firmware?): shown read-only, nothing is saved.';
  if (sameKeys(doc, kind)) return '';
  if (fieldHash(doc) !== f.hash) return 'Unknown file format (different firmware?): shown read-only, nothing is saved.';
  knownKeys[kind] = [...doc.fields.keys()];
  return '';
}

async function readSys(dir) {
  const p = pickByCount(await readCopy(dir, 'SYSTEM1.RC0'), await readCopy(dir, 'SYSTEM2.RC0'));
  return p.cur ? p : null;
}

async function select(no) {
  S.sel = no;
  render();
  try {
    await ensure(no);
  } catch (e) {
    S.msg = `Cannot read memory ${no}: ${e.message}`;
  }
  // the unit starts on the memory shown here: a change of the system settings, saved with Save
  if (no !== 'sys' && S.sys && !S.demo) {
    try { await ensure('sys'); } catch { /* left as it is */ }
    if (!S.sys.cur.bad && orig('sys', LAST_MEM) != null) put(LAST_MEM, no - 1, 'sys');
  }
  if (S.sel === no) render();
}

// The last folder is kept in IndexedDB, so the next visit's folder dialog starts there.
// A browser cannot open a folder from a typed path; it needs one pick first.
const DB = { name: 'rc505mk2-editor', store: 'handles', key: 'dir' };
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB.name, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(DB.store);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(DB.store, mode);
      const req = fn(tx.objectStore(DB.store));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    };
  });
}
const savedDir = () => idb('readonly', st => st.get(DB.key)).catch(() => null);
const saveDir = dir => idb('readwrite', st => st.put(dir, DB.key)).catch(() => {});
// other handles kept the same way: 'root' (the ROLAND folder, for DATA + WAVE), 'backup' (where backups go)
const savedHandle = k => idb('readonly', st => st.get(k)).catch(() => null);
const saveHandle = (k, h) => idb('readwrite', st => st.put(h, k)).catch(() => {});

async function openFolder() {
  let dir;
  try {
    dir = await window.showDirectoryPicker({ id: 'rc505mk2', mode: 'readwrite', startIn: S.saved ?? 'documents' });
  } catch {
    return;
  }
  const names = [dir.name];
  const picked = dir;
  try { dir = await dir.getDirectoryHandle('DATA'); names.push('DATA'); } catch { /* picked DATA itself */ }
  // the ROLAND folder (holds DATA and WAVE) is known only when it was picked, not DATA itself
  S.root = picked !== dir ? picked : null;
  saveHandle('root', S.root);
  // next time the dialog opens in the folder picked now (ROLAND), so "Select folder" is one click
  S.saved = picked;
  saveDir(picked);
  await loadFolder(dir, names);
}

async function loadFolder(dir, names) {
  if (!(await hasMemory(dir))) {
    S.msg = 'No memory files here. Pick the ROLAND or DATA folder.';
    return render();
  }
  // folder names shown as a path (a browser does not give the full path, only the names it opened)
  if (names) S.path = names;
  S.dir = dir;
  S.mems.clear();
  S.edits.clear();
  S.loading = true;
  let done = 0;
  const progress = () => { S.msg = `Loading ${done} / 99`; render(); };
  progress();
  try {
    const pairs = await Promise.all(Array.from({ length: 99 }, async (_, i) => {
      const p = await readPair(dir, i + 1);
      done++;
      if (done % 10 === 0) progress();
      return p;
    }));
    pairs.forEach((p, i) => p && S.mems.set(i + 1, p));
    S.sys = await readSys(dir);
    S.msg = '';
  } catch (e) {
    S.msg = `Cannot read the folder: ${e.message}`;
  }
  S.loading = false;
  // open the memory the unit was last on (SETUP A: memory number - 1; not in the Parameter Guide)
  try { await ensure('sys'); } catch { /* no system settings: open the first memory */ }
  const last = orig('sys', LAST_MEM);
  if (S.mems.has(last + 1)) S.sel = last + 1;
  if (!S.mems.has(S.sel)) S.sel = [...S.mems.keys()][0] ?? 1;
  await select(S.sel);
}
const LAST_MEM = 'sys/SETUP|A';

// Read-only preview: ?demo=<path of a DATA folder under this server>
async function openDemo(base) {
  S.path = base.split('/').filter(Boolean).slice(-2);
  S.loading = true;
  S.msg = 'Loading…';
  render();
  // ten memories at a time: the small local server drops connections when asked for all at once
  const one = async i => {
    const files = await Promise.all(['A', 'B'].map(async c => {
      const n = `MEMORY${String(i + 1).padStart(3, '0')}${c}.RC0`;
      const r = await fetch(`${base}/${n}`);
      if (!r.ok) return null;
      const text = ascii(await r.arrayBuffer());
      const doc = parse(text);
      return { name: n, text, doc, count: doc.count, title: headName(text) };
    }));
    return pickByCount(...files);
  };
  const pairs = [];
  for (let i = 0; i < 99; i += 10) pairs.push(...await Promise.all(Array.from({ length: Math.min(10, 99 - i) }, (_, k) => one(i + k))));
  pairs.forEach((p, i) => p.cur && S.mems.set(i + 1, p));
  const sysFiles = await Promise.all(['SYSTEM1.RC0', 'SYSTEM2.RC0'].map(async n => {
    const r = await fetch(`${base}/${n}`);
    if (!r.ok) return null;
    const text = ascii(await r.arrayBuffer());
    const doc = parse(text);
    return { name: n, text, doc, count: doc.count, bad: checkFormat(text, doc, 'sys') };
  }));
  S.sys = pickByCount(...sysFiles).cur ? pickByCount(...sysFiles) : null;
  for (const q of S.mems.values()) q.cur.bad = checkFormat(q.cur.text, q.cur.doc, 'mem');
  S.loading = false;
  S.msg = 'Preview (read-only)';
  S.demo = true;
  render();
}

async function hasMemory(dir) {
  try { await dir.getFileHandle('MEMORY001A.RC0'); return true; } catch { return false; }
}

function partnerName(name) {
  if (/^SYSTEM[12]\.RC0$/i.test(name)) return name.replace(/[12]/, d => (d === '1' ? '2' : '1'));
  return name.replace(/([AB])\.RC0$/i, (_, c) => (c.toUpperCase() === 'A' ? 'B' : 'A') + '.RC0');
}

function plan() {
  return [...S.edits.entries()].map(([no, e]) => {
    const p = pairOf(no);
    const count = Math.max(p.cur.count, p.other?.count ?? 0) + 1;
    return { no, e, p, count, target: p.other ? p.other.name : partnerName(p.cur.name) };
  });
}

async function save() {
  const done = [];
  try {
    for (const { no, e, p, count, target } of plan()) {
      if (p.cur.bad) throw new Error(p.cur.bad);
      const text = write(p.cur.text, p.cur.doc, e, count);
      parse(text); // must still read back
      const w = await (await S.dir.getFileHandle(target, { create: true })).createWritable();
      await w.write(textToBytes(text));
      await w.close();
      if (no === 'sys') S.sys = await readSys(S.dir); else S.mems.set(no, await readPair(S.dir, no));
      S.edits.delete(no);
      await ensure(no);
      done.push(target);
    }
    S.msg = 'Saved.';
  } catch (err) {
    S.msg = `Save failed: ${err.message}.` + (done.length ? ` ${done.length} of the files were saved.` : ' Nothing was saved.');
  }
  S.confirm = false;
  render();
}

// ---------------------------------------------------------------- swap two memories
// Settings: each memory's current text goes into the other's spare copy (A/B) with the next count,
// and its number (n-1) is set in <mem id>, <ifx id> and <tfx id> (see setMemNo).
// Recordings: WAVE/nnn_t/nnn_t.WAV (t = track 1-5) carry the number in the folder and the file
// name, so they are exchanged too. That needs the ROLAND folder, and cannot be undone by A/B.
const num3 = n => String(n).padStart(3, '0');
const num2 = n => String(n).padStart(2, '0'); // in messages, as in the list
const hasRec = no => [1, 2, 3, 4, 5].some(t => orig(no, `mem/TRACK${t}|W`));
function swapCheck(a, b) {
  if (S.demo) return 'Preview: read-only.';
  if (a === b) return 'Pick another memory.';
  if (S.edits.has(a) || S.edits.has(b)) return 'Save or revert the changes in these memories first.';
  if (pairOf(a)?.cur.bad || pairOf(b)?.cur.bad) return pairOf(a)?.cur.bad || pairOf(b)?.cur.bad;
  if ((hasRec(a) || hasRec(b)) && !S.root) return 'These memories have recordings: open the ROLAND folder (not DATA) to move them too.';
  return '';
}
// A memory file carries its number (n-1) three times: <mem id>, <ifx id> and <tfx id>. All three
// are set (at first only <mem id> was: moved memories kept their old number in the other two).
function setMemNo(text, no) {
  let n = 0;
  const out = text.replace(/<(mem|ifx|tfx) id="\d+">/g, (_, tag) => { n++; return `<${tag} id="${no - 1}">`; });
  if (n !== 3) throw new Error(`expected 3 memory numbers in the file, found ${n}`);
  return out;
}
function retarget(p, no, count) {
  // set the count with the old positions, then the number (its length may change)
  return setMemNo(write(p.cur.text, p.cur.doc, new Map(), count), no);
}
async function wavFile(wave, no, t) {
  try {
    const d = await wave.getDirectoryHandle(`${num3(no)}_${t}`);
    const names = [];
    for await (const [n] of d.entries()) names.push(n);
    const extra = names.filter(n => n !== `${num3(no)}_${t}.WAV`);
    if (extra.length) throw new Error(`unexpected file in WAVE/${num3(no)}_${t}: ${extra[0]}`);
    return names.length ? { dir: d, name: names[0] } : { dir: d, name: null };
  } catch (e) {
    if (e.name === 'NotFoundError') return { dir: null, name: null };
    throw e;
  }
}
async function putFile(dir, name, blob) {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(blob);
  await w.close();
}
async function swapWave(a, b) {
  const wave = await S.root.getDirectoryHandle('WAVE', { create: true });
  for (let t = 1; t <= 5; t++) {
    const A = await wavFile(wave, a, t), B = await wavFile(wave, b, t);
    if (!A.name && !B.name) continue;
    const dirA = A.dir ?? await wave.getDirectoryHandle(`${num3(a)}_${t}`, { create: true });
    const dirB = B.dir ?? await wave.getDirectoryHandle(`${num3(b)}_${t}`, { create: true });
    const nameA = `${num3(a)}_${t}.WAV`, nameB = `${num3(b)}_${t}.WAV`;
    const tmp = `${nameA}.swap`;
    // 1. keep A's recording aside (in B's folder), 2. B's -> A, 3. kept A's -> B
    if (A.name) await putFile(dirB, tmp, await (await dirA.getFileHandle(nameA)).getFile());
    if (B.name) await putFile(dirA, nameA, await (await dirB.getFileHandle(nameB)).getFile());
    else if (A.name) await dirA.removeEntry(nameA);
    if (A.name) {
      await putFile(dirB, nameB, await (await dirB.getFileHandle(tmp)).getFile());
      await dirB.removeEntry(tmp);
    } else if (B.name) await dirB.removeEntry(nameB);
  }
}
async function swapMemories(a, b) {
  const why = swapCheck(a, b);
  if (why) { S.msg = why; return render(); }
  S.busy = true; S.msg = 'Swapping…'; render();
  try {
    await ensure(a); await ensure(b);
    const pa = pairOf(a), pb = pairOf(b);
    const next = p => Math.max(p.cur.count, p.other?.count ?? 0) + 1;
    const toB = retarget(pa, b, next(pb)), toA = retarget(pb, a, next(pa));
    for (const [txt, no] of [[toB, b], [toA, a]]) {
      const d = parse(txt);
      if (checkFormat(txt, d, 'mem')) throw new Error(`memory ${no}: would not read back`);
    }
    // recordings first (the slow part); if the settings then fail to write, swap the recordings
    // back (exchanging is its own undo) so settings and recordings stay together
    const wave = hasRec(a) || hasRec(b);
    if (wave) await swapWave(a, b);
    const target = p => (p.other ? p.other.name : partnerName(p.cur.name));
    try {
      await putFile(S.dir, target(pb), textToBytes(toB));
      await putFile(S.dir, target(pa), textToBytes(toA));
    } catch (e) {
      if (wave) await swapWave(a, b);
      throw e;
    }
    S.mems.set(a, await readPair(S.dir, a)); S.mems.set(b, await readPair(S.dir, b));
    await ensure(a); await ensure(b);
    S.msg = `Swapped ${num2(a)} and ${num2(b)}.`;
    S.swap = null;
  } catch (e) {
    S.msg = `Swap failed: ${e.message}. Restore from a backup if they look wrong.`;
  }
  S.busy = false;
  render();
}
// ---------------------------------------------------------------- move (insert and shift)
// Moving 05 to 12 puts 05 at 12 and moves 06-12 up by one (and the other way round when moving down).
// It is a reordering of the range: dest -> src for every memory in it.
function moveOrder(from, to) {
  const map = new Map();
  if (from < to) { for (let k = from; k < to; k++) map.set(k, k + 1); }
  else { for (let k = to + 1; k <= from; k++) map.set(k, k - 1); }
  map.set(to, from);
  return map; // dest -> src
}
function rearrangeCheck(map) {
  if (S.demo) return 'Preview: read-only.';
  const nos = [...map.keys()];
  if (nos.length < 2) return 'Pick another memory.';
  if (nos.some(n => S.edits.has(n))) return 'Save or revert the changes in these memories first.';
  const bad = nos.map(n => pairOf(n)?.cur.bad).find(Boolean);
  if (bad) return bad;
  return '';
}
async function rearrange(map, done) {
  const nos = [...map.keys()];
  S.busy = true; S.msg = 'Moving…'; render();
  // read them all at once (not one after another)
  try { await Promise.all(nos.map(n => ensure(n))); } catch (e) { S.busy = false; S.msg = `Move failed: ${e.message}`; return render(); }
  const why = rearrangeCheck(map) || (nos.some(hasRec) && !S.root ? 'These memories have recordings: open the ROLAND folder (not DATA) to move them too.' : '');
  if (why) { S.busy = false; S.msg = why; return render(); }
  const next = p => Math.max(p.cur.count, p.other?.count ?? 0) + 1;
  const texts = new Map();
  try {
    for (const [dest, src] of map) {
      const t = retarget(pairOf(src), dest, next(pairOf(dest)));
      const doc = parse(t);
      if (checkFormat(t, doc, 'mem')) throw new Error(`memory ${dest}: would not read back`);
      texts.set(dest, { t, doc });
    }
    // recordings first, then the settings files (8 at once; doing both at the same time was slower
    // on the unit's USB). One count over both, so it runs from the start. The written text is kept
    // (no reading back).
    const target = q => (q.other ? q.other.name : partnerName(q.cur.name));
    const withRec = nos.some(hasRec);
    let written = 0, moved = 0;
    // only the veil's text changes: redrawing the whole page each step cost seconds
    const show = () => { S.msg = `Moving… ${withRec ? Math.floor((moved + written) / 3) : written} / ${texts.size}`; busyVeil(); };
    const writeOne = async dest => {
      const { t, doc } = texts.get(dest);
      const name = target(pairOf(dest));
      await putFile(S.dir, name, textToBytes(t));
      const p = await readPair(S.dir, dest);
      if (p?.cur.name !== name) throw new Error(`memory ${dest}: ${name} did not take`);
      Object.assign(p.cur, { text: t, doc, bad: '' });
      S.mems.set(dest, p);
      written++; show();
    };
    if (withRec) await rearrangeWave(map, () => { moved++; show(); });
    const jobs = [...texts.keys()];
    let k = 0;
    await Promise.all(Array.from({ length: 8 }, async () => { while (k < jobs.length) await writeOne(jobs[k++]); }));
    S.msg = done;
    S.swap = null;
  } catch (e) {
    S.msg = `Move failed: ${e.message}. Restore from a backup if they look wrong.`;
  }
  S.busy = false;
  render();
}
// recordings: copy every one involved to WAVE/_move first, then write each into its new place
// Moves a file by renaming it (instant, no data copied) where the browser can; otherwise
// copies it and removes the original. Copying recordings over the unit's slow USB made a
// move of a few memories take a minute.
async function moveFile(fromDir, name, toDir, newName) {
  const fh = await fromDir.getFileHandle(name);
  if (fh.move) {
    try { await fh.move(toDir, newName); return; } catch { /* not supported here: copy */ }
  }
  await putFile(toDir, newName, await fh.getFile());
  await fromDir.removeEntry(name);
}
// 1. every recording of the memories involved goes aside into _move, 2. from there to its new
// number. Both steps work on all memories at once: renaming along the chain one memory after
// another (half the renames) took three times as long on the unit. onDone() is called once per
// memory in each step.
async function rearrangeWave(map, onDone = () => {}) {
  const wave = await S.root.getDirectoryHandle('WAVE', { create: true });
  const tmp = await wave.getDirectoryHandle('_move', { create: true });
  const had = new Map(); // src no -> [tracks with a file]
  await Promise.all([...new Set(map.values())].map(async src => {
    const ts = [];
    for (let t = 1; t <= 5; t++) {
      const f = await wavFile(wave, src, t);
      if (f.name) { await moveFile(f.dir, f.name, tmp, `${num3(src)}_${t}.WAV`); ts.push(t); }
    }
    had.set(src, ts);
    onDone();
  }));
  await Promise.all([...map].map(async ([dest, src]) => {
    for (const t of had.get(src)) {
      const d = await wave.getDirectoryHandle(`${num3(dest)}_${t}`, { create: true });
      await moveFile(tmp, `${num3(src)}_${t}.WAV`, d, `${num3(dest)}_${t}.WAV`);
    }
    onDone();
  }));
  await wave.removeEntry('_move', { recursive: true });
}

function swapPanel() {
  const a = S.sel, b = S.swap.with, move = S.swap.mode === 'move';
  const label = no => `${String(no).padStart(2, '0')} ${nameOf(no).trimEnd()}`;
  if (move) return movePanel(a, b, label);
  const why = swapCheck(a, b);
  const rec = hasRec(a) || hasRec(b);
  return h('div', { class: 'confirm' },
    h('strong', {}, `Swap ${label(a)} with`), ' ',
    h('select', { class: 'swapwith', onchange: e => { S.swap.with = Number(e.target.value); render(); } },
      [...S.mems.keys()].map(no => h('option', { value: no, selected: no === b, disabled: no === a }, label(no)))),
    h('ul', {},
      h('li', {}, `Settings: ${label(a)} becomes memory ${num3(b)}, ${label(b)} becomes memory ${num3(a)}.`),
      rec ? h('li', {}, 'Recordings move with them (WAVE). This cannot be undone on the unit.') : null),
    why ? h('p', { class: 'note' }, why) : null,
    h('div', { class: 'actions' },
      h('button', { class: 'primary', disabled: !!why || !!S.busy, onclick: () => swapMemories(a, b) }, 'Swap'),
      h('button', { onclick: () => { S.swap = null; render(); } }, 'Cancel')));
}
function movePanel(a, b, label) {
  const map = moveOrder(a, b);
  const why = a === b ? 'Pick another memory.' : rearrangeCheck(map);
  const rec = [...map.keys()].some(hasRec);
  // the target was chosen by dragging: just say what happens
  const shift = a < b ? `${num2(a + 1)}–${num2(b)} move up by one.` : `${num2(b)}–${num2(a - 1)} move down by one.`;
  return h('div', { class: 'confirm' },
    h('strong', {}, `Move ${label(a)} to ${num2(b)}?`),
    a === b ? null : h('ul', {},
      h('li', {}, shift),
      rec ? h('li', {}, 'Recordings move too. Cannot be undone on the unit.') : null),
    why ? h('p', { class: 'note' }, why) : null,
    h('div', { class: 'actions' },
      h('button', { class: 'primary', disabled: !!why || !!S.busy, onclick: () => rearrange(map, `Moved ${num2(a)} to ${num2(b)}.`) }, 'Move'),
      h('button', { onclick: () => { S.swap = null; render(); } }, 'Cancel')));
}

// ---------------------------------------------------------------- export patches
// Each chosen memory goes to the PC as a folder "<NN> <name>" holding MEMORY.RC0 (its current
// settings file as it is) and TRACK1-5.WAV (its recordings). The PC folder is picked each time
// (the dialog starts at the last one). They can be loaded into any memory later.
const safeName = n => n.replace(/[\\/:*?"<>|]/g, '_').trim() || 'Memory';
async function uniqueDir(base, name) {
  for (let i = 1; ; i++) {
    const n = i === 1 ? name : `${name} (${i})`;
    try { await base.getDirectoryHandle(n); } catch (e) {
      if (e.name === 'NotFoundError') return base.getDirectoryHandle(n, { create: true });
      throw e;
    }
  }
}
// The PC folder is picked every time (the dialog starts at the last one).
async function exportPatches(nos, base = S.libDir) {
  if (!S.dir || S.busy || !nos.length) return;
  if (!base) return;
  S.libDir = base;
  S.busy = true; S.msg = `Exporting… 0 / ${nos.length}`; render();
  let done = 0, noRec = 0;
  try {
    const wave = S.root ? await S.root.getDirectoryHandle('WAVE').catch(() => null) : null;
    for (const no of nos) {
      await ensure(no);
      if (S.edits.has(no)) throw new Error(`memory ${no} has unsaved changes`);
      const name = nameOf(no).trimEnd();
      const d = await uniqueDir(base, `${String(no).padStart(2, '0')} ${safeName(name)}`);
      await putFile(d, 'MEMORY.RC0', textToBytes(pairOf(no).cur.text));
      if (hasRec(no)) {
        if (!wave) noRec++;
        else for (let t = 1; t <= 5; t++) {
          const f = await wavFile(wave, no, t);
          if (f.name) await putFile(d, `TRACK${t}.WAV`, await (await f.dir.getFileHandle(f.name)).getFile());
        }
      }
      done++;
      S.msg = `Exporting… ${done} / ${nos.length}`; busyVeil();
    }
    // the browser gives only the folder's name, not its path: say it is a folder on the PC
    S.msg = `Exported ${done} patch${done === 1 ? '' : 'es'} to the PC.` +
      (noRec ? ` ${noRec} without recordings: open the ROLAND folder to include them.` : '');
  } catch (e) {
    S.msg = `Export failed after ${done}: ${e.message}`;
  }
  S.busy = false;
  render();
}
async function exportTo(nos) {
  let d;
  try { d = await window.showDirectoryPicker({ id: 'rc505mk2-export', mode: 'readwrite', startIn: S.libDir ?? 'documents' }); }
  catch { return; }
  // remembered on its own (not the unit's folder): the next Export starts here
  saveHandle('library', d);
  await exportPatches(nos, d);
}

// ---------------------------------------------------------------- import / copy into memories
// Loads into the chosen memories (the "⋯" row, or the selected rows) from:
//  - a folder made by Export (MEMORY.RC0, TRACKn.WAV), or a folder holding several of them;
//  - a backup (or any ROLAND / DATA folder): its memories, by number;
//  - this folder ("Copy to…", or Ctrl+drag): another memory.
// Settings get the target's number; recordings replace the target's recordings.
const label2 = no => `${String(no).padStart(2, '0')} ${nameOf(no).trimEnd()}`;
// one source: label, load() -> {text, doc}, wav(t) -> File or null, noWave (recordings cannot be read)
async function exportedPatch(d) {
  const text = bytesToText(new Uint8Array(await (await (await d.getFileHandle('MEMORY.RC0')).getFile()).arrayBuffer()));
  const doc = parse(text);
  const tracks = [];
  for (let t = 1; t <= 5; t++) {
    try { await d.getFileHandle(`TRACK${t}.WAV`); tracks.push(t); }
    catch (e) { if (e.name !== 'NotFoundError') throw e; }
  }
  return {
    label: d.name, load: async () => ({ text, doc }),
    wav: async t => (tracks.includes(t) ? (await d.getFileHandle(`TRACK${t}.WAV`)).getFile() : null),
  };
}
// wave: the WAVE folder (or a promise of it), null when only DATA was picked
function storedMemory(no, title, read, wave) {
  return {
    label: `${String(no).padStart(2, '0')} ${title.trimEnd()}`, no, noWave: !wave, load: read,
    wav: async t => {
      const w = await wave;
      if (!w) return null;
      const f = await wavFile(w, no, t);
      return f.name ? (await f.dir.getFileHandle(f.name)).getFile() : null;
    },
  };
}
async function readSources(d) {
  const has = async n => { try { await d.getFileHandle(n); return true; } catch { return false; } };
  if (await has('MEMORY.RC0')) return { kind: 'lib', src: [await exportedPatch(d)] };
  let data = d, wave = null;
  try { data = await d.getDirectoryHandle('DATA'); wave = await d.getDirectoryHandle('WAVE').catch(() => null); } catch { /* DATA itself */ }
  if (await hasMemory(data)) {
    const src = [];
    for (let no = 1; no <= 99; no++) {
      const p = await readPair(data, no);
      if (p) src.push(storedMemory(no, p.cur.title, async () => { const text = ascii(await p.cur.file.arrayBuffer()); return { text, doc: parse(text) }; }, wave));
    }
    return { kind: 'backup', src };
  }
  const subs = [];
  for await (const [n, e] of d.entries()) if (e.kind === 'directory') subs.push([n, e]);
  subs.sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  const src = [];
  for (const [, e] of subs) {
    try { await e.getFileHandle('MEMORY.RC0'); } catch { continue; }
    src.push(await exportedPatch(e));
  }
  return { kind: 'lib', src };
}
async function pickPatch(into) {
  let d;
  try { d = await window.showDirectoryPicker({ id: 'rc505mk2-library', mode: 'read', startIn: S.libDir ?? 'documents' }); }
  catch { return; }
  try {
    const { kind, src } = await readSources(d);
    if (!src.length) throw new Error(`${d.name}: nothing to import. Pick a folder made by Export, or a backup.`);
    // which source goes into which memory: by number from a backup, in order from exported patches
    const map = new Map(into.map((no, i) => {
      if (kind === 'backup') { const k = src.findIndex(s => s.no === no); return [no, k]; }
      return [no, i < src.length ? i : -1];
    }));
    if (kind === 'backup' && into.length === 1 && map.get(into[0]) < 0) map.set(into[0], 0);
    S.imp = { from: d.name, src, into, map };
  } catch (e) {
    S.msg = `Import: ${e.message}`;
  }
  render();
}
// Copy a memory of this folder into another
function copyTo(from, to) {
  const p = pairOf(from);
  S.imp = {
    copy: from, into: [to], map: new Map([[to, 0]]),
    src: [storedMemory(from, p.cur.title, async () => { await ensure(from); return { text: p.cur.text, doc: p.cur.doc }; },
      S.root ? S.root.getDirectoryHandle('WAVE').catch(() => null) : null)],
  };
}
async function importPatch() {
  const pairs = [...S.imp.map].filter(([no, i]) => i >= 0 && !(S.imp.copy === no));
  for (const [no] of pairs) await ensure(no);
  const why = S.demo ? 'Preview: read-only.'
    : pairs.some(([no]) => S.edits.has(no)) ? 'Save or revert the changes in these memories first.'
    : pairs.map(([no]) => pairOf(no).cur.bad).find(Boolean)
    || (pairs.some(([no]) => hasRec(no)) && !S.root ? 'Open the ROLAND folder (not DATA) so the recordings can be written.' : '');
  if (why) { S.msg = why; return render(); }
  S.busy = true; S.msg = 'Importing…'; render();
  const done = [];
  try {
    // read and check every source first: nothing is written if one of them is unusable
    const ready = [];
    for (const [no, i] of pairs) {
      const s = S.imp.src[i];
      const { text, doc } = await s.load();
      const bad = checkFormat(text, doc, 'mem');
      if (bad) throw new Error(`${s.label}: ${bad.replace(/: shown read-only.*$/, '')}`);
      const files = [];
      for (let t = 1; t <= 5; t++) files[t] = await s.wav(t);
      // recorded in the settings but no file: the recordings are missing
      const lost = [1, 2, 3, 4, 5].filter(t => doc.fields.get(`mem/TRACK${t}|W`)?.value && !files[t]);
      if (lost.length) throw new Error(s.noWave
        ? `${s.label} has recordings: ${S.imp.copy ? 'open the ROLAND folder (not DATA)' : 'pick the backup folder that holds DATA and WAVE'}`
        : `${s.label} has no recording for track ${lost.join(', ')}`);
      if (files.some(Boolean) && !S.root) throw new Error('open the ROLAND folder (not DATA) so the recordings can be written');
      ready.push({ no, s, text, doc, files });
    }
    const wave = S.root ? await S.root.getDirectoryHandle('WAVE', { create: true }) : null;
    for (const { no, s, text, doc, files } of ready) {
      const q = pairOf(no);
      const out = retarget({ cur: { text, doc } }, no, Math.max(q.cur.count, q.other?.count ?? 0) + 1);
      if (checkFormat(out, parse(out), 'mem')) throw new Error(`${s.label}: would not read back`);
      if (wave) for (let t = 1; t <= 5; t++) {
        const f = `${num3(no)}_${t}.WAV`;
        const cur = await wavFile(wave, no, t);
        if (files[t]) {
          const d = cur.dir ?? await wave.getDirectoryHandle(`${num3(no)}_${t}`, { create: true });
          await putFile(d, f, files[t]);
        } else if (cur.name) await cur.dir.removeEntry(cur.name);
      }
      await putFile(S.dir, q.other ? q.other.name : partnerName(q.cur.name), textToBytes(out));
      S.mems.set(no, await readPair(S.dir, no)); await ensure(no);
      done.push(no);
      S.msg = `Importing… ${done.length} / ${ready.length}`; busyVeil();
    }
    S.msg = pairs.length === 1 ? `${S.imp.copy ? 'Copied' : 'Imported'} into ${num2(pairs[0][0])}.`
      : `Imported ${done.length} patches.`;
    S.imp = null; S.picked.clear();
  } catch (e) {
    S.msg = `Import failed: ${e.message}.` + (done.length ? ` ${done.length} of ${pairs.length} were imported.` : ' Nothing was changed.');
  }
  S.busy = false;
  render();
}
function importPanel() {
  const { src, into, map, copy, from } = S.imp;
  const pick = no => h('select', { class: 'swapwith', onchange: e => { map.set(no, Number(e.target.value)); render(); } },
    [h('option', { value: -1, selected: map.get(no) < 0 }, '(unchanged)'),
      ...src.map((s, i) => h('option', { value: i, selected: map.get(no) === i }, s.label))]);
  const n = [...map].filter(([no, i]) => i >= 0 && no !== copy).length;
  const body = copy
    ? [h('strong', {}, `Copy ${label2(copy)} to`), ' ',
      h('select', { class: 'swapwith', onchange: e => { const to = Number(e.target.value); S.imp.into = [to]; S.imp.map = new Map([[to, 0]]); render(); } },
        [...S.mems.keys()].map(no => h('option', { value: no, selected: no === into[0], disabled: no === copy }, label2(no))))]
    : [h('strong', {}, `Import from ${from}`),
      h('div', { class: 'impmap' }, into.map(no => h('label', {}, h('span', {}, label2(no)), pick(no))))];
  return h('div', { class: 'confirm' }, ...body,
    h('ul', {}, h('li', {}, 'Replaced, recordings included. Cannot be undone on the unit.')),
    h('div', { class: 'actions' },
      h('button', { class: 'primary', disabled: !n || !!S.busy || !!S.demo, onclick: importPatch }, copy ? 'Copy' : n > 1 ? `Import ${n}` : 'Import'),
      h('button', { onclick: () => { S.imp = null; render(); } }, 'Cancel')));
}

// ---------------------------------------------------------------- backup
// Copies the unit's ROLAND folder (DATA and WAVE: settings and recordings) to a folder on the PC,
// into a new folder named by date and time. The PC folder is picked once and remembered.
const stamp = () => {
  const d = new Date(), z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
};
async function allow(h) {
  const o = { mode: 'readwrite' };
  return (await h.queryPermission(o)) === 'granted' || (await h.requestPermission(o)) === 'granted';
}
// The PC folder is picked every time (nothing starts on its own); the dialog starts at the last one.
async function backupTarget() {
  let base;
  try {
    base = await window.showDirectoryPicker({ id: 'rc505mk2-backup', mode: 'readwrite', startIn: S.backupDir ?? 'documents' });
  } catch { return null; }
  saveHandle('backup', base);
  S.backupDir = base;
  return base;
}
// Copies a folder tree. Each file is streamed (not read into memory), and several are copied at
// once: one at a time, the per-file cost of the browser's safe writes (a temporary file, then a
// rename) made a backup of the ~200 small files and ~500 folders slow.
// onProgress({ files, totalFiles }) is called as it goes (the total is known before the first
// file is written).
async function copyDir(from, to, onProgress) {
  const jobs = [];
  const walk = async (src, dst) => {
    const subs = [];
    for await (const [name, h] of src.entries()) {
      if (h.kind === 'directory') subs.push([h, name]);
      else jobs.push({ dst, name, file: await h.getFile() });
    }
    await Promise.all(subs.map(async ([h, name]) => walk(h, await dst.getDirectoryHandle(name, { create: true }))));
  };
  await walk(from, to);
  const p = { files: 0, totalFiles: jobs.length };
  onProgress(p);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { dst, name, file } = jobs[next++];
      const w = await (await dst.getFileHandle(name, { create: true })).createWritable();
      if (file.stream && w.getWriter) await file.stream().pipeTo(w); // closes w
      else { await w.write(file); await w.close(); }
      p.files++;
      onProgress(p);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
}
async function backup(base) {
  if (!S.dir || S.busy) return;
  base ??= await backupTarget();
  if (!base) return;
  // with the ROLAND folder, recordings (WAVE) are included; with only DATA, settings only
  let src = S.root ?? await savedHandle('root');
  if (src && !(await allow(src))) src = null;
  const name = `RC-505mkII ${stamp()}`;
  S.busy = true; S.msg = 'Backing up…'; render();
  let n = 0, shown = 0;
  // progress: files so far of the total (shown at most ~5 times a second)
  const tick = p => {
    n = p.files;
    if (Date.now() - shown < 200 && p.files < p.totalFiles) return;
    shown = Date.now();
    S.msg = `Backing up… ${p.files} / ${p.totalFiles} files`;
    busyVeil();
  };
  try {
    const dest = await base.getDirectoryHandle(name, { create: true });
    if (src) await copyDir(src, dest, tick);
    else await copyDir(S.dir, await dest.getDirectoryHandle('DATA', { create: true }), tick);
    S.msg = src ? 'Backed up to the PC.' : 'Backed up settings only: open the ROLAND folder to include recordings.';
    S.lastBackup = Date.now();
  } catch (e) {
    S.msg = `Backup failed after ${n} files: ${e.message}`;
  }
  S.busy = false;
  render();
}

// ---------------------------------------------------------------- DOM helpers
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    // as the attribute, so the list opens at the chosen item
    else if (k === 'selected') el.defaultSelected = !!v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}


// ---------------------------------------------------------------- controls (plain HTML only)
const mark = key => (changed(key) ? 'chg' : '');

// Power button for the FX tiles: lit red when ON (like the unit's FX buttons).
const POWER = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 3v8"/><path d="M6.3 6.8a8 8 0 1 0 11.4 0"/></svg>';
function power(key) {
  const on = !!val(key);
  return h('button', {
    class: `power${on ? ' on' : ''} ${mark(key)}`, title: on ? 'ON' : 'OFF', 'aria-pressed': on ? 'true' : 'false',
    innerHTML: POWER, onclick: e => { e.stopPropagation(); set(key, on ? 0 : 1); },
  });
}

// Toggle switch (track with a sliding knob), red when ON.
function toggleSw(key) {
  const on = !!val(key);
  return h('button', {
    class: `switch${on ? ' on' : ''} ${mark(key)}`, role: 'switch', title: on ? 'ON' : 'OFF',
    'aria-checked': on ? 'true' : 'false',
    onclick: e => { e.stopPropagation(); set(key, on ? 0 : 1); },
  }, h('span', { class: 'knob' }));
}

// ON/OFF: a plain button that says its state, fixed width, filled when ON.
// Every plain ON/OFF is a toggle switch (FX tiles, FX parameters, sequencer, tracks).
const check = key => toggleSw(key);

function choice(key, labels) {
  const v = val(key);
  const opts = labels.map((l, i) => h('option', { value: i, selected: i === v }, nice(l)));
  if (v >= labels.length) opts.push(h('option', { value: v, selected: true }, `?${v}`));
  return h('select', {
    class: mark(key),
    onclick: e => e.stopPropagation(),
    onchange: e => set(key, Number(e.target.value)),
  }, opts);
}

// Which control a value gets (one rule everywhere):
//   ON/OFF            -> ON/OFF button
//   named choices or a count (types, modes, patterns, frequencies, notes, SEQ MAX) -> list
//   an amount (level, depth, tone, dB, ms, time) -> slider with -/+
// A list over a numeric range (min..max), e.g. SEQ MAX 1-16 or PITCH -3..+4 OCT.
function pickCtl(key, e) {
  const v = val(key);
  const opts = [];
  for (let i = Math.min(e.min, v); i <= Math.max(e.max, v); i++) opts.push(h('option', { value: i, selected: i === v }, nice(e.show(i))));
  return h('select', { class: mark(key), onchange: ev => set(key, Number(ev.target.value)) }, opts);
}

// A plain <input type=range> with the shown value next to it.
// -/+ : one step at a time, for fine adjustment.
function stepBtn(key, d, min, max, cls = '') {
  const v = val(key);
  return h('button', {
    class: `pm ${cls}`, disabled: d < 0 ? v <= min : v >= max,
    onclick: e => { e.stopPropagation(); set(key, Math.min(max, Math.max(min, v + d))); },
  }, d < 0 ? '−' : '+');
}

function slider(key, e) {
  const v = val(key);
  const min = Math.min(e.min, v), max = Math.max(e.max, v);
  const out = h('output', {}, e.show(v));
  return h('div', { class: `slider ${mark(key)}` },
    stepBtn(key, -1, min, max),
    h('input', {
      type: 'range', min, max, step: 1, value: v,
      oninput: ev => { out.textContent = e.show(Number(ev.target.value)); },
      onchange: ev => set(key, Number(ev.target.value)),
    }),
    stepBtn(key, 1, min, max),
    out);
}

function field(label, ctl, opts = {}) {
  return h('div', { class: `field${opts.off ? ' off' : ''}` },
    h('label', {}, nice(label), opts.guess ? h('sup', { title: 'Range or display not confirmed' }, '?') : null),
    ctl);
}

// The control for a value, by its encoding (one rule everywhere; see above).
function ctlFor(key, e) {
  const onOff = e.labels && e.labels.length === 2 && e.labels[0] === 'OFF' && e.labels[1] === 'ON';
  return onOff ? check(key)
    : e.split ? splitCtl(key, e)
    : e.note ? noteCtl(key, e)
    : e.labels ? choice(key, e.labels)
    : e.pick ? pickCtl(key, e)
    : slider(key, e);
}

function paramField(key, p, fxName, opts = {}) {
  if (!has(key)) return null;
  const e = enc(p, fxName);
  return field(p.name, ctlFor(key, e), { ...opts, guess: e.guess });
}

// Note values (or OFF) in a list, the last entry switches to a number set with a
// slider (RATE: a value, DELAY TIME: ms). The slider keeps its place when hidden.
function splitCtl(key, e) {
  const { fixed, lo, unit } = e.split;
  const v = val(key);
  const free = v >= lo;
  const out = h('output', {}, free ? e.show(v) : '');
  const sel = h('select', {
    class: mark(key),
    onchange: ev => {
      const x = ev.target.value;
      if (x !== 'free') return set(key, Number(x));
      set(key, unit === 'ms' ? 211 : lo + 50); // 200 ms / value 50
    },
  },
  Array.from({ length: fixed }, (_, i) => h('option', { value: i, selected: !free && i === v }, nice(e.show(i)))),
  h('option', { value: 'free', selected: free }, unit));
  // the list has the same width as every other list; the slider shows on its own line, only for ms / Value
  const max = Math.max(e.max, v);
  const rng = free ? h('div', { class: 'slider' },
    stepBtn(key, -1, lo, max),
    h('input', {
      type: 'range', min: lo, max, step: 1, value: v,
      oninput: ev => { out.textContent = e.show(Number(ev.target.value)); },
      onchange: ev => set(key, Number(ev.target.value)),
    }),
    stepBtn(key, 1, lo, max), out) : null;
  return h('div', { class: `split ${mark(key)}` }, sel, rng);
}


// C1..G9 as two lists side by side: note name and octave (as in the sequencer steps).
// music sharp (♯); drawn with the bundled Noto Sans Symbols (Atkinson has no ♯ / ♭)
const NOTE_NAMES = PITCH;   // C, D♭, D, E♭, E, F, F♯, G, A♭, A, B♭, B (as the keys)
function noteCtl(key, e) {
  const v = val(key), n = v % 12, o = Math.floor(v / 12);
  const put2 = (nn, oo) => set(key, Math.min(e.max, oo * 12 + nn));
  return h('div', { class: `notepick ${mark(key)}` },
    h('select', { onchange: ev => put2(Number(ev.target.value), o) },
      NOTE_NAMES.map((x, i) => h('option', { value: i, selected: i === n }, x))),
    h('select', { onchange: ev => put2(n, Number(ev.target.value)) },
      Array.from({ length: Math.floor(e.max / 12) + 1 }, (_, i) => h('option', { value: i, selected: i === o }, i + 1))));
}

const panel = (title, ...body) => h('section', { class: 'panel' }, h('h3', {}, title), ...body);

const inline = (label, ctl) => h('div', { class: 'inl' }, h('label', {}, nice(label)), ctl);

// A vertical slider with its value above and a label below (steps, EQ bands).
function vcol(key, p, fx, label, opts = {}) {
  if (!has(key)) return h('div');
  const e = opts.e ?? enc(p, fx);
  const v = val(key);
  const min = Math.min(e.min, v), max = Math.max(e.max, v);
  const out = h('output', {}, e.show(v));
  // + above, - below, so they sit at the ends the slider moves toward
  return h('div', { class: `vcol${opts.off ? ' off' : ''} ${mark(key)}` },
    out,
    stepBtn(key, 1, min, max, 'v'),
    h('input', {
      type: 'range', class: `vert${opts.short ? ' short' : ''}`, min, max, step: 1, value: v,
      oninput: ev => { out.textContent = e.show(Number(ev.target.value)); },
      onchange: ev => set(key, Number(ev.target.value)),
    }),
    stepBtn(key, -1, min, max, 'v'),
    h('span', {}, nice(label)));
}

// Parameter helpers for one FX: k(name) = key, f(name) = a normal field.
function fxParams(key, fx) {
  const ps = FX_PARAMS[fx] ?? [];
  const p = n => ps.find(q => q.name === n);
  const k = n => `${key}|${p(n).tag}`;
  return { ps, p, k, f: n => (p(n) ? paramField(k(n), p(n), fx) : null) };
}

// Switches on one line, TARGET, two sliders, then the 16 steps as vertical sliders.
// TARGET picks a parameter of the FX; the steps hold values of that parameter
// (OSC BOT steps are notes, TRANSPOSE steps are -12..+12).
function sequencer(key, fx, mainFx) {
  const { p, k, f } = fxParams(key, fx);
  const max = val(k('SEQ MAX')) + 1;
  const names = SEQ_TARGETS[fx] ?? [];
  const tp = FX_PARAMS[mainFx]?.find(q => q.name === names[val(k('TARGET'))]);
  const stepEnc = tp ? enc(tp, mainFx) : undefined;
  // Notes: note name and octave as two small lists in each step, all 16 steps on one line.
  const noteSel = (key, e) => {
    const v = val(key), n = v % 12, o = Math.floor(v / 12);
    const put2 = (nn, oo) => set(key, Math.min(e.max, oo * 12 + nn));
    return h('div', { class: `npair ${mark(key)}` },
      h('select', { class: 'nsel', onchange: ev => put2(Number(ev.target.value), o) },
        NOTE_NAMES.map((x, i) => h('option', { value: i, selected: i === n }, x))),
      h('select', { class: 'nsel oct', onchange: ev => put2(n, Number(ev.target.value)) },
        Array.from({ length: Math.floor(e.max / 12) + 1 }, (_, i) => h('option', { value: i, selected: i === o }, i + 1))));
  };
  const steps = stepEnc?.note
    ? h('div', { class: 'notesteps' }, Array.from({ length: 16 }, (_, i) =>
      h('div', { class: `nstep${i + 1 > max ? ' off' : ''}` },
        noteSel(k(`STEP ${i + 1}`), stepEnc), h('span', {}, i + 1))))
    : h('div', { class: 'steps' }, Array.from({ length: 16 }, (_, i) =>
      vcol(k(`STEP ${i + 1}`), p(`STEP ${i + 1}`), fx, i + 1, { off: i + 1 > max, e: stepEnc })));
  // part of the FX's own panel (it is a set of the FX's parameters), not a panel of its own
  return [
    h('h4', {}, 'Sequencer'),
    h('div', { class: 'switches' }, ['SW', 'SYNC', 'RETRIG'].map(n => inline(n === 'SW' ? 'On/Off' : n, check(k(n))))),
    names.length ? field('TARGET', choice(k('TARGET'), names)) : f('TARGET'),
    ['SEQ RATE', 'SEQ MAX'].map(f),
    // what the numbers are: the steps, and which parameter they set
    h('div', { class: 'rowlabel' }, `Step 1–16  (${nice(tp?.name ?? 'value')})`),
    steps,
  ];
}

// FX whose parameters have a shape of their own. Others are a plain list.
const FX_LAYOUT = {
  // 16 steps, each with a level and a length
  STEP_SLICER: (key, fx) => {
    const { p, k, f } = fxParams(key, fx);
    const max = val(k('STEP MAX')) + 1;
    const row = (what, short) => Array.from({ length: 16 }, (_, i) =>
      vcol(k(`STEP ${what} ${i + 1}`), p(`STEP ${what} ${i + 1}`), fx, i + 1, { off: i + 1 > max, short }));
    // the steps go in the right half of the same panel, like the sequencer
    return {
      body: ['RATE', 'STEP MAX', 'DEPTH', 'COMP THRESHOLD', 'COMP GAIN'].map(f),
      side: [
        h('h4', {}, 'Steps'),
        h('div', { class: 'rowlabel' }, 'Level'), h('div', { class: 'steps' }, row('LVL')),
        h('div', { class: 'rowlabel' }, 'Length'), h('div', { class: 'steps' }, row('LEN', true)),
      ],
    };
  },
  // four bands side by side like a graphic EQ, frequency and Q under the mids
  EQ: (key, fx) => {
    const { p, k } = fxParams(key, fx);
    const sel = n => {
      const e = enc(p(n), fx);
      return e.labels ? choice(k(n), e.labels) : slider(k(n), e);
    };
    const band = (n, label, extra) => h('div', { class: 'band' },
      vcol(k(n), p(n), fx, label),
      extra ? extra.map(([lab, name]) => h('div', { class: `bandsel ${mark(k(name))}` }, h('label', {}, lab), sel(name))) : null);
    return { body: h('div', { class: 'eq' },
      band('LO GAIN', 'LO'),
      band('LO-MID GAIN', 'LO-MID', [['FREQ', 'LO-MID FREQ'], ['Q', 'LO-MID Q']]),
      band('HI-MID GAIN', 'HI-MID', [['FREQ', 'HI-MID FREQ'], ['Q', 'HI-MID Q']]),
      band('HI GAIN', 'HI'),
      h('div', { class: 'band level' }, vcol(k('LEVEL'), p('LEVEL'), fx, 'LEVEL'))) };
  },
};

// ---------------------------------------------------------------- views
function fxView(ctx) {
  const start = val(`${ctx}/SETUP|A`);
  const inUse = BANKS[start] ?? 'A';
  const bank = S.view[ctx] ?? inUse;   // the bank being edited
  const slot = S.slot[ctx];

  const target = BANKS[val(`${ctx}/${bank}|C`)];
  // Bank settings of the bank being edited, on the line of the bank picker.
  // Bank ON/OFF and MODE are ON / MULTI in every memory seen so far, so they are
  // shown only when a memory has another value (nothing is hidden that differs).
  const tKey = `${ctx}/${bank}|C`;
  const swKey = `${ctx}/${bank}|A`, modeKey = `${ctx}/${bank}|B`;
  // Banks A-D as tiles, like the FX tiles: letter, its On/Off (only shown when OFF; it is ON in
  // every memory seen so far), the FX of the bank that are on (red letters), and an "Active" radio
  // = the bank selected when this memory is recalled (saved in the file). Clicking a tile picks
  // the bank to edit (blue frame).
  const bankRow = h('div', { class: 'bankrow' },
    h('div', { class: 'rowname' }, 'Bank'),
    h('div', { class: 'fxtiles banktiles' }, BANKS.map((b, i) => {
      const sw = `${ctx}/${b}|A`;
      return h('div', { class: `tile${b === bank ? ' sel' : ''}`, onclick: () => { S.view[ctx] = b; render(); } },
        h('div', { class: 'tiletop' }, h('span', { class: 'tl' }, b),
          val(sw) !== 1 || changed(sw) ? toggleSw(sw) : null),
        h('div', { class: 'fxon' }, BANKS.map(s => h('span', { class: val(`${ctx}/${b}${s}|A`) ? 'on' : '' }, s))),
        h('label', {
          class: `knobpick ${i === start ? mark(`${ctx}/SETUP|A`) : ''}`, title: 'The bank selected when this memory is recalled',
          onclick: e => e.stopPropagation(),
        },
        h('input', { type: 'radio', name: `bank-${ctx}`, checked: i === start, onchange: () => set(`${ctx}/SETUP|A`, i) }),
        h('span', {}, 'Active')));
    })),
    val(modeKey) !== 1 || changed(modeKey) ? h('div', { class: 'bankset' }, inline('Mode', choice(modeKey, ['SINGLE', 'MULTI']))) : null);

  // FX A-D as one tile each: letter, ON/OFF (lit red), the FX type, and a "Knob" radio.
  // Clicking a tile picks the FX to edit (blue frame); the type is changed in the panel below.
  // The radio is FX TARGET: the one FX the [INPUT FX]/[TRACK FX] knob moves (one of four).
  const types = FX_TYPES[ctx].map(([i, n]) => [i, pretty(n)]);
  const tn = s => pretty(typeName(ctx, val(`${ctx}/${bank}${s}|C`)));
  const slotRow = h('div', { class: 'bankrow' },
    h('div', { class: 'rowname' }, 'FX'),
    h('div', { class: 'fxtiles' }, BANKS.map(s => h('div', {
      class: `tile${s === slot ? ' sel' : ''}`, onclick: () => { S.slot[ctx] = s; render(); },
    },
    h('div', { class: 'tiletop' }, h('span', { class: 'tl' }, s), toggleSw(`${ctx}/${bank}${s}|A`)),
    h('div', { class: 'tname' }, tn(s)),
    h('label', {
      class: `knobpick ${target === s ? mark(tKey) : ''}`, title: 'The FX the [INPUT FX] / [TRACK FX] knob moves',
      onclick: e => e.stopPropagation(),
    },
    h('input', { type: 'radio', name: `knob-${ctx}`, checked: target === s, onchange: () => set(tKey, BANKS.indexOf(s)) }),
    h('span', {}, 'Knob'))))));

  const base = `${ctx}/${bank}${slot}`;
  const tname = typeName(ctx, val(`${base}|C`));
  const layout = FX_LAYOUT[tname] && has(`${base}_${tname}|A`)
    ? FX_LAYOUT[tname](`${base}_${tname}`, tname)
    : { body: (FX_PARAMS[tname] ?? []).map(p => paramField(`${base}_${tname}|${p.tag}`, p, tname)) };
  // The sequencer (or STEP SLICER's steps) is part of the FX: one panel,
  // the FX's parameters on the left, the sequencer on the right.
  const seqKey = `${base}_${tname}_SEQ`;
  const side = FX_PARAMS[`${tname}_SEQ`] && has(`${seqKey}|A`) ? sequencer(seqKey, `${tname}_SEQ`, tname) : layout.side ?? null;
  // which bank and FX this is, as small grey tags, apart from the FX type
  const fxPanel = panel([h('span', { class: 'slottag' }, `Bank ${bank}`), h('span', { class: 'slottag' }, `FX ${slot}`), pretty(tname)],
    h('div', { class: `fxbody${side ? ' two' : ''}` },
      h('div', { class: 'col' },
        field('TYPE', h('select', {
          class: mark(`${base}|C`),
          onchange: e => set(`${base}|C`, Number(e.target.value)),
        }, types.map(([i, n]) => h('option', { value: i, selected: i === val(`${base}|C`) }, n)))),
        field('SW MODE', choice(`${base}|B`, ['TOGGLE', 'MOMENT'])),
        field('INSERT', choice(`${base}|D`, INSERT[ctx])),
        h('hr'),
        layout.body),
      side ? h('div', { class: 'col side' }, side) : null));

  // Bank and FX pickers side by side on one line, the FX panel below
  return [h('div', { class: 'pickers' }, bankRow, slotRow), fxPanel];
}

function nameOf(no) {
  if (no === 'sys') return 'System';
  const p = S.mems.get(no);
  if (!p) return '';
  if (!p.cur.doc) return p.cur.title; // not read in full yet
  return Array.from('ABCDEFGHIJKL', t => String.fromCharCode(val(`mem/NAME|${t}`, no) ?? 32)).join('');
}

// Name and tempo sit on the title line, so they are always in view.
function titleRow() {
  const nameChanged = [...'ABCDEFGHIJKL'].some(t => changed(`mem/NAME|${t}`));
  const nameIn = h('input', {
    type: 'text', value: nameOf(S.sel).trimEnd(), maxLength: 12, spellcheck: false,
    class: `name${nameChanged ? ' chg' : ''}`, title: 'Memory name (12 characters)',
    onchange: e => {
      const s = e.target.value.replace(/[^ -~]/g, '').padEnd(12, ' ').slice(0, 12);
      [...'ABCDEFGHIJKL'].forEach((t, i) => put(`mem/NAME|${t}`, s.charCodeAt(i)));
      render();
    },
  });
  const tempo = val('mem/MASTER|A');
  const tempoIn = h('input', {
    type: 'number', min: 40, max: 300, step: 0.1, value: (tempo / 10).toFixed(1), class: `tempo ${mark('mem/MASTER|A')}`,
    onchange: e => {
      const t = Math.round(Number(e.target.value) * 10);
      if (!(t >= 400 && t <= 3000)) return render();
      // B = samples per 4/4 measure at 44.1 kHz; equals this in every memory without a recording
      put('mem/MASTER|B', Math.round(44100 * 240 * 10 / t));
      set('mem/MASTER|A', t);
    },
  });
  const recorded = [1, 2, 3, 4, 5].some(t => val(`mem/TRACK${t}|W`));
  return h('div', { class: 'title' },
    h('span', { class: 'num' }, String(S.sel).padStart(2, '0')),
    nameIn,
    h('label', { class: 'tlabel' }, 'Tempo'), tempoIn,
    recorded ? h('span', { class: 'rectag', title: 'This memory has recorded phrases' }, 'Recorded') : null);
}

// Light / Dark (sun / moon), in the top bar; kept in the browser.
const ICON = {
  mid: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  light: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>',
  dark: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
};
function modeSwitch() {
  const NAMES = { light: 'Light', dark: 'Dark' };   // Catppuccin Latte / Mocha
  return h('div', { class: 'mode' }, ['light', 'dark'].map(m => h('button', {
    class: S.mode === m ? 'sel' : '', title: NAMES[m],
    'aria-label': NAMES[m], innerHTML: ICON[m],
    onclick: () => setMode(m),
  })));
}

// [TRACK FX] on/off of each track (the track's FX switch on the unit).
// Track settings (the unit's [TRACK] button screens): memory settings, not FX.
// Tags follow the order of the Parameter Guide (TRACK 1-5); defaults match the
// factory values (PAN 50 = CENTER, PLAY LEVEL 100). Tags after H are not mapped yet.
const TRACK_PARAMS = [
  ['REVERSE', 'A', 'onoff'],
  ['1SHOT', 'B', 'onoff'],
  ['PAN', 'C', { ...range(0, 100, v => (v === 50 ? 'Center' : v < 50 ? `L${50 - v}` : `R${v - 50}`)) }],
  ['PLAY LEVEL', 'D', range(0, 200)],
  ['START MODE', 'E', ['IMMEDIATE', 'FADE']],
  ['STOP MODE', 'F', ['IMMEDIATE', 'FADE', 'LOOP']],
  ['DUB MODE', 'G', ['OVERDUB', 'REPLACE1', 'REPLACE2']],
  ['FX', 'H', 'onoff'],
];
function tracksView() {
  const cell = (t, tag, kind) => {
    const key = `mem/TRACK${t}|${tag}`;
    if (!has(key)) return h('td');
    return h('td', { class: mark(key) },
      kind === 'onoff' ? check(key) : Array.isArray(kind) ? choice(key, kind) : slider(key, kind));
  };
  return h('section', { class: 'panel' },
    h('table', { class: 'trk' },
      h('thead', {}, h('tr', {}, h('th'), [1, 2, 3, 4, 5].map(t => h('th', {}, `Track ${t}`)))),
      h('tbody', {}, TRACK_PARAMS.map(([name, tag, kind]) =>
        h('tr', {}, h('th', {}, nice(name)), [1, 2, 3, 4, 5].map(t => cell(t, tag, kind)))))));
}

// ASSIGN1-16 (memory settings). Tags: A SW, C SOURCE, D SOURCE MODE, E/F ACT LO/HI, H TARGET,
// I/J TARGET MIN/MAX (B, G always 0). SOURCE and TARGET are indexes into the Parameter Guide's lists,
// with "TRK1-5 x" expanded track by track and "A-D x" FX by FX; checked against memories set on
// the unit (CC 65-74 -> TRK1-5 REC/PLY and STOP, CC 91-94 -> IN FX A-D, TRACK buttons -> UN/RED).
// On the unit 790 shows MIDI CC#000, so PANEL MODE is 789: INST1, 2 GAIN taken as one target (a guess).
const ASSIGN_SOURCES = [
  ...[1, 2, 3, 4, 5].map(t => `Track ${t} Rec/Overdub`), ...[1, 2, 3, 4, 5].map(t => `Track ${t} Play/Stop`), 'Sync Start/Stop',
  ...['FX Button', 'Track Button', 'FX Button (Undo)', 'Track Button (Undo)'].flatMap(b => [1, 2, 3, 4, 5].map(t => `Track ${t} ${b}`)),
  'Input FX Knob', 'Track FX Knob', 'CTL1', 'CTL2', 'CTL3', 'CTL4', 'EXP1', 'EXP2',
  ...Array.from({ length: 31 }, (_, i) => `MIDI CC ${i + 1}`), ...Array.from({ length: 32 }, (_, i) => `MIDI CC ${i + 64}`),
];
const ASSIGN_TARGETS = (() => {
  const trk = ['Rec/Play', 'Play/Stop', 'Stop', 'Clear', 'Reverse', 'Undo/Redo', 'Mark Back', 'Rec Back', 'Mark Set', 'Mark Clear', 'Level'];
  const fx = ['', ' Control', ' Type', ' Type +', ' Type −', ' SW Mode', ' Param 1', ' Param 2', ' Param 3', ' Param 4',
    ' SEQ', ' SEQ Sync', ' SEQ Retrigger', ' SEQ Rate', ' SEQ Max'];
  const fxBlock = p => [p, `${p} Target +`, `${p} Target −`, `${p} Bank +`, `${p} Bank −`, `${p} SW Mode`,
    ...BANKS.flatMap(s => fx.map(f => `${p} ${s}${f}`)),
    ...BANKS.flatMap(b => BANKS.flatMap(s => fx.map(f => `${p} ${b}-${s}${f}`))),
    ...fx.map(f => `${p} Current${f}`)];
  const lr = (a, b) => [`${a}-L${b}`, `${a}-R${b}`];
  return [
    ...[1, 2, 3, 4, 5].flatMap(t => trk.map(f => `Track ${t} ${f}`)),
    ...trk.map(f => `Current Track ${f}`), 'Current Track +', 'Current Track −', 'Current Track Number',
    'All Start/Stop', 'Tap Tempo', 'Tempo',
    ...fxBlock('Input FX'), ...fxBlock('Track FX'),
    'Rhythm Start/Stop', 'Rhythm Start', 'Rhythm Stop', 'Rhythm Level', 'MIC Mute', 'MIC1 Mute', 'MIC2 Mute',
    ...[1, 2, 3, 4, 5].flatMap(t => ['Fader', 'One Shot', 'Pan', 'FX', 'Speed', 'Bounce In'].map(f => `Track ${t} ${f}`)),
    'Dub Mode', 'Auto Rec', 'Bounce', 'Rhythm Variation', 'Rhythm Kit', 'MIC1 Level', 'MIC2 Level',
    ...lr('INST1', ' Level'), ...lr('INST1', ' Mute'), ...lr('INST2', ' Level'), ...lr('INST2', ' Mute'),
    'Loop Level', ...lr('Main', ' Level'), ...lr('Sub1', ' Level'), ...lr('Sub2', ' Level'), 'Phones Level', 'Master Level',
    'INST1, 2 Gain', 'EQ MIC1', 'EQ MIC2', ...lr('EQ INST1', ''), ...lr('EQ INST2', ''), 'Input Thru',
    ...lr('EQ Main', ''), ...lr('EQ Sub1', ''), ...lr('EQ Sub2', ''), 'Undo/Redo Mode',
    ...Array.from({ length: 32 }, (_, i) => `Send MIDI CC ${i}`), ...Array.from({ length: 64 }, (_, i) => `Send MIDI CC ${i + 64}`),
  ];
})();
function assignView() {
  const k = (i, t) => `mem/ASSIGN${i}|${t}`;
  const rows = Array.from({ length: 16 }, (_, j) => j + 1).filter(i => has(k(i, 'H')));
  return h('section', { class: 'panel' },
    h('table', { class: 'trk assign' },
      h('thead', {}, h('tr', {}, h('th'), h('th', {}, 'SW'), h('th', {}, 'Source'), h('th', {}, 'Mode'), h('th', {}, 'Target'))),
      h('tbody', {}, rows.map(i => h('tr', { class: val(k(i, 'A')) ? '' : 'off' },
        h('th', {}, String(i)),
        h('td', { class: mark(k(i, 'A')) }, check(k(i, 'A'))),
        h('td', { class: mark(k(i, 'C')) }, choice(k(i, 'C'), ASSIGN_SOURCES)),
        h('td', { class: mark(k(i, 'D')) }, choice(k(i, 'D'), ['MOMENT', 'TOGGLE'])),
        h('td', { class: mark(k(i, 'H')) }, choice(k(i, 'H'), ASSIGN_TARGETS)))))));
}

function list() {
  const all = S.mems.size > 0 && S.picked.size === S.mems.size;
  // select all / none (above the list, stays in view)
  // with memories ticked, the actions for all of them sit here (no need for a row's "⋯")
  const nos = [...S.picked].sort((x, y) => x - y);
  const act = (title, icon, f, disabled, cls = '') => h('button', {
    class: `iconbtn ${cls}`, title, 'aria-label': title, innerHTML: icon, disabled,
    onclick: async () => { closePops(); await f(); render(); },
  });
  const head = h('div', { class: 'pickall' },
    h('label', {},
      h('input', {
        type: 'checkbox', checked: all, indeterminate: S.picked.size > 0 && !all,
        onclick: () => { closePops(); S.picked = all ? new Set() : new Set(S.mems.keys()); render(); },
      }), S.picked.size ? `${S.picked.size} selected` : 'Select all'),
    // always shown; greyed out until memories are ticked
    h('span', { class: 'bulk' },
      act(nos.length ? `Export ${nos.length}…` : 'Export (tick memories first)', ICON_EXPORT, () => exportTo(nos), !nos.length || !!S.demo),
      act(nos.length ? `Import into ${nos.length}…` : 'Import (tick memories first)', ICON_IMPORT, () => pickPatch(nos), !nos.length || !!S.demo),
      act(nos.length ? `Delete ${nos.length}…` : 'Delete (tick memories first)', ICON_DELETE, () => { S.del = { pick: nos }; }, !nos.length || !!S.demo, 'danger')));
  return h('nav', { class: S.picked.size ? 'picking' : '' }, head, [...S.mems.keys()].map(no => {
    const n = nameOf(no).trimEnd();
    const picked = S.picked.has(no);
    const popFor = S.menu ?? (manyPop() ? null : S.del ? S.del.pick[0] : S.imp ? S.imp.into[0] : S.swap ? S.sel : null);
    return h('div', { class: `row${no === S.sel ? ' sel' : ''}${picked ? ' picked' : ''}${popFor === no ? ' popfor' : ''}`, 'data-no': no },
    // tick to select several (for Export, Import, Delete)
    // the whole left edge of the row (not only the box) ticks it
    h('label', { class: 'pick', onclick: e => e.stopPropagation() }, h('input', {
      type: 'checkbox', checked: picked, 'aria-label': `Select ${String(no).padStart(2, '0')}`,
      onclick: e => { e.stopPropagation(); closePops(); if (picked) S.picked.delete(no); else S.picked.add(no); render(); },
    })),
    h('button', {
      // drag (by pointer, not the browser's drag and drop: so the wheel scrolls the list while
      // dragging, and the list scrolls by itself near its top and bottom edge). See rowDrag().
      onpointerdown: e => rowDrag(e, no),
      class: no === S.sel ? 'sel' : '',
      // click: open it; Ctrl+click: add to / take from the selection; Shift+click: select a range
      onclick: e => {
        if (S.dragged) { S.dragged = false; return; }
        closePops();
        if (e.ctrlKey || e.metaKey) {
          if (!S.picked.size) S.picked.add(S.sel);
          if (picked && S.picked.size > 1) S.picked.delete(no); else S.picked.add(no);
          return render();
        }
        if (e.shiftKey) {
          const lo = Math.min(S.sel, no), hi = Math.max(S.sel, no);
          S.picked = new Set([...S.mems.keys()].filter(k => k >= lo && k <= hi));
          return render();
        }
        S.view = { ifx: null, tfx: null };
        select(no);
      },
      title: 'Drag to move, Ctrl+drag to copy',
    }, h('span', { class: 'num' }, String(no).padStart(2, '0')), h('span', { class: 'nm' }, n),
    S.edits.has(no) ? h('span', { class: 'dot', title: 'Changed' }) : null,
    h('span', { class: 'grip', innerHTML: GRIP })),
    // "⋯": what can be done with this memory (or with the selected ones)
    h('button', {
      class: 'rowmenu', title: 'Export, Import, Copy, Delete', 'aria-label': 'Memory menu',
      onclick: e => { e.stopPropagation(); const open = S.menu === no; closePops(); S.menu = open ? null : no; render(); },
      innerHTML: DOTS,
    }));
  }));
}
// Lucide icons (ISC): upload = Export (out of the unit), download = Import (into it), trash-2
const ICO = d => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON_EXPORT = ICO('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>');
const ICON_IMPORT = ICO('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>');
const ICON_DELETE = ICO('<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>');
// Dragging a row: move it there on release (Ctrl held: copy onto that memory). Starts after the
// pointer has moved a few pixels, so a plain click still opens the memory.
function rowDrag(e, from) {
  if (e.button !== 0 || S.demo || S.busy) return;
  const nav = e.currentTarget.closest('nav');
  const x0 = e.clientX, y0 = e.clientY;
  let on = false, last = e, target = null, raf = 0;
  const rowAt = (x, y) => document.elementFromPoint(x, y)?.closest?.('nav > .row');
  const clear = () => nav.querySelectorAll('.dropabove, .dropbelow, .dropon').forEach(r => r.classList.remove('dropabove', 'dropbelow', 'dropon'));
  const mark = () => {
    clear();
    const r = rowAt(nav.getBoundingClientRect().left + 40, last.clientY);
    const no = r ? Number(r.dataset.no) : null;
    target = no && no !== from ? no : null;
    if (target) r.classList.add(last.ctrlKey || last.metaKey ? 'dropon' : target < from ? 'dropabove' : 'dropbelow');
  };
  // near the top or bottom edge the list scrolls, faster the closer the pointer is
  const edge = () => {
    raf = 0;
    if (!on) return;
    const b = nav.getBoundingClientRect(), zone = 48;
    const d = last.clientY < b.top + zone ? -(b.top + zone - last.clientY) : last.clientY > b.bottom - zone ? last.clientY - (b.bottom - zone) : 0;
    if (d) { nav.scrollTop += Math.sign(d) * Math.min(24, 2 + Math.abs(d) / 3); mark(); raf = requestAnimationFrame(edge); }
  };
  const move = ev => {
    last = ev;
    if (!on) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      on = true; closePops(); S.drag = from;
      nav.querySelector(`.row[data-no="${from}"]`)?.classList.add('dragging');
      document.body.classList.add('rowdragging');
    }
    mark();
    if (!raf) raf = requestAnimationFrame(edge);
  };
  const key = ev => { if (on && (ev.key === 'Control' || ev.key === 'Meta')) { last = Object.assign({}, { clientX: last.clientX, clientY: last.clientY, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey }); mark(); } if (ev.key === 'Escape') { target = null; end(); } };
  const scroll = () => { if (on) mark(); };
  const end = ev => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('keyup', key, true);
    nav.removeEventListener('scroll', scroll);
    if (raf) cancelAnimationFrame(raf);
    if (!on) return;
    S.dragged = true; // swallow the click that follows the release
    setTimeout(() => { S.dragged = false; }, 0);
    S.drag = null; clear();
    nav.querySelector('.dragging')?.classList.remove('dragging');
    document.body.classList.remove('rowdragging');
    if (!ev || ev.type !== 'pointerup' || !target) return;
    const to = target;
    if (ev.ctrlKey || ev.metaKey) { copyTo(from, to); return render(); }
    // moved at once (no question): dragging it back undoes it
    const msg = `Moved ${num2(from)} to ${num2(to)}.`;
    rearrange(moveOrder(from, to), msg).then(() => { if (S.msg === msg) select(to); });
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
  window.addEventListener('keydown', key, true);
  window.addEventListener('keyup', key, true);
  nav.addEventListener('scroll', scroll);
}
const GRIP = '<svg viewBox="0 0 14 14" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2 4h10M2 7h10M2 10h10"/></svg>';
const DOTS = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor"><circle cx="3" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/></svg>';

// Popups (the "⋯" menu and the confirmations) float next to the memory's row in the list,
// so nothing else on the page moves. Clicking outside or Esc closes them.
function closePops() { S.menu = null; S.swap = S.del = S.imp = null; S.confirm = false; }
// several memories at once: next to the bar above the list (where those actions are)
const manyPop = () => (S.del?.pick.length ?? 0) > 1 || (S.imp?.into.length ?? 0) > 1;
function popAt(no) {
  const r = document.querySelector(manyPop() ? 'nav > .pickall' : `nav .row[data-no="${no}"]`)?.getBoundingClientRect()
    ?? document.querySelector('nav')?.getBoundingClientRect();
  const ok = typeof r?.top === 'number';
  const H = document.documentElement?.clientHeight || window.innerHeight || 800;
  if (!ok) return 'top:64px; left:250px';
  // rows in the upper half: opens downward from the row; lower half: upward, ending at the row.
  // The tail points at the middle of the row.
  // just outside the list (not over its scrollbar)
  const nr = document.querySelector('nav')?.getBoundingClientRect();
  const left = `left:${(typeof nr?.right === 'number' ? nr.right : r.right) + 10}px`;
  if (r.top < H / 2) return `${left}; top:${r.top - 6}px; --ay:${r.height / 2 + 6}px`;
  return `${left}; top:${r.bottom + 6}px; transform:translateY(-100%); --by:${r.height / 2 + 6}px`;
}
function fitPop(el) {
  const r = el?.getBoundingClientRect?.(), H = document.documentElement?.clientHeight || window.innerHeight;
  if (typeof r?.bottom !== 'number' || !H || r.bottom <= H - 12) return;
  el.style.top = `${Math.max(64, H - 12 - r.height)}px`;
}
function popup(style, body) {
  return h('div', { class: 'menuclose', onclick: () => { closePops(); render(); } },
    h('div', { class: `rowpop${style.includes('--ay') ? ' bubble' : style.includes('--by') ? ' bubble up' : ''}`, style, onclick: e => e.stopPropagation() }, body));
}
// The menu of a memory. With several memories selected (Ctrl/Shift+click) and this one among
// them, it acts on all of them.
function rowMenu() {
  const no = S.menu;
  const many = S.picked.size > 1 && S.picked.has(no);
  // a single ticked memory: its menu acts on it as usual
  const nos = many ? [...S.picked].sort((x, y) => x - y) : [no];
  const go = f => async () => {
    S.menu = null;
    if (!many && S.sel !== no) await select(no);
    await f();
    render();
  };
  const item = (label, f, disabled, cls) => h('button', { onclick: go(f), disabled, class: cls }, label);
  return popup(popAt(no), [
    item(many ? `Export ${nos.length}…` : 'Export…', () => exportTo(nos), !!S.demo),
    item(many ? `Import into ${nos.length}…` : 'Import…', () => pickPatch(nos), !!S.demo),
    item('Copy to…', () => copyTo(no, no < 99 ? no + 1 : no - 1), many || !!S.demo),
    h('hr'),
    item(many ? `Delete ${nos.length}…` : 'Delete…', () => { S.del = { pick: nos }; }, false, 'danger'),
  ]);
}

// ---------------------------------------------------------------- delete (back to an empty memory)
// A deleted memory becomes an empty memory named MemoryNN; its recordings are removed. The empty
// state is copied from an empty memory on the unit, recognised by a fingerprint of its content
// without name, number and count (all empty memories are the same apart from those, and so are
// the ones this editor deleted). It was first "saved at most twice", which found none once
// memories had been deleted (deleting saves them).
const EMPTY_SIG = 'e78699b9'; // FNV-1a of an untouched memory's text, as emptySig() computes it
function emptySig(text) {
  const s = text.replace(/<NAME>[\s\S]*?<\/NAME>/, '').replace(/<(mem|ifx|tfx) id="\d+">/g, '')
    .replace(/<count>[0-9A-Fa-f]+<\/count>\s*$/, '');
  let x = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 0x01000193) >>> 0; }
  return x.toString(16);
}
let emptyMem = null;
async function emptyTemplate() {
  if (emptyMem) return emptyMem;
  for (const [no, q] of S.mems) {
    if (!/^Memory\d\d$/.test(q.cur.title.trimEnd())) continue; // cheap test before reading it
    await ensure(no);
    if (!q.cur.bad && emptySig(q.cur.text) === EMPTY_SIG) {
      emptyMem = { cur: { text: q.cur.text, doc: q.cur.doc } };
      return emptyMem;
    }
  }
  return null;
}
async function deleteMemories(nos) {
  if (S.demo || S.busy) return;
  S.busy = true; S.msg = `Deleting… 0 / ${nos.length}`; render();
  const stop = msg => { S.busy = false; S.msg = msg; render(); };
  try { await Promise.all(nos.map(n => ensure(n))); } catch (e) { return stop(`Delete failed: ${e.message}`); }
  const why = nos.some(n => S.edits.has(n)) ? 'Save or revert the changes in these memories first.'
    : nos.map(n => pairOf(n)?.cur.bad).find(Boolean)
    || (nos.some(hasRec) && !S.root ? 'These memories have recordings: open the ROLAND folder (not DATA) to delete them too.' : '');
  if (why) return stop(why);
  const tpl = await emptyTemplate();
  if (!tpl) return stop('No empty memory on the unit to copy the empty state from.');
  let done = 0;
  try {
    const wave = nos.some(hasRec) ? await S.root.getDirectoryHandle('WAVE') : null;
    // several at once; the written text is kept as it is (no reading back)
    const one = async n => {
      const q = pairOf(n);
      const name = `Memory${String(n).padStart(2, '0')}`.padEnd(12, ' ');
      const edits = new Map([...'ABCDEFGHIJKL'].map((t, i) => [`mem/NAME|${t}`, name.charCodeAt(i)]));
      const count = Math.max(q.cur.count, q.other?.count ?? 0) + 1;
      const text = setMemNo(write(tpl.cur.text, tpl.cur.doc, edits, count), n);
      const doc = parse(text);
      if (checkFormat(text, doc, 'mem')) throw new Error(`memory ${n}: would not read back`);
      if (wave && hasRec(n)) for (let t = 1; t <= 5; t++) {
        const f = await wavFile(wave, n, t);
        if (f.name) await f.dir.removeEntry(f.name);
      }
      const file = q.other ? q.other.name : partnerName(q.cur.name);
      await putFile(S.dir, file, textToBytes(text));
      const p = await readPair(S.dir, n);
      if (p?.cur.name !== file) throw new Error(`memory ${n}: ${file} did not take`);
      Object.assign(p.cur, { text, doc, bad: '' });
      S.mems.set(n, p);
      S.msg = `Deleting… ${++done} / ${nos.length}`; busyVeil();
    };
    let k = 0;
    await Promise.all(Array.from({ length: 8 }, async () => { while (k < nos.length) await one(nos[k++]); }));
    S.msg = nos.length === 1 ? `Deleted ${num2(nos[0])}.` : `Deleted ${nos.length} memories.`;
    S.del = null; S.picked.clear();
  } catch (e) {
    S.msg = `Delete failed: ${e.message}. Restore from a backup if they look wrong.`;
  }
  S.busy = false;
  render();
}
function deletePanel() {
  const nos = S.del.pick;
  const label = no => `${String(no).padStart(2, '0')} ${nameOf(no).trimEnd()}`;
  const rec = nos.some(hasRec);
  return h('div', { class: 'confirm' },
    h('strong', {}, nos.length === 1 ? `Delete ${label(nos[0])}?` : `Delete ${nos.length} memories?`),
    h('ul', {},
      h('li', {}, nos.length === 1 ? 'It becomes an empty memory.' : 'They become empty memories.'),
      rec ? h('li', {}, 'Recordings are deleted too. Cannot be undone on the unit.') : null),
    h('div', { class: 'actions' },
      h('button', { class: 'primary', disabled: !!S.busy, onclick: () => deleteMemories(nos) }, 'Delete'),
      h('button', { onclick: () => { S.del = null; render(); } }, 'Cancel')));
}

// About: what this is, where to read more, and the licenses
function aboutPanel() {
  const close = () => { S.about = false; render(); };
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
  const row = (name, href, lic) => h('li', {}, link(href, name), ` — ${lic}`);
  return h('div', { class: 'overlay', onclick: close },
    h('section', { class: 'panel about', role: 'dialog', 'aria-label': 'About', onclick: e => e.stopPropagation() },
      h('h3', {}, `RC-505mkII Editor ${VERSION}`),
      h('p', {}, 'Edits the memory and system settings of a BOSS RC-505mkII from its files (USB storage mode). ',
        'An unofficial tool, not made by or affiliated with BOSS / Roland.'),
      h('p', {}, 'Provided "as is", without warranty of any kind. Use it at your own risk: the author is not responsible ',
        'for any loss of data, damage to the unit or other trouble caused by using it.'),
      h('p', {}, 'Source code: ', link(REPO, REPO.replace('https://', ''))),
      h('h4', {}, 'License'),
      h('p', {}, 'MIT License, Copyright (c) 2026 Yudai Kobayashi.'),
      h('h4', {}, 'Uses'),
      h('ul', {},
        row('rc505mk2-mcp (FX tables)', 'https://github.com/hysteve/rc505mk2-mcp', 'MIT, Copyright (c) 2026 Steve Mason'),
        row('Atkinson Hyperlegible Next (font)', 'https://github.com/googlefonts/atkinson-hyperlegible-next', 'SIL OFL 1.1, Braille Institute'),
        row('Noto Sans Symbols (♯ ♭)', 'https://github.com/notofonts/symbols', 'SIL OFL 1.1, The Noto Project Authors'),
        row('Catppuccin (colours)', 'https://catppuccin.com', 'MIT'),
        row('Lucide (cog icon)', 'https://lucide.dev', 'ISC')),
      h('div', { class: 'actions' }, h('button', { onclick: close }, 'Close'))));
}

function revertAll() {
  if (!confirm(`Discard the changes in ${S.edits.size} ${S.edits.size === 1 ? 'memory' : 'memories'}?`)) return;
  S.edits.clear();
  render();
}

function saveAt() {
  const r = document.querySelector('header button.primary')?.getBoundingClientRect();
  return typeof r?.bottom === 'number' ? `top:${r.bottom + 6}px; right:${(window.innerWidth || 1400) - r.right}px; max-height:${(window.innerHeight || 800) - r.bottom - 18}px` : 'top:62px; right:12px';
}
function confirmPanel() {
  return h('div', { class: 'confirm' },
    // what is saved, in one line (no list of files)
    h('strong', {}, (() => {
      const nos = [...S.edits.keys()], mems = nos.filter(n => n !== 'sys');
      const se = S.edits.get('sys');
      // the start memory alone (changed by opening a memory) is said as what it does
      const start = se && se.size === 1 && se.has(LAST_MEM) ? `start on ${num2(se.get(LAST_MEM) + 1)}` : '';
      const parts = [mems.length === 1 ? `${num2(mems[0])} ${nameOf(mems[0]).trimEnd()}` : mems.length ? `${mems.length} memories` : '',
        se && !start ? 'the system settings' : ''].filter(Boolean);
      if (start) return parts.length ? `Save ${parts.join(' and ')}, and ${start}?` : `Start the unit on ${num2(se.get(LAST_MEM) + 1)}?`;
      return `Save ${parts.join(' and ')}?`;
    })()),
    h('div', { class: 'actions' },
      h('button', { class: 'primary', onclick: save }, 'Save'),
      h('button', { onclick: () => { S.confirm = false; render(); } }, 'Cancel')));
}

// cog (path from Lucide "settings", ISC)
const GEAR = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>';

// ---------------------------------------------------------------- system settings
// One panel per tab; the values come from SYSTEM1/2.RC0 (see src/sysdefs.js for the mapping).
function sysFields(defs) {
  return defs.map(([sec, tag, label, e]) => {
    const key = `sys/${sec}|${tag}`;
    return has(key) ? field(label, ctlFor(key, e), { guess: e.guess }) : null;
  });
}
function systemView() {
  const msg = mem().cur.bad ? h('p', { class: 'note' }, mem().cur.bad) : null;
  if (S.sysTab === 'eq') {
    const ch = S.eqCh ?? 'EQ_MIC1';
    const k = t => `sys/${ch}|${t}`;
    const sel = t => h('div', { class: `bandsel ${mark(k(t))}` }, h('label', {}, EQ_DEF[t][0].replace(/^(Lo|Hi)-Mid /, '')), ctlFor(k(t), EQ_DEF[t][1]));
    const band = (t, extra) => h('div', { class: 'band' }, vcol(k(t), null, null, EQ_DEF[t][0], { e: EQ_DEF[t][1] }), extra ? extra.map(sel) : null);
    return [msg,
      h('div', { class: 'eqch' }, EQ_CHANNELS.map(([sec, label]) =>
        h('button', { class: sec === ch ? 'sel' : '', onclick: () => { S.eqCh = sec; render(); } }, label))),
      h('section', { class: 'panel syspanel' },
        field('SW', check(k('A'))),
        h('hr'),
        h('div', { class: 'eq' }, band('B'), band('F', ['D', 'E']), band('I', ['G', 'H']), band('C'),
          h('div', { class: 'band level' }, vcol(k('J'), null, null, 'LEVEL', { e: EQ_DEF.J[1] }))),
        h('hr'),
        field('Lo Cut', ctlFor(k('K'), EQ_DEF.K[1])),
        field('Hi Cut', ctlFor(k('L'), EQ_DEF.L[1])))];
  }
  return [msg, h('section', { class: 'panel syspanel' }, sysFields(SYS[S.sysTab] ?? []))];
}

const FOLDER = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v8.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/></svg>';

// ---------------------------------------------------------------- light / dark
const store = { // localStorage may be missing or blocked; then the choice lasts only this visit
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};
// Two modes: Light (Catppuccin Latte) and Dark (Catppuccin Mocha: the CSS block data-tone=mid).
// An old "mid" setting reads as dark.
S.mode = ['dark', 'mid'].includes(store.get('rc505mk2-mode')) ? 'dark' : 'light';
const applyMode = m => {
  document.documentElement.dataset.theme = m === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.tone = m === 'light' ? 'light' : 'mid';
};
applyMode(S.mode);
function setMode(m) {
  S.mode = m;
  store.set('rc505mk2-mode', m);
  applyMode(m);
  render();
}

// the tabs sit on the title line, after the name and tempo
function titleWithTabs(tabs) {
  const t = S.sel === 'sys' ? h('div', { class: 'title' }, h('h2', { class: 'systitle' }, 'System'))
    : mem()?.cur.doc ? titleRow() : h('div', { class: 'title' }, h('span', { class: 'num' }, String(S.sel).padStart(2, '0')));
  t.append(tabs);
  return t;
}

// The result of an action (or why it could not run), shown briefly at the bottom of the window,
// where it is seen (a status text in the header was not). Results go after 4 s; a reason that
// needs doing something stays until clicked. Neither is styled as an error.
let toastEl = null, toastSeen = '';
function toast() {
  if (S.busy || S.loading || !S.msg || S.msg === toastSeen) return;
  if (/^(Loading|Preview)/.test(S.msg)) return;
  toastSeen = S.msg;
  const stays = !/^(Saved|Moved|Copied|Imported|Exported|Deleted|Backed up to|Swapped)\b/.test(S.msg) || /:/.test(S.msg);
  toastEl?.remove();
  const el = h('div', { class: 'toast', role: 'status', title: stays ? 'Click to close' : '' }, S.msg);
  const close = () => {
    el.remove();
    if (toastEl === el) toastEl = null;
    if (S.msg === toastSeen) { S.msg = ''; toastSeen = ''; }
  };
  el.addEventListener('click', close);
  document.body.append(el);
  toastEl = el;
  if (!stays) setTimeout(close, 4000);
}

// While files are written (export, import, backup, delete, move) nothing can be touched. The veil
// lives outside #app and stays put while only its text changes: rebuilt with the page on every
// progress step, its spinner restarted each time and flickered.
let veil = null;
function busyVeil() {
  if (!S.busy) { veil?.remove(); veil = null; return; }
  if (!veil) {
    veil = h('div', { class: 'busyveil', role: 'alert', 'aria-busy': 'true' },
      h('div', { class: 'spinner', 'aria-hidden': 'true' }), h('p', {}));
    document.body.append(veil);
  }
  veil.querySelector('p').textContent = S.msg;
}
function render() {
  const app = document.getElementById('app');
  const n = S.edits.size;
  // the folder as a path (folder icon + names), then the actions that fit the state
  const names = S.dir || S.demo ? S.path ?? [S.dir.name] : null;
  const pathBox = h('div', { class: `pathbox${S.dir || S.demo ? '' : ' closed'}`, title: names ? names.join(' / ') : '' },
    names ? names.map((n, i) => [i ? h('span', { class: 'sep' }, '›') : null, h('span', { class: 'seg' }, n)])
      : h('span', { class: 'none' }, 'No folder'));
  const header = h('header', {},
    h('div', { class: 'brand' }, 'RC-505mkII Editor'),
    pathBox,
    // folder button: pick another folder (or the first one)
    h('button', {
      class: 'iconbtn', onclick: openFolder, disabled: !!S.loading, innerHTML: FOLDER,
      title: names ? 'Change folder' : 'Choose folder', 'aria-label': names ? 'Change folder' : 'Choose folder',
    }),
    // backup of the opened folder to the PC, next to the folder it copies (the PC folder is picked each time)
    h('button', {
      class: 'backup', onclick: () => backup(), disabled: !S.dir || !!S.loading || !!S.busy,
      title: 'Copy the RC-505mkII folder (settings and recordings) to a folder on this PC',
    }, S.busy ? 'Backing up…' : 'Back up all'),
    h('span', { class: 'msg' }), // spacer (results show at the bottom: see toast())
    // gear: the system settings (press again to go back to the memory)
    S.sys ? h('button', {
      class: `iconbtn gear${S.sel === 'sys' ? ' sel' : ''}`, innerHTML: GEAR + (S.edits.has('sys') ? '<span class="dot"></span>' : ''),
      title: 'System settings', 'aria-label': 'System settings', 'aria-pressed': S.sel === 'sys' ? 'true' : 'false',
      onclick: () => { if (S.sel === 'sys') select(S.lastMem ?? 1); else { S.lastMem = S.sel; select('sys'); } },
    }) : null,
    h('button', { class: 'revert', disabled: !n, onclick: revertAll }, 'Revert'),
    h('button', { class: 'primary', disabled: !n || S.demo, onclick: () => { S.confirm = true; render(); } },
      n ? `Save (${n})` : 'Save'),
    // light / dark for the whole window, at the far right
    modeSwitch());
  if (!S.mems.size) {
    // nothing open: the one thing to do, as a button in the middle
    app.replaceChildren(header, h('div', { class: 'empty' }, S.loading
      ? h('div', { class: 'start' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }), h('p', {}, S.msg))
      : h('div', { class: 'start' },
      h('button', { class: 'primary', onclick: openFolder }, 'Open ROLAND folder…'),
      h('p', {}, 'The ROLAND folder on the RC-505mkII drive (MENU > USB > STORAGE).'))));
    app.append(h('button', { class: 'aboutlink', onclick: () => { S.about = true; render(); } }, 'About'));
    if (S.about) app.append(aboutPanel());
    toast();
    return;
  }
  const sysMode = S.sel === 'sys';
  const tabList = sysMode
    ? [['input', 'Input'], ['output', 'Output'], ['mixer', 'Mixer'], ['eq', 'EQ'], ['midi', 'MIDI / USB']]
    : [['ifx', 'Input FX'], ['tfx', 'Track FX'], ['trk', 'Tracks'], ['asg', 'Assign']];
  const cur = sysMode ? S.sysTab : S.tab;
  const tabs = h('div', { class: 'tabs' }, tabList.map(([k, l]) =>
    h('button', { class: cur === k ? 'sel' : '', onclick: () => { if (sysMode) S.sysTab = k; else S.tab = k; render(); } }, l)));
  const body = !mem() ? h('p', {}, 'No such memory.')
    : !mem().cur.doc ? h('p', { class: 'loading' }, 'Loading…')
    : sysMode ? systemView()
    : S.tab === 'trk' ? tracksView() : S.tab === 'asg' ? assignView() : fxView(S.tab);
  // keep the scroll positions across a re-render
  const navTop = app.querySelector('nav')?.scrollTop ?? 0;
  const mainTop = app.querySelector('main')?.scrollTop ?? 0;
  app.replaceChildren(header, h('div', { class: 'layout' }, list(),
    h('main', {},
      titleWithTabs(tabs), body)));
  // About: a small link at the bottom right of the window
  app.append(h('button', { class: 'aboutlink', onclick: () => { S.about = true; render(); } }, 'About'));
  // popups: next to the memory's row (Save: under the Save button)
  const at = S.del ? S.del.pick[0] : S.imp ? S.imp.into[0] : S.sel;
  const pop = S.menu != null ? rowMenu()
    : S.confirm ? popup(saveAt(), confirmPanel())
    : S.swap && S.sel !== 'sys' ? popup(popAt(at), swapPanel())
    : S.del ? popup(popAt(at), deletePanel())
    : S.imp ? popup(popAt(at), importPanel()) : null;
  if (pop) { app.append(pop); const el = pop.querySelector('.rowpop'); if (!el?.classList?.contains('bubble')) fitPop(el); }
  if (S.about) app.append(aboutPanel());
  busyVeil();
  toast();
  app.querySelector('nav').scrollTop = navTop;
  app.querySelector('main').scrollTop = mainTop;
}

const demo = new URLSearchParams(location.search).get('demo');
if (demo) {
  // preview only: ?demo=<DATA>&no=4&tab=ifx&bank=B&slot=D
  const q = new URLSearchParams(location.search);
  S.tab = q.get('tab') ?? 'ifx';
  if (q.get('mode')) { S.mode = q.get('mode') === 'light' ? 'light' : 'dark'; applyMode(S.mode); }
  if (q.get('about')) S.about = true;
  if (q.get('swap')) S.swap = { with: Number(q.get('swap')), mode: q.get('swapmode') ?? 'swap' };
  if (q.get('pick')) q.get('pick').split(',').forEach(n => S.picked.add(Number(n)));
  if (q.get('del')) S.del = { pick: [...S.picked] };
  if (q.get('menu')) S.menu = Number(q.get('menu'));
  S.sel = q.get('no') === 'sys' ? 'sys' : Number(q.get('no') ?? 1);
  if (q.get('systab')) S.sysTab = q.get('systab');
  if (q.get('bank')) S.view[S.tab] = q.get('bank');
  if (q.get('slot')) S.slot[S.tab] = q.get('slot');
  openDemo(demo);
}
else {
  render();
  // The folder is picked every time (so a backup is never edited by mistake for the unit);
  // the last one is kept only so the dialog starts there.
  savedDir().then(dir => { S.saved = dir; });
  savedHandle('library').then(d => { if (d) S.libDir = d; });
  savedHandle('backup').then(d => { if (d) S.backupDir = d; });
}

// Keys: Up/Down = previous/next memory, Ctrl+S = save.
window.addEventListener('keydown', e => {
  if (S.busy) { e.preventDefault(); return; } // no keys while files are written
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (S.edits.size && !S.demo) { S.confirm = true; render(); }
    return;
  }
  if (e.key === 'Escape' && (S.menu != null || S.confirm || S.swap || S.del || S.imp)) { closePops(); render(); return; }
  const typing = e.target.matches?.('input, select, textarea');
  if (e.key === 'Escape' && S.picked.size) { S.picked.clear(); render(); return; }
  // Delete: delete the selected memories (asks first); Ctrl+A: select all memories
  if (e.key === 'Delete' && !typing && !S.demo && S.sel !== 'sys' && S.mems.size) {
    closePops(); S.del = { pick: S.picked.size ? [...S.picked].sort((x, y) => x - y) : [S.sel] }; render(); return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !typing && S.mems.size) {
    e.preventDefault(); S.picked = new Set(S.mems.keys()); render(); return;
  }
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  const t = e.target;
  if (t.matches?.('input, select, textarea')) return; // arrows change the value there
  const nos = [...S.mems.keys()];
  const i = nos.indexOf(S.sel) + (e.key === 'ArrowDown' ? 1 : -1);
  if (i < 0 || i >= nos.length) return;
  e.preventDefault();
  S.view = { ifx: null, tfx: null };
  select(nos[i]).then(() => document.querySelector('nav button.sel')?.scrollIntoView({ block: 'nearest' }));
});

// Ask before leaving the page with unsaved changes.
window.addEventListener('beforeunload', e => {
  if (S.edits.size || S.busy) e.preventDefault(); // also while files are being written
});
