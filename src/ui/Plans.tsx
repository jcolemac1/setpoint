import { h, Fragment } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { PlanRecord } from '../types'
import { S, emit, hooks, toast, today, unit } from '../store'
import { avgSeries } from '../stats'
import { PACE_NAME } from '../goals'
import { loadPlanRecords, maintenanceCalories, modelOf, planState, resultOf, startMaintenance } from '../lifecycle'
import { checkpointData } from '../cards'
import { fmt, fullDate, int, round, shortDate } from '../util'
import { BandChart } from './Band'
import { Sheet, Spinner, useAsync } from './kit'
import { IShare, ISpark } from '../icons'

const TRACK_LABEL = { early: 'Early days', on: 'On track', ahead: 'Ahead', behind: 'Slower than planned', 'wrong-way': 'Off course', done: 'Reached' } as const
function progressText(p: import('../types').Plan, change: number | undefined, u: string) {
  const m = modelOf(p)
  if (change == null || !m) return ''
  if (m.kind === 'lift') return '+' + fmt(change) + ' ' + u + ' on ' + m.name.toLowerCase()
  return (m.target < m.startW ? '−' : '+') + fmt(change) + ' ' + u
}
const signed = (n: number, u: string) => (n > 0 ? '+' : n < 0 ? '−' : '') + fmt(Math.abs(n)) + ' ' + u

/** Today's view of the plan: am I on track, what's next, and what to do when it's done. */
export function PlanCard() {
  const [open, setOpen] = useState(false)
  const a = useAsync()
  const st = planState()
  const u = unit()
  if (st.kind === 'none') return null
  const sheet = open && <PlansSheet onClose={() => setOpen(false)} />

  if (st.kind === 'active') {
    const m = modelOf(st.plan)
    if (!m) return null
    const tr = st.track
    return <section class="card" aria-label="Plan progress">
      <div class="head"><ISpark /><h2>{st.plan.studio?.headline ?? st.plan.name}</h2><span class="pill">Week {st.week} of {st.weeks}</span></div>
      {tr && <p style="margin-bottom:6px"><span class={'track ' + tr.track}>{TRACK_LABEL[tr.track]}</span></p>}
      {tr && <p class="small muted">{tr.text}</p>}
      <BandChart model={m} end={st.plan.end} milestones={st.plan.studio?.milestones ?? []} actual={m.kind === 'weight' ? avgSeries(u) : undefined} height={130} />
      {st.next && <p class="small">Next milestone: <b>{shortDate(st.next.day)}</b>, {st.next.label}</p>}
      <button class="btn slim" style="margin-top:10px" onClick={() => setOpen(true)}>Plans</button>
      {sheet}
    </section>
  }

  if (st.kind === 'complete') {
    const sd = st.plan.studio
    const part = sd?.part
    const share = () => { S.moment = checkpointData(st.plan, resultOf(st.plan), today()); emit() }
    return <section class="card hero" aria-label="Checkpoint reached">
      <div class="head"><ISpark /><h2>{st.reached ? 'Checkpoint: goal reached' : 'Checkpoint reached'}</h2></div>
      <p class="mid" style="margin-bottom:6px">{progressText(st.plan, st.change, u)}{st.change != null ? ' in ' + st.weeks + ' weeks' : st.weeks + ' weeks done'}</p>
      <p class="small muted">{st.reached ? 'You did exactly what you set out to do.' : 'That’s real progress, and it’s banked.'} Next, hold here for a few weeks: holding is what makes the change stick, and it resets hunger and energy before your next setpoint.{part && part.n < part.of ? ' Setpoint ' + (part.n + 1) + ' of ' + part.of + ' comes after.' : ''}</p>
      <div class="row" style="margin-top:12px">
        <button class="btn grow" disabled={a.busy} onClick={() => hooks.newPlan?.()}>Next setpoint</button>
        <button class="btn primary grow" disabled={a.busy} onClick={() => a.run(async () => { await startMaintenance(); toast('Holding your checkpoint', 'good') })}>{a.busy ? <Spinner /> : null}Hold here</button>
      </div>
      <button class="btn block" style="margin-top:10px" onClick={share}><IShare />Share checkpoint</button>
      {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
      <button class="link" style="margin-top:10px" onClick={() => setOpen(true)}>All plans</button>
      {sheet}
    </section>
  }

  const sp = st.plan.setpoint
  return <section class="card" aria-label="Holding your checkpoint">
    <div class="head"><ISpark /><h2>Holding your checkpoint</h2>{st.weeks > 0 && <span class="pill">Week {st.weeks + 1}</span>}</div>
    {sp ? <p class="mid">{fmt(sp.weight)} <span class="unit">{u}</span> <span class="small muted">± {sp.band}</span></p> : <p class="muted small">Log weigh-ins to set your range.</p>}
    {st.current != null && sp && <p style="margin:6px 0"><span class={'track ' + (st.inRange ? 'on' : 'behind')}>{st.inRange ? 'In range' : 'Outside range'}</span> <span class="small muted">7-day average {fmt(st.current)} {u}</span></p>}
    <p class="small muted">{st.inRange === false ? 'A few days outside the range is normal. If the average stays out for a week, the targets adjust.' : 'Eat at maintenance, keep training, let the new weight settle.'}</p>
    {st.ready && <div class="row" style="margin-top:12px"><button class="btn primary grow" onClick={() => hooks.newPlan?.()}>Set your next setpoint</button></div>}
    <button class="link" style="margin-top:10px" onClick={() => setOpen(true)}>All plans</button>
    {sheet}
  </section>
}

/** Every plan: the current one and the finished ones, each with what it achieved. */
export function PlansSheet({ onClose }: { onClose: () => void }) {
  const [recs, setRecs] = useState<PlanRecord[] | null>(null)
  const a = useAsync()
  useEffect(() => { loadPlanRecords().then(setRecs) }, [])
  const p = S.plan, u = unit(), st = planState()
  const mc = maintenanceCalories()
  return <Sheet title="Plans" onClose={onClose}>
    {p && <div class="card hero">
      <div class="label">{p.mode === 'maintain' ? 'Holding your checkpoint' : 'Current setpoint'}</div>
      <h2 style="margin:4px 0">{p.studio?.headline ?? p.name}</h2>
      <p class="small muted">{fullDate(p.start)} to {fullDate(p.end)}{p.studio ? ' · ' + PACE_NAME[p.studio.pace] + ' pace' : ''}</p>
      {p.studio?.words && <p class="tiny" style="margin-top:6px">You said: “{p.studio.words}”</p>}
      <div class="row wrap" style="margin-top:12px">
        <button class="btn grow" onClick={() => { onClose(); hooks.newPlan?.() }}>New setpoint</button>
        {st.kind === 'active' && <button class="btn grow" disabled={a.busy} onClick={() => a.run(async () => { await startMaintenance(); toast('Holding your checkpoint', 'good'); onClose() })}>Hold here</button>}
      </div>
      {st.kind === 'active' && <p class="tiny" style="margin-top:8px">Holding means eating at maintenance{mc.calories ? ' (about ' + int(mc.calories) + ' kcal, ' + mc.how + ')' : ''} with the same training. Your current plan is kept in history.</p>}
      {a.error && <p class="over small">{a.error}</p>}
    </div>}
    <div class="label" style="margin:8px 0">Checkpoints</div>
    {recs == null ? <p class="muted small"><Spinner /> Loading…</p> : !recs.length ? <p class="muted small">Every plan you finish becomes a checkpoint here, with what it achieved. Plans you switch from are kept too.</p>
      : recs.map(r => <div class="card">
        <div class="spread"><b>{r.plan.studio?.headline ?? r.plan.name}</b>
          {r.outcome === 'completed' && r.plan.mode !== 'maintain' && <button class="iconbtn" aria-label={'Share checkpoint: ' + (r.plan.studio?.headline ?? r.plan.name)} onClick={() => { S.moment = checkpointData(r.plan, r.result, r.ended); onClose(); emit() }}><IShare size={20} /></button>}</div>
        <p class="small muted">{shortDate(r.plan.start)} – {shortDate(r.ended)} · {r.outcome === 'completed' ? (r.plan.mode === 'maintain' ? 'held' : 'checkpoint') : r.outcome === 'maintenance-ended' ? 'held' : 'switched'}</p>
        <p class="small" style="margin-top:4px">{r.result.change != null ? signed(r.result.change, u) + ' body weight' : ''}{r.result.liftEnd != null && r.result.liftStart != null ? (r.result.change != null ? ' · ' : '') + r.plan.studio?.model?.kind + ' ' + round(r.result.liftStart, 0) + ' → ' + round(r.result.liftEnd, 0) : ''}{(r.result.change != null || r.result.liftEnd != null) ? ' · ' : ''}{r.result.sessions} sessions</p>
      </div>)}
  </Sheet>
}
void Fragment
