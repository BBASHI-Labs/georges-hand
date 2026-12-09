"""AmazingHand: find its motors and read their state. Moves nothing.

Talks to the Feetech SCS0009 servos through the Waveshare Bus Servo Adapter (A)
at 1 Mbit/s (SCS protocol, big-endian). Usage: python3 scan.py <serial port>
"""
import sys
import time

import serial

PORT = sys.argv[1] if len(sys.argv) > 1 else None


def packet(sid, instr, params=b""):
    body = bytes([sid, len(params) + 2, instr]) + params
    return b"\xff\xff" + body + bytes([~sum(body) & 0xFF])


def ask(port, sid, instr, params=b""):
    port.reset_input_buffer()
    out = packet(sid, instr, params)
    port.write(out)
    want = 6 + (params[1] if instr == 0x02 else 0)  # FF FF id len err [data] chk
    data = port.read(want)
    if data.startswith(out):  # some adapters echo what was sent
        data = data[len(out):] + port.read(want)
    i = data.find(b"\xff\xff" + bytes([sid]))
    if i < 0 or len(data) < i + 6:
        return None
    n = data[i + 3]
    frame = data[i + 2 : i + 4 + n]
    if len(frame) < n + 2 or (~sum(frame[:-1]) & 0xFF) != frame[-1]:
        return None
    return frame[3:-1]  # error byte dropped; parameters only


def main():
    if not PORT:
        sys.exit("usage: python3 scan.py <serial port>   (e.g. /dev/ttyACM0 on a Pi, /dev/cu.usbmodem… on a Mac)")
    with serial.Serial(PORT, 1_000_000, timeout=0.02) as port:
        found = [sid for sid in range(0, 254) if ask(port, sid, 0x01) is not None]
        print(f"motors answering: {found or 'none'}")
        for sid in found:
            p = ask(port, sid, 0x02, bytes([56, 8]))  # position .. temperature
            if not p or len(p) < 8:
                print(f"  id {sid}: answered, but its state could not be read")
                continue
            pos = p[0] << 8 | p[1]
            volt = p[6] / 10
            temp = p[7]
            print(f"  id {sid}: position {pos} (of 1023, middle 511), {volt:.1f} V, {temp} °C")


if __name__ == "__main__":
    main()
