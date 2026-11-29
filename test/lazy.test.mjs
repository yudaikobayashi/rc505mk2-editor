// node test/lazy.test.mjs <DATA folder>: lazy open (head+tail), then full read of one memory.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const dir = process.argv[2];
// any-DOM stub: every property and call works and returns another stub
const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.iterator ? undefined : k === 'scrollTop' ? 0 : stub()), apply: () => stub(), set: () => true });
const handle = {
  name: 'DATA',
  async getFileHandle(n) {
    const p = path.join(dir, n);
    if (!fs.existsSync(p)) throw Object.assign(new Error('nf'), { name: 'NotFoundError' });
    return { getFile: async () => new File([fs.readFileSync(p)], n) };
  },
};
const ctx = vm.createContext({ document: stub(), window: { showDirectoryPicker: async () => handle, addEventListener() {} }, location: { search: '' }, URLSearchParams, File, console, setTimeout });
for (const f of ['fxdefs', 'guide', 'rc0', 'enc', 'sysdefs', 'app']) vm.runInContext(fs.readFileSync(`src/${f}.js`, 'utf8'), ctx, { filename: f });
const t0 = performance.now();
await vm.runInContext('openFolder()', ctx);
const ms = performance.now() - t0;
const r = vm.runInContext(`({ n: S.mems.size, sel: S.sel, loaded: [...S.mems.values()].filter(p => p.cur.doc).length,
  name33: nameOf(33), cur33: S.mems.get(33).cur.name, count33: S.mems.get(33).cur.count, other33: S.mems.get(33).other.name })`, ctx);
console.log(r, `${ms.toFixed(0)} ms`);
assert.equal(r.n, 99);
assert.equal(r.loaded, 1);
assert.equal(r.name33.trimEnd(), 'StarsDontAsk');
assert.equal(r.cur33, 'MEMORY033B.RC0');
await vm.runInContext('select(33)', ctx);
const r2 = vm.runInContext(`({ loaded: !!S.mems.get(33).cur.doc, name: nameOf(33), plan: (put('mem/TRACK1|C', 40), plan().map(x => [x.target, x.count])) })`, ctx);
console.log(r2);
assert.equal(JSON.stringify(r2.plan), JSON.stringify([['MEMORY033A.RC0', 7]]));

// the known file format passes the format check (so editing is on)
assert.equal(vm.runInContext(`S.mems.get(33).cur.bad`, ctx), '');

// system settings: the newer of SYSTEM1/2 is current, the save goes to the other with count + 1
await vm.runInContext(`(S.edits.clear(), select('sys'))`, ctx);
const r3 = vm.runInContext(`({ cur: S.sys.cur.name, bad: S.sys.cur.bad, eqLevel: val('sys/EQ_MIC1|J'),
  plan: (put('sys/MIXER|V', 99), plan().map(x => [x.target, x.count])) })`, ctx);
console.log(r3);
assert.equal(r3.bad, '');
assert.equal(r3.eqLevel, 20); // 0 dB, the guide's default
assert.equal(r3.plan.length, 1);
assert.notEqual(r3.plan[0][0], r3.cur);

// a file with an unexpected field set is read-only
const r4 = vm.runInContext(`(() => { const d = parse(S.mems.get(33).cur.text.replace('<NAME>', '<NAME><X>1</X>'));
  return checkFormat(S.mems.get(33).cur.text, d, 'mem'); })()`, ctx);
assert.match(r4, /Unknown file format/);
console.log('ok');
