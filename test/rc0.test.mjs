// node test/rc0.test.mjs <DATA folder>
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';
// src/rc0.js is a classic script (no exports); run it and take its functions.
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(new URL('../src/rc0.js', import.meta.url), 'utf8')
  + ';this.api = { parse, write, bytesToText, textToBytes, pickCurrent };', ctx);
const { parse, write, bytesToText, textToBytes, pickCurrent } = ctx.api;


const dir = process.argv[2];
const load = n => {
  const p = path.join(dir, n);
  if (!fs.existsSync(p)) return null;
  const bytes = new Uint8Array(fs.readFileSync(p));
  const text = bytesToText(bytes);
  return { name: n, bytes, text, doc: parse(text) };
};

let files = 0, fields = 0;
for (let no = 1; no <= 99; no++) {
  const base = `MEMORY${String(no).padStart(3, '0')}`;
  const a = load(base + 'A.RC0'), b = load(base + 'B.RC0');
  for (const f of [a, b]) {
    // no edits, same count -> same bytes
    const out = textToBytes(write(f.text, f.doc, new Map(), f.doc.count));
    assert.deepEqual(Buffer.from(out), Buffer.from(f.bytes), `${f.name} round trip`);
    files++; fields += f.doc.fields.size;
  }
  const { cur, other } = pickCurrent(a, b);
  assert.ok(cur.doc.count > other.doc.count, `${base} current`);
  assert.equal(Math.abs(a.doc.count - b.doc.count), 1, `${base} counts differ by 1`);
  assert.equal(a.doc.count % 2, 1, `${base}A odd`);
}

// one edit: only the value and the count change
const a = load('MEMORY033A.RC0'), b = load('MEMORY033B.RC0');
const { cur } = pickCurrent(a, b);
const key = 'ifx/AA_REVERB|A';
const before = cur.doc.fields.get(key).value;
const out = write(cur.text, cur.doc, new Map([[key, before + 7]]), 7);
const doc2 = parse(out);
assert.equal(doc2.fields.get(key).value, before + 7);
assert.equal(doc2.count, 7);
let diffs = 0;
for (const [k, f] of cur.doc.fields) if (doc2.fields.get(k).value !== f.value) diffs++;
assert.equal(diffs, 1);
assert.equal(out.length - cur.text.length, String(before + 7).length - String(before).length);

// tags that are not words (<#>, <0>) are read
assert.ok([...cur.doc.fields.keys()].some(k => k.endsWith('|#')), 'has <#> fields');

console.log(`ok: ${files} files, ${fields} fields, round trip and edit`);
