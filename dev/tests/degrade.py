# Simulates the air path from one laptop's speaker to another laptop's microphone.
# usage: python3 degrade.py in.wav out.wav snr_db rt60 drift_ppm out_sr gain seed [babble]
import sys, wave, numpy as np
src,dst=sys.argv[1],sys.argv[2]; snr=float(sys.argv[3]); rt60=float(sys.argv[4]); ppm=float(sys.argv[5]); osr=int(sys.argv[6]); gain=float(sys.argv[7]); seed=int(sys.argv[8]); babble='babble' in sys.argv[9:]
DRR=float(next((a[4:] for a in sys.argv[9:] if a.startswith('drr=')),'6'))
rng=np.random.default_rng(seed)
w=wave.open(src); sr=w.getframerate(); x=np.frombuffer(w.readframes(w.getnframes()),dtype='<i2').astype(np.float64)/32768; w.close()
def fftconv(a,b):
    n=1<<int(np.ceil(np.log2(len(a)+len(b)-1))); return np.fft.irfft(np.fft.rfft(a,n)*np.fft.rfft(b,n),n)[:len(a)+len(b)-1]
# 1. small laptop speaker: weak below ~400 Hz and above ~6 kHz, plus a resonance bump around 2.6 kHz
f=np.fft.rfftfreq(len(x),1/sr); H=(f/400)**2/(1+(f/400)**2)/(1+(f/6000)**4)*(1+0.6*np.exp(-((f-2600)/500)**2))
x=np.fft.irfft(np.fft.rfft(x)*H,len(x))
x=np.tanh(1.6*x)/np.tanh(1.6)   # speaker distortion at high volume
# 2. room echo: direct sound + early reflections + decaying reverberant tail (RT60 seconds)
if rt60>0:
    L=int(rt60*sr); t=np.arange(L)/sr; ir=rng.standard_normal(L)*np.exp(-6.9*t/rt60); ir[0]=0; ir*=np.sqrt(10**(-DRR/10)/np.sum(ir**2)); ir[0]=1.0
    for d,a in [(0.004,0.5),(0.009,-0.35),(0.017,0.25)]: ir[int(d*sr)]+=a
    x=fftconv(x,ir)
# 3. different sound-card clocks: resample to the mic's rate, with a small clock error (ppm)
ratio=osr/sr*(1+ppm*1e-6); n=int(len(x)*ratio); ti=np.arange(n)/ratio; i0=np.floor(ti).astype(int); fr=ti-i0; i0=np.clip(i0,0,len(x)-2)
x=x[i0]*(1-fr)+x[i0+1]*fr
# 4. background noise at the chosen signal-to-noise ratio (white + hum + optional people talking)
sig=np.sqrt(np.mean(x[np.abs(x)>1e-3]**2))
noise=rng.standard_normal(n)
if babble:  # speech-like noise: noise shaped to voice frequencies, switching on and off like syllables
    fb=np.fft.rfftfreq(n,1/osr); S=np.exp(-((fb-500)/700)**2)+0.3*np.exp(-((fb-2500)/1200)**2)
    v=np.fft.irfft(np.fft.rfft(rng.standard_normal(n))*S,n); env=np.repeat(rng.random(n//2400+1)>0.4,2400)[:n]*1.0
    noise=0.5*noise/np.std(noise)+v/np.std(v)*env*1.4
noise=noise/np.std(noise)*sig/(10**(snr/20)); noise+=0.02*sig*np.sin(2*np.pi*60*np.arange(n)/osr)
y=np.clip((x+noise)*gain,-1,1)
out=wave.open(dst,'wb'); out.setnchannels(1); out.setsampwidth(2); out.setframerate(osr); out.writeframes((y*32767).astype('<i2').tobytes()); out.close()
print(f"channel: snr={snr}dB rt60={rt60}s drr={DRR}dB drift={ppm}ppm mic_rate={osr} gain={gain} babble={babble}")
