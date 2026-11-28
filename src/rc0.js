// RC0 files (RC-505mkII memory / system settings).
//
// The files look like XML, but tag names such as <0> or <#> and the
// <count> after the root element are not valid XML, so they are read with
// a small tokenizer. Every value keeps its byte position, so an edit
// replaces only the digits of that value and the rest of the file stays
// byte-for-byte the same.

const TAG = /<(\/?)([^<>\s\/?!]+)[^<>]*>/g;

// text: the file as a latin1 string (one char per byte).
export function parse(text) {
  const fields = new Map(); // "path|tag" -> { start, end, value }
  const stack = [];
  let count = null;
  TAG.lastIndex = 0;
  let m;
  while ((m = TAG.exec(text))) {
    const [whole, closing, name] = m;
    if (closing) {
      stack.pop();
      continue;
    }
    // A leaf is <name>value</name> with no tag inside.
    const vstart = m.index + whole.length;
    const lt = text.indexOf('<', vstart);
    const close = `</${name}>`;
    if (lt >= 0 && text.startsWith(close, lt) && !text.slice(vstart, lt).includes('\n')) {
      const value = text.slice(vstart, lt);
      if (name === 'count' && stack.length === 0) {
        count = { start: vstart, end: lt, value: parseInt(value, 16) };
      } else {
        const path = stack.slice(1).join('/');
        fields.set(`${path}|${name}`, { start: vstart, end: lt, value: Number(value) });
      }
      TAG.lastIndex = lt + close.length;
      continue;
    }
    stack.push(name);
  }
  if (!count) throw new Error('no <count>');
  return { fields, count: count.value, countPos: count };
}

// Returns new text with the edits ("path|tag" -> number) and the count applied.
export function write(text, doc, edits, newCount) {
  const list = [];
  for (const [key, value] of edits) {
    const f = doc.fields.get(key);
    if (!f) throw new Error(`no field ${key}`);
    if (!Number.isInteger(value)) throw new Error(`${key}: ${value} is not an integer`);
    list.push({ start: f.start, end: f.end, text: String(value) });
  }
  if (!(newCount >= 0 && newCount <= 0xffff)) throw new Error(`count ${newCount} out of range`);
  list.push({ start: doc.countPos.start, end: doc.countPos.end, text: newCount.toString(16).toUpperCase().padStart(4, '0') });
  list.sort((a, b) => b.start - a.start);
  let out = text;
  for (const e of list) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

export const bytesToText = bytes => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return s;
};

export const textToBytes = text => {
  const b = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) b[i] = text.charCodeAt(i);
  return b;
};

// The unit keeps two copies (A/B) of each memory. The one with the higher
// count is current; the next save goes over the other one with count + 1.
export function pickCurrent(a, b) {
  if (!a || !b) return { cur: a || b, other: null };
  return b.doc.count > a.doc.count ? { cur: b, other: a } : { cur: a, other: b };
}
