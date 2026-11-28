"""Match FX_PARAMS (src/fxdefs.js) to value text in local/guide_fx.json. Prints JSON {FX: {PARAM: text}}."""
import re, json, sys
fx = json.loads(re.search(r'FX_PARAMS = (\{.*\});', open('src/fxdefs.js', encoding='utf8').read(), re.S).group(1))
guide = json.load(open('local/guide_fx.json', encoding='utf8'))
alias = {'LO-FI': 'LOFI', 'RING.MOD': 'RING_MODULATOR', 'HRM MANUAL': 'HARMONIST_MANUAL', 'HRM AUTO (M)': 'HARMONIST_AUTO',
         'OSC VOC (M)': 'OSC_VOCODER', 'TAPE ECHO1': 'TAPE_ECHO_V505V2', 'TAPE ECHO2': 'TAPE_ECHO',
         'ROLL1': 'ROLL_V505V2', 'ROLL2': 'ROLL'}
norm = lambda s: re.sub(r'[^A-Z0-9]', '', s.upper())
out, miss = {}, []
for gname, rows in guide.items():
    name = alias.get(gname, gname.replace(' ', '_'))
    if name not in fx:
        miss.append(('nofx', gname)); continue
    out[name] = {}
    for p in fx[name]:
        n = norm(p['name'])
        for i, r in enumerate(rows):
            # row starts with the parameter name (guide may split letters, e.g. "AT TACK")
            words = r.split(' ')
            for k in range(1, min(5, len(words)) + 1):
                if norm(' '.join(words[:k])) == n:
                    rest = ' '.join(words[k:]).strip()
                    j = i + 1
                    while (not rest or re.fullmatch(r'\d', rest)) and j < len(rows):
                        rest = rows[j].strip(); j += 1
                    out[name][p['name']] = rest
                    break
            if p['name'] in out[name]: break
        else:
            miss.append((name, p['name']))
json.dump({'map': out, 'miss': miss}, sys.stdout, indent=1)
