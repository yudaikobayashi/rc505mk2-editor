"""Compare MEMORYnnnA/B.RC0 pairs: count, name, size, whether bodies are identical."""
import re, sys, os
d = sys.argv[1]
def info(p):
    if not os.path.exists(p): return None
    b = open(p, 'rb').read()
    m = re.search(rb'<count>([0-9A-Fa-f]+)</count>\s*$', b)
    nm = re.search(rb'<NAME>(.*?)</NAME>', b, re.S)
    name = bytes(int(x) for x in re.findall(rb'>(\d+)<', nm.group(1))).decode('latin1') if nm else '?'
    mid = re.search(rb'<mem id="(\d+)">', b)
    body = b[:m.start()] if m else b
    return dict(count=int(m.group(1), 16) if m else None, name=name, size=len(b), body=body,
                mid=mid.group(1).decode() if mid else '?', tail=b[-40:])
for i in range(1, 100):
    a = info(f"{d}/MEMORY{i:03d}A.RC0"); b = info(f"{d}/MEMORY{i:03d}B.RC0")
    if not a or not b:
        print(i, 'missing', bool(a), bool(b)); continue
    same = a['body'] == b['body']
    newer = 'A' if a['count'] > b['count'] else 'B' if b['count'] > a['count'] else '='
    print(f"{i:02d} id{a['mid']}/{b['mid']} A={a['count']:3d} B={b['count']:3d} newer={newer} same={same} "
          f"A:{a['name']!r} B:{b['name']!r}")
for s in ("SYSTEM1.RC0", "SYSTEM2.RC0", "RHYTHM.RC0"):
    p = f"{d}/{s}"
    if os.path.exists(p):
        x = info(p); print(s, x['size'], x['tail'][-30:])
