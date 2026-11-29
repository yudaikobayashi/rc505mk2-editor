// node test/export.test.mjs <DATA folder>: exporting memories writes one folder per patch
// (MEMORY.RC0 as it is, TRACKn.WAV, patch.json). Uses a temporary ROLAND folder with stand-in WAV files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const data = process.argv[2];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc505-export-'));
const src = path.join(tmp, 'ROLAND');
fs.mkdirSync(path.join(src, 'DATA'), { recursive: true });
for (const f of fs.readdirSync(data)) fs.copyFileSync(path.join(data, f), path.join(src, 'DATA', f));
const wav = (no, t, byte) => {
  const d = path.join(src, 'WAVE', `${String(no).padStart(3, '0')}_${t}`);
  fs.mkdirSync(d, { recursive: true });
  if (byte != null) fs.writeFileSync(path.join(d, `${path.basename(d)}.WAV`), Buffer.alloc(64, byte));
};
wav(33, 1, 0x31); wav(33, 3, 0x33);  // 33: tracks 1, 3
fs.mkdirSync(path.join(tmp, 'Patches'));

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
ctx.__lib = dirHandle(path.join(tmp, 'Patches'));
await vm.runInContext('(async () => { await ensure(33); S.mems.get(33).cur.doc.fields.get("mem/TRACK1|W").value = 1; S.libDir = __lib; await exportPatches([1, 33]); })()', ctx);
console.log(vm.runInContext('S.msg', ctx));
const lib = path.join(tmp, 'Patches');
const dirs = fs.readdirSync(lib).sort();
console.log(dirs);
assert.equal(dirs.length, 2);
assert.match(dirs[0], /^01 /); assert.match(dirs[1], /^33 /);
const d33 = path.join(lib, dirs[1]);
const cur33 = vm.runInContext('S.mems.get(33).cur.text', ctx);
assert.equal(fs.readFileSync(path.join(d33, 'MEMORY.RC0'), 'latin1'), cur33);
assert.equal(fs.readFileSync(path.join(d33, 'TRACK1.WAV'))[0], 0x31);
assert.equal(fs.readFileSync(path.join(d33, 'TRACK3.WAV'))[0], 0x33);
const meta = JSON.parse(fs.readFileSync(path.join(d33, 'patch.json'), 'utf8'));
assert.equal(meta.memory, 33); assert.deepEqual(meta.tracks, [1, 3]);
// a second export of the same memory does not overwrite: it gets " (2)"
await vm.runInContext('exportPatches([33])', ctx);
assert.ok(fs.readdirSync(lib).some(n => n.endsWith(' (2)')));
fs.rmSync(tmp, { recursive: true });
console.log('ok');
