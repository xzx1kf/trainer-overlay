"""Spike #2: enumerate every GATT service/characteristic on a Tacx Neo 2 and record notifications.

Read-only: scans, connects, reads readable characteristics, and subscribes to notify/indicate
characteristics (which writes only the standard CCCD descriptor). Never writes to a control point.

Usage:
  .venv/Scripts/python.exe discover.py [--name-pattern "tacx|neo"] [--address AA:BB:..] [--listen 30]
Output: spikes/ble/out/discover-<timestamp>.json
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
import time
from datetime import datetime
from pathlib import Path

from bleak import BleakClient, BleakScanner

OUT_DIR = Path(__file__).resolve().parent.parent / "out"


def hexs(data: bytes | bytearray) -> str:
    return data.hex(" ")


def maybe_text(data: bytes | bytearray) -> str | None:
    try:
        s = bytes(data).decode("utf-8")
    except UnicodeDecodeError:
        return None
    return s if s.isprintable() and s else None


async def scan(seconds: float) -> list[dict]:
    print(f"Scanning {seconds:.0f}s...", flush=True)
    found = await BleakScanner.discover(timeout=seconds, return_adv=True)
    rows = []
    for address, (device, adv) in found.items():
        rows.append(
            {
                "address": address,
                "name": adv.local_name or device.name,
                "rssi": adv.rssi,
                "service_uuids": sorted(adv.service_uuids),
                "manufacturer_data": {str(k): hexs(v) for k, v in adv.manufacturer_data.items()},
                "service_data": {k: hexs(v) for k, v in adv.service_data.items()},
            }
        )
    rows.sort(key=lambda r: r["rssi"] or -999, reverse=True)
    for r in rows:
        if r["name"]:
            print(f"  {r['rssi']:>4} dBm  {r['address']}  {r['name']}  {r['service_uuids']}")
    return rows


async def enumerate_and_listen(address: str, listen_s: float) -> dict:
    result: dict = {"address": address, "services": [], "notifications": []}
    t0 = time.monotonic()

    async with BleakClient(address, timeout=20.0) as client:
        print(f"Connected to {address}", flush=True)
        notify_chars = []

        for service in client.services:
            svc = {"uuid": service.uuid, "description": service.description, "characteristics": []}
            for ch in service.characteristics:
                c = {
                    "uuid": ch.uuid,
                    "description": ch.description,
                    "handle": ch.handle,
                    "properties": sorted(ch.properties),
                    "descriptors": [{"uuid": d.uuid, "description": d.description} for d in ch.descriptors],
                }
                if "read" in ch.properties:
                    try:
                        value = await client.read_gatt_char(ch)
                        c["value_hex"] = hexs(value)
                        c["value_text"] = maybe_text(value)
                    except Exception as e:  # noqa: BLE001 - spike: record and continue
                        c["read_error"] = repr(e)
                if {"notify", "indicate"} & set(ch.properties):
                    notify_chars.append(ch)
                svc["characteristics"].append(c)
            result["services"].append(svc)
            print(f"  service {service.uuid}  {service.description}", flush=True)
            for c in svc["characteristics"]:
                extra = f"  = {c.get('value_text') or c.get('value_hex', '')}" if "value_hex" in c else ""
                print(f"    {c['uuid']}  [{','.join(c['properties'])}]  {c['description']}{extra}", flush=True)

        def make_cb(uuid: str):
            def cb(_sender, data: bytearray) -> None:
                result["notifications"].append(
                    {"t": round(time.monotonic() - t0, 3), "uuid": uuid, "hex": hexs(data)}
                )
            return cb

        subscribed = []
        for ch in notify_chars:
            try:
                await client.start_notify(ch, make_cb(ch.uuid))
                subscribed.append(ch.uuid)
            except Exception as e:  # noqa: BLE001
                print(f"  subscribe failed {ch.uuid}: {e!r}", flush=True)
        result["subscribed"] = subscribed

        print(f"Listening {listen_s:.0f}s on {len(subscribed)} characteristics. Pedal now.", flush=True)
        await asyncio.sleep(listen_s)
        for uuid in subscribed:
            try:
                await client.stop_notify(uuid)
            except Exception:  # noqa: BLE001
                pass

    counts: dict[str, int] = {}
    for n in result["notifications"]:
        counts[n["uuid"]] = counts.get(n["uuid"], 0) + 1
    result["notification_counts"] = counts
    for uuid, n in counts.items():
        print(f"  {n:>5} notifications  {uuid}")
    return result


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--name-pattern", default=r"tacx|neo")
    ap.add_argument("--address")
    ap.add_argument("--scan", type=float, default=10)
    ap.add_argument("--listen", type=float, default=30)
    args = ap.parse_args()

    scan_rows = await scan(args.scan)
    address = args.address
    if not address:
        matches = [r for r in scan_rows if r["name"] and re.search(args.name_pattern, r["name"], re.I)]
        if not matches:
            print(f"No device matching /{args.name_pattern}/i. Is the trainer awake and not connected elsewhere?")
            return 2
        address = matches[0]["address"]
        print(f"Using {matches[0]['name']} @ {address}")

    detail = await enumerate_and_listen(address, args.listen)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out = OUT_DIR / f"discover-{datetime.now():%Y%m%d-%H%M%S}.json"
    out.write_text(json.dumps({"scan": scan_rows, "device": detail}, indent=2))
    print(f"Wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
