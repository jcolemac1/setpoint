import { h } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import { S, toast } from '../store'
import { applyUpdate } from '../lifecycle'
import { LIFT_NAME, readUpdate } from '../update'
import { fmt, int, shortDate } from '../util'
import { Sheet, Spinner, useAsync } from './kit'

/** Bring in a plan change Claude wrote in a chat: paste it, see exactly what changes, and use it. */
export function PasteUpdate({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState('')
  const a = useAsync()
  const { x, problem } = useMemo(() => {
    if (!text.trim()) return {}
    try { return { x: readUpdate(text) } } catch (e) { return { problem: (e as Error).message } }
  }, [text])
  const paste = () => a.run(async () => {
    let t: string
    try { t = await navigator.clipboard.readText() } catch { throw new Error('Your phone didn’t allow that. Press and hold inside the box, then tap Paste.') }
    if (!t.trim()) throw new Error('Nothing is copied yet. Copy the box in the chat first.')
    setText(t)
  })
  const use = () => a.run(async () => {
    const undo = await applyUpdate(x!)
    onClose(); toast('Plan updated: ' + x!.title, 'good', undo)
  })
  if (!x) return <Sheet title="Update from Claude" onClose={onClose} footer={<button class="btn primary" disabled={a.busy} onClick={paste}>{a.busy ? <Spinner /> : null}Paste</button>}>
    <p class="muted" style="margin-bottom:12px">Copy the update Claude gave you in the chat, then tap Paste. You’ll see what changes before anything is saved.</p>
    <label class="field" for="up-text"><span>Or paste it here</span><textarea class="input" id="up-text" rows={4} value={text} autocomplete="off" spellcheck={false} onInput={e => setText((e.target as HTMLTextAreaElement).value)} /></label>
    {(a.error || problem) && <p class="over small" role="alert">{a.error || problem}</p>}
  </Sheet>
  const hold = x.goals.find(g => g.metric === 'weight'), t = x.targets
  const rows: [string, string][] = [
    ['Dates', shortDate(x.from) + ' to ' + shortDate(x.end)],
    ...x.lifts.map(l => [LIFT_NAME[l.lift] + ' single', fmt(l.start) + ' → ' + fmt(l.target) + ' ' + x.unit] as [string, string]),
    ...(hold ? [['Body weight', hold.band ? 'hold ' + fmt(hold.target) + ' ± ' + fmt(hold.band) + ' ' + x.unit : fmt(hold.target) + ' ' + x.unit] as [string, string]] : []),
    ...(t ? [['Calories', int(t.calories) + ' a day'], ['Protein, carbs, fat', t.protein + ' / ' + t.carbs + ' / ' + t.fat + ' g']] as [string, string][] : []),
  ]
  const was = S.plan?.name
  return <Sheet title="Use this update?" onClose={onClose} footer={<><button class="btn" disabled={a.busy} onClick={onClose}>Cancel</button><button class="btn primary" disabled={a.busy} onClick={use}>{a.busy ? <Spinner /> : null}Use it</button></>}>
    <h2 class="mid" style="margin:4px 0 10px">{x.title}</h2>
    {rows.map(([k, v]) => <div class="rx"><span class="n">{k}</span><span class="s">{v}</span></div>)}
    <p class="small muted" style="margin-top:12px">Your program, cardio, log and streak stay as they are.{was && was !== x.title ? ' “' + was + '” is kept under Plans.' : ''}</p>
    {a.error && <p class="over small" role="alert">{a.error}</p>}
  </Sheet>
}
void h
