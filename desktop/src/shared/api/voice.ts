// Channels of the "voice" module (module C: voices, reading aloud, dictation). Mirrors Speech.swift, LocalVoices.swift,
// VoiceMemo.swift and DictationCleanup.swift of the Mac app.

/** Where a voice comes from. Stored on agents as "<engine>:<voice>", e.g. "openai:marin". */
export type VoiceEngine = 'system' | 'openai' | 'elevenlabs' | 'local'

export interface VoiceOption { id: string; name: string }

/** "voicestudio:…" from the time Piko used the VoiceStudio app reads as a Piko voice (VoiceRef.init in Swift). */
export function parseVoiceRef(stored: string): { engine: VoiceEngine; voice: string } {
  const i = stored.indexOf(':')
  const head = i < 0 ? stored : stored.slice(0, i)
  const voice = i < 0 ? '' : stored.slice(i + 1)
  const engine: VoiceEngine = head === 'voicestudio' ? 'local'
    : head === 'system' || head === 'openai' || head === 'elevenlabs' || head === 'local' ? head : 'system'
  return { engine, voice }
}

/**
 * An ElevenLabs voice of a video: "elevenlabs:<id>/<name>". The name travels along, so it can be shown without asking
 * ElevenLabs. Piko's own voices are stored as "<model>/<voice>".
 */
export const elevenStored = (v: VoiceOption): string => `elevenlabs:${v.id}/${v.name.replace(/[\n\r]/g, ' ')}`
export function elevenVoiceOf(stored: string): VoiceOption | null {
  const m = /^elevenlabs:([A-Za-z0-9]+)(?:\/(.*))?$/.exec(stored)
  return m ? { id: m[1], name: m[2] || 'ElevenLabs-Stimme' } : null
}
export interface ElevenVoice extends VoiceOption { detail: string; traits: string; /** ElevenLabs has a free sample. */ preview: boolean }
/** `access`: with the user's API key, through the connection (MCP), or not at all. `left`: credits, null = unknown. */
export interface ElevenStatus { access: 'key' | 'mcp' | null; tier: string; left: number | null }

export const engineLabel = (e: VoiceEngine, platform: string): string => ({
  system: platform === 'darwin' ? 'Mac- und Siri-Stimmen (gratis, offline)' : 'Windows-Stimmen (gratis, offline)',
  openai: 'OpenAI (≈ 1,5 ct pro Minute)',
  elevenlabs: 'ElevenLabs (Credits)',
  local: 'Piko-Stimmen (gratis, offline)'
})[e]

/** OpenAI's built-in voices; marin and cedar sound the most natural. */
export const openAIVoices: VoiceOption[] = [
  { id: 'marin', name: 'Marin – warm, natürlich (empfohlen)' },
  { id: 'cedar', name: 'Cedar – ruhig, natürlich (empfohlen)' },
  { id: 'coral', name: 'Coral – freundlich' },
  { id: 'sage', name: 'Sage – sanft' },
  { id: 'nova', name: 'Nova – hell' },
  { id: 'shimmer', name: 'Shimmer – klar' },
  { id: 'alloy', name: 'Alloy – neutral' },
  { id: 'ash', name: 'Ash – tief' },
  { id: 'ballad', name: 'Ballad – erzählend' },
  { id: 'echo', name: 'Echo – sachlich' },
  { id: 'fable', name: 'Fable – lebhaft' },
  { id: 'onyx', name: 'Onyx – sehr tief' },
  { id: 'verse', name: 'Verse – ausdrucksstark' }
]

/** A Piko voice model as the window sees it (LocalVoices.Model without the file list). */
export const QWEN_REFERENCE_MODEL = 'qwen3-tts-base'
export interface LocalModelInfo {
  id: string
  name: string
  blurb: string
  license: string
  kind: 'supertonic' | 'pocket' | 'kokoro' | 'qwen' | 'qwenDesign' | 'custom'
  languages: string[]
  adjustableSpeed: boolean
  bytes: number
  voices: { id: string; voiceID: string; name: string; detail: string }[]
  installed: boolean
  /** Read from the Mac app's folder (~/Library/Application Support/Piko/Stimmen): usable, not deleted from here. */
  shared: boolean
  /** Added by the user ("Eigenes Modell hinzufügen"). */
  own: boolean
  /** Own model used where it lies (a folder the user picked): removing only takes it off the list. */
  inPlace: boolean
  /** Takes "Stimme beschreiben" and stage directions (Qwen3-TTS, own models). */
  describes: boolean
  supportsReference: boolean
}

export interface VoiceLibraryState {
  installed: string[]
  /** Model id → bytes received so far. */
  downloading: Record<string, number>
  problem: string | null
  /** Local voice id ("pocket-de/alba") of the sample playing. */
  previewing: string | null
  previewLoading: boolean
}

/** A speech recognition model for dictation (Whisper on this computer). */
export interface ListenModelInfo { id: string; name: string; blurb: string; license: string; bytes: number; installed: boolean }

export interface VoiceCatalog {
  hasOpenAIKey: boolean
  hasElevenKey: boolean
  elevenVoices: VoiceOption[]
  elevenProblem: string | null
  local: LocalModelInfo[]
  /** Speech recognition models (Whisper). */
  listen: ListenModelInfo[]
  defaultVoice: string
}

/** What is being read aloud right now (Speaker in Swift). */
export interface SpeakState {
  /** Id of what is being read (a message, a sample); null = quiet. */
  id: string | null
  /** The first audio is still being fetched. */
  preparing: boolean
  /** Last problem with an online voice (Piko then falls back to the system voice). */
  problem: string | null
}

export interface StudioState {
  agentId: string
  recording: boolean
  startedAt: number | null
  /** Expected seconds (for the progress bar). */
  expected: number
  problem: string | null
}

export interface DictationStatus {
  /** Electron accelerator in use, "" = off. */
  accelerator: string
  label: string
  /** Another app already owns the shortcut. */
  conflict: boolean
  /** Mac: Piko may send ⌘V (Bedienungshilfen). Windows: always true. */
  trusted: boolean
  /** Speech recognition in use: Whisper on this computer, OpenAI, or none set up yet. */
  engine: 'local' | 'openai' | null
}

/** Settings → dictation shortcut (DictationShortcut in GlobalHotKeys.swift). Same stored values as on the Mac. */
export type DictationShortcut = 'optionD' | 'controlOptionD' | 'commandD' | 'off'
export const dictationShortcuts: DictationShortcut[] = ['optionD', 'controlOptionD', 'commandD', 'off']
export function dictationShortcutLabel(s: DictationShortcut, platform: string): string {
  const mac = platform === 'darwin'
  switch (s) {
    case 'optionD': return mac ? '⌥ D' : 'Alt+D'
    case 'controlOptionD': return mac ? '⌃⌥ D' : 'Strg+Alt+D'
    case 'commandD': return mac ? '⌘ D' : 'Strg+D'
    case 'off': return 'Aus'
  }
}
export function dictationAccelerator(s: DictationShortcut): string {
  switch (s) {
    case 'optionD': return 'Alt+D'
    case 'controlOptionD': return 'Control+Alt+D'
    case 'commandD': return 'CommandOrControl+D'
    case 'off': return ''
  }
}

/** Starting points for "Stimme beschreiben" (QwenSpeech.templates). */
export const qwenTemplates: { name: string; text: string }[] = [
  { name: 'Natürlich', text: 'Natürlich und entspannt, ruhiges Tempo, wie im Gespräch.' },
  { name: 'Energiegeladen', text: 'Sehr begeistert und schnell, lächelt hörbar, betont Zahlen stark.' },
  { name: 'Storytime', text: 'Ruhig und vertraut, als würde man einer Freundin ein Geheimnis erzählen, mit kurzen Pausen für Spannung.' },
  { name: 'Fakten und Wissen', text: 'Klar und selbstbewusst, mittleres Tempo, leicht erstaunt bei überraschenden Fakten.' },
  { name: 'Comedy', text: 'Locker und ironisch, übertrieben dramatisch bei Pointen.' },
  { name: 'Motivation', text: 'Kraftvoll, langsam und eindringlich, steigert sich zum Schluss.' },
  { name: 'Nachrichten', text: 'Sachlich, deutlich und neutral wie ein Nachrichtensprecher, gleichmäßiges Tempo.' },
  { name: 'ASMR / Chill', text: 'Leise, warm und fast flüsternd, sehr langsam und entspannt.' }
]

/** Settings keys (UserDefaults keys of the Mac app). */
export const voiceKeys = {
  defaultVoice: 'defaultVoice',
  speechRate: 'speechRate',
  elevenVoices: 'elevenVoices',
  /** The ElevenLabs plan as last seen ("free", "starter" …). */
  elevenTier: 'elevenTier',
  dictationShortcut: 'dictationShortcut',
  smartDictation: 'smartDictation',
  smartDictationEngine: 'smartDictationEngine',
  smartDictationAppStyle: 'smartDictationAppStyle',
  smartDictationVocabulary: 'smartDictationVocabulary',
  studioChoice: (agentId: string) => 'voiceStudioChoice.' + agentId,
  studioSpeed: (agentId: string) => 'voiceStudioSpeed.' + agentId,
  studioLanguage: (agentId: string) => 'voiceStudioLanguage.' + agentId,
  studioDescription: (agentId: string) => 'voiceStudioDescription.' + agentId,
  /** Speech recognition: '' = automatic (on this computer when a model is loaded, else OpenAI), 'local', 'openai'. */
  listenEngine: 'listenEngine',
  /** Which Whisper model ('' = the best loaded one). */
  listenModel: 'listenModel',
  /** Language spoken when dictating: '' = system language, 'auto' = let Whisper hear it, or a code like 'de'. */
  listenLanguage: 'listenLanguage'
} as const

/** Keychain account of the ElevenLabs key (VoiceCatalog.elevenAccount). */
export const elevenAccount = 'elevenlabs'

export const audioExtensions = ['mp3', 'm4a', 'wav', 'aac', 'aif', 'aiff', 'caf', 'ogg', 'webm', 'flac']
export const isAudioPath = (p: string): boolean => audioExtensions.includes((p.split('.').pop() ?? '').toLowerCase())

declare module '../ipc' {
  interface Api {
    'voice.catalog': () => Promise<VoiceCatalog>
    /** German and English voices of the operating system (speechSynthesis), best first. */
    'voice.systemVoices': () => Promise<VoiceOption[]>
    'voice.loadElevenVoices': () => Promise<VoiceCatalog>
    /** Reads `text` aloud, or stops if `id` is already being read. `voice` "" = default; `rate` 0 = speed from settings. */
    'voice.toggle': (id: string, text: string, voice: string, rate: number) => Promise<void>
    'voice.stop': () => Promise<void>
    'voice.state': () => Promise<SpeakState>

    'voice.library': () => Promise<VoiceLibraryState>
    'voice.library.download': (modelId: string) => Promise<void>
    'voice.library.cancel': (modelId: string) => Promise<void>
    'voice.library.delete': (modelId: string) => Promise<void>
    'voice.library.clearProblem': () => Promise<void>
    /** ▶︎ of a Piko voice on the start of `text` (or a stock sentence); again = stop. */
    'voice.preview': (voiceId: string, language: string, text: string, description?: string) => Promise<boolean>

    /** Asks ElevenLabs for plan and credits (a few seconds through the connection). */
    'voice.eleven.status': () => Promise<ElevenStatus>
    'voice.eleven.search': (query: string, language: string) => Promise<ElevenVoice[]>
    /** Three new voices after a description, speaking `sample` (100–1000 characters). Costs credits. */
    'voice.eleven.design': (description: string, sample: string, language: string) => Promise<ElevenVoice[]>
    /** Keeps one of them in the ElevenLabs account under `name`. */
    'voice.eleven.save': (id: string, name: string, description: string) => Promise<ElevenVoice>

    /** "Einsprechen": records `text` with a Piko voice into the agent's "Sprecher" folder and adds it to the chat. */
    'voice.studio.record': (agentId: string, chatId: string | null, text: string) => Promise<{ path: string; messageId: string } | null>
    'voice.studio.cancel': (agentId: string) => Promise<void>
    /** "Eigenes Modell hinzufügen": a folder (picked in a dialog) or a Hugging Face link; null = done, else the problem. */
    'voice.library.addFolder': () => Promise<string | null>
    'voice.library.addRepo': (link: string) => Promise<string | null>
    /** Qwen3-TTS and own models run here (Mac with Apple chip), and the helper is part of this build. */
    'voice.qwenStatus': () => Promise<{ supported: boolean; helper: boolean }>
    'voice.studio.state': (agentId: string) => Promise<StudioState>

    /** Microphone permission (asks on the Mac). */
    'voice.micAccess': () => Promise<boolean>
    /** Speech to text of a recording from the window (MediaRecorder bytes). */
    'voice.transcribeAudio': (data: Uint8Array, mime: string) => Promise<string>
    /** Loads the speech recognition model in the background (the chat microphone starts listening). */
    'voice.warmListen': () => Promise<void>
    /** Smart dictation: the tidied text (or the raw one with name fixes). */
    'voice.cleanup': (raw: string) => Promise<{ text: string; cleaned: boolean }>
    /** Re-registers the dictation shortcut after a settings change. */
    'voice.applyShortcut': () => Promise<DictationStatus>
    'voice.dictationStatus': () => Promise<DictationStatus>
    /** Mac: shows the prompt for Bedienungshilfen and opens System Settings. */
    'voice.requestTrust': () => Promise<void>

    /** Waveform (0…1 bars) and length of an audio file, for voice notes. */
    'voice.audioInfo': (path: string, bars: number) => Promise<{ bars: number[]; duration: number }>
  }
  interface Events {
    'voice.speaking': SpeakState
    'voice.library': VoiceLibraryState
    'voice.studio': StudioState
    'voice.catalogChanged': VoiceCatalog
  }
}
export {}
