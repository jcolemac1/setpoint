import { h } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import type { PlanDay, Readiness } from '../types'
import { S, dayDoc, emit, today, updateDay } from '../store'
import { buildFromPlan, startWorkout } from '../session'
import { AREAS } from '../muscles'
import { ENERGY_L, SLEEP, adjustWorkout, areasForDay, readinessScore } from '../insights'
import { Sheet } from './kit'
import { primeAudio } from './Workout'

/** Start a planned session, asking how the athlete feels first unless they've turned that off or already answered today. */
export function beginPlanned(pd: PlanDay) {
  primeAudio()
  const r = dayDoc(today()).readiness
  if (S.profile?.readiness === false) { startWorkout(buildFromPlan(pd)); return }
  if (r) { startWorkout(adjustWorkout(buildFromPlan(pd), r).w); return }
  S.readyFor = { pd }; emit()
}

export const levelText = { green: 'Ready', yellow: 'Go easier', red: 'Low' } as const

export function ReadinessSheet() {
  const pd = S.readyFor!.pd
  const [sleep, setSleep] = useState(0)
  const [energy, setEnergy] = useState(0)
  const [sore, setSore] = useState<Record<string, 1 | 2>>({})
  const rel = useMemo(() => areasForDay(pd), [pd.id])
  const close = () => { S.readyFor = null; emit() }
  const ready = sleep > 0 && energy > 0
  const res = ready ? readinessScore(sleep, energy, sore, pd) : null
  const r: Readiness | null = res ? { sleep, energy, sore, score: res.score, level: res.level, at: Date.now() } : null
  const plan = useMemo(() => r ? adjustWorkout(buildFromPlan(pd), r) : null, [sleep, energy, JSON.stringify(sore)])
  const cycle = (a: string) => { const n = { ...sore }; const v = n[a]; if (!v) n[a] = 1; else if (v === 1) n[a] = 2; else delete n[a]; setSore(n) }
  const go = (adjusted: boolean) => {
    if (r) updateDay(today(), d => { d.readiness = r })
    const w = adjusted && plan ? plan.w : { ...buildFromPlan(pd), ...(r ? { ready: { score: r.score, level: r.level } } : {}) }
    S.readyFor = null
    startWorkout(w)
  }
  return <Sheet title={'Before ' + pd.title} onClose={close} footer={ready ? <>
    <button class="btn" onClick={() => go(false)}>As written</button>
    <button class="btn primary" onClick={() => go(true)}>{plan?.changes.length ? 'Start adjusted' : 'Start'}</button>
  </> : <button class="btn" onClick={() => go(false)}>Skip and start</button>}>
    <p class="muted small" style="margin-bottom:12px">Three quick answers. Setpoint trims today’s session on a rough day and tells you when to push on a good one.</p>
    <div class="label" style="margin-bottom:6px">Sleep last night</div>
    <div class="chips wrap5" role="radiogroup" aria-label="Sleep last night">{SLEEP.slice(1).map((l, i) => <button role="radio" aria-checked={sleep === i + 1} class={'chip' + (sleep === i + 1 ? ' on' : '')} onClick={() => setSleep(i + 1)}>{l}</button>)}</div>
    <div class="label" style="margin:14px 0 6px">Energy right now</div>
    <div class="chips wrap5" role="radiogroup" aria-label="Energy">{ENERGY_L.slice(1).map((l, i) => <button role="radio" aria-checked={energy === i + 1} class={'chip' + (energy === i + 1 ? ' on' : '')} onClick={() => setEnergy(i + 1)}>{l}</button>)}</div>
    <div class="label" style="margin:14px 0 2px">Anything sore or hurting?</div>
    <p class="tiny" style="margin-bottom:8px">Tap once for sore, twice for pain, again to clear. Gold dots are trained today.</p>
    <div class="areas">{AREAS.map(([k, l]) => <button class={sore[k] === 2 ? 'pain' : sore[k] === 1 ? 'sore' : ''} aria-pressed={!!sore[k]} aria-label={l + (sore[k] === 2 ? ': pain' : sore[k] === 1 ? ': sore' : '') + (rel.has(k) ? ', trained today' : '')} onClick={() => cycle(k)}>
      {rel.has(k) && <i aria-hidden="true" />}{l}{sore[k] ? <small>{sore[k] === 2 ? 'pain' : 'sore'}</small> : null}</button>)}</div>
    {res && plan && <div class={'ready ' + res.level} role="status">
      <div class="spread"><b>{levelText[res.level]} · {res.score}</b><span class="tiny">out of 100</span></div>
      {plan.changes.length ? <ul>{plan.changes.map(c => <li>{c}</li>)}</ul> : <p class="small">{res.level === 'green' ? 'Train as written.' + (res.score >= 80 ? ' If your top single moves fast, Setpoint will offer one more.' : '') : 'No set changes needed; cap effort at RPE 8.5.'}</p>}
      {res.pain.length > 0 && <p class="small">Pain in an area you train today: start lighter, and stop or swap if it goes past mild.</p>}
    </div>}
  </Sheet>
}
void h
