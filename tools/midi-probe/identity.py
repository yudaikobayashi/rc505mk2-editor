"""Send a Universal Identity Request to the RC-505mkII and print replies (read-only)."""
import time
import mido

IN, OUT = None, None
for n in mido.get_input_names():
    if "RC-505" in n:
        IN = n
for n in mido.get_output_names():
    if "RC-505" in n:
        OUT = n
print("in:", IN, "out:", OUT)

with mido.open_input(IN) as inp, mido.open_output(OUT) as out:
    for dev in (0x7F, 0x10):
        out.send(mido.Message("sysex", data=[0x7E, dev, 0x06, 0x01]))
        t = time.time()
        while time.time() - t < 1.5:
            for m in inp.iter_pending():
                if m.type == "sysex":
                    print("dev", hex(dev), "->", " ".join(f"{b:02X}" for b in m.bytes()))
                else:
                    print("other:", m)
            time.sleep(0.01)
