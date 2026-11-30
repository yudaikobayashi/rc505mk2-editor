// node test/import.test.mjs <DATA folder>: a patch exported from 33 (tracks 1, 3, 4, 5) is imported into 5
// (which had track 2): settings get number 5, recordings are replaced. Uses a temporary ROLAND folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const data = process.argv[2];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc505-import-'));
const src = path.join(tmp, 'ROLAND');
fs.mkdirSync(path.join(src, 'DATA'), { recursive: true });
for (const f of fs.readdirSync(data)) fs.copyFileSync(path.join(data, f), path.join(src, 'DATA', f));
const wav = (no, t, byte) => {
  const d = path.join(src, 'WAVE', `${String(no).padStart(3, '0')}_${t}`);
  fs.mkdirSync(d, { recursive: true });
  if (byte != null) fs.writeFileSync(path.join(d, `${path.basename(d)}.WAV`), Buffer.alloc(64, byte));
};
wav(33, 1, 0x31); wav(33, 3, 0x33); wav(33, 4, 0x34); wav(33, 5, 0x35); wav(5, 2, 0x52);
for (let t = 1; t <= 4; t++) wav(12, t, 0x10 + t); // 12 has recordings on tracks 1-4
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

ctx.__pick = null;
ctx.window.showDirectoryPicker = async () => ctx.__pick ?? dirHandle(src);
await vm.runInContext('openFolder()', ctx);
ctx.__lib = dirHandle(path.join(tmp, 'Patches'));
await vm.runInContext('(async () => { await ensure(33); S.mems.get(33).cur.doc.fields.get("mem/TRACK1|W").value = 1; S.libDir = __lib; await exportPatches([33]); })()', ctx);
const pdir = path.join(tmp, 'Patches', fs.readdirSync(path.join(tmp, 'Patches'))[0]);
// the exported settings must say "recorded" for the tracks it has (the test set TRACK1|W only in memory): write it into the file
const name33 = vm.runInContext('nameOf(33).trimEnd()', ctx);
// a backup of the folder as it is now (for restoring from a backup, below)
fs.cpSync(src, path.join(tmp, 'Bak'), { recursive: true });
for (const t of [1, 4, 5]) { // 5 in this data has recordings on 1, 4, 5 (and the stand-in 2)
  const d = path.join(tmp, 'Bak', 'WAVE', `005_${t}`);
  fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `005_${t}.WAV`), Buffer.alloc(64, 0x50 + t));
}
ctx.__pick = dirHandle(pdir);
await vm.runInContext('(async () => { S.sel = 5; await ensure(5); await pickPatch([5]); })()', ctx);
console.log(vm.runInContext('S.msg', ctx));
const imp = vm.runInContext('S.imp', ctx);
assert.ok(imp, 'patch picked');
assert.equal(JSON.stringify(imp.into), "[5]");
assert.equal(imp.map.get(5), 0);
const before = vm.runInContext('Math.max(S.mems.get(5).cur.count, S.mems.get(5).other?.count ?? 0)', ctx);
await vm.runInContext('(async () => { S.mems.get(5).cur.doc.fields.get("mem/TRACK2|W").value = 1; await importPatch(); })()', ctx);
console.log(vm.runInContext('S.msg', ctx));
assert.match(vm.runInContext('S.msg', ctx), /^Imported/);
const p5 = vm.runInContext('S.mems.get(5).cur', ctx);
assert.equal(p5.count, before + 1);
assert.ok(p5.text.includes('<mem id="4">'));
assert.equal(vm.runInContext('nameOf(5).trimEnd()', ctx), name33);
const W = path.join(src, 'WAVE');
assert.equal(fs.readFileSync(path.join(W, '005_1', '005_1.WAV'))[0], 0x31);
assert.equal(fs.readFileSync(path.join(W, '005_3', '005_3.WAV'))[0], 0x33);
assert.ok(!fs.existsSync(path.join(W, '005_2', '005_2.WAV')), 'old track 2 removed');
// the rest of the settings are the exported ones (apart from count and number)
const exported = fs.readFileSync(path.join(pdir, 'MEMORY.RC0'), 'latin1');
const strip = x => x.replace(/<(mem|ifx|tfx) id="\d+">/g, '').replace(/<count>[0-9A-Fa-f]+<\/count>\s*$/, '');
assert.equal(strip(p5.text), strip(exported));
assert.equal(fs.readFileSync(path.join(W, '005_5', '005_5.WAV'))[0], 0x35);

// several patches into several selected memories, in order (a folder holding exported patches)
await vm.runInContext('exportPatches([12])', ctx);
ctx.__pick = dirHandle(path.join(tmp, 'Patches'));
await vm.runInContext('pickPatch([20, 21, 22])', ctx);
const multi = vm.runInContext('S.imp', ctx);
assert.equal(multi.src.length, 2);
assert.equal(JSON.stringify([...multi.map]), "[[20,0],[21,1],[22,-1]]");
const n12 = vm.runInContext('nameOf(12).trimEnd()', ctx), n22 = vm.runInContext('nameOf(22).trimEnd()', ctx);
await vm.runInContext('importPatch()', ctx);
console.log(vm.runInContext('S.msg', ctx));
assert.match(vm.runInContext('S.msg', ctx), /Imported 2 patches/);
// folders sort by name: "12 …" before "33 …"
assert.equal(vm.runInContext('nameOf(20).trimEnd()', ctx), n12);
assert.equal(vm.runInContext('nameOf(21).trimEnd()', ctx), name33);
assert.equal(vm.runInContext('nameOf(22).trimEnd()', ctx), n22, '22 unchanged');
assert.equal(fs.readFileSync(path.join(W, '021_4', '021_4.WAV'))[0], 0x34);

// from a backup: by number; one memory can also take another number's memory
ctx.__pick = dirHandle(path.join(tmp, 'Bak'));
await vm.runInContext('pickPatch([5, 33])', ctx);
const bak = vm.runInContext('S.imp', ctx);
assert.equal(bak.src[bak.map.get(5)].no, 5);
assert.equal(bak.src[bak.map.get(33)].no, 33);
await vm.runInContext('S.imp.map.set(33, -1); importPatch()', ctx);
console.log(vm.runInContext('S.msg', ctx));
assert.notEqual(vm.runInContext('nameOf(5).trimEnd()', ctx), name33, '5 restored');
assert.equal(fs.readFileSync(path.join(W, '005_2', '005_2.WAV'))[0], 0x52, 'track 2 back');
assert.equal(fs.readFileSync(path.join(W, '005_1', '005_1.WAV'))[0], 0x51, 'track 1 from the backup');
assert.ok(!fs.existsSync(path.join(W, '005_3', '005_3.WAV')), 'track 3 (imported earlier) removed');
// DATA only from a backup: a memory with recordings is refused, nothing written
const c40 = vm.runInContext('S.mems.get(40).cur.count', ctx);
ctx.__pick = dirHandle(path.join(tmp, 'Bak', 'DATA'));
await vm.runInContext('pickPatch([40])', ctx);
await vm.runInContext('S.imp.map.set(40, S.imp.src.findIndex(s => s.no === 33)); importPatch()', ctx);
assert.match(vm.runInContext('S.msg', ctx), /has recordings.*Nothing was changed/);
assert.equal(vm.runInContext('S.mems.get(40).cur.count', ctx), c40, '40 not written');

// copy a memory to another (Ctrl+drag or "Copy to…")
vm.runInContext('S.imp = null; copyTo(21, 50)', ctx);
await vm.runInContext('importPatch()', ctx);
console.log(vm.runInContext('S.msg', ctx));
assert.match(vm.runInContext('S.msg', ctx), /^Copied/);
assert.equal(vm.runInContext('nameOf(50).trimEnd()', ctx), name33);
assert.equal(fs.readFileSync(path.join(W, '050_3', '050_3.WAV'))[0], 0x33);
assert.equal(fs.readFileSync(path.join(W, '021_3', '021_3.WAV'))[0], 0x33, 'source kept');

// a patch whose settings say "recorded" but without the file is refused
fs.rmSync(path.join(pdir, 'TRACK4.WAV'));
ctx.__pick = dirHandle(pdir);
await vm.runInContext('pickPatch([6])', ctx);
await vm.runInContext('importPatch()', ctx);
assert.match(vm.runInContext('S.msg', ctx), /no recording for track 4.*Nothing was changed/);
// a folder with nothing to import is refused
fs.mkdirSync(path.join(tmp, 'Empty'));
ctx.__pick = dirHandle(path.join(tmp, 'Empty'));
vm.runInContext('S.imp = null', ctx);
await vm.runInContext('pickPatch([6])', ctx);
assert.equal(vm.runInContext('S.imp', ctx), null);
assert.match(vm.runInContext('S.msg', ctx), /nothing to import/);
fs.rmSync(tmp, { recursive: true });
// all three numbers in each written file agree (mem, ifx, tfx)
const allIds = vm.runInContext('[...S.mems.values()].filter(p => p.cur.text).map(p => p.cur.text)', ctx).map(t => [...t.matchAll(/<(?:mem|ifx|tfx) id="([0-9]+)">/g)].map(m => m[1]));
for (const ids of allIds) assert.ok(ids.length === 3 && ids[0] === ids[1] && ids[1] === ids[2], 'ids ' + ids.join(','));
console.log('ok');
