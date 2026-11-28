"""Try RQ1 framings with model 00 00 72 (read-only)."""
import time, mido
IN = next(n for n in mido.get_input_names() if "RC-505" in n)
OUT = next(n for n in mido.get_output_names() if "RC-505" in n)
def msg(model, body):
    return [0x41, 0x10] + model + [0x11] + body + [(128 - sum(body) % 128) % 128]
tries = []
for model in ([0,0,0x72], [0,0,0,0x72], [0,0x72]):
    for alen in (2, 3, 4):
        for slen in (2, 3, 4):
            for first in (0x00, 0x10, 0x20, 0x7F, 0x01):
                tries.append((model, [first] + [0]*(alen-1) + [0]*(slen-1) + [0x01]))
with mido.open_input(IN) as inp, mido.open_output(OUT) as out:
    for model, body in tries:
        out.send(mido.Message("sysex", data=msg(model, body)))
        t = time.time()
        while time.time() - t < 0.15:
            for m in inp.iter_pending():
                if m.type == "sysex":
                    print(model, body, "->", " ".join(f"{b:02X}" for b in m.bytes()), flush=True)
            time.sleep(0.005)
print("tried", len(tries))
