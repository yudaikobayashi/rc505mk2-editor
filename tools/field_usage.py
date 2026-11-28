"""Which fields differ from the factory default across used memories (current copies)."""
import re, sys, os, collections
d = sys.argv[1]
def load(p):
    t = open(p, 'rb').read().decode('latin1')
    cnt = int(re.search(r'<count>([0-9A-F]+)</count>\s*$', t).group(1), 16)
    vals = {}
    stack = []
    for m in re.finditer(r'<([^/?>\s][^>\s]*)(?:\s[^>]*)?>([^<]*)</\1>|<([^/?>\s][^>\s]*)(?:\s[^>]*)?>|</([^>\s]+)>', t):
        if m.group(1) is not None:
            if len(stack) >= 3: vals['/'.join(stack[1:]) + '|' + m.group(1)] = m.group(2)
        elif m.group(3) is not None: stack.append(m.group(3))
        elif m.group(4) is not None and stack: stack.pop()
    return cnt, vals
def current(i):
    a = load(f"{d}/MEMORY{i:03d}A.RC0"); b = load(f"{d}/MEMORY{i:03d}B.RC0")
    return (a if a[0] > b[0] else b)[1]
default = current(45)
used = [i for i in list(range(1, 45)) + [97, 98, 99]]
diff = collections.Counter(); vals = collections.defaultdict(set)
for i in used:
    v = current(i)
    for k, x in v.items():
        if default.get(k) != x:
            diff[k] += 1; vals[k].add(x)
rec = re.compile(r'^mem/TRACK\d\|[JRSUVWXY]$|^mem/NAME\|')
bysec = collections.defaultdict(list)
for k, n in diff.items():
    if rec.match(k): continue
    sec, tag = k.split('|')
    bysec[sec].append((tag, n, sorted(vals[k], key=lambda s: (len(s), s))[:6]))
print('used memories', len(used), 'total fields', len(default), 'changed fields', sum(len(v) for v in bysec.values()))
for sec in sorted(bysec, key=lambda s: -max(n for _, n, _ in bysec[s])):
    items = sorted(bysec[sec], key=lambda x: -x[1])
    print(f"{sec}: " + ', '.join(f"{t}({n})" for t, n, _ in items[:14]) + (' ...' if len(items) > 14 else ''))
