"""Spike #2: turn raw captures in spikes/ble/out/ into small, documented fixtures in tests/fixtures/ble/."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DEST = ROOT / "tests" / "fixtures" / "ble"
FEC2 = "6e40fec2-b5a3-f393-e0a9-e50e24dcca9e"
CPS_MEAS = "00002a63-0000-1000-8000-00805f9b34fb"
CPS_VECTOR = "00002a64-0000-1000-8000-00805f9b34fb"
CSC_MEAS = "00002a5b-0000-1000-8000-00805f9b34fb"

DEVICE = {"model": "Tacx Neo 2 (T2850)", "firmware": "2.7.0", "hardware": "1"}

discover_path, erg_path = map(Path, sys.argv[1:3])
discover = json.loads(discover_path.read_text())["device"]
erg = json.loads(erg_path.read_text())


def first(notifs, uuid, n):
    return [{"t": x["t"], "hex": x["hex"]} for x in notifs if x["uuid"] == uuid][:n]


DEST.mkdir(parents=True, exist_ok=True)

steady = {
    "description": "Read-only capture while riding steadily (~146 W, ~90 rpm), no control commands sent.",
    "device": DEVICE,
    "capturedWith": "bleak 3.1.0 on Windows 11 (spikes/ble/python/discover.py)",
    "characteristics": {
        "fec2": FEC2,
        "cyclingPowerMeasurement": CPS_MEAS,
        "cyclingPowerVector": CPS_VECTOR,
        "cscMeasurement": CSC_MEAS,
    },
    "notifications": {
        "fec2": first(discover["notifications"], FEC2, 40),
        "cyclingPowerMeasurement": first(discover["notifications"], CPS_MEAS, 20),
        "cyclingPowerVector": first(discover["notifications"], CPS_VECTOR, 20),
        "cscMeasurement": first(discover["notifications"], CSC_MEAS, 10),
    },
}
(DEST / "neo2-fw2.7.0-steady.json").write_text(json.dumps(steady, indent=2) + "\n")

erg_fixture = {
    "description": (
        "ERG test over FE-C: page 49 target power 100 W written at ~t=11.8 s and refreshed every ~5.6 s, "
        "then page 48 basic resistance 0% at ~t=34.9 s. Power settles at 97-102 W by ~t=20 s at ~96 rpm. "
        "Page 71 command status reports pass (0) for each command."
    ),
    "device": DEVICE,
    "capturedWith": "Electron 45.5.0 Web Bluetooth on Windows 11 (spikes/ble/electron)",
    "writes": erg["erg"]["writes"],
    "fec2": [{"t": x["t"], "hex": x["hex"]} for x in erg["notifications"] if x["uuid"] == FEC2],
}
(DEST / "neo2-fw2.7.0-fec-erg-100w.json").write_text(json.dumps(erg_fixture, indent=2) + "\n")

for f in sorted(DEST.iterdir()):
    print(f"{f.relative_to(ROOT)}  {f.stat().st_size} bytes")
