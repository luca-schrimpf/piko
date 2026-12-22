# Misst Aufnahmen: Tonhöhe, Lebendigkeit, Text, Wortzeiten. Aufruf: messen.py <modell> dateien…
import sys,subprocess,glob,os,numpy as np
from faster_whisper import WhisperModel
def load(p):
    return pcm16(p).astype(float),16000
def pcm16(p):
    return np.frombuffer(subprocess.run(['ffmpeg','-v','error','-i',p,'-ac','1','-ar','16000','-f','f32le','-'],capture_output=True,check=True).stdout,np.float32)
def f0(x,r):
    out=[];n=int(r*.04)
    for i in range(0,len(x)-n*2,int(r*.02)):
        s=x[i:i+n*2]*np.hanning(n*2)
        if np.sqrt((s**2).mean())<.012: continue
        S=np.fft.rfft(s,8*n); a=np.fft.irfft(abs(S)**2)[:n]; lo,hi=int(r/600),int(r/90); k=lo+a[lo:hi].argmax()
        if a[k]>.45*a[0]: out.append(r/k)
    return np.array(out or [0])
def model(name='small'):
    p=glob.glob(os.path.expanduser(f'~/.cache/huggingface/hub/models--Systran--faster-whisper-{name}/snapshots/*'))[0]
    return WhisperModel(p,device='cpu',compute_type='int8',cpu_threads=8)
if __name__=='__main__':
    m=model()
    for p in [a for a in sys.argv[1:] if a!='-w']:
        x,r=load(p); f=f0(x,r); seg,_=m.transcribe(pcm16(p),language='en',beam_size=3,word_timestamps=True); seg=list(seg)
        t=' '.join(s.text.strip() for s in seg)
        if '-w' in sys.argv: print('   ',' '.join(f"{w.word.strip()}@{w.start:.2f}-{w.end:.2f}" for s in seg for w in s.words))
        print(f"{os.path.basename(p):22s} {len(x)/r:5.2f}s F0 {np.median(f):4.0f} Hz ±{np.std(12*np.log2(f/np.median(f)+1e-9)):.1f}ht pegel {20*np.log10(np.sqrt((x**2).mean())+1e-9):.0f}dB | {t}")
