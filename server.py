"""AmazingHand control page: serves app/ and drives the hand over USB.

Usage: python3 server.py <serial port | auto | fake> [http port] [listen address]
Opens http://127.0.0.1:8765 (local only; give 0.0.0.0 as the address to answer on the network, as on the Pi).
"auto" finds the adapter itself (its CH343 USB chip), also after it is unplugged and plugged back in.
With "fake" there is no hand: the page still works and the 3D hand shows what would happen (for trying the page without the hardware).

Safety: every pose goes through clamp() (this hand's closing limits, measured 2026-11-26), and a motor
that stays more than 10° from where it was sent for over a second is told to stay where it is, so it
stops pushing against a finger or the palm.
"""
import glob
import hashlib
import hmac
import secrets
import json
import subprocess
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from pose import FINGERS, load_offsets, to_raw, write
from scan import ask, packet

HERE = Path(__file__).parent
APP = HERE / "app"
NAMES = list(FINGERS)  # index, middle, ring, thumb

# Per finger: how far it may close (flex, degrees). Index and middle close fully; the ring finger blocks at
# ~77°, the thumb at ~25-35° (it meets the closed fingers). Spread (abd) and opening are the makers' range.
# These are George's; another hand sets its own in the page's Settings (saved as max_flex), never past FLEX_CEILING
# (the makers' fully closed, 90°).
MAX_FLEX = {"index": 90, "middle": 90, "ring": 70, "thumb": 24}
MIN_FLEX, MAX_ABD = -45, 50
FLEX_CEILING = 90

# The makers' gestures (PythonExample/AmazingHand_Demo.py, right hand), as motor pairs per finger.
OPEN = (-35, 35)
SHUT = (90, -90)  # clamped per finger
G = {
    "open": {"index": OPEN, "middle": OPEN, "ring": OPEN, "thumb": OPEN},
    "fist": {"index": SHUT, "middle": SHUT, "ring": SHUT, "thumb": SHUT},
    "peace": {"index": (-15, 65), "middle": (-65, 15), "ring": SHUT, "thumb": SHUT},
    "point": {"index": (-40, 40), "middle": SHUT, "ring": SHUT, "thumb": SHUT},
    "spread": {"index": (4, 90), "middle": (-32, 32), "ring": (-90, -4), "thumb": (-90, -4)},
    "together": {"index": (-60, 0), "middle": OPEN, "ring": (0, 70), "thumb": (-4, 90)},
    "perfect": {"index": (50, -50), "middle": (0, 0), "ring": (-20, 20), "thumb": (65, 12)},
    "three": {"index": (-15, 65), "middle": OPEN, "ring": (-65, 15), "thumb": SHUT},
}


def seq_nonono():
    yield G["point"], 0.5
    for _ in range(3):
        yield {"index": (-10, 80)}, 0.2
        yield {"index": (-80, 10)}, 0.2
    yield {"index": (-40, 40)}, 0.4


def seq_scissors():
    yield G["peace"], 0.6
    for _ in range(3):
        yield {"index": (-50, 20), "middle": (-20, 50)}, 0.25
        yield {"index": (-15, 65), "middle": (-65, 15)}, 0.25


def seq_wave():
    yield G["open"], 0.5
    for _ in range(2):
        for f in ["index", "middle", "ring", "thumb"]:
            yield {f: (45, -45)}, 0.15
        for f in ["index", "middle", "ring", "thumb"]:
            yield {f: OPEN}, 0.15


def seq_count():
    for name in ["point", "peace", "three", "open"]:
        yield G[name], 0.9


SEQUENCES = {"nonono": seq_nonono, "scissors": seq_scissors, "wave": seq_wave, "count": seq_count}
LABELS = {
    "open": "Open", "fist": "Fist", "peace": "Peace", "point": "Point", "spread": "Spread",
    "together": "Fingers together", "perfect": "Perfect", "three": "Three",
    "nonono": "No no no", "scissors": "Scissors", "wave": "Wave", "count": "Count to three",
}


def clamp(finger, a, b):
    """Motor pair -> safe motor pair, via bend (flex) and sideways (abd)."""
    flex, abd = (a - b) / 2, (a + b) / 2
    flex = max(MIN_FLEX, min(MAX_FLEX[finger], flex))
    abd = max(-MAX_ABD, min(MAX_ABD, abd))
    return flex + abd, abd - flex


class Hand:
    def __init__(self, port_name):
        self.port_name = port_name
        self.fake = port_name == "fake"
        self.port = None
        self.lock = threading.Lock()
        self.offsets = load_offsets()
        self.targets = {f: list(OPEN) for f in NAMES}
        self.positions = [None] * 8
        self.torque = False
        self.eased = []  # motors that were told to stop pushing, newest last
        self.activity = "limp"
        self.seq_token = 0
        self.slow = [0] * 8
        self.pending = None
        self.wake = threading.Event()
        threading.Thread(target=self.monitor, daemon=True).start()
        threading.Thread(target=self.writer, daemon=True).start()

    # -- serial --
    def connected(self):
        return self.fake or self.port is not None

    def open_port(self):
        if self.fake or self.port is not None:
            return
        try:
            import serial

            name = self.port_name
            if name == "auto":
                found = sorted(glob.glob("/dev/serial/by-id/*CH343*") + glob.glob("/dev/serial/by-id/*Single_Serial*"))
                found = found or sorted(glob.glob("/dev/ttyACM*") + glob.glob("/dev/cu.usbmodem*"))
                if not found:
                    return
                name = found[0]
            self.port = serial.Serial(name, 1_000_000, timeout=0.02)
        except Exception:
            self.port = None

    def _io(self, fn):
        try:
            return fn()
        except Exception:
            try:
                self.port.close()
            except Exception:
                pass
            self.port = None
            return None

    def _goal(self, sid, deg, speed):
        self._goals({sid: deg}, speed)

    def _goals(self, goals, speed):
        """All goals in one SYNC WRITE packet (no replies): a pose for 8 motors takes ~1 ms on the wire."""
        if self.fake or not self.port or not goals:
            return
        body = b""
        for sid, deg in goals.items():
            pos = to_raw(deg + self.offsets.get(sid, 0))
            body += bytes([sid, pos >> 8, pos & 0xFF, 0, 0, speed >> 8, speed & 0xFF])
        self._io(lambda: self.port.write(packet(0xFE, 0x83, bytes([42, 6]) + body)))

    # -- commands --
    def set(self, fingers, speed=900):
        """fingers: {name: (motor a, motor b)} in degrees; missing fingers keep their pose."""
        with self.lock:
            self.open_port()
            new = {f: clamp(f, *v) for f, v in fingers.items() if f in FINGERS}
            # thumb last when closing, first when opening: it is the one that meets the others
            order = [f for f in NAMES if f != "thumb"]
            if "thumb" in new:
                closing = (new["thumb"][0] - new["thumb"][1]) > (self.targets["thumb"][0] - self.targets["thumb"][1])
                order = order + ["thumb"] if closing else ["thumb"] + order
            goals = {}
            for f in order:
                if f not in new:
                    continue
                self.targets[f] = list(new[f])
                a, b = FINGERS[f]
                goals[a], goals[b] = new[f]
            if "thumb" in new and len(new) > 1:  # keep the thumb's order: two packets
                th = {k: goals.pop(k) for k in FINGERS["thumb"]}
                first, second = (goals, th) if order[-1] == "thumb" else (th, goals)
                self._goals(first, speed)
                if order[-1] == "thumb":
                    time.sleep(0.05)
                self._goals(second, speed)
            else:
                self._goals(goals, speed)
            self.torque = True
            self.slow = [0] * 8

    def relax(self):
        self.seq_token += 1
        with self.lock:
            self.open_port()
            if not self.fake and self.port:
                for sid in range(1, 9):
                    self._io(lambda sid=sid: write(self.port, sid, 40, bytes([0])))
            self.torque = False
            self.activity = "limp"

    def gesture(self, name, speed=900, activity=None):
        self.seq_token += 1
        token = self.seq_token
        self.activity = activity or name
        if name in G:
            self.set(G[name], speed=max(100, min(2500, int(speed))))
            return True
        if name in SEQUENCES:
            def run():
                for pose, pause in SEQUENCES[name]():
                    if token != self.seq_token:
                        return
                    self.set(pose, speed=1200)
                    time.sleep(pause)
            threading.Thread(target=run, daemon=True).start()
            return True
        return False

    def follow(self, fingers):
        """From the webcam: {name: [flex, abd]}. Only the newest pose counts: older ones are dropped, never queued."""
        self.seq_token += 1
        self.activity = "copying you"
        self.pending = {f: (fl + ab, ab - fl) for f, (fl, ab) in fingers.items() if f in FINGERS}
        self.wake.set()

    def writer(self):
        while True:
            self.wake.wait()
            self.wake.clear()
            pose, self.pending = self.pending, None
            if pose:
                self.set(pose, speed=2500)

    # -- watching --
    def monitor(self):
        while True:
            time.sleep(0.5 if self.activity == "copying you" else 0.3)
            with self.lock:
                self.open_port()
                if self.fake:
                    self.positions = [v for f in NAMES for v in self.targets[f]] if self.torque else self.positions
                    if self.positions[0] is None:
                        self.positions = [v for f in NAMES for v in self.targets[f]]
                    continue
                if not self.port:
                    continue
                for i in range(8):
                    p = self._io(lambda i=i: ask(self.port, i + 1, 0x02, bytes([56, 2])))
                    self.positions[i] = round(((p[0] << 8 | p[1]) - 511) * 300 / 1024 - self.offsets.get(i + 1, 0), 1) if p else None
                if not self.torque:
                    continue
                for i in range(8):
                    f, k = NAMES[i // 2], i % 2
                    pos, tgt = self.positions[i], self.targets[f][k]
                    if pos is None:
                        continue
                    self.slow[i] = self.slow[i] + 1 if abs(pos - tgt) > 10 else 0
                    if self.slow[i] >= 4:  # ~1.2 s stuck: stay here instead of pushing
                        self.targets[f][k] = pos
                        self._goal(i + 1, pos, 300)
                        self.slow[i] = 0
                        self.eased = (self.eased + [i + 1])[-8:]

    def state(self):
        return {
            "connected": self.connected(),
            "fake": self.fake,
            "torque": self.torque,
            "activity": self.activity,
            "targets": [v for f in NAMES for v in self.targets[f]],
            "positions": self.positions,
            "eased": self.eased,
            "can_poweroff": CAN_POWEROFF and not self.fake,
            "limits": {"max_flex": MAX_FLEX, "min_flex": MIN_FLEX, "max_abd": MAX_ABD, "ceiling": FLEX_CEILING},
            "gestures": [{"id": k, "label": v} for k, v in LABELS.items()],
        }


def _can_poweroff():
    """True on the Pi once the installer allowed `sudo systemctl poweroff` without a password."""
    try:
        return subprocess.run(["sudo", "-n", "-l", "/usr/bin/systemctl", "poweroff"],
                              capture_output=True, timeout=5).returncode == 0
    except Exception:
        return False


CAN_POWEROFF = _can_poweroff()

# small settings that outlive a restart (the robot's camera mounted upside down, ...)
SETTINGS_FILE = HERE / "settings.json"


# name: what the page calls the hand (header, tab, show view); look: auto (follows the device), light or dark
# max_flex: this hand's own limits (see MAX_FLEX); pin: a salted hash, or "" for no PIN (anyone on the network may use it)
DEFAULTS = {"cam_flip": False, "cam_light": 0, "name": "George’s Hand", "look": "auto", "max_flex": dict(MAX_FLEX), "pin": ""}


def load_settings():
    try:
        return {**DEFAULTS, **json.loads(SETTINGS_FILE.read_text())}
    except Exception:
        return dict(DEFAULTS)


SETTINGS = load_settings()


def apply_limits():
    for f in MAX_FLEX:
        v = SETTINGS.get("max_flex", {}).get(f, MAX_FLEX[f])
        MAX_FLEX[f] = max(0, min(FLEX_CEILING, int(v)))
    SETTINGS["max_flex"] = dict(MAX_FLEX)


apply_limits()


# ---------- the optional PIN ----------
# The PIN is kept only as a salted hash. Unlocking gives the browser a cookie: an HMAC of that hash, so changing or
# removing the PIN logs every browser out. Wrong tries are slowed down: one second each, and a minute's pause after 5.
def hash_pin(pin, salt=None):
    salt = salt or secrets.token_hex(8)
    return salt + "$" + hashlib.pbkdf2_hmac("sha256", pin.encode(), salt.encode(), 100_000).hex()


def pin_ok(pin):
    if not SETTINGS["pin"]:
        return True
    salt = SETTINGS["pin"].split("$", 1)[0]
    return hmac.compare_digest(hash_pin(str(pin), salt), SETTINGS["pin"])


def pin_token():
    return hmac.new(SETTINGS["pin"].encode(), b"georges-hand", "sha256").hexdigest()


TRIES = {"wrong": 0, "until": 0.0}


class Camera:
    """The hand's own eyes: a USB webcam on the Pi, read as ready-made JPEG frames (MJPEG) by v4l2-ctl.

    The Pi only passes the frames on; the browser finds the hand in them (the Pi 2 is too slow for that).
    On while someone asks for frames, off again after IDLE seconds without a request.
    """

    IDLE = 15

    def __init__(self):
        self.proc = None
        self.frame = None
        self.seq = 0
        self.last_ask = 0
        self.cond = threading.Condition()
        threading.Thread(target=self._idle_watch, daemon=True).start()

    @staticmethod
    def device():
        found = sorted(glob.glob("/dev/v4l/by-id/*-video-index0"))
        return found[0] if found else None

    def present(self):
        return self.device() is not None and bool(glob.glob("/usr/bin/v4l2-ctl"))

    def _start(self):
        if self.proc and self.proc.poll() is None:
            return True
        dev = self.device()
        if not dev:
            return False
        self.proc = subprocess.Popen(
            ["v4l2-ctl", "-d", dev, "--set-fmt-video=width=640,height=480,pixelformat=MJPG",
             "--set-parm=20", "--stream-mmap", "--stream-to=-"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        threading.Thread(target=self._read, args=(self.proc,), daemon=True).start()
        threading.Timer(1.0, self.light, args=(SETTINGS["cam_light"],)).start()  # once the stream runs
        return True

    def light(self, level):
        """Low-light boost, 0 (the camera's own) .. 100: brighter picture and more sensor gain; from 60 on, the
        camera may also slow down a little to expose longer. 50 Hz mains (Switzerland) against lamp flicker."""
        dev = self.device()
        if not dev:
            return
        level = max(0, min(100, int(level)))
        ctrls = {"power_line_frequency": 1, "backlight_compensation": 1, "brightness": 128 + round(level * 0.9),
                 "gain": round(level * 2.55), "exposure_dynamic_framerate": int(level >= 60)}
        for k, v in ctrls.items():  # one at a time: a control this camera lacks mustn't stop the others
            subprocess.run(["v4l2-ctl", "-d", dev, "-c", f"{k}={v}"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)

    def _read(self, proc):
        buf = b""
        while proc.poll() is None:
            chunk = proc.stdout.read1(65536)
            if not chunk:
                break
            buf += chunk
            while True:
                a = buf.find(b"\xff\xd8")
                if a < 0:
                    buf = b""
                    break
                b = buf.find(b"\xff\xd9", a + 2)
                if b < 0:
                    buf = buf[a:]
                    break
                with self.cond:
                    self.frame = buf[a : b + 2]
                    self.seq += 1
                    self.cond.notify_all()
                buf = buf[b + 2 :]

    def _idle_watch(self):
        while True:
            time.sleep(2)
            if self.proc and self.proc.poll() is None and time.time() - self.last_ask > self.IDLE:
                self.proc.terminate()
                self.proc = None

    def next_frame(self, after, wait=2.0):
        """The newest frame newer than `after`, waiting for it if needed: (seq, jpeg) or None."""
        self.last_ask = time.time()
        if not self._start():
            return None
        with self.cond:
            self.cond.wait_for(lambda: self.seq > after and self.frame, timeout=wait)
            return (self.seq, self.frame) if self.frame and self.seq > after else None


class Handler(SimpleHTTPRequestHandler):
    hand: Hand = None
    cam: Camera = None

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(APP), **kw)

    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def unlocked(self):
        if not SETTINGS["pin"]:
            return True
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "hand_pin" and hmac.compare_digest(v, pin_token()):
                return True
        return False

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        if self.path == "/api/state":
            return self._json({**self.hand.state(), "camera": self.cam.present(), "cam_flip": SETTINGS["cam_flip"],
                               "cam_light": SETTINGS["cam_light"], "name": SETTINGS["name"], "look": SETTINGS["look"],
                               "pin": bool(SETTINGS["pin"]), "locked": not self.unlocked()})
        if self.path.startswith("/api/cam/frame"):
            if not self.unlocked():  # the robot's camera is only for people with the PIN
                return self._json({"error": "locked"}, 403)
            after = int(parse_qs(urlparse(self.path).query).get("after", ["0"])[0] or 0)
            got = self.cam.next_frame(after)
            if not got:
                return self._json({"error": "no camera picture"}, 503)
            seq, jpeg = got
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("X-Seq", str(seq))
            self.send_header("Content-Length", str(len(jpeg)))
            self.end_headers()
            self.wfile.write(jpeg)
            return
        return super().do_GET()

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        try:
            data = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            return self._json({"error": "bad json"}, 400)
        if self.path == "/api/unlock":  # {pin}: right -> a cookie for this browser
            now = time.time()
            if now < TRIES["until"]:
                return self._json({"ok": False, "error": f"Too many wrong tries: wait {int(TRIES['until'] - now) + 1} s"}, 429)
            if not SETTINGS["pin"] or pin_ok(data.get("pin", "")):
                TRIES["wrong"] = 0
                body = json.dumps({"ok": True}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                if SETTINGS["pin"]:
                    self.send_header("Set-Cookie", f"hand_pin={pin_token()}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            TRIES["wrong"] += 1
            time.sleep(1)
            if TRIES["wrong"] >= 5:
                TRIES["wrong"], TRIES["until"] = 0, time.time() + 60
            return self._json({"ok": False, "error": "Wrong PIN"}, 403)
        if not self.unlocked():  # with a PIN, nothing below moves or changes anything without it
            return self._json({"ok": False, "error": "locked"}, 403)
        if self.path == "/api/gesture":
            # speed and activity: for the page's game (fast pumps; "playing rock paper scissors" as the activity)
            ok = self.hand.gesture(str(data.get("name")), data.get("speed", 900), data.get("activity"))
            return self._json({"ok": ok}, 200 if ok else 404)
        if self.path == "/api/poweroff":  # the Pi it runs on: hand limp first, then shut down (sudoers rule from pi/install.sh)
            if not CAN_POWEROFF or self.hand.fake:
                return self._json({"ok": False, "error": "this computer can't be shut down from the page"}, 403)
            self.hand.relax()
            threading.Timer(1.5, lambda: subprocess.run(["sudo", "-n", "/usr/bin/systemctl", "poweroff"])).start()
            return self._json({"ok": True})
        if self.path == "/api/settings":  # {cam_flip: true|false, cam_light: 0..100, name: "…", look: auto|light|dark}
            if "cam_flip" in data:
                SETTINGS["cam_flip"] = bool(data["cam_flip"])
            if "cam_light" in data:
                SETTINGS["cam_light"] = max(0, min(100, int(data["cam_light"])))
                threading.Thread(target=self.cam.light, args=(SETTINGS["cam_light"],), daemon=True).start()
            if "name" in data:
                SETTINGS["name"] = " ".join(str(data["name"]).split())[:40] or DEFAULTS["name"]
            if data.get("look") in ("auto", "light", "dark"):
                SETTINGS["look"] = data["look"]
            if isinstance(data.get("max_flex"), dict):
                for f, v in data["max_flex"].items():
                    if f in MAX_FLEX:
                        SETTINGS["max_flex"][f] = int(v)
                apply_limits()
            if "pin" in data:  # "" removes it; 4-8 digits sets it (this browser stays unlocked)
                pin = str(data["pin"]).strip()
                if pin and not (pin.isdigit() and 4 <= len(pin) <= 8):
                    return self._json({"ok": False, "error": "The PIN must be 4 to 8 digits"}, 400)
                SETTINGS["pin"] = hash_pin(pin) if pin else ""
                SETTINGS_FILE.write_text(json.dumps(SETTINGS))
                body = json.dumps({"ok": True, "pin": bool(pin)}).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                if pin:
                    self.send_header("Set-Cookie", f"hand_pin={pin_token()}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Strict")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            SETTINGS_FILE.write_text(json.dumps(SETTINGS))
            return self._json({k: v for k, v in SETTINGS.items() if k != "pin"})
        if self.path == "/api/relax":
            self.hand.relax()
            return self._json({"ok": True})
        if self.path == "/api/fingers":  # sliders: {name: [flex, abd]}
            self.hand.seq_token += 1
            self.hand.activity = "sliders"
            fingers = {f: (fl + ab, ab - fl) for f, (fl, ab) in data.get("fingers", {}).items()}
            self.hand.set(fingers, speed=900)
            return self._json({"ok": True})
        if self.path == "/api/follow":
            self.hand.follow(data.get("fingers", {}))
            return self._json({"ok": True})
        return self._json({"error": "unknown"}, 404)


def main():
    port_name = sys.argv[1] if len(sys.argv) > 1 else "fake"
    http_port = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
    host = sys.argv[3] if len(sys.argv) > 3 else "127.0.0.1"
    Handler.hand = Hand(port_name)
    Handler.cam = Camera()
    server = ThreadingHTTPServer((host, http_port), Handler)
    print(f"AmazingHand page: http://{host}:{http_port}  (hand: {port_name})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
