// node test/swap.test.mjs <DATA folder>: swapping two memories moves settings and recordings.
// Uses memories 1 and 33 of the given backup, copied into a temporary ROLAND folder with stand-in WAV files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const data = process.argv[2];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc505-swap-'));
const src = path.join(tmp, 'ROLAND');
fs.mkdirSync(path.join(src, 'DATA'), { recursive: true });
for (const f of fs.readdirSync(data)) fs.copyFileSync(path.join(data, f), path.join(src, 'DATA', f));
const wav = (no, t, byte) => {
  const d = path.join(src, 'WAVE', `${String(no).padStart(3, '0')}_${t}`);
  fs.mkdirSync(d, { recursive: true });
  if (byte != null) fs.writeFileSync(path.join(d, `${path.basename(d)}.WAV`), Buffer.alloc(64, byte));
};
wav(33, 1, 0x33); wav(1, 1);          // 033_1 has a recording, 001_1 is an empty folder
wav(1, 2, 0x01);                      // 001_2 has one, 033_2 does not exist
wav(33, 3, 0x33); wav(1, 3, 0x11);    // both have one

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
  async removeEntry(n) { fs.rmSync(path.join(p, n)); },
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
const ctx = vm.createContext({ document: stub(), window: { showDirectoryPicker: async () => dirHandle(src), addEventListener() {} }, location: { search: '' }, URLSearchParams, File, console, setTimeout });
for (const f of ['fxdefs', 'guide', 'rc0', 'enc', 'sysdefs', 'app']) vm.runInContext(fs.readFileSync(`src/${f}.js`, 'utf8'), ctx, { filename: f });
await vm.runInContext('openFolder()', ctx);
const before = vm.runInContext(`(async () => { await ensure(1); await ensure(33);
  return { n1: nameOf(1).trimEnd(), n33: nameOf(33).trimEnd(), c1: S.mems.get(1).cur.count, c33: S.mems.get(33).cur.count, rec: hasRec(1) || hasRec(33) }; })()`, ctx);
const b = await before;
console.log('before', b);

await vm.runInContext('(S.sel = 1, swapMemories(1, 33))', ctx);
const after = await vm.runInContext(`({ msg: S.msg, n1: nameOf(1).trimEnd(), n33: nameOf(33).trimEnd(),
  id1: /<mem id="(\\d+)">/.exec(S.mems.get(1).cur.text)[1], id33: /<mem id="(\\d+)">/.exec(S.mems.get(33).cur.text)[1],
  c1: S.mems.get(1).cur.count, c33: S.mems.get(33).cur.count, bad: S.mems.get(1).cur.bad + S.mems.get(33).cur.bad })`, ctx);
console.log('after', after);
assert.equal(after.n1, b.n33);
assert.equal(after.n33, b.n1);
assert.equal(after.id1, '0');
assert.equal(after.id33, '32');
assert.equal(after.bad, '');
assert.ok(after.c1 > b.c1 && after.c33 > b.c33);

const W = (no, t) => path.join(src, 'WAVE', `${String(no).padStart(3, '0')}_${t}`, `${String(no).padStart(3, '0')}_${t}.WAV`);
const byte = f => (fs.existsSync(f) ? fs.readFileSync(f)[0] : null);
if (b.rec) {
  assert.equal(byte(W(1, 1)), 0x33); assert.equal(byte(W(33, 1)), null);
  assert.equal(byte(W(33, 2)), 0x01); assert.equal(byte(W(1, 2)), null);
  assert.equal(byte(W(1, 3)), 0x33); assert.equal(byte(W(33, 3)), 0x11);
  const left = fs.readdirSync(path.join(src, 'WAVE'), { recursive: true }).filter(n => n.endsWith('.swap'));
  assert.deepEqual(left, []);
}
fs.rmSync(tmp, { recursive: true });
// all three numbers in each written file agree (mem, ifx, tfx)
const allIds = vm.runInContext('[...S.mems.values()].filter(p => p.cur.text).map(p => p.cur.text)', ctx).map(t => [...t.matchAll(/<(?:mem|ifx|tfx) id="([0-9]+)">/g)].map(m => m[1]));
for (const ids of allIds) assert.ok(ids.length === 3 && ids[0] === ids[1] && ids[1] === ids[2], 'ids ' + ids.join(','));
console.log('ok');
