// WAV in and out (no AVFoundation): 16-bit mono WAV like LocalSpeech.wav, and reading PCM/float WAV files as mono
// floats at a given sample rate (Pocket TTS's voice recordings).

export function encodeWav(samples: Float32Array | number[], sampleRate: number): Buffer {
  const n = samples.length
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0, 'ascii'); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8, 'ascii')
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii'); buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) {
    const s = samples[i]
    const v = Number.isFinite(s) ? Math.max(-1, Math.min(1, s)) : 0
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2)
  }
  return buf
}

/** Mono floats at `targetRate`, at most `maxSeconds` long. Throws on formats other than PCM 8/16/24/32 or float32. */
export function decodeWav(data: Buffer, targetRate: number, maxSeconds = Infinity): Float32Array {
  if (data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Die Stimmaufnahme ist keine WAV-Datei.')
  let off = 12, fmt = 1, channels = 1, rate = 44100, bits = 16
  let start = -1, length = 0
  while (off + 8 <= data.length) {
    const id = data.toString('ascii', off, off + 4)
    const size = data.readUInt32LE(off + 4)
    const body = off + 8
    if (id === 'fmt ') {
      fmt = data.readUInt16LE(body); channels = data.readUInt16LE(body + 2); rate = data.readUInt32LE(body + 4); bits = data.readUInt16LE(body + 14)
      if (fmt === 0xfffe && size >= 26) fmt = data.readUInt16LE(body + 24) // WAVE_FORMAT_EXTENSIBLE: sub format
    } else if (id === 'data') {
      start = body; length = Math.min(size, data.length - body); break
    }
    off = body + size + (size % 2)
  }
  if (start < 0) throw new Error('Die Stimmaufnahme ist leer.')
  const bytes = bits / 8
  const frames = Math.min(Math.floor(length / (bytes * channels)), Math.floor(maxSeconds * rate))
  const mono = new Float32Array(frames)
  const read = (p: number): number => {
    if (fmt === 3 && bits === 32) return data.readFloatLE(p)
    if (bits === 16) return data.readInt16LE(p) / 32768
    if (bits === 24) return data.readIntLE(p, 3) / 8388608
    if (bits === 32) return data.readInt32LE(p) / 2147483648
    if (bits === 8) return (data.readUInt8(p) - 128) / 128
    throw new Error('Die Stimmaufnahme hat ein unbekanntes Format.')
  }
  for (let f = 0; f < frames; f++) {
    let sum = 0
    for (let c = 0; c < channels; c++) sum += read(start + (f * channels + c) * bytes)
    mono[f] = sum / channels
  }
  return resample(mono, rate, targetRate)
}

/** Linear resampling with a simple low-pass when going down (good enough for a voice reference). */
export function resample(input: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return input
  let src = input
  if (to < from) {
    // Box filter over the ratio, against aliasing.
    const w = Math.max(1, Math.round(from / to))
    if (w > 1) {
      src = new Float32Array(input.length)
      let acc = 0
      for (let i = 0; i < input.length; i++) {
        acc += input[i]
        if (i >= w) acc -= input[i - w]
        src[i] = acc / Math.min(i + 1, w)
      }
    }
  }
  const outLen = Math.floor(src.length * to / from)
  const out = new Float32Array(outLen)
  const ratio = from / to
  for (let i = 0; i < outLen; i++) {
    const x = i * ratio
    const i0 = Math.floor(x), i1 = Math.min(src.length - 1, i0 + 1)
    const t = x - i0
    out[i] = src[i0] * (1 - t) + src[i1] * t
  }
  return out
}

/** Loudness of PCM samples in `count` bars (0…1), loudest = 1, with a gentle curve (Waveform in VoiceNoteCard.swift). */
export function bars(samples: Float32Array, count: number): number[] {
  if (samples.length < count) return []
  const slice = Math.floor(samples.length / count)
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    let sum = 0
    for (let j = i * slice; j < (i + 1) * slice; j++) sum += samples[j] * samples[j]
    out.push(Math.sqrt(sum / slice))
  }
  const loudest = Math.max(...out)
  return loudest > 0 ? out.map((b) => Math.pow(b / loudest, 0.7)) : out
}
