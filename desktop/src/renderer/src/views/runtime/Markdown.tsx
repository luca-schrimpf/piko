import { memo, useEffect, useState } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { invoke } from '@/lib/api'
import { Icon } from '@/components/Icon'

// Markdown answers (MarkdownText / MarkdownTable / CodeBlock / DiffText in ChatView.swift).

function CodeBlock({ language, code }: { language: string; code: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const copy = (): void => { void navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1200) }
  const isDiff = language === 'diff' || language === 'patch'
  return (
    <div className="code-block">
      <div className="code-head">
        <span className="grow">{language || 'Code'}</span>
        <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={copy} title="Kopieren">
          <Icon name={copied ? 'check' : 'copy'} size={13} />
        </button>
      </div>
      {isDiff
        ? <pre>{code.split('\n').map((l, i) => <span key={i} className={l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : ''} style={{ display: 'block', color: l.startsWith('+') ? '#73D98C' : l.startsWith('-') ? '#FF8080' : undefined }}>{l || ' '}</span>)}</pre>
        : <pre><code>{code}</code></pre>}
    </div>
  )
}

const open = (href: string | undefined): void => {
  if (!href) return
  if (/^https?:|^mailto:/.test(href)) void invoke('app.openExternal', href)
  else void invoke('app.openPath', decodeURI(href.replace(/^file:\/\//, '')))
}

const components: Components = {
  a: ({ href, children }) => <a href={href} onClick={(e) => { e.preventDefault(); open(href) }} title={href}>{children}</a>,
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) => {
    const text = String(children ?? '')
    const lang = /language-([\w+-]+)/.exec(className ?? '')?.[1]
    // Fenced blocks have a language class or span lines; everything else is inline code.
    if (lang || text.includes('\n')) return <CodeBlock language={lang ?? ''} code={text.replace(/\n$/, '')} />
    return <code>{children}</code>
  },
  img: ({ src, alt }) => <MarkdownImage src={typeof src === 'string' ? src : ''} alt={alt ?? ''} />
}

/** Pictures in answers: web addresses as they are, local paths through file URLs. */
function MarkdownImage({ src, alt }: { src: string; alt: string }): React.JSX.Element | null {
  const [url, setUrl] = useState<string | null>(/^(https?|data):/.test(src) ? src : null)
  useEffect(() => { if (src && !/^(https?|data):/.test(src)) void invoke('app.fileURL', decodeURI(src.replace(/^file:\/\//, ''))).then(setUrl) }, [src])
  return url ? <img src={url} alt={alt} /> : null
}

export const Markdown = memo(function Markdown({ text, className = 'md' }: { text: string; className?: string }): React.JSX.Element {
  return <div className={className}><ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown></div>
})

/** Monospaced block for diffs and commands: "+ " lines green, "− " lines red, "$ " commands bright. */
export function DiffText({ text, maxHeight = 220 }: { text: string; maxHeight?: number }): React.JSX.Element {
  const lines = text.split('\n')
  return (
    <div className="diff" style={{ maxHeight }}>
      {lines.map((l, i) => {
        const cls = l.startsWith('+ ') ? 'add' : l.startsWith('− ') || l.startsWith('- ') ? 'del' : l.startsWith('$ ') ? 'cmd' : ''
        return cls ? <span key={i} className={cls}>{l || ' '}</span> : <span key={i} style={{ display: 'block' }}>{l || ' '}</span>
      })}
    </div>
  )
}
