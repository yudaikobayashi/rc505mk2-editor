"""Print every MIDI message from the RC-505mkII except clock, for N seconds."""
import sys
import time
import mido

SECS = float(sys.argv[1]) if len(sys.argv) > 1 else 90
IN = next(n for n in mido.get_input_names() if "RC-505" in n)
t0 = time.time()
count = 0
with mido.open_input(IN) as inp:
    while time.time() - t0 < SECS:
        for m in inp.iter_pending():
            if m.type in ("clock", "active_sensing"):
                continue
            count += 1
            s = " ".join(f"{b:02X}" for b in m.bytes())
            print(f"{time.time() - t0:6.2f}s  {m.type:14s} {s}", flush=True)
        time.sleep(0.005)
print("messages:", count)
