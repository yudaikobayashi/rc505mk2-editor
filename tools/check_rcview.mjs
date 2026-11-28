// Check boss-rc-505mk2-view's library against our backup copy.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const lib = p => import(pathToFileURL(path.join('C:/Users/yudai/source/repos/boss-rc-505mk2-view/lib', p)).href);
const { text_from_bytes, text_to_bytes } = await lib('bytes.js');
const { rc0_file_load, pairs_build, pair_export } = await lib('rc0_file.js');
const { rc0_edits_apply, rc0_count_set } = await lib('rc0_write.js');
const dir = process.argv[2];
const files = [];
let rt_bad = 0;
for (const name of fs.readdirSync(dir).filter(n => /\.RC0$/i.test(n) && !/RHYTHM/i.test(n))) {
  const bytes = new Uint8Array(fs.readFileSync(path.join(dir, name)));
  const text = text_from_bytes(bytes);
  const f = rc0_file_load(name, text);
  const back = text_to_bytes(rc0_count_set(rc0_edits_apply(text, []), f.doc, f.doc.count));
  if (Buffer.compare(Buffer.from(back), Buffer.from(bytes)) !== 0) rt_bad++;
  files.push(f);
}
console.log('1. parsed', files.length, 'files; round-trip mismatches:', rt_bad);
const pairs = pairs_build(files);
let sel_bad = 0;
for (const p of pairs) if (p.next && p.current.doc.count < p.next.doc.count) sel_bad++;
console.log('2. pairs', pairs.length, '; current copy not the higher count:', sel_bad);
const val = (p, sec, tag) => p.current.doc.sections.find(s => s.path === 'mem/' + sec)?.fields.find(f => f.tag === tag)?.value;
const name = p => String.fromCharCode(...'ABCDEFGHIJKL'.split('').map(t => +val(p, 'NAME', t)));
console.log('3. TRACK W (PHRASE RECORDED) per memory (tracks 1-5):');
for (const n of [32, 33, 34, 38, 39, 40]) {
  const p = pairs.find(q => q.id === 'MEMORY' + String(n).padStart(3, '0'));
  const w = [1, 2, 3, 4, 5].map(t => val(p, 'TRACK' + t, 'W')).join('');
  const x = [1, 2, 3, 4, 5].map(t => val(p, 'TRACK' + t, 'X')).join(',');
  console.log(`   ${n} ${p.current.name} "${name(p)}" W=${w} X=${x}`);
}
const p = pairs.find(q => q.id === 'MEMORY033');
const before = val(p, 'TRACK1', 'C');
const out = pair_export(p, new Map([['mem/TRACK1|C', '40']]));
const a = p.current.text, b = out.text;
let diffs = [];
for (let i = 0, j = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) { diffs.push(i); if (diffs.length > 3) break; }
const lineOf = (t, i) => t.slice(t.lastIndexOf('\n', i) + 1, t.indexOf('\n', i));
console.log(`4. export memory 33 TRACK1 C ${before}->40: file ${out.name}, count ${out.count} (current ${p.current.name} ${p.current.doc.count}, other ${p.next.doc.count})`);
console.log('   length', a.length, '->', b.length, '; first differing lines:', [...new Set(diffs.map(i => lineOf(b, i)))]);
