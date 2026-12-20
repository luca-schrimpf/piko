// Tiny CDP client: node cdp.mjs <shot|eval|click> [arg] — talks to the main Piko window.
const [,, cmd, arg, arg2] = process.argv
const list = await (await fetch('http://127.0.0.1:9222/json')).json()
const page = list.find((p) => p.type === 'page' && /#\/$/.test(p.url)) ?? list[0]
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0; const pending = new Map()
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id) } }
await new Promise((r) => (ws.onopen = r))
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
const ev = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result
if (cmd === 'shot') {
  const r = await send('Page.captureScreenshot', { format: 'png' })
  const fs = await import('node:fs'); fs.writeFileSync(arg, Buffer.from(r.result.data, 'base64')); console.log('saved', arg)
} else if (cmd === 'eval') {
  console.log(JSON.stringify((await ev(arg)).result?.value ?? (await ev(arg)), null, 1))
} else if (cmd === 'click') {
  // click the first element whose text (or aria-label/title) contains arg
  console.log(JSON.stringify((await ev(`(() => { const t = ${JSON.stringify(arg)}; const els = [...document.querySelectorAll('button,[role=button],a,.list-row,div,span')]
    .filter(e => (e.innerText?.trim() === t) || e.getAttribute('aria-label') === t || e.getAttribute('title') === t);
    const e = els[els.length-1]; if (!e) return 'not found'; e.click(); return 'clicked ' + e.tagName })()`)).result?.value))
} else if (cmd === 'type') {
  console.log(JSON.stringify((await ev(`(() => { const e = document.querySelector(${JSON.stringify(arg)}); if (!e) return 'no field';
    e.focus(); const setter = Object.getOwnPropertyDescriptor(e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set;
    setter.call(e, ${JSON.stringify(arg2 ?? '')}); e.dispatchEvent(new Event('input',{bubbles:true})); return 'typed' })()`)).result?.value))
}
ws.close()
