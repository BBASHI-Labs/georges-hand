"""AmazingHand: put the fingers in a pose, or let them go limp.

Angles are the hand makers' (Pollen's demo): per finger two motors, in degrees from each motor's middle.
Both apart (-35, 35) = open, (90, -90) = closed; both the same way = the finger tilts sideways.
Each motor's own middle correction (calibration) is in calibration.json.

Usage: python3 pose.py <port> <pose>          e.g. middle, open, close, peace
       python3 pose.py <port> raw <f1a> <f1b> <f2a> ... (8 angles)
       python3 pose.py <port> relax           (all limp)
"""
import json
import sys
import time
from pathlib import Path

import serial

from scan import ask, packet

FINGERS = {"index": (1, 2), "middle": (3, 4), "ring": (5, 6), "thumb": (7, 8)}
POSES = {
    "middle": [(0, 0)] * 4,
    "open": [(-35, 35)] * 4,
    # this hand: the ring finger blocks at ~77°, the thumb at ~35° (it meets the closed fingers), 2026-11-26
    "close": [(90, -90), (90, -90), (70, -70), (24, -24)],
    # the makers' "Victory" (right hand), with this hand's safe close for ring and thumb
    "peace": [(-15, 65), (-65, 15), (70, -70), (24, -24)],
}
SPEED = 200  # slow and gentle


def load_offsets():
    f = Path(__file__).with_name("calibration.json")
    return {int(k): v for k, v in json.loads(f.read_text()).items()} if f.exists() else {}


def write(port, sid, addr, data):
    port.reset_input_buffer()
    port.write(packet(sid, 0x03, bytes([addr]) + data))
    time.sleep(0.004)
    port.read(64)


def to_raw(deg):
    raw = round(511 + deg * 1024 / 300)
    return max(30, min(993, raw))


def goto(port, sid, deg):
    pos = to_raw(deg)
    write(port, sid, 42, bytes([pos >> 8, pos & 0xFF, 0, 0, SPEED >> 8, SPEED & 0xFF]))


def main():
    port_name, what, *rest = sys.argv[1:]
    offsets = load_offsets()
    with serial.Serial(port_name, 1_000_000, timeout=0.02) as port:
        if what == "relax":
            for sid in range(1, 9):
                write(port, sid, 40, bytes([0]))
            print("all limp")
            return
        if what == "raw":
            vals = [float(v) for v in rest]
            angles = list(zip(vals[0::2], vals[1::2]))
        else:
            angles = POSES[what]
        for (name, (a, b)), (da, db) in zip(FINGERS.items(), angles):
            goto(port, a, da + offsets.get(a, 0))
            goto(port, b, db + offsets.get(b, 0))
            time.sleep(0.6)
        time.sleep(0.5)
        for name, (a, b) in FINGERS.items():
            pa, pb = (ask(port, s, 0x02, bytes([56, 2])) for s in (a, b))
            show = [round(((p[0] << 8 | p[1]) - 511) * 300 / 1024) if p else None for p in (pa, pb)]
            print(f"{name}: motors {a},{b} at {show[0]}°, {show[1]}°")


if __name__ == "__main__":
    main()
