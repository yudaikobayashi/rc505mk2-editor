// node test/backup.test.mjs: the backup copies the ROLAND folder (DATA and WAVE) into a new dated folder.
// Folder handles are stand-ins over a temporary folder on disk.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rc505-backup-'));
const src = path.join(tmp, 'ROLAND'), out = path.join(tmp, 'Backups');
fs.mkdirSync(path.join(src, 'DATA'), { recursive: true });
fs.mkdirSync(path.join(src, 'WAVE', '001_1'), { recursive: true });
fs.mkdirSync(out);
fs.writeFileSync(path.join(src, 'DATA', 'MEMORY001A.RC0'), 'a');
fs.writeFileSync(path.join(src, 'DATA', 'SYSTEM1.RC0'), 'sys');
fs.writeFileSync(path.join(src, 'WAVE', '001_1', '001_1.WAV'), Buffer.alloc(1000, 7));

const dirHandle = p => ({
  kind: 'directory', name: path.basename(p),
  async queryPermission() { return 'granted'; },
  async *entries() {
    for (const n of fs.readdirSync(p)) {
      const q = path.join(p, n);
      yield [n, fs.statSync(q).isDirectory() ? dirHandle(q) : fileHandle(q)];
    }
  },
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
});
const fileHandle = q => ({
  kind: 'file', name: path.basename(q),
  async getFile() { return new File([fs.readFileSync(q)], path.basename(q)); },
  async createWritable() {
    const parts = [];
    return { async write(b) { parts.push(Buffer.from(await b.arrayBuffer())); }, async close() { fs.writeFileSync(q, Buffer.concat(parts)); } };
  },
});

const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.iterator ? undefined : stub()), apply: () => stub(), set: () => true });
const ctx = vm.createContext({ document: stub(), window: { addEventListener() {} }, location: { search: '' }, URLSearchParams, File, console, setTimeout, indexedDB: undefined });
for (const f of ['fxdefs', 'guide', 'rc0', 'enc', 'sysdefs', 'app']) vm.runInContext(fs.readFileSync(`src/${f}.js`, 'utf8'), ctx, { filename: f });

ctx.__root = dirHandle(src); ctx.__data = dirHandle(path.join(src, 'DATA')); ctx.__out = dirHandle(out);
await vm.runInContext(`(S.root = __root, S.dir = __data, S.backupDir = __out, backup())`, ctx);
const made = fs.readdirSync(out);
console.log(vm.runInContext('S.msg', ctx), made);
assert.equal(made.length, 1);
assert.match(made[0], /^RC-505mkII \d{4}-\d\d-\d\d \d{6}$/);
const b = path.join(out, made[0]);
assert.equal(fs.readFileSync(path.join(b, 'DATA', 'MEMORY001A.RC0'), 'utf8'), 'a');
assert.equal(fs.readFileSync(path.join(b, 'DATA', 'SYSTEM1.RC0'), 'utf8'), 'sys');
assert.deepEqual(fs.readFileSync(path.join(b, 'WAVE', '001_1', '001_1.WAV')), Buffer.alloc(1000, 7));
fs.rmSync(tmp, { recursive: true });
console.log('ok');
