# George’s Hand

**A web app for the [Amazing Hand](https://github.com/pollen-robotics/AmazingHand) from Pollen Robotics.**
Hold your hand up to a webcam and the robot follows every finger. Play rock paper scissors against it. Film it in a
clean **Film mode**. It runs in your browser; a Raspberry Pi or a Mac next to the hand does the talking to the motors.

![The control page: moves, the 3D hand and the finger sliders](docs/page.jpg)

Designed and directed by [BBASHI Labs](https://www.youtube.com/@BBASHI-Labs) for George, an astronaut on our sofa. Code written with Claude.
Watch it in action: **[My Astronaut Beat Me at Rock Paper Scissors (I Built Him a Robot Hand)](https://www.youtube.com/watch?v=q2WfUef5EPQ)**.
More at **https://hand.meetfred.ai**.

## What it does

- **Moves and little shows**: open, fist, peace, point, spread, fingers together, perfect, three; wave, count to
  three, no no no, scissors. A bend and a spread slider for every finger.
- **A 3D twin** of the hand that shows where the real fingers are.
- **Gentle grip**: the hand reads how hard every motor pushes, how warm it is and its supply voltage. A finger that
  pushes too hard eases off and keeps holding, softer; a motor that gets warm rests until it has cooled; held for
  two minutes with nobody using it, the hand relaxes. Choose **Gentle**, **Normal** or **Firm**. The 3D twin shows it
  as a soft glow, only where it happens: amber at a fingertip that squeezes, warm on the palm over a warm motor, cool
  blue while a finger rests. Hover or tap a finger for its numbers; ⚙ Settings keeps a record for every motor.
- **Copy my hand**: [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) finds your hand
  in a webcam and the robot copies your index, middle and ring finger and your thumb, live. Use your computer’s
  webcam, or a USB webcam on the Pi (the robot’s own eyes: we put one in George’s helmet).
- **Rock paper scissors**: while it copies you, open and close your hand three times (or pump your fist three times).
  It counts you in, picks its throw at random at “Shoot!”, reads yours from the camera and keeps score.
- **Film mode** (the button at the top, or key **S**): full screen and dark, the camera, the 3D hand and finger meters. Made for filming.
  **L** switches the layout, **C** starts copying, **G** a game, **Esc** goes back.
- **Settings** (⚙ at the top), saved on the Pi for everyone who opens the page:
  - **Name**: give your hand its own name (shown at the top, in the browser tab and in Film mode).
  - **Look**: Auto (follows your device), Light or Dark.
  - **Finger limits**: how far each finger may close (0–90°). They start at ours; see *Safety* below.
  - **PIN** (optional): with a PIN, only browsers that entered it can move the hand or see the robot’s camera.
- For a camera mounted upside down there’s a switch, and a **Brightness** slider for low light.
- A **Shut down the Pi** button, so you can switch the Pi off safely from your phone.

## What you need

- An **Amazing Hand**, built, with its **Waveshare Bus Servo Adapter (A)** and a **5 V** power supply for it
  (5 V only: more burns out the motors). Jumpers on **B** (USB). Connect the adapter by USB with a
  **USB-A to USB-C data cable**.
- A **Raspberry Pi** (2 or newer, Raspberry Pi OS) with its own good power supply, **or a Mac** (or Linux PC).
- Optional: a **USB webcam** for the robot’s eyes. A webcam is the Pi’s biggest power draw: if it drops off, use a
  stronger supply or a powered USB hub.
- Internet in the browser: the hand finder (MediaPipe) and the 3D view load from the web.

## Install on a Raspberry Pi

Plug the hand’s adapter into the Pi, then on the Pi run:

```sh
curl -fsSL https://github.com/BBASHI-Labs/georges-hand/archive/refs/heads/main.tar.gz | tar xz && cd georges-hand-main && ./install.sh
```

It asks for your password once, then prints the address to open, e.g. **http://raspberrypi.local:8765**, on any
computer or phone on the same network. It starts by itself every time the Pi does.

To update later, run the same line again.

## Run it on a Mac

```sh
curl -fsSL https://github.com/BBASHI-Labs/georges-hand/archive/refs/heads/main.tar.gz | tar xz && cd georges-hand-main
python3 -m pip install --user pyserial
python3 server.py auto
```

Then open **http://127.0.0.1:8765**. `auto` finds the adapter by itself. No hand yet? `python3 server.py fake`
runs the page with only the 3D hand.

## Safety

This moves real motors. Please read this before you plug it in.

- **5 V only** for the servo board. A higher voltage burns out the motors.
- **Keep your fingers out of the hand while it moves.** The joints can pinch.
- **Not a toy for small children**, and don't leave it moving unattended.
- **Finger limits**: every pose is kept inside them. They start at ours (index and middle 90°, ring 70°, thumb 24°).
  Your hand may allow a little more or need a little less: change them in ⚙ Settings, a few degrees at a time, and
  lower a limit if that finger presses against another. A motor that stays more than 10° off its target for over a
  second is told to stay put, so it stops pushing.
- **Gentle grip helps, it does not promise**: its levels (at the top of `server.py`: `GRIP`, `WARM`, `HOT`) are our
  first settings from one hand. Start on Gentle with something soft, and watch your motors' temperatures.
- If anything sounds wrong (buzzing, clicking, a motor getting hot): press **Relax (all limp)** or unplug the 5 V supply.
- You use it at your own risk: the software comes with no warranty (see the [licence](LICENSE)).

## Good to know

- The page answers on your **home network only**, with no password unless you set a PIN in Settings: without one,
  anyone on that network can move the hand.
- The Pi only passes on the camera’s pictures; your browser finds the hand in them.
- Motor IDs 1–8: index 1–2, middle 3–4, ring 5–6, thumb 7–8 (the Amazing Hand’s own numbering).
- `scan.py <port>` lists the motors that answer (moves nothing); `wiggle.py <port>` moves each motor a little and
  back; `pose.py <port> open|close|peace|relax` sets a pose.

## Credits

The Amazing Hand is designed by [Pollen Robotics](https://github.com/pollen-robotics/AmazingHand) and is open source;
the pose angles follow their demo. This app is an independent project by BBASHI Labs, not made or endorsed by Pollen
Robotics. Hand tracking by Google’s MediaPipe, 3D by three.js.

Free to use and change: [MIT licence](LICENSE).

## Support

George’s Hand is free. If it made you smile, help build the next one:

- [Buy George a coffee](https://ko-fi.com/bbashilabs) (no GitHub account needed)
