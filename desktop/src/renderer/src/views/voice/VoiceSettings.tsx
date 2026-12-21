import { useEffect, useState } from 'react'
import {
  dictationShortcutLabel, dictationShortcuts, elevenAccount, voiceKeys,
  type DictationShortcut, type DictationStatus
} from '@shared/api/voice'
import { Button, Select, TextArea, ToggleRow } from '@/components/ui'
import { Icon } from '@/components/Icon'
import { invoke, useSetting } from '@/lib/api'
import { VoicePicker } from './VoicePicker'
import { formatBytes, languageName, useCatalog, useLibrary } from './hooks'

// Voice and dictation controls shared by the settings tabs.

function Section({ title, footer, children }: { title: string; footer?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <section style={{ marginBottom: 22 }}>
      <div className="display" style={{ fontSize: 13, color: 'var(--secondary)', margin: '0 0 6px 4px' }}>{title}</div>
      <div className="card" style={{ padding: '10px 14px' }}>{children}</div>
      {footer && <div className="muted" style={{ fontSize: 12, margin: '6px 4px 0' }}>{footer}</div>}
    </section>
  )
}

export function VoiceSettings({ openShortcuts }: { openShortcuts: () => void }): React.JSX.Element {
  const mac = window.piko.platform === 'darwin'
  return (
    <div>
      <SpeechSection mac={mac} />
      <ElevenLabsSection />
      <LibrarySection />
      <ListenSection />
      <Button kind="ghost" icon="keyboard" onClick={openShortcuts}>Kurzbefehle fürs Diktat</Button>
    </div>
  )
}

function SpeechSection({ mac }: { mac: boolean }): React.JSX.Element {
  const [voice, setVoice] = useSetting<string>(voiceKeys.defaultVoice, 'system:')
  const [rate, setRate] = useSetting<number>(voiceKeys.speechRate, 1)
  return (
    <Section title="Sprache" footer={'Standardstimme für alle Agenten – im Agent-Editor kannst du jedem eine eigene Stimme geben und das automatische Vorlesen einschalten. ' +
      (mac ? 'Gratis und natürlicher: in Systemeinstellungen → Bedienungshilfen → Gesprochene Inhalte → Systemstimme → Stimmen verwalten eine deutsche Premium-Stimme (z. B. Anna oder Petra) laden.'
        : 'Gratis und natürlicher: in den Windows-Einstellungen → Zeit und Sprache → Sprache → Deutsch → Sprachoptionen weitere Stimmen hinzufügen.')}>
      <VoicePicker value={voice} onChange={setVoice} rate={rate} label="Standardstimme" />
      <div className="row" style={{ marginTop: 12 }}>
        <span style={{ width: 120 }}>Vorlese-Tempo</span>
        <input type="range" min={0.7} max={1.4} step={0.1} value={rate} onChange={(e) => setRate(Number(e.target.value))} className="grow" style={{ accentColor: 'var(--accent)' }} />
        <span className="figure muted" style={{ width: 40, textAlign: 'right' }}>{rate.toFixed(1)}×</span>
      </div>
    </Section>
  )
}

function ElevenLabsSection(): React.JSX.Element {
  const [stored, setStored] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const catalog = useCatalog()
  useEffect(() => { void invoke('secrets.get', elevenAccount).then(setStored) }, [])
  const save = async (): Promise<void> => {
    const key = input.trim()
    await invoke('secrets.set', elevenAccount, key)
    setStored(key); setInput('')
    await invoke('voice.loadElevenVoices')
  }
  const remove = async (): Promise<void> => {
    await invoke('secrets.set', elevenAccount, null)
    setStored(null)
    await invoke('voice.loadElevenVoices')
  }
  return (
    <Section title="ElevenLabs (Stimmen)" footer="Sehr natürliche Stimmen. Im Gratis-Plan reichen die Credits für etwa 10 Minuten Vorlesen im Monat. Beim Key reichen die Rechte „Text to Speech“ und „Voices: Read“.">
      <div className="row" style={{ marginBottom: 8 }}>
        <Icon name="audio-waveform" />
        <span className="grow">ElevenLabs</span>
        {stored
          ? <span style={{ color: 'var(--ready)', fontSize: 12 }}><Icon name="circle-check" size={13} /> Hinterlegt · …{stored.slice(-4)}</span>
          : <span className="muted" style={{ fontSize: 12 }}>Optional</span>}
      </div>
      <input className="field" type="password" value={input} onChange={(e) => setInput(e.target.value)}
        placeholder={stored ? 'Neuen Key einfügen, um ihn zu ersetzen' : 'API-Key einfügen (sk_…)'} />
      <div className="row" style={{ marginTop: 8 }}>
        <a href="#" onClick={(e) => { e.preventDefault(); void invoke('app.openExternal', 'https://elevenlabs.io/app/settings/api-keys') }} style={{ fontSize: 12 }}>Key bei ElevenLabs erstellen</a>
        <span className="grow" />
        {stored && <Button small kind="danger" onClick={() => void remove()}>Entfernen</Button>}
        <Button small disabled={!input.trim()} onClick={() => void save()}>Sichern</Button>
      </div>
      {stored && (catalog?.elevenProblem
        ? <div style={{ color: 'var(--error)', fontSize: 12, marginTop: 6 }}>{catalog.elevenProblem}</div>
        : <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>{catalog?.elevenVoices.length ?? 0} Stimmen geladen</div>)}
    </Section>
  )
}

/** Piko's own voices (Supertonic, Pocket TTS, Qwen3-TTS on a Mac with Apple chip, own models): download once, then
 * offline and free. */
function LibrarySection(): React.JSX.Element {
  const catalog = useCatalog()
  const lib = useLibrary()
  const [confirm, setConfirm] = useState<string | null>(null)
  const [qwen, setQwen] = useState<{ supported: boolean; helper: boolean } | null>(null)
  useEffect(() => { void invoke('voice.qwenStatus').then(setQwen) }, [])
  const models = catalog?.local ?? []
  return (
    <Section title="Piko-Stimmen" footer={'Einmal laden, danach laufen sie offline und gratis auf diesem Rechner. Deine Aufnahmen bleiben, wenn du ein Modell entfernst.' +
      (qwen?.supported ? ' Qwen3-TTS und eigene Modelle laufen nur auf einem Mac mit Apple-Chip.' : '')}>
      {qwen?.supported && !qwen.helper && (
        <div style={{ color: 'var(--waiting)', fontSize: 12, marginBottom: 8 }}>In dieser Piko-Version fehlt das Hilfsprogramm für Qwen3-TTS und eigene Modelle (scripts/build-qwen-helper.sh).</div>
      )}
      {lib.problem && (
        <div className="row" style={{ color: 'var(--error)', fontSize: 12, marginBottom: 8 }}>
          <span className="grow">{lib.problem}</span>
          <Button small kind="ghost" icon="x" onClick={() => void invoke('voice.library.clearProblem')} />
        </div>
      )}
      {models.length === 0 && <div className="muted">Lädt …</div>}
      {models.map((m) => {
        const received = lib.downloading[m.id]
        const busy = received !== undefined
        return (
          <div key={m.id} className="row" style={{ padding: '8px 0', borderTop: '1px solid var(--hairline)', alignItems: 'flex-start' }}>
            <div className="grow">
              <div>{m.name} <span className="muted" style={{ fontSize: 12 }}>· {m.voices.length} {m.voices.length === 1 ? 'Stimme' : 'Stimmen'}{m.inPlace ? '' : ` · ${formatBytes(m.bytes)}`}</span>
                {m.own && <span className="chip" style={{ marginLeft: 6, fontSize: 11 }}>Eigenes Modell</span>}
              </div>
              <div className="muted" style={{ fontSize: 12 }}>{m.blurb} · {m.license}</div>
              {busy && (
                <div style={{ height: 4, borderRadius: 2, background: 'var(--raised)', marginTop: 6, overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${Math.min(100, (received / Math.max(m.bytes, 1)) * 100)}%`, background: 'var(--accent)', transition: 'width 200ms var(--ease)' }} />
                </div>
              )}
              {confirm === m.id && (
                <div className="row" style={{ marginTop: 6, fontSize: 12 }}>
                  <span className="grow muted">{m.inPlace ? 'Das Modell verschwindet aus der Liste, sein Ordner bleibt auf deinem Computer.' : `Die Modelldateien (${formatBytes(m.bytes)}) werden gelöscht.`}</span>
                  <Button small kind="danger" onClick={() => { void invoke('voice.library.delete', m.id); setConfirm(null) }}>Entfernen</Button>
                  <Button small kind="ghost" onClick={() => setConfirm(null)}>Abbrechen</Button>
                </div>
              )}
            </div>
            {m.installed && !busy && (
              <Button small kind="ghost" icon={lib.previewing === m.voices[0]?.id ? (lib.previewLoading ? 'loader-circle' : 'square') : 'play'} title={`Probe von ${m.voices[0]?.name ?? ''} hören`}
                onClick={() => m.voices[0] && void invoke('voice.preview', m.voices[0].id, m.languages.includes('de') ? 'de' : m.languages[0], '')} />
            )}
            {busy ? <Button small onClick={() => void invoke('voice.library.cancel', m.id)}>Abbrechen</Button>
              : m.installed
                ? (m.shared ? <span className="muted" style={{ fontSize: 12 }}>aus der Mac-App</span>
                  : <Button small kind="ghost" icon="trash-2" title="Entfernen" onClick={() => setConfirm(m.id)} />)
                : <div className="row" style={{ gap: 4 }}>
                    <Button small icon="download" onClick={() => void invoke('voice.library.download', m.id)}>Laden</Button>
                    {m.own && <Button small kind="ghost" icon="trash-2" title="Aus der Liste nehmen" onClick={() => setConfirm(m.id)} />}
                  </div>}
          </div>
        )
      })}
      {qwen?.supported && <AddModel />}
    </Section>
  )
}

/** "Eigenes Modell hinzufügen": a model folder on this computer or a Hugging Face link (Mac with Apple chip). */
function AddModel(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const done = (p: string | null): void => { setBusy(false); setProblem(p ?? ''); if (!p) { setLink(''); setOpen(false) } }
  if (!open) return (
    <div style={{ borderTop: '1px solid var(--hairline)', paddingTop: 8 }}>
      <Button small kind="ghost" icon="plus" onClick={() => setOpen(true)}>Eigenes Modell hinzufügen</Button>
    </div>
  )
  return (
    <div style={{ borderTop: '1px solid var(--hairline)', paddingTop: 8 }}>
      <div style={{ fontSize: 13 }}>Eigenes Modell hinzufügen</div>
      <div className="muted" style={{ fontSize: 12, margin: '2px 0 8px' }}>
        Ein Sprachmodell in MLX-Fassung, z. B. eine Qwen3-TTS-Variante von „mlx-community“ auf Hugging Face. Wähl den Ordner auf deinem Computer (mit config.json) oder füg den Link ein.
      </div>
      <div className="row" style={{ gap: 6 }}>
        <input className="field grow" value={link} disabled={busy} onChange={(e) => setLink(e.target.value)}
          placeholder="https://huggingface.co/mlx-community/…"
          onKeyDown={(e) => { if (e.key === 'Enter' && link.trim()) { setBusy(true); void invoke('voice.library.addRepo', link).then(done) } }} />
        <Button small icon={busy ? 'loader' : 'download'} disabled={busy || !link.trim()} onClick={() => { setBusy(true); void invoke('voice.library.addRepo', link).then(done) }}>Laden</Button>
      </div>
      <div className="row" style={{ marginTop: 8, gap: 6 }}>
        <Button small kind="ghost" icon="folder-open" disabled={busy} onClick={() => { setBusy(true); void invoke('voice.library.addFolder').then(done) }}>Ordner wählen …</Button>
        <span className="grow" />
        <Button small kind="ghost" onClick={() => { setOpen(false); setProblem('') }}>Schließen</Button>
      </div>
      {problem && <div role="alert" style={{ color: 'var(--error)', fontSize: 12, marginTop: 6 }}>{problem}</div>}
    </div>
  )
}

const listenLanguages = ['de', 'en', 'fr', 'es', 'it', 'nl', 'pl', 'pt', 'tr']

/** Speech recognition for dictation: Whisper on this computer (stands in for Apple's offline recognition), or OpenAI. */
function ListenSection(): React.JSX.Element {
  const catalog = useCatalog()
  const lib = useLibrary()
  const [model, setModel] = useSetting<string>(voiceKeys.listenModel, '')
  const [language, setLanguage] = useSetting<string>(voiceKeys.listenLanguage, '')
  const [engine, setEngine] = useSetting<string>(voiceKeys.listenEngine, '')
  const [confirm, setConfirm] = useState<string | null>(null)
  const models = catalog?.listen ?? []
  const installed = models.filter((m) => m.installed)
  const using = installed.find((m) => m.id === model) ?? installed[0]
  return (
    <Section title="Spracherkennung"
      footer="Whisper hört auf diesem Rechner zu: gratis, offline, deine Stimme verlässt den Computer nicht. Gilt für das Mikrofon im Chat, das Diktat-Kürzel und Abschriften von Videos. „Small“ reicht fürs Diktieren meist, „Turbo“ ist genauer, braucht aber ein paar Sekunden länger.">
      {installed.length === 0 && <div style={{ color: 'var(--waiting)', fontSize: 12, marginBottom: 6 }}>Noch keine Spracherkennung geladen – ohne kann Piko nicht zuhören.</div>}
      {models.map((m) => {
        const received = lib.downloading[m.id]
        const busy = received !== undefined
        return (
          <div key={m.id} className="row" style={{ padding: '8px 0', borderTop: '1px solid var(--hairline)', alignItems: 'flex-start' }}>
            <div className="grow">
              <div>{m.name} <span className="muted" style={{ fontSize: 12 }}>· {formatBytes(m.bytes)}</span>
                {m.id === 'whisper-small' && !m.installed && <span className="chip" style={{ marginLeft: 6, fontSize: 11 }}>Empfohlen</span>}
              </div>
              <div className="muted" style={{ fontSize: 12 }}>{m.blurb} · {m.license}</div>
              {busy && (
                <div style={{ height: 4, borderRadius: 2, background: 'var(--raised)', marginTop: 6, overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${Math.min(100, (received / Math.max(m.bytes, 1)) * 100)}%`, background: 'var(--accent)', transition: 'width 200ms var(--ease)' }} />
                </div>
              )}
              {confirm === m.id && (
                <div className="row" style={{ marginTop: 6, fontSize: 12 }}>
                  <span className="grow muted">Die Modelldateien ({formatBytes(m.bytes)}) werden gelöscht.</span>
                  <Button small kind="danger" onClick={() => { void invoke('voice.library.delete', m.id); setConfirm(null) }}>Entfernen</Button>
                  <Button small kind="ghost" onClick={() => setConfirm(null)}>Abbrechen</Button>
                </div>
              )}
            </div>
            {busy ? <Button small onClick={() => void invoke('voice.library.cancel', m.id)}>Abbrechen</Button>
              : m.installed
                ? <div className="row" style={{ gap: 4 }}>
                    {installed.length > 1 && (using?.id === m.id
                      ? <span style={{ color: 'var(--ready)', fontSize: 12 }}><Icon name="circle-check" size={13} /> In Benutzung</span>
                      : <Button small kind="ghost" onClick={() => setModel(m.id)}>Verwenden</Button>)}
                    <Button small kind="ghost" icon="trash-2" title="Entfernen" onClick={() => setConfirm(m.id)} />
                  </div>
                : <Button small icon="download" onClick={() => void invoke('voice.library.download', m.id)}>Laden</Button>}
          </div>
        )
      })}
      <div style={{ borderTop: '1px solid var(--hairline)', paddingTop: 8 }}>
        <Select label="Sprache beim Diktieren" value={language} onChange={setLanguage}
          options={[{ value: '', label: 'Systemsprache' }, { value: 'auto', label: 'Automatisch erkennen' }, ...listenLanguages.map((c) => ({ value: c, label: languageName(c) }))]} />
      </div>
      {catalog?.hasOpenAIKey && (
        <div style={{ marginTop: 8 }}>
          <Select label="Zuhören über" value={engine === 'openai' ? 'openai' : ''} onChange={setEngine}
            options={[{ value: '', label: 'Diesen Rechner (Whisper, gratis)' }, { value: 'openai', label: 'OpenAI (braucht API-Guthaben)' }]} />
        </div>
      )}
    </Section>
  )
}

export function DictationSection({ mac }: { mac: boolean }): React.JSX.Element {
  const [shortcut] = useSetting<DictationShortcut>(voiceKeys.dictationShortcut, 'optionD')
  const [status, setStatus] = useState<DictationStatus | null>(null)
  const [applying, setApplying] = useState(false)
  const [problem, setProblem] = useState('')
  const report = (error: unknown): void => setProblem(error instanceof Error ? error.message : String(error))
  const refresh = (): void => { void invoke('voice.dictationStatus').then(setStatus).catch(report) }
  const platform = window.piko.platform
  const lib = useLibrary()
  const [engineChoice] = useSetting<string>(voiceKeys.listenEngine, '')
  useEffect(refresh, [lib.installed.join(), engineChoice])
  // The permission is granted in System Settings: notice it without a restart.
  useEffect(() => {
    if (!mac || status?.trusted) return
    const t = setInterval(refresh, 1500)
    return () => clearInterval(t)
  }, [mac, status?.trusted])
  async function change(value: DictationShortcut): Promise<void> {
    setApplying(true)
    setProblem('')
    try {
      await invoke('settings.set', voiceKeys.dictationShortcut, value)
      setStatus(await invoke('voice.applyShortcut'))
    } catch (error) { report(error) }
    finally { setApplying(false) }
  }
  return (
    <Section title="Diktieren in jedes Eingabefeld"
      footer={`Kürzel drücken, sprechen, nochmal drücken: Piko fügt den Text in das Feld ein, in dem du gerade schreibst – in jeder App.${mac ? ' Zum Einfügen braucht Piko das Recht „Bedienungshilfen“; ohne landet der Text in der Zwischenablage.' : ''} Die Spracherkennung steht unter „Stimme & Diktat“.`}>
      <fieldset disabled={applying} style={{ border: 0, margin: 0, padding: 0 }}>
        <Select label="Diktieren starten und stoppen" value={shortcut} onChange={(value) => void change(value)}
          options={dictationShortcuts.map((s) => ({ value: s, label: dictationShortcutLabel(s, platform) }))} />
      </fieldset>
      {problem && <div role="alert" style={{ color: 'var(--error)' }}>{problem}</div>}
      {shortcut === 'commandD' && (
        <div style={{ color: 'var(--waiting)', fontSize: 12, marginTop: 6 }}>
          {mac ? '⌘D fehlt dann in allen anderen Apps (z. B. Duplizieren im Finder, „Nicht sichern“ in Dialogen).' : 'Strg+D fehlt dann in allen anderen Programmen (z. B. Lesezeichen im Browser).'}
        </div>
      )}
      {status?.conflict && <div style={{ color: 'var(--error)', fontSize: 12, marginTop: 6 }}>{status.label} benutzt schon eine andere App. Wähl ein anderes Kürzel.</div>}
      {status && !status.engine && <div style={{ color: 'var(--waiting)', fontSize: 12, marginTop: 6 }}>Lade zuerst eine Spracherkennung unter „Stimme & Diktat“.</div>}
      {mac && (
        <div className="row" style={{ marginTop: 10 }}>
          <span className="grow">Bedienungshilfen</span>
          {status?.trusted
            ? <span style={{ color: 'var(--ready)', fontSize: 12 }}><Icon name="circle-check" size={13} /> Erlaubt</span>
            : <Button small onClick={() => void invoke('voice.requestTrust')}>Erlauben …</Button>}
        </div>
      )}
    </Section>
  )
}

export function SmartDictationSection(): React.JSX.Element {
  const [smart, setSmart] = useSetting<boolean>(voiceKeys.smartDictation, true)
  const [engine, setEngine] = useSetting<string>(voiceKeys.smartDictationEngine, 'claudeAbo')
  const [appStyle, setAppStyle] = useSetting<boolean>(voiceKeys.smartDictationAppStyle, true)
  const [vocabulary, setVocabulary] = useSetting<string>(voiceKeys.smartDictationVocabulary, '')
  const [hasKey, setHasKey] = useState(true)
  useEffect(() => { void invoke('secrets.has', 'anthropic').then(setHasKey) }, [])
  // "mac" (Apple Intelligence) doesn't exist here; it reads as the subscription.
  const value = engine === 'claudeAPI' ? 'claudeAPI' : 'claudeAbo'
  return (
    <Section title="Intelligentes Diktieren"
      footer="Piko macht aus dem Gesagten, was du gemeint hast: ohne „ähm“, mit umgesetzten Versprechern („um drei, nein um vier“ → „um vier“) und richtiger Zeichensetzung. Er beantwortet nichts und formuliert nichts um. Gilt für das Mikrofon im Chat und das Kürzel. In Terminal und Code-Editoren bleibt der Text immer wörtlich. „Stil an die App anpassen“: in Mail etwas sorgfältiger, in Messenger-Apps locker. Eigene Wörter (durch Komma oder Zeile getrennt) und die Namen deiner Agenten erkennt Piko besser.">
      <ToggleRow title="Intelligent aufräumen" on={smart} onChange={setSmart} />
      {smart && <>
        <div style={{ margin: '6px 0' }}>
          <Select label="Aufräumen mit" value={value} onChange={setEngine}
            options={[{ value: 'claudeAbo', label: 'Claude Haiku (Abo, langsamer)' }, { value: 'claudeAPI', label: 'Claude Haiku (API-Schlüssel)' }]} />
        </div>
        {value === 'claudeAPI' && !hasKey && <div style={{ color: 'var(--waiting)', fontSize: 12 }}>Kein Anthropic-API-Schlüssel hinterlegt (Einstellungen → KI-Anbieter).</div>}
        {value === 'claudeAbo' && <div className="muted" style={{ fontSize: 12 }}>Über das Abo dauert das Aufräumen einige Sekunden.</div>}
        <ToggleRow title="Stil an die App anpassen" on={appStyle} onChange={setAppStyle} />
      </>}
      <div style={{ marginTop: 6 }}>
        <TextArea label="Eigene Wörter" rows={2} value={vocabulary} onChange={(e) => setVocabulary(e.target.value)} placeholder="z. B. Namen, Firmen, Fachbegriffe" />
      </div>
    </Section>
  )
}
