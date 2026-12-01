# Tacx Neo 2: Bluetooth LE services (spike #2)

Captured 2026-12-01 on Windows 11 (Intel Wireless Bluetooth), trainer not paired in Windows, no other apps connected.

| Field           | Value              |
| --------------- | ------------------ |
| Advertised name | `Tacx Neo 2 32558` |
| Model number    | `T2850`            |
| Firmware        | `2.7.0`            |
| Hardware rev    | `1`                |
| Manufacturer    | `Tacx`             |

## Decision

- **Control protocol for v0.1: Tacx FE-C over BLE.** This trainer/firmware does **not** expose FTMS (`0x1826`), so FTMS is not an option.
- **Transport: Web Bluetooth in the Electron renderer.** Connecting, reading, notifications and writes all work on Windows without pairing. No native `noble` needed.
- **Live data:** FE-C page 25 gives power and cadence on the same channel we write commands to. Standard Cycling Power (`0x1818`) is a fallback/cross-check.
- **Heart rate:** the Neo 2 does not relay HR (no `0x180D` service). HR must come from a separate strap (#10). A Polar H10 advertising `0x180D` was visible during the scan.

## Advertisement

Service UUIDs in the advertisement: `0x180A` (Device Information), `0x1818` (Cycling Power), `0xFC82` (vendor), `6e40fec1-…` (FE-C). Use the FE-C UUID or the name prefix `Tacx Neo` to find it in a scan.

## GATT table

Properties: R read, W write, WnR write without response, N notify, I indicate.

| Service                                              | Characteristic                                        | Props     | Notes / value read                         |
| ---------------------------------------------------- | ----------------------------------------------------- | --------- | ------------------------------------------ |
| `0x1800` Generic Access                              | `0x2A00` Device Name                                  | R W       | `Tacx Neo 2 32558`                         |
|                                                      | `0x2A01` Appearance                                   | R         | `80 04` (0x0480, cycling)                  |
|                                                      | `0x2A04` Preferred Conn. Params                       | R         | `18 00 30 00 00 00 90 01`                  |
|                                                      | `0x2AA6` Central Address Resolution                   | R         | `01`                                       |
| `0x1801` Generic Attribute                           | `0x2A05` Service Changed                              | I         | subscribe denied (expected)                |
| `0x1816` Cycling Speed & Cadence                     | `0x2A5B` CSC Measurement                              | N         | ~1 Hz                                      |
|                                                      | `0x2A5C` CSC Feature                                  | R         | `07 00` (wheel, crank, multiple locations) |
|                                                      | `0x2A5D` Sensor Location                              | R         | `0c` (rear wheel)                          |
|                                                      | `0x2A55` SC Control Point                             | W I       | not used                                   |
| `0x1818` Cycling Power                               | `0x2A63` CP Measurement                               | N         | ~3–4 Hz, e.g. `10 00 92 00 …` = 146 W      |
|                                                      | `0x2A65` CP Feature                                   | R         | `2c 00 01 00`                              |
|                                                      | `0x2A5D` Sensor Location                              | R         | `0c`                                       |
|                                                      | `0x2A64` CP Vector                                    | N         | ~10 Hz (pedal-stroke data)                 |
|                                                      | `0x2A66` CP Control Point                             | W I       | not used                                   |
| **`6e40fec1-b5a3-f393-e0a9-e50e24dcca9e` Tacx FE-C** | **`6e40fec2-…` FE-C receive**                         | **N**     | ~4 Hz ANT+ FE-C pages                      |
|                                                      | **`6e40fec3-…` FE-C send**                            | **W WnR** | commands (target power etc.)               |
| `0x180A` Device Information                          | `0x2A29` / `2A24` / `2A25` / `2A27` / `2A26`          | R         | Tacx / T2850 / 32558 / 1 / 2.7.0           |
| `0xFE59` Nordic DFU                                  | `8ec90003-f315-4f60-9fb8-838830daea50` Buttonless DFU | W I       | firmware update. **Never write.**          |
| `cf285001-00db-15a1-0e3f-ffa5794c3719`               | `cf285002-…`                                          | W WnR     | unknown vendor                             |
|                                                      | `cf285003-…`                                          | N         | unknown vendor                             |
| `fe03a000-17d0-470a-8798-4ad3e1c1f35b`               | `fe03a001-…`                                          | R         | `00 00 40 00`, unknown                     |
|                                                      | `fe03a00f-…`                                          | W I       | unknown                                    |
| `0xFC82` vendor                                      | `00000002-19ca-4651-86e5-fa29dcdd09d1`                | N         | unknown                                    |
|                                                      | `00000003-…`                                          | WnR       | unknown                                    |
|                                                      | `00000004-…`                                          | I         | unknown                                    |
| `fa1c030e-52d1-2062-0777-bc61f0b8e27b`               | `fa1c0302-…`                                          | W WnR     | unknown                                    |
|                                                      | `fa1c0301-…`                                          | N         | unknown                                    |

The app should only touch FE-C, Cycling Power, CSC and Device Information.

## FE-C over BLE message format

Each notification or write is one ANT message:

```
A4 | 09 | type | 05 | page[8] | checksum
sync len  4E = broadcast (trainer → us)    channel   XOR of all preceding bytes
          4F = acknowledged (us → trainer)
```

Pages seen from the trainer: 16 (`0x10`, general FE data), 25 (`0x19`, specific trainer data), 71 (`0x47`, command status).

**Page 25, specific trainer data:** `19 | event | cadence | accPower LSB | accPower MSB | instPower LSB | instPower bits 8–11 (low nibble) + trainer status (high nibble) | flags`

Example `a4 09 4e 05 19 e7 5a b4 49 92 00 30 1d`: cadence `0x5a` = 90 rpm, power `0x092` = 146 W.

**Page 49 (`0x31`), target power (ERG):** `31 FF FF FF FF FF | power LSB | power MSB`, units 0.25 W.
100 W → `a4 09 4f 05 31 ff ff ff ff ff 90 01 b8`.

**Page 48 (`0x30`), basic resistance:** `30 FF FF FF FF FF FF | resistance (0.5 % units)`. 0 % → `a4 09 4f 05 30 ff ff ff ff ff ff 00 d7`. We used this to release ERG.

**Page 71 (`0x47`), command status:** `47 | last cmd page | seq | status | data[4]`. Status: 0 pass, 1 fail, 2 unsupported, 3 rejected, 255 none. The trainer broadcasts it periodically, so it confirms each command.

## ERG test result

Electron 45.5.0 Web Bluetooth, rider pedalling at ~96 rpm (fixture: `tests/fixtures/ble/neo2-fw2.7.0-fec-erg-100w.json`):

| t (s) | Event / avg power from page 25                 |
| ----- | ---------------------------------------------- |
| 11.8  | write page 49, target 100 W → status pass      |
| 14–16 | 147 W → 82 W (settling from a ~290 W surge)    |
| 18–34 | 92–102 W, stable                               |
| 34.9  | write page 48, 0 % → status pass, ERG released |

Settling took about 6 s. That included a deliberate surge before the command; a steady-state step should be faster. Measure step latency properly in #12. Page 49 was re-sent every ~5.6 s. Whether the Neo needs that refresh or holds the target on its own is still to check in #8/#12.

## Web Bluetooth notes

- `navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: [...] })` only exposes services listed in `optionalServices`. The real app must list FE-C, `0x1818`, `0x1816` and `0x180A`. A `filters: [{ services: ['6e40fec1-…'] }]` or `namePrefix: 'Tacx'` filter is better than `acceptAllDevices`.
- Electron requires a `select-bluetooth-device` handler on the `webContents` (no built-in chooser). It fires repeatedly as devices are discovered, and the app must call back with a device id or `''` to cancel.
- `requestDevice` needs a user gesture. That's fine in the real UI ("Connect trainer" button).
- Chromium's GATT blocklist hides the Serial Number String (`0x2A25`). The other Device Information fields read fine.
- Pairing in Windows settings was not needed and should be avoided.

## Captures and fixtures

- `tests/fixtures/ble/neo2-fw2.7.0-steady.json`: read-only steady ride (~146 W, 90 rpm). FE-C, CP measurement, CP vector and CSC samples.
- `tests/fixtures/ble/neo2-fw2.7.0-fec-erg-100w.json`: the ERG test above. Commands written plus all FE-C notifications.

The spike tooling (bleak discovery script, Electron Web Bluetooth probe, analysis and fixture scripts) lives in this PR's commit history under `spikes/ble/`. It is not merged into `main`.

## Follow-ups

- #8: implement FE-C codec (pages 16, 25, 71 decode; 48, 49 encode) instead of FTMS.
- #9: Web Bluetooth adapter with the filter and `optionalServices` above.
- #10: HR from a separate `0x180D` strap. The Neo doesn't relay HR.
- #12: measure ERG step latency and whether page 49 needs periodic refresh.
