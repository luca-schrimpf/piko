# Mischt Sprache, Geräusche und Musik. Die Musik weicht der Sprache aus. Ergebnis: ton/mischung.wav und ohne Sprache ton/ohne-sprache.wav.
import subprocess, wave, json, re
from pathlib import Path
import numpy as np
D = Path(__file__).parent; SR = 48000
def read(p): w = wave.open(str(p)); x = np.frombuffer(w.readframes(w.getnframes()), '<i2').astype(float) / 32768; return x.reshape(-1, w.getnchannels()).mean(1)
def write(p, x): w = wave.open(str(p), 'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((np.repeat(np.clip(x, -1, 1)[:, None], 2, 1) * 32767).astype('<i2').tobytes()); w.close()
v = read(D / 'sprache.wav'); n = len(v); G = dict(stempel=.7, kasse=.42, papier=.4, uhr=.6, teller=.6, effekte=.65, raumton=1.0, musik=.34)
fit = lambda x: np.pad(x, (0, max(0, n - len(x))))[:n]
k = int(.05 * SR); e = np.sqrt(np.convolve(v ** 2, np.ones(k) / k, 'same')); on = np.clip(e / .03, 0, 1); k2 = int(.18 * SR); on = np.convolve(on, np.hanning(k2) / np.hanning(k2).sum(), 'same')
bed = sum(fit(read(D / 'spuren' / f'{s}.wav')) * g * ((1 - .62 * on) if s == 'musik' else (1 - .3 * on)) for s, g in G.items())
vr = v / np.sqrt(np.mean(v[e > .01] ** 2)) * .16
def master(x, out, goal):
    write(D / 'roh.wav', x / max(1, np.abs(x).max()) * .98); r = subprocess.run(['ffmpeg', '-hide_banner', '-i', D / 'roh.wav', '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], capture_output=True, text=True).stderr
    i = float(json.JSONDecoder().raw_decode(r[r.rindex('{'):])[0]['input_i']); subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', D / 'roh.wav', '-af', f'volume={goal - i:.2f}dB,alimiter=limit=0.84:attack=3:release=60:level=false', '-ar', '48000', '-c:a', 'pcm_s16le', out], check=True); (D / 'roh.wav').unlink()
master(vr + bed, D / 'mischung.wav', -14); master(bed, D / 'ohne-sprache.wav', -20)
for f in ('mischung.wav',): print(re.findall(r'(?:I|Peak): +-?[\d.]+ \w+', subprocess.run(['ffmpeg', '-hide_banner', '-i', D / f, '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True).stderr)[-2:])
