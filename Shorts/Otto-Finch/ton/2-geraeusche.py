# Alle Geräusche und die Musik, vollständig berechnet (keine fremden Aufnahmen). Ergebnis: ton/spuren/*.wav, 48 kHz.
import json, wave, sys
from pathlib import Path
import numpy as np
D = Path(__file__).parent; SR = 48000; OUT = D / 'spuren'; OUT.mkdir(exist_ok=True)
Z = json.loads((D.parent / 'src/zeiten.json').read_text()); N = int(round(Z['dauer'] * SR)); rng = np.random.default_rng(7)
T = lambda s: np.arange(int(s * SR)) / SR
def filt(x, lo=None, hi=None):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR); g = np.ones_like(f)
    if lo: g *= 1 / np.sqrt(1 + (lo / np.maximum(f, 1)) ** 4)
    if hi: g *= 1 / np.sqrt(1 + (f / hi) ** 4)
    return np.fft.irfft(X * g, len(x))
noise = lambda s, lo=None, hi=None: (lambda x: x / (np.abs(x).max() + 1e-9))(filt(rng.standard_normal(int(s * SR)), lo, hi))
env = lambda t, a, d: np.minimum(1, t / a) * np.exp(-t / d)
class Spur:
    def __init__(s): s.x = np.zeros(N + 4 * SR)
    def add(s, at, y, g=1.0):
        i = int(at * SR); s.x[i:i + len(y)] += g * y
    def save(s, name, wrap=False):
        x = s.x[:N].copy(); k = int(.01 * SR); x[-k:] *= np.linspace(1, 0, k)
        with wave.open(str(OUT / f'{name}.wav'), 'wb') as w: w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes((np.clip(x, -1, 1) * 32767).astype('<i2').tobytes())
def bell(f, d, g=1): t = T(d * 3); return g * sum(a * np.sin(2 * np.pi * f * r * t) * np.exp(-t / (d / (r ** .6))) for r, a in ((1, 1), (2.76, .5), (5.4, .25), (8.9, .1))) * np.minimum(1, t / .001)
def whoosh(d, lo=300, hi=2600): t = T(d); return noise(d, lo, hi) * np.sin(np.pi * t / d) ** 2
def thump(f, d): t = T(d * 5); return np.sin(2 * np.pi * (f * t + f * .6 * .03 * (1 - np.exp(-t / .03)))) * np.exp(-t / d) * np.minimum(1, t / .001)
def paper(d, k=14): 
    t = T(d); e = sum(np.exp(-((t - c) / .012) ** 2) * rng.uniform(.3, 1) for c in rng.uniform(.02, d - .02, k)); return noise(d, 1800, 9000) * np.minimum(1, e) * .8
def pop(f0=320, f1=760, d=.09): t = T(d); f = f0 + (f1 - f0) * t / d; return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.sin(np.pi * t / d) ** .6
tick = lambda hi: noise(.03, 1500, 7000) * np.exp(-T(.03) / .004) * .8 + np.sin(2 * np.pi * (2300 if hi else 1750) * T(.03)) * np.exp(-T(.03) / .006) * .5

st = Spur(); st.add(.235, thump(88, .07), .9); st.add(.235, noise(.09, 200, 3500) * np.exp(-T(.09) / .014), .75); st.add(.12, whoosh(.13), .16); st.add(.5, whoosh(.3, 400, 1800), .1); st.add(53.55, whoosh(.45, 300, 1700), .14); st.save('stempel')
k = Spur()
for a, g in ((2.62, .3), (52.62, .55)): k.add(a, bell(2093, .42), g); k.add(a + .07, bell(2637, .5), g * .8)
k.add(52.6, thump(140, .03), .4); k.add(52.66, noise(.12, 300, 2500) * np.exp(-T(.12) / .03), .3); k.save('kasse')
p = Spur()
for a in np.arange(1.7, 2.65, .235): p.add(a, paper(.12, 5), .35)
p.add(23.32, paper(.35, 22), .55); p.add(23.75, paper(.3, 16), .45); p.add(24.5, paper(.5, 14), .15); p.add(25.6, paper(.9, 18), .13); p.add(31.98, paper(.22, 12), .45); p.add(40.5, paper(.35, 12), .25); p.add(42.34, paper(.25, 18), .5); p.save('papier')
u = Spur()
for i in range(2): u.add(7.74 + i, tick(i % 2 == 0), .75)
for i in range(3): u.add(25.57 + i * .5, tick(i % 2 == 0), .9)
for i in range(4): u.add(38.45 + i * .5, tick(i % 2 == 0), .22)
u.save('uhr')
t_ = Spur(); t_.add(52.55, bell(1480, .16), .5); t_.add(52.55, bell(3320, .1), .3); t_.add(52.552, thump(230, .03), .35); t_.add(52.75, bell(1480, .1), .22); t_.save('teller')
e = Spur()
for a, g in ((5.56, .6), (5.86, .3), (6.12, .28), (6.4, .22)): e.add(a, noise(.09, 900, 6000) * np.exp(-T(.09) / .02) * (.6 + .4 * np.sign(np.sin(2 * np.pi * 70 * T(.09)))), g)
q = T(1.05); f = 520 + 160 * np.sin(np.pi * q / 1.05) + 25 * np.sin(2 * np.pi * 11 * q); e.add(9.72, np.sin(2 * np.pi * np.cumsum(f) / SR) * np.sin(np.pi * q / 1.05) * (.6 + .4 * np.sin(2 * np.pi * 23 * q)), .07); e.add(9.7, whoosh(1.1, 200, 1300), .2); e.add(10.8, thump(120, .05), .3)
for i in range(4): e.add(12.78 + i * .37, thump(105, .035), .3)
for a in (15.05, 18.98): e.add(a, pop(), .16)
e.add(18.4, whoosh(.22), .22); e.add(18.95, whoosh(.16, 500, 3500), .16); e.add(21.95, bell(988, .3), .14); e.add(21.95, bell(740, .4), .14)
for i in range(8): e.add(27.02 + i * .1653, thump(150 + 20 * (i % 2), .025), .28)
for i in range(11): e.add(28.15 + i * .1496, thump(135 + 25 * (i % 2), .025), .28)
z = T(.16)
for a in (28.3, 28.75, 29.2, 30.9): e.add(a, np.sin(2 * np.pi * np.cumsum(900 + 500 * np.sin(np.pi * z / .16)) / SR) * np.sin(np.pi * z / .16) ** 2, .07)
for a in np.concatenate([np.arange(32.98, 33.5, .075), [33.7, 33.78, 33.95]]): e.add(a, bell(rng.uniform(3600, 5600), .07), .1 * rng.uniform(.5, 1))
e.add(38.75, pop(520, 380, .1), .16); e.add(39.1, pop(420, 300, .1), .16); g = T(.2); e.add(39.98, np.sin(2 * np.pi * np.cumsum(190 - 90 * g / .2 + 120 * (g > .12)) / SR) * np.sin(np.pi * g / .2), .4)
e.add(42.5, bell(1319, .5), .26); e.add(42.72, bell(1047, .7), .26); e.add(42.62, whoosh(.45, 200, 1500), .2); e.add(48.15, whoosh(1.0, 200, 1700), .22); e.save('effekte')
r = Spur(); r.add(0, filt(rng.standard_normal(N), 90, 420) * 1.0, .012); r.x[:N] += filt(rng.standard_normal(N), 1500, 6000) * .0012; r.save('raumton')

# Musik: gezupfte Töne und Marimba, 116 Schläge je Minute, C-Dur mit frechem Halbton. Bei der Nugget-Frage bricht sie ab.
def pluck(f, d=.5):
    n = int(SR / f); b = filt(np.concatenate([rng.uniform(-1, 1, n), np.zeros(max(0, 256 - n))]), None, 3800)[:n]; m = int(d * SR); y = np.empty(m); buf = b.copy(); i = 0
    while i < m: k_ = min(n, m - i); y[i:i + k_] = buf[:k_]; buf = .494 * (buf + np.roll(buf, 1)); i += n
    return y / (np.abs(y).max() + 1e-9) * np.minimum(1, (m - np.arange(m)) / (.03 * SR))
def marimba(f, d=.22): t = T(d * 4); return (np.sin(2 * np.pi * f * t) + .28 * np.sin(2 * np.pi * 3.93 * f * t) * np.exp(-t / .03)) * env(t, .002, d)
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
B = 60 / 116; m = Spur(); C = [(48, 64, 67, 72), (45, 64, 69, 72), (41, 65, 69, 72), (43, 65, 67, 71)]
MEL = [[(0, 76), (.5, 79), (1.5, 76), (2, 72), (3, 74), (3.5, 75)], [(0, 76), (1, 72), (1.5, 69), (2.5, 72), (3, 71)], [(0, 69), (.5, 72), (1, 77), (2, 76), (2.5, 74), (3.5, 72)], [(0, 74), (1, 71), (1.5, 67), (2.5, 68), (3, 69), (3.5, 71)]]
def play(a, b, bar=0, full=True):
    t = a
    while t < b - .05:
        c = C[bar % 4]
        for beat, note, g in ((0, c[0], .5), (2, c[0] + 7 if bar % 4 != 3 else c[0] - 5, .42)): 
            if t + beat * B < b: m.add(t + beat * B, pluck(hz(note), .55), g)
        for beat in (1, 3):
            if t + beat * B < b: [m.add(t + beat * B + i * .006, pluck(hz(n), .22), .17) for i, n in enumerate(c[1:])]
        if full and (bar // 4) % 2 == 0 or not full and bar % 2 == 0: 
            for beat, n in MEL[bar % 4]:
                if t + beat * B < b: m.add(t + beat * B, marimba(hz(n)), .24)
        for i in range(8):
            if t + i * B / 2 < b: m.add(t + i * B / 2 + (.018 if i % 2 else 0), noise(.04, 5000, 12000) * np.exp(-T(.04) / .01), .05 if i % 2 else .028)
        t += 4 * B; bar += 1
    return t
play(.26, 35.7); i = int(35.72 * SR); m.x[i:i + int(.09 * SR)] *= np.linspace(1, 0, int(.09 * SR)); m.x[i + int(.09 * SR):] = 0
play(40.46, 51.9, 2, False); [m.add(52.62, pluck(hz(n), .9), .3) for n in (48, 60, 64, 67)]; m.add(53.1, pluck(hz(43), .5), .35); m.add(53.6, pluck(hz(47), .5), .3)
m.save('musik'); print('Spuren:', ', '.join(sorted(p.name for p in OUT.glob('*.wav'))))
