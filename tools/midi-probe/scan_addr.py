"""Scan RQ1 addresses [a b 00 (00)] with model 00 00 72. Read-only."""
import time, mido
IN = next(n for n in mido.get_input_names() if "RC-505" in n)
OUT = next(n for n in mido.get_output_names() if "RC-505" in n)
def msg(body):
    return [0x41, 0x10, 0, 0, 0x72, 0x11] + body + [(128 - sum(body) % 128) % 128]
hits = 0
t0 = time.time()
with mido.open_input(IN) as inp, mido.open_output(OUT) as out:
    for alen in (3, 4):
        for a in range(128):
            for b in range(128):
                body = [a, b] + [0] * (alen - 2) + [0] * (alen - 1) + [1]
                out.send(mido.Message("sysex", data=msg(body)))
                t = time.time()
                while time.time() - t < 0.025:
                    for m in inp.iter_pending():
                        if m.type == "sysex":
                            hits += 1
                            print(alen, f"{a:02X} {b:02X}", "->", " ".join(f"{x:02X}" for x in m.bytes()), flush=True)
                    time.sleep(0.003)
            if a % 16 == 15:
                print(f"alen {alen} a={a:02X} done {time.time()-t0:.0f}s hits {hits}", flush=True)
print("finished hits", hits)
