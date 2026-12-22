# Schneidet die Aufnahmen zusammen, misst Wortzeiten und schreibt src/zeiten.json. Aufruf: 1-sprache.py [ersatz]
import sys,json,re,os,numpy as np
here=os.path.dirname(os.path.abspath(__file__));root=os.path.dirname(here);sys.path.insert(0,root+'/stimmen')
import subprocess,wave
from messen import model
R=48000;key='ersatz' if 'ersatz' in sys.argv else 'aufnahme'
d=json.load(open(root+'/skript.json'))
def load(p,r=R): return np.frombuffer(subprocess.run(['ffmpeg','-v','error','-i',p,'-ac','1','-ar',str(r),'-af','highpass=f=70','-f','f32le','-'],capture_output=True,check=True).stdout,np.float32).copy()
def save(p,x):
    w=wave.open(p,'wb');w.setnchannels(1);w.setsampwidth(2);w.setframerate(R);w.writeframes((np.clip(x,-1,1)*32767).astype(np.int16).tobytes());w.close()
def env(x,h=480): n=len(x)//h;return np.sqrt((x[:n*h].reshape(n,h)**2).mean(1)+1e-12)
def tighten(x):
    # Stille am Rand weg, lange Pausen im Satz auf 0,3 s kürzen (Atem und Wortenden bleiben)
    e=env(x);on=e>max(.004,e.max()*.035);i=np.where(on)[0];a=max(0,i[0]-3);b=min(len(e),i[-1]+9);keep=[];q=0
    for k in range(a,b):
        q=0 if on[k] else q+1
        run=q
        if run>0:
            j=k
            while j<b and not on[j]: j+=1
            total=j-k+run-1
        if run==0 or total<=30 or run<=18 or run>total-12: keep.append(k)
    out=[];last=None;f=240
    for k in keep:
        s=x[k*480:(k+1)*480].copy()
        if last is not None and k!=last+1 and out: out[-1][-f:]*=np.linspace(1,0,f);s[:f]*=np.linspace(0,1,f)
        out.append(s);last=k
    y=np.concatenate(out);y[:f]*=np.linspace(0,1,f);y[-f*3:]*=np.linspace(1,0,f*3);return y
def level(x):
    e=env(x);a=e[e>e.max()*.12];x=x*(10**(-17/20)/np.sqrt((a**2).mean()))
    return np.tanh(x*1.05)/1.05 # Spitzen weich begrenzen
norm=lambda w:{'12':'twelve','10':'ten','9':'nine','30':'thirty'}.get(re.sub(r'\W','',w.lower()),re.sub(r'\W','',w.lower()))
def align(text,heard,length):
    # Text aus dem Skript, Zeiten aus der Aufnahme; was anders geschrieben ist, teilt sich die Lücke
    S=text.split();out=[None]*len(S);i=j=0
    while i<len(S):
        if j<len(heard) and norm(S[i])==norm(heard[j][0]): out[i]=heard[j][1:];i+=1;j+=1;continue
        a=b=None
        for n in range(1,8):
            for u in range(0,n+1):
                v=n-u
                if i+u<len(S) and j+v<len(heard) and norm(S[i+u])==norm(heard[j+v][0]): a,b=u,v;break
            if a is not None: break
        if a is None: a,b=len(S)-i,len(heard)-j
        t0=heard[j][1] if j<len(heard) and b else (out[i-1][1] if i else 0);t1=heard[j+b-1][2] if b else t0+.2*a
        W=[len(w)+1.5 for w in S[i:i+a]];c=t0
        for k,w in enumerate(W): e=c+(t1-t0)*w/sum(W);out[i+k]=(c,e);c=e
        i+=a;j+=b
    return [(w,round(a,3),round(b,3)) for w,(a,b) in zip(S,out)]
m=model('small');T=0;parts=[];words=[];lines=[]
for z in d['zeilen']:
    x=level(tighten(load(root+'/'+z[key])));save(f"{here}/zeile-{z['id']}.wav",x)
    seg,_=m.transcribe(load(f"{here}/zeile-{z['id']}.wav",16000),language='en',beam_size=3,word_timestamps=True);H=[(w.word.strip(),w.start,w.end) for s in seg for w in s.words]
    T+=z['pause'];L=len(x)/R;st=set(z['betont'].split());al=align(z['text'],H,L)
    # Whisper lässt das erste Wort zu früh beginnen: auf den hörbaren Anfang ziehen
    e=env(x);first=float(np.argmax(e>e.max()*.12)/100)
    al[0]=(al[0][0],max(al[0][1],first),al[0][2])
    for w,a,b in al: words.append(dict(text=w,start=round(T+a,3),end=round(T+min(b,L),3),who=z['figur'],line=z['id'],stress=re.sub(r"[^\w']",'',w.lower()) in st))
    lines.append(dict(id=z['id'],who=z['figur'],szene=z['szene'],start=round(T,3),end=round(T+L,3)));parts.append((T,x));print(z['id'],f"{T:6.2f}–{T+L:6.2f}",' '.join(f"{w}@{a:.2f}" for w,a,b in al));T+=L
total=round((T+d['nachlauf'])*30)/30;mixd=np.zeros(int(total*R)+1)
for t,x in parts: i=int(t*R);mixd[i:i+len(x)]+=x[:len(mixd)-i]
save(here+'/sprache.wav',mixd);lv=env(mixd);lv=lv/np.percentile(lv[lv>.01],95)
json.dump(dict(dauer=total,stimmen='lokal (Ersatz)' if key=='ersatz' else 'ElevenLabs',zeilen=lines,woerter=words,pegel=[round(float(min(1,v)),3) for v in lv]),open(root+'/src/zeiten.json','w'))
print('Dauer',total)
