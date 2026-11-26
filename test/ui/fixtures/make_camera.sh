#!/bin/sh
# Builds the fake camera video used by approach_test.py (Chrome --use-file-for-fake-video-capture).
# Needs: pip install qrcode pillow ; ffmpeg
cd "$(dirname "$0")"
python3 -c "import qrcode; qrcode.make('SAP-QR-TEST-001 Ventilator ICU-7', box_size=10, border=4).save('sap_scan.png')"
ffmpeg -y -loop 1 -i sap_scan.png -t 4 -r 15 -vf "scale=480:480,pad=640:480:80:0:white,format=yuv420p" cam_sap.y4m
