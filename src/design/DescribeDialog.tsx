import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import { ShapeIcon } from '../ui/icons'
import { buildDesign } from './build'
import { EXAMPLES } from './examples'
import { changeRequest, fixRequest, newRequest } from './prompt'
import { findJson, readDesign, type DesignSpec } from './spec'

const CLAUDE = 'https://claude.ai/new'

type Reading =
  | { state: 'empty' }
  | { state: 'none' } // nothing that looks like a design
  | { state: 'broken'; problems: string[] }
  | { state: 'shaky' | 'good'; problems: string[]; spec: DesignSpec; source: string }

/** Tries a pasted reply out before it goes into the app. */
function read(text: string): Reading {
  if (!text.trim()) return { state: 'empty' }
  const { spec, errors, found } = readDesign(text)
  if (!found) return { state: 'none' }
  if (!spec) return { state: 'broken', problems: errors }
  try {
    const { problems = [] } = buildDesign(spec, {})
    return { state: problems.length ? 'shaky' : 'good', problems, spec, source: JSON.stringify(findJson(text)) }
  } catch (err) {
    return { state: 'broken', problems: [(err as Error).message] }
  }
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Older browsers, or when the page isn't allowed to use the clipboard.
    const box = document.createElement('textarea')
    box.value = text
    box.style.position = 'fixed'
    box.style.opacity = '0'
    document.body.append(box)
    box.select()
    const ok = document.execCommand('copy')
    box.remove()
    return ok
  }
}

/** Describe or sketch an idea → ask Claude in her own chat → paste the reply back. */
export function DescribeDialog() {
  const idea = useStore((s) => s.idea)
  const setIdea = useStore((s) => s.setIdea)
  const addDesign = useStore((s) => s.addDesign)
  const notify = useStore((s) => s.notify)
  const design = useStore((s) => s.designs.find((d) => d.id === s.templateId))
  const sizes = useStore((s) => s.params[s.templateId])
  const [reply, setReply] = useState('')
  const [copied, setCopied] = useState(false)
  const replyBox = useRef<HTMLTextAreaElement>(null)
  const reading = useMemo(() => read(reply), [reply])
  const changing = idea.mode === 'change' && design !== undefined

  const close = () => {
    setIdea({ mode: null })
    setReply('')
    setCopied(false)
  }
  useEffect(() => {
    if (!idea.mode) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }) // re-bound each time so it always closes the current dialog

  const add = (source: string, name: string) => {
    addDesign(source)
    close()
    setIdea({ wish: '', sketch: false })
    notify(`${name} is ready`, 'ok')
  }
  // A clean reply goes straight in; anything questionable waits for her to decide.
  useEffect(() => {
    if (reading.state === 'good') add(reading.source, reading.spec.name)
  }, [reading]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!idea.mode) return null

  const ready = idea.sketch || idea.wish.trim().length > 2
  const ask = async () => {
    const text = changing ? changeRequest(design.source, sizes, idea.wish, idea.sketch) : newRequest(idea.wish, idea.sketch)
    if (await copy(text)) {
      setCopied(true)
      window.open(CLAUDE, '_blank', 'noopener')
    } else notify('The request could not be copied. Allow clipboard access for this page and try again.', 'error')
  }
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      if (text.trim()) return setReply(text)
    } catch {
      // Not allowed here: she can paste into the box herself.
    }
    replyBox.current?.focus()
    notify('Tap the box and paste the reply there.', 'warn')
  }
  const askFix = async (problems: string[]) => {
    if (!(await copy(fixRequest(problems)))) return
    setReply('')
    notify('Copied. Paste it into the same Claude chat, then bring the new reply back here.', 'ok')
  }

  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal describe" role="dialog" aria-label={changing ? 'Change this design' : 'Describe or sketch an idea'}>
        <header>
          <h2>{changing ? 'Change this design' : 'Describe or sketch an idea'}</h2>
          <button className="close" onClick={close} aria-label="Close">
            ×
          </button>
        </header>

        <section>
          <h3>
            <span className="step">1</span>
            {changing ? 'What should change?' : 'What would you like to make?'}
          </h3>
          <textarea
            autoFocus
            rows={4}
            value={idea.wish}
            onChange={(e) => setIdea({ wish: e.target.value })}
            placeholder={
              changing
                ? 'Make the window heart-shaped and add a handle on top'
                : 'A tall, slim candle box with an arched window on the front and a tab to hang it in shops. About 8 cm wide and 18 cm high.'
            }
          />
          <label className="check">
            <input type="checkbox" checked={idea.sketch} onChange={(e) => setIdea({ sketch: e.target.checked })} />
            I'll add a sketch or photo in Claude
          </label>
        </section>

        <section>
          <h3>
            <span className="step">2</span>Ask Claude
          </h3>
          <div className="ask">
            <button className="btn primary" disabled={!ready} onClick={ask}>
              {copied ? 'Copy again and open Claude' : 'Copy request and open Claude'}
            </button>
            <span className="muted small">
              {copied
                ? `Copied. In Claude, paste it${idea.sketch ? ', add your picture' : ''} and press send.`
                : `Paste it into a new chat${idea.sketch ? ', add your picture' : ''} and press send. A free Claude account is enough.`}
            </span>
          </div>
        </section>

        <section>
          <h3>
            <span className="step">3</span>Bring the reply back
          </h3>
          <div className="ask">
            <button className="btn" onClick={paste}>
              Paste reply
            </button>
            <span className="muted small">Use the copy button on Claude's code block, then come back here.</span>
          </div>
          <textarea ref={replyBox} rows={reply ? 4 : 2} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="…or paste it here" spellCheck={false} className="reply" />

          {reading.state === 'none' && (
            <div className="reading warn">
              <b>There's no design in that text.</b>
              <p>Copy Claude's whole reply, including the block that starts with {'{'}. If Claude only answered in words, ask it to "reply with the JSON code block".</p>
            </div>
          )}
          {(reading.state === 'broken' || reading.state === 'shaky') && (
            <div className="reading warn">
              <b>{reading.state === 'broken' ? "This design can't be built yet" : `${reading.spec.name} has something to check`}</b>
              <ul>
                {reading.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
              <div className="row">
                {reading.state === 'shaky' && (
                  <button className="btn" onClick={() => add(reading.source, reading.spec.name)}>
                    Use it anyway
                  </button>
                )}
                <button className="btn primary" onClick={() => askFix(reading.problems)}>
                  Copy a fix request for Claude
                </button>
              </div>
            </div>
          )}
        </section>

        {!changing && (
          <section className="starters">
            <h3>Or start from one of these</h3>
            <div>
              {EXAMPLES.map((e) => (
                <button key={e.design.name} className="shape" onClick={() => add(JSON.stringify(e.design), e.design.name)}>
                  <ShapeIcon id={e.icon} />
                  <span>{e.design.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  )
}

/** Picks the drawing that suits one of her designs. */
export function iconFor(spec: DesignSpec): string {
  const { shape } = spec
  if (shape.type === 'folded') {
    if (shape.pieces.some((p) => p.face === 'down' || p.face === 'up')) return 'tray'
    return /bag/i.test(spec.name) ? 'bag' : 'box'
  }
  if (shape.type === 'round') return shape.parts.some((p) => p.open) ? 'cup' : 'bottle'
  return shape.type
}
