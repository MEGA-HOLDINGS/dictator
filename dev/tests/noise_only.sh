#!/bin/bash
cd "$(dirname "$0")"; CORE=${CORE:-../src/core.js}
# False alarm check: recordings with only silence, hiss or whistles, no CodeCast sound. Must find 0 pieces.
python3 - <<'P'
import numpy as np,wave
sr=48000;n=sr*120;rng=np.random.default_rng(3)
x=np.zeros(n)
def w(name,y):
    y=np.clip(y,-1,1);f=wave.open(name,'wb');f.setnchannels(1);f.setsampwidth(2);f.setframerate(sr);f.writeframes((y*32767).astype(np.int16).tobytes());f.close()
w('/tmp/silence.wav',x+1e-5*rng.standard_normal(n))
w('/tmp/white.wav',0.2*rng.standard_normal(n))
t=np.arange(n)/sr
# whistle-like sweeps and steady tones in the data and start-tone ranges
w('/tmp/tones.wav',0.3*np.sin(2*np.pi*(1000+800*np.sin(2*np.pi*0.3*t))*t)+0.2*np.sin(2*np.pi*1180*t)*(np.sin(2*np.pi*0.5*t)>0)+0.2*np.sin(2*np.pi*925*t)*(np.sin(2*np.pi*0.7*t)>0.6)+0.2*np.sin(2*np.pi*800*t)*(np.sin(2*np.pi*1.1*t)>0.7))
P
for f in /tmp/silence.wav /tmp/white.wav /tmp/tones.wav; do echo "$f: $(node receive.js $CORE $f)"; done
