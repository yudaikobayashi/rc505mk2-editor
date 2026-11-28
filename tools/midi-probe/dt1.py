"""Send one DT1 (model 00 00 72, dev 10) and print anything the device sends back for 1.5 s.
usage: dt1.py AAAAAA DD [DD ...]   (hex)"""
import sys, time, mido
IN = next(n for n in mido.get_input_names() if "RC-505" in n)
OUT = next(n for n in mido.get_output_names() if "RC-505" in n)
addr = [int(sys.argv[1][i:i+2], 16) for i in range(0, len(sys.argv[1]), 2)]
data = [int(x, 16) for x in sys.argv[2:]]
body = addr + data
m = [0x41, 0x10, 0, 0, 0x72, 0x12] + body + [(128 - sum(body) % 128) % 128]
print("send F0", " ".join(f"{b:02X}" for b in m), "F7")
with mido.open_input(IN) as inp, mido.open_output(OUT) as out:
    out.send(mido.Message("sysex", data=m))
    t = time.time()
    while time.time() - t < 1.5:
        for r in inp.iter_pending():
            if r.type not in ("clock", "active_sensing"):
                print("recv", r.type, " ".join(f"{b:02X}" for b in r.bytes()))
        time.sleep(0.005)
