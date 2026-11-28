"""RQ1 read with model 00 00 72 and 3-byte address/size. Read-only.
usage: rq1.py AAAAAA SSSSSS   (hex, 7-bit bytes)
"""
import sys
import time
import mido

MODEL = [0x00, 0x00, 0x72]
DEV = 0x10
IN = next(n for n in mido.get_input_names() if "RC-505" in n)
OUT = next(n for n in mido.get_output_names() if "RC-505" in n)


def b3(h):
    return [int(h[i:i + 2], 16) for i in (0, 2, 4)]


def rq1(addr, size):
    body = addr + size
    return [0x41, DEV] + MODEL + [0x11] + body + [(128 - sum(body) % 128) % 128]


addr = b3(sys.argv[1] if len(sys.argv) > 1 else "000000")
size = b3(sys.argv[2] if len(sys.argv) > 2 else "000010")
with mido.open_input(IN) as inp, mido.open_output(OUT) as out:
    out.send(mido.Message("sysex", data=rq1(addr, size)))
    t = time.time()
    while time.time() - t < 1.0:
        for m in inp.iter_pending():
            if m.type == "sysex":
                print(" ".join(f"{b:02X}" for b in m.bytes()), flush=True)
        time.sleep(0.005)
