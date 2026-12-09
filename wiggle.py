"""AmazingHand: move each motor a little (about 9 degrees) and back, one at a time.

Checks that every motor moves and comes back. Torque goes off again at the end.
Usage: python3 wiggle.py <serial port> [ids...]
"""
import sys
import time

import serial

from scan import ask, packet

PORT = sys.argv[1]
IDS = [int(a) for a in sys.argv[2:]] or list(range(1, 9))
STEP = 30  # position units, about 9 degrees
SPEED = 150


def write(port, sid, addr, data):
    port.reset_input_buffer()
    port.write(packet(sid, 0x03, bytes([addr]) + data))
    time.sleep(0.004)
    port.read(64)


def goto(port, sid, pos):
    write(port, sid, 42, bytes([pos >> 8, pos & 0xFF, 0, 0, SPEED >> 8, SPEED & 0xFF]))


def where(port, sid):
    p = ask(port, sid, 0x02, bytes([56, 2]))
    return p[0] << 8 | p[1] if p else None


with serial.Serial(PORT, 1_000_000, timeout=0.02) as port:
    for sid in IDS:
        start = where(port, sid)
        if start is None:
            print(f"id {sid}: no answer")
            continue
        target = start + STEP if start < 511 else start - STEP  # toward the middle
        goto(port, sid, start)
        goto(port, sid, target)
        time.sleep(0.8)
        there = where(port, sid)
        goto(port, sid, start)
        time.sleep(0.8)
        back = where(port, sid)
        write(port, sid, 40, bytes([0]))  # torque off
        ok = there is not None and abs(there - target) <= 8 and abs(back - start) <= 8
        print(f"id {sid}: {start} -> {there} (asked {target}) -> {back}  {'OK' if ok else 'CHECK'}")
        time.sleep(0.7)
