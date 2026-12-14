# Developer notes

The site is one file, `index.html`, so it works from GitHub Pages or any static host with nothing to install.
`dev/` holds the same code split into parts, plus the tests. Edit the parts, then rebuild the page:

```
python3 dev/build.py
```

## Parts

- `src/core.js`: everything that does not touch the screen: packing and SHA-256 check, the spoken-word code, the sound modem (tones, Reed-Solomon, CRC-32) and the listener that turns microphone samples back into pieces. It also loads in Node for the tests.
- `src/ui.js`: buttons, microphone, speakers, speech recognition and messages.
- `src/body.html`, `src/style.css`, `src/extra.css`: the page itself.

## Tests (need Node 18+ and Python 3 with numpy)

```
node dev/tests/rs_test.js dev/src/core.js     # Reed-Solomon repair and refusal, 9,000 random cases
bash dev/tests/room_tests.sh                   # 69 simulated rooms for Fast/Normal/Safe, about 15 minutes
bash dev/tests/turbo_rooms.sh                  # Turbo in close-range rooms (both Turbo levels), under a minute
bash dev/tests/noise_only.sh                   # silence, hiss and whistles must give 0 pieces
```

`room_tests.sh` plays `tests/small.txt` through `degrade.py`, which imitates a laptop speaker, distortion at high volume, room echo,
background chatter or hiss, the two laptops' clocks running at slightly different speeds, and microphones from 16 to 48 kHz.

`e2e.js` runs the real `index.html` in a simulated browser (jsdom, `npm install jsdom`) with a fake speaker and microphone:

```
node dev/tests/e2e.js send index.html dev/tests/small.txt normal /tmp/send.wav     # or turbo
python3 dev/tests/degrade.py /tmp/send.wav /tmp/room.wav 5 0.6 -200 44100 0.05 7 drr=3 babble
node dev/tests/e2e.js receive index.html /tmp/room.wav dev/tests/small.txt
node dev/tests/e2e.js speech index.html dev/tests/small.txt
```
