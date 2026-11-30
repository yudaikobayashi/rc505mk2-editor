// node test/move.test.mjs <DATA folder>: moving 01 to 03 puts it at 03 and moves 02-03 up by one,
// settings and recordings. Uses the given backup in a temporary ROLAND folder with stand-in WAV files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const data = process.argv[2];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc505-move-'));
const src = path.join(tmp, 'ROLAND');
fs.mkdirSync(path.join(src, 'DATA'), { recursive: true });
for (const f of fs.readdirSync(data)) fs.copyFileSync(path.join(data, f), path.join(src, 'DATA', f));
const wav = (no, t, byte) => {
  const d = path.join(src, 'WAVE', `${String(no).padStart(3, '0')}_${t}`);
  fs.mkdirSync(d, { recursive: true });
  if (byte != null) fs.writeFileSync(path.join(d, `${path.basename(d)}.WAV`), Buffer.alloc(64, byte));
};
wav(1, 1, 0x11); wav(1, 2, 0x12);    // 01: tracks 1, 2
wav(2, 1, 0x21);                      // 02: track 1
wav(3, 3, 0x33);                      // 03: track 3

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
const ctx = vm.createContext({ document: stub(), window: { showDirectoryPicker: async () => dirHandle(src), addEventListener() {} }, location: { search: '' }, URLSearchParams, File, console, setTimeout });
for (const f of ['fxdefs', 'guide', 'rc0', 'enc', 'sysdefs', 'app']) vm.runInContext(fs.readFileSync(`src/${f}.js`, 'utf8'), ctx, { filename: f });
await vm.runInContext('openFolder()', ctx);
// make the three memories count as recorded so the WAVE part runs (the stand-in files are what is checked)
// fingerprint of a memory's values (everything but the count), to tell 02 and 03 apart even with the same name
const sig = `n => [...S.mems.get(n).cur.doc.fields.values()].map(f => f.value).join(',')`;
const names = JSON.parse(await vm.runInContext(`(async () => { for (const n of [1, 2, 3]) await ensure(n); return JSON.stringify([1, 2, 3].map(${sig})); })()`, ctx));
vm.runInContext(`for (const n of [1, 2, 3]) S.mems.get(n).cur.doc.fields.get('mem/TRACK1|W').value = 1`, ctx);
await vm.runInContext('(S.sel = 1, rearrange(moveOrder(1, 3), "moved"))', ctx);
const after = await vm.runInContext(`({ msg: S.msg, n: [1, 2, 3].map(${sig}),
  ids: [1, 2, 3].map(n => /<mem id="([0-9]+)">/.exec(S.mems.get(n).cur.text)[1]) })`, ctx);
console.log(after.msg, after.ids);
assert.match(after.msg, /^moved/);
// W was set to 1 above for the test; the rest of the values must have moved as a whole
const unW = x => x;
assert.equal(JSON.stringify([...after.n]), JSON.stringify([names[1], names[2], names[0]]));
assert.equal(JSON.stringify([...after.ids]), JSON.stringify(['0', '1', '2']));
const W = (no, t) => path.join(src, 'WAVE', `${String(no).padStart(3, '0')}_${t}`, `${String(no).padStart(3, '0')}_${t}.WAV`);
const byte = f => (fs.existsSync(f) ? fs.readFileSync(f)[0] : null);
// 01 now has 02's (track 1), 02 has 03's (track 3), 03 has 01's (tracks 1, 2)
assert.deepEqual([1, 2, 3, 4, 5].map(t => byte(W(1, t))), [0x21, null, null, null, null]);
assert.deepEqual([1, 2, 3, 4, 5].map(t => byte(W(2, t))), [null, null, 0x33, null, null]);
assert.deepEqual([1, 2, 3, 4, 5].map(t => byte(W(3, t))), [0x11, 0x12, null, null, null]);
assert.ok(!fs.existsSync(path.join(src, 'WAVE', '_move')));
// and back the other way (03 to 01): everything as at the start
await vm.runInContext('rearrange(moveOrder(3, 1), "back")', ctx);
assert.match(vm.runInContext('S.msg', ctx), /^back/);
assert.equal(await vm.runInContext(`JSON.stringify([1, 2, 3].map(${sig}))`, ctx), JSON.stringify(names));
assert.deepEqual([1, 2, 3, 4, 5].map(t => byte(W(1, t))), [0x11, 0x12, null, null, null]);
assert.deepEqual([1, 2, 3, 4, 5].map(t => byte(W(2, t))), [0x21, null, null, null, null]);
assert.deepEqual([1, 2, 3, 4, 5].map(t => byte(W(3, t))), [null, null, 0x33, null, null]);
assert.ok(!fs.existsSync(path.join(src, 'WAVE', '_move')));
fs.rmSync(tmp, { recursive: true });
// all three numbers in each written file agree (mem, ifx, tfx)
const allIds = vm.runInContext('[...S.mems.values()].filter(p => p.cur.text).map(p => p.cur.text)', ctx).map(t => [...t.matchAll(/<(?:mem|ifx|tfx) id="([0-9]+)">/g)].map(m => m[1]));
for (const ids of allIds) assert.ok(ids.length === 3 && ids[0] === ids[1] && ids[1] === ids[2], 'ids ' + ids.join(','));
console.log('ok');
