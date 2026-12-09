#!/bin/sh
# George's Hand: install on a Raspberry Pi (Raspberry Pi OS, any model from the Pi 2 on) or another Debian-based
# Linux machine, so the page starts at boot and answers on your network at http://<this-machine>.local:8765.
# Run it from the unpacked folder: ./install.sh   (safe to run again, e.g. after an update)
#
# What it does: installs pyserial and v4l-utils, lets you use the USB adapter (the dialout group), copies the page
# to ~/georges-hand, and adds a "georges-hand" service. For the page's "Shut down the Pi" button it also allows
# your user to run exactly `systemctl poweroff` without a password, and nothing else.
# Leave that out with:  ./install.sh --no-shutdown-button
set -e
cd "$(dirname "$0")"
ME="$(id -un)"
DIR="$HOME/georges-hand"

echo "Installing what it needs (asks for your password once)…"
sudo apt-get update -qq
sudo apt-get install -y -qq python3-serial v4l-utils curl >/dev/null
id -nG "$ME" | grep -qw dialout || sudo usermod -aG dialout "$ME"

mkdir -p "$DIR"
cp -r server.py pose.py scan.py wiggle.py app "$DIR/"

sudo tee /etc/systemd/system/georges-hand.service >/dev/null <<EOF
[Unit]
Description=George's Hand (AmazingHand control page)
After=network-online.target
Wants=network-online.target

[Service]
User=$ME
WorkingDirectory=$DIR
ExecStart=/usr/bin/python3 $DIR/server.py auto 8765 0.0.0.0
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

if [ "$1" = "--no-shutdown-button" ]; then
  sudo rm -f /etc/sudoers.d/georges-hand
else
  echo "$ME ALL=(root) NOPASSWD: /usr/bin/systemctl poweroff" | sudo tee /etc/sudoers.d/georges-hand >/dev/null
  sudo chmod 440 /etc/sudoers.d/georges-hand
  sudo visudo -cq
fi

sudo systemctl daemon-reload
sudo systemctl enable georges-hand >/dev/null 2>&1
sudo systemctl restart georges-hand
sleep 3
if systemctl is-active --quiet georges-hand; then
  echo
  echo "George's Hand is running. Open this on a computer or phone on the same network:"
  echo "  http://$(hostname).local:8765"
  echo "(or http://$(hostname -I | cut -d' ' -f1):8765)"
else
  echo "It didn't start. See why with:  journalctl -u georges-hand -n 30"
  exit 1
fi
