// node test/delete.test.mjs <DATA folder>: deleting memories makes them empty (as an untouched memory,
// named MemoryNN) and removes their recordings. Uses a temporary ROLAND folder with stand-in WAV files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const data = process.argv[2];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc505-delete-'));
const src = path.join(tmp, 'ROLAND');
fs.mkdirSync(path.join(src, 'DATA'), { recursive: true });
for (const f of fs.readdirSync(data)) fs.copyFileSync(path.join(data, f), path.join(src, 'DATA', f));
const wav = (no, t, byte) => {
  const d = path.join(src, 'WAVE', `${String(no).padStart(3, '0')}_${t}`);
  fs.mkdirSync(d, { recursive: true });
  if (byte != null) fs.writeFileSync(path.join(d, `${path.basename(d)}.WAV`), Buffer.alloc(64, byte));
};
wav(33, 1, 0x31); wav(33, 3, 0x33);  // 33: tracks 1, 3


const dirHandle = p => ({
  kind: 'directory', name: path.basename(p),
  async queryPermission() { return 'granted'; },
  async *entries() { for (const n of fs.readdirSync(p)) { const q = path.join(p, n); yield [n, fs.statSync(q).isDirectory() ? dirHandle(q) : fileHandle(q)]; } },
  async getDirectoryHandle(n, o = {}) {
    const q = path.join(p, n);
    if (!fs.existsSync(q)) { if (!o.create) throw Object.assign(new Error('nf'), { name: 'NotFoundError' }); fs.mkdirSync(q); }
    return dirHandle(q);
  },
  async getFileHandle(n, o = {}) {
    const q = path.join(p, n);
    if (!fs.existsSync(q)) { if (!o.create) throw Object.assign(new Error('nf'), { name: 'NotFoundError' }); fs.writeFileSync(q, ''); }
    return fileHandle(q);
  },
  async removeEntry(n, o = {}) { fs.rmSync(path.join(p, n), { recursive: !!o.recursive }); },
});
const fileHandle = q => ({
  kind: 'file', name: path.basename(q),
  // like the browser, a File is read when used: copy the bytes now so later writes do not change it
  async getFile() { return new File([fs.readFileSync(q)], path.basename(q)); },
  async createWritable() {
    const parts = [];
    return { async write(b) { parts.push(Buffer.from(ArrayBuffer.isView(b) ? b : await b.arrayBuffer())); }, async close() { fs.writeFileSync(q, Buffer.concat(parts)); } };
  },
});

const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.iterator ? undefined : stub()), apply: () => stub(), set: () => true });
const ctx = vm.createContext({ document: stub(), window: { showDirectoryPicker: async () => dirHandle(src), addEventListener() {} }, location: { search: "" }, URLSearchParams, File, TextEncoder, console, setTimeout });
for (const f of ['fxdefs', 'guide', 'rc0', 'enc', 'sysdefs', 'app']) vm.runInContext(fs.readFileSync(`src/${f}.js`, 'utf8'), ctx, { filename: f });
await vm.runInContext('openFolder()', ctx);
// make the three memories count as recorded so the WAVE part runs (the stand-in files are what is checked)
await vm.runInContext('(async () => { await ensure(33); S.mems.get(33).cur.doc.fields.get("mem/TRACK1|W").value = 1; await deleteMemories([1, 33]); })()', ctx);
const r = await vm.runInContext(`(async () => { await ensure(45);
  const vals = n => [...S.mems.get(n).cur.doc.fields].filter(([k]) => !k.startsWith('mem/NAME')).map(([, f]) => f.value).join(',');
  return JSON.stringify({ msg: S.msg, n1: nameOf(1).trimEnd(), n33: nameOf(33).trimEnd(),
    id1: /<mem id="([0-9]+)">/.exec(S.mems.get(1).cur.text)[1], id33: /<mem id="([0-9]+)">/.exec(S.mems.get(33).cur.text)[1],
    same1: vals(1) === vals(45), same33: vals(33) === vals(45), bad: S.mems.get(1).cur.bad + S.mems.get(33).cur.bad }); })()`, ctx);
const o = JSON.parse(r);
console.log(o);
assert.equal(o.n1, 'Memory01'); assert.equal(o.n33, 'Memory33');
assert.equal(o.id1, '0'); assert.equal(o.id33, '32');
assert.ok(o.same1 && o.same33);
assert.equal(o.bad, '');
const W = t => path.join(src, 'WAVE', `033_${t}`, `033_${t}.WAV`);
assert.ok(!fs.existsSync(W(1)) && !fs.existsSync(W(3)));
fs.rmSync(tmp, { recursive: true });
// all three numbers in each written file agree (mem, ifx, tfx)
const allIds = vm.runInContext('[...S.mems.values()].filter(p => p.cur.text).map(p => p.cur.text)', ctx).map(t => [...t.matchAll(/<(?:mem|ifx|tfx) id="([0-9]+)">/g)].map(m => m[1]));
for (const ids of allIds) assert.ok(ids.length === 3 && ids[0] === ids[1] && ids[1] === ids[2], 'ids ' + ids.join(','));
// a deleted memory is itself recognised as empty, so deleting keeps working after many deletes
assert.equal(vm.runInContext('emptySig(S.mems.get(1).cur.text) === EMPTY_SIG && emptySig(S.mems.get(33).cur.text) === EMPTY_SIG', ctx), true);
console.log('ok');
