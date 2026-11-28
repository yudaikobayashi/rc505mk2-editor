"""Pull each FX parameter's value text from the Parameter Guide text (pypdf output).
usage: python -I tools/guide_ranges.py local/parameter-guide-eng04.txt > local/guide_fx.json"""
import re, sys, json
lines = open(sys.argv[1], encoding='utf8').read().splitlines()
s = next(i for i, l in enumerate(lines) if l.startswith('Types available for both Input FX and Track FX'))
e = next(i for i, l in enumerate(lines) if i > s and 'Rhythm Pattern List' in l and not l.startswith(' '))
body = lines[s:e]
# section starts: a line that is an FX name followed (within 4 lines) by the table header
sections = {}
for i, l in enumerate(body):
    if re.fullmatch(r'[A-Z0-9 .\-/&()]+ ?', l) and any('Parameter Value' in x for x in body[i+1:i+5]):
        sections[l.strip()] = i
names = sorted(sections.items(), key=lambda x: x[1])
out = {}
for k, (fx, i) in enumerate(names):
    end = names[k + 1][1] if k + 1 < len(names) else len(body)
    rows = body[i:end]
    h = next((j for j, x in enumerate(rows) if "Parameter Value" in x), None)
    if h is None: continue
    out[fx] = rows[h + 1:]
json.dump(out, sys.stdout, indent=1)
