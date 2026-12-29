import { h } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import { S, history, today, unit } from '../store'
import { e1rm, eligible, exKey } from '../progression'
import { exInfo } from '../muscles'
import { convert } from '../units'
import { addDays, round, shortDate } from '../util'
import { LineChart } from './Chart'
import { Sheet } from './kit'
import { FormSheet } from './FormCheck'
import { ICamera } from '../icons'

export function ExerciseSheet({ name, cue, onClose }: { name: string; cue?: string; onClose: () => void }) {
  const u = unit()
  const info = exInfo(name)
  const [form, setForm] = useState(false)
  const key = exKey(name)
  const data = useMemo(() => {
    const sessions: { day: string; text: string; e: number }[] = []
    let best: { e: number; s: string; d: string } | undefined, single: { v: number; d: string } | undefined
    for (const { day, w } of history()) {
      const gs = w.groups.filter(g => exKey(g.name) === key)
      if (!gs.length) continue
      let top = 0
      const parts: string[] = []
      for (const g of gs) for (const s of g.sets) {
        if (s.type === 'warmup' || s.done === false) continue
        const load = round(convert(s.load, w.unit, u), 1)
        parts.push((load || 'BW') + '×' + s.reps + (s.rpe ? '@' + s.rpe : ''))
        if (!eligible(s)) continue
        const e = e1rm({ load, reps: s.reps })
        top = Math.max(top, e)
        if (!best || e > best.e) best = { e, s: load + ' × ' + s.reps, d: day }
        if (s.reps === 1 && (!single || load > single.v)) single = { v: load, d: day }
      }
      sessions.push({ day, text: parts.join('  '), e: round(top, 1) })
    }
    return { sessions, best, single }
  }, [key, S.version])
  const pts = data.sessions.filter(s => s.e > 0).map(s => ({ d: s.day, v: s.e })).reverse()
  const t = today()
  const plans = (S.plan?.days ?? []).flatMap(d => d.exercises.filter(e => exKey(e.name) === key).map(e => ({ d, e })))
  return <><Sheet title={name} onClose={onClose}>
    {info ? <>
      <div class="row wrap" style="gap:6px;margin-bottom:10px">{info.m[0].map(m => <span class="pill gold">{m}</span>)}{info.m[1].map(m => <span class="pill">{m}</span>)}</div>
      <p class="small" style="margin-bottom:12px"><b>Why it’s in your plan.</b> {info.why}</p>
      <div class="label">Setup</div><p class="small" style="margin:2px 0 10px">{info.setup}</p>
      <div class="label">Cues</div><ul class="small tight">{[...(cue ? [cue] : []), ...plans.flatMap(p => p.e.cue && p.e.cue !== cue ? [p.e.cue] : []), ...info.cues].map(c => <li>{c}</li>)}</ul>
      <div class="label">Common faults</div><ul class="small tight">{info.faults.map(c => <li>{c}</li>)}</ul>
    </> : <p class="muted small" style="margin-bottom:12px">{cue || 'No library notes for this exercise yet.'} Your numbers are below.</p>}
    {plans.length > 0 && <p class="tiny" style="margin:4px 0 12px">In your plan: {plans.map(p => p.d.title + ' ' + p.e.sets + '×' + p.e.reps + (p.e.repsMax ? '–' + p.e.repsMax : '')).join(' · ')}</p>}
    <div class="label" style="margin-top:6px">Your numbers</div>
    {data.best ? <p class="small" style="margin:4px 0">Best estimated max <b>{Math.round(data.best.e)} {u}</b> from {data.best.s} ({shortDate(data.best.d)}){data.single ? ' · heaviest single ' + data.single.v + ' ' + u : ''}.</p> : <p class="empty">Not logged yet.</p>}
    {pts.length > 1 && <LineChart pts={pts} from={pts[0].d < addDays(t, -180) ? addDays(t, -180) : pts[0].d} to={t} unit={u} label={name + ' estimated max'} />}
    {data.sessions.length > 0 && <div style="margin-top:8px">{data.sessions.slice(0, 6).map(s => <div class="rx"><span class="n">{shortDate(s.day)}</span><span class="s" style="white-space:normal">{s.text}</span></div>)}</div>}
    <div class="row wrap" style="margin-top:14px">
      <button class="btn slim" onClick={() => setForm(true)}><ICamera size={18} />Form check</button>
      <a class="btn slim" href={'https://www.youtube.com/results?search_query=' + encodeURIComponent(name + ' technique')} target="_blank" rel="noreferrer">Watch demos</a>
    </div>
  </Sheet>
    {form && <FormSheet lift={name} onClose={() => setForm(false)} />}
  </>
}
void h
