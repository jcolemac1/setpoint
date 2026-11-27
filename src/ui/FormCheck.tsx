import { h } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { FormDoc, FormResult } from '../types'
import { S, col, today, toast, write } from '../store'
import { formFeedback } from '../coach'
import { exInfo } from '../muscles'
import { dataUrlToBlob, shrink, videoFrames } from '../media'
import { shortDate, uid } from '../util'
import { Sheet, Spinner, useAsync } from './kit'
import { ICamera, ITrash } from '../icons'

export function FormResultView({ r }: { r: FormResult }) {
  return <div class="note coach" style="margin-top:12px">
    <p>{r.summary}</p>
    {r.good.length > 0 && <><div class="label" style="margin-top:8px">Good</div><ul class="tight">{r.good.map(x => <li>{x}</li>)}</ul></>}
    {r.fix.length > 0 && <><div class="label" style="margin-top:8px">Fix first</div><ul class="tight">{r.fix.map(x => <li>{x}</li>)}</ul></>}
    {r.cue && <p style="margin-top:8px"><b>Next set:</b> {r.cue}</p>}
    {r.limits && <p class="tiny" style="margin-top:8px">{r.limits}</p>}
  </div>
}

export function FormSheet({ lift: initial = '', onClose, onSaved }: { lift?: string; onClose: () => void; onSaved?: (d: FormDoc) => void }) {
  const names = [...new Set((S.plan?.days ?? []).flatMap(d => d.exercises.map(e => e.name)))]
  const [lift, setLift] = useState(initial || names[0] || '')
  const [note, setNote] = useState('')
  const [frames, setFrames] = useState<string[]>([])
  const [result, setResult] = useState<FormResult | null>(null)
  const [hint, setHint] = useState('')
  const load = useAsync(), ask = useAsync()
  const can = !!S.rt?.sample
  const pick = (files: FileList | null) => load.run(async () => {
    setHint(''); setResult(null)
    const list = [...(files ?? [])]
    const vid = list.find(f => f.type.startsWith('video/'))
    if (vid) {
      try { setFrames(await videoFrames(vid, 4)) } catch (e) { setFrames([]); setHint((e as Error).message + ' Pause the video at 3–4 key points (start, bottom, sticking point, lockout), take screenshots, and pick those instead.') }
      return
    }
    const imgs = list.filter(f => f.type.startsWith('image/')).slice(0, 4)
    if (!imgs.length) throw new Error('Pick a video or up to four photos.')
    setFrames(await Promise.all(imgs.map(f => shrink(f, 640, 0.8))))
  })
  const run = () => ask.run(async () => {
    const r = await formFeedback(frames.map(dataUrlToBlob), lift || 'a lift', note.trim(), exInfo(lift)?.cues ?? [])
    setResult(r)
    setTimeout(() => document.getElementById('fc-result')?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60)
    const thumbs = await Promise.all(frames.map(f => shrink(dataUrlToBlob(f), 240, 0.7)))
    const doc: FormDoc = { kind: 'form', id: uid(), day: today(), lift: lift || 'Lift', note: note.trim() || undefined, frames: thumbs, result: r, at: Date.now() }
    await write('fc-' + doc.id, doc)
    onSaved?.(doc)
  })
  return <Sheet title="Form check" onClose={onClose}>
    {!can ? <p class="empty">Form checks need Claude, which isn’t available in this view.</p> : <>
      <p class="muted small" style="margin-bottom:12px">Film from the side at hip height, whole body and bar in frame. Setpoint pulls four frames and Claude reviews them. Frames, not motion: it can’t measure bar speed.</p>
      <label class="field" for="fc-lift"><span>Lift</span><input class="input" id="fc-lift" list="fc-names" value={lift} onInput={e => setLift((e.target as HTMLInputElement).value)} /></label>
      <datalist id="fc-names">{names.map(n => <option value={n} />)}</datalist>
      <label class="field" for="fc-note"><span>What should Claude look at? (optional)</span><input class="input" id="fc-note" value={note} placeholder="e.g. elbows flaring on the way up" onInput={e => setNote((e.target as HTMLInputElement).value)} /></label>
      <label class="btn block" style="position:relative;overflow:hidden">{load.busy ? <Spinner label="Reading video" /> : <ICamera />}{frames.length ? 'Choose a different video or photos' : 'Choose a video or photos'}
        <input type="file" accept="video/*,image/*" multiple style="position:absolute;inset:0;opacity:0" disabled={load.busy || ask.busy} onChange={e => pick((e.target as HTMLInputElement).files)} /></label>
      {hint && <p class="small over" style="margin-top:8px">{hint}</p>}
      {load.error && <p class="small over" style="margin-top:8px">{load.error}</p>}
      {frames.length > 0 && <div class="frames">{frames.map((f, i) => <div><img src={f} alt={'Frame ' + (i + 1)} /><button class="iconbtn" aria-label={'Remove frame ' + (i + 1)} onClick={() => setFrames(frames.filter((_, j) => j !== i))}><ITrash size={18} /></button></div>)}</div>}
      {frames.length > 0 && !result && <button class="btn primary block" style="margin-top:12px" disabled={ask.busy} onClick={run}>{ask.busy ? <Spinner label="Reviewing" /> : null}{ask.busy ? 'Reviewing…' : 'Get feedback'}</button>}
      {ask.error && <p class="small over" style="margin-top:8px">{ask.error}</p>}
      {result && <div id="fc-result"><FormResultView r={result} /></div>}
      <p class="tiny" style="margin-top:12px">The frames go to Claude only when you tap Get feedback. Small copies are kept in your private log with the feedback.</p>
    </>}
  </Sheet>
}

export function FormCard() {
  const [list, setList] = useState<FormDoc[] | null>(null)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<FormDoc | null>(null)
  useEffect(() => { col().where('kind', '==', 'form').get().then((s: { docs: { data: () => FormDoc }[] }) => setList(s.docs.map(d => d.data()).sort((a, b) => b.at - a.at))).catch(() => setList([])) }, [])
  return <section class="card">
    <div class="head"><ICamera /><h2>Form checks</h2><button class="btn slim" onClick={() => setOpen(true)}>New</button></div>
    {list === null ? <Spinner /> : list.length ? <div class="list">{list.slice(0, 8).map(d => <button class="item" onClick={() => setView(d)}>
      {d.frames[0] && <img class="thumb" src={d.frames[0]} alt="" />}
      <span class="t"><b>{d.lift}</b><small>{shortDate(d.day)} · {d.result.fix[0] || d.result.summary}</small></span></button>)}</div>
      : <p class="empty">Film a top set from the side and get specific feedback on bar path, depth and positions.</p>}
    {open && <FormSheet onClose={() => setOpen(false)} onSaved={d => setList([d, ...(list ?? [])])} />}
    {view && <Sheet title={view.lift + ' · ' + shortDate(view.day)} onClose={() => setView(null)} footer={<button class="btn danger" onClick={async () => { await write('fc-' + view.id, null); setList((list ?? []).filter(x => x.id !== view.id)); setView(null); toast('Form check deleted') }}><ITrash />Delete</button>}>
      <div class="frames">{view.frames.map((f, i) => <div><img src={f} alt={'Frame ' + (i + 1)} /></div>)}</div>
      {view.note && <p class="tiny" style="margin-top:8px">You asked: {view.note}</p>}
      <FormResultView r={view.result} />
    </Sheet>}
  </section>
}
void h
