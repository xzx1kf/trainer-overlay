"""Spike #2: summarise an Electron probe run - FE-C page 25 power/cadence and page 71 command status over time."""

import json
import sys
from collections import defaultdict

FEC2 = "6e40fec2-b5a3-f393-e0a9-e50e24dcca9e"

run = json.load(open(sys.argv[1]))
writes = (run.get("erg") or {}).get("writes", [])
print("writes:")
for w in writes:
    print(f"  t={w['t']:6.2f}  {w['label']:32s} {w['hex']}")

buckets = defaultdict(list)  # 2-second buckets of (power, cadence)
status = []
for n in run["notifications"]:
    if n["uuid"] != FEC2:
        continue
    b = bytes.fromhex(n["hex"].replace(" ", ""))
    if len(b) < 13 or b[0] != 0xA4:
        continue
    page = b[4:12]
    if page[0] == 0x19:  # Specific Trainer Data
        cadence = page[2]
        power = page[5] | ((page[6] & 0x0F) << 8)
        buckets[int(n["t"] // 2) * 2].append((power, cadence))
    elif page[0] == 0x47:  # Command Status
        status.append((n["t"], page[1], page[2], page[3], page[4:8].hex(" ")))

print("\n  t(s)  avg W  avg rpm  (FE-C page 25)")
for t in sorted(buckets):
    p = [x[0] for x in buckets[t]]
    c = [x[1] for x in buckets[t]]
    print(f"  {t:4d}  {sum(p) / len(p):5.0f}  {sum(c) / len(c):7.0f}")

print("\ncommand status (page 71): t, last cmd, seq, status(0=pass,1=fail,2=unsupported,3=rejected,255=none), data")
seen = None
for s in status:
    key = s[1:]
    if key != seen:
        print(f"  t={s[0]:6.2f}  cmd=0x{s[1]:02x}  seq={s[2]}  status={s[3]}  data={s[4]}")
        seen = key
