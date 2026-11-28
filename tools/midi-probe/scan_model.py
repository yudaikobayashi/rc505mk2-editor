"""Search the RQ1 (read request) model ID the RC-505mkII answers to. Read-only."""
import time
import mido

IN = next(n for n in mido.get_input_names() if "RC-505" in n)
OUT = next(n for n in mido.get_output_names() if "RC-505" in n)
DEV = 0x10
ADDRS = [[0, 0, 0, 0], [0x10, 0, 0, 0], [0x20, 0, 0, 0], [0x7F, 0, 0, 0], [0, 1, 0, 0], [1, 0, 0, 0]]
SIZE = [0, 0, 0, 0x10]


def rq1(model, addr, size):
    body = addr + size
    cs = (128 - sum(body) % 128) % 128
    return [0x41, DEV] + model + [0x11] + body + [cs]


with mido.open_input(IN) as inp, mido.open_output(OUT) as out:
    for mlen in (4, 3):
        for x in range(128):
            model = [0] * (mlen - 1) + [x]
            for a in ADDRS:
                out.send(mido.Message("sysex", data=rq1(model, a, SIZE)))
                t = time.time()
                while time.time() - t < 0.08:
                    for m in inp.iter_pending():
                        if m.type == "sysex":
                            print("model", model, "addr", a, "->",
                                  " ".join(f"{b:02X}" for b in m.bytes()), flush=True)
                    time.sleep(0.005)
print("done")
