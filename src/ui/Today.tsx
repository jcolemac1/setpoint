import { h } from 'preact'
import { useState } from 'preact/hooks'
import { S, applyPlanUpdate, dayDoc, gym, history, today, unit, updateDay, toast } from '../store'
import { cardioFor, phaseFor, planDayFor, cardioMinutes } from '../plan'
import { nextTarget, review, targetText } from '../progression'
import { latestWeight, reviewH, totals } from '../stats'
import { startWorkout } from '../session'
import { beginPlanned, levelText } from './Readiness'
import { adjustWorkout } from '../insights'
import { buildFromPlan } from '../session'
import { CloseMacrosSheet } from './Nutrition'
import { CommentsCard, PartnersCard } from './Share'
import { DueCard } from './Due'
import { WhyLine, WinsCard } from './Wins'
import { WaterCard } from './Water'
import { PlanCard } from './Plans'
import { shell } from '../shell'
import { askCoach, dailyNote } from '../coach'
import { addDays, clock, fmt, int, longDate, num, round, WEEKDAYS } from '../util'
import { convert } from '../units'
import { Bar, Sheet, Spinner, useAsync } from './kit'
import { primeAudio } from './Workout'
import { IBar, IFork, ILeft, IPlay, IRight, IRun, IScale, ISend, ISpark, ICheck } from '../icons'
import type { Macros } from '../types'

export function DateBar({ day, setDay }: { day: string; setDay: (d: string) => void }) {
  const t = today()
  return <div class="datebar">
    <button class="iconbtn" aria-label="Previous day" onClick={() => setDay(addDays(day, -1))}><ILeft /></button>
    <label class="when">{day === t ? 'Today · ' + longDate(day).split(', ')[1] : longDate(day)}
      <input type="date" aria-label="Choose date" value={day} max={addDays(t, 365)} onChange={e => { const v = (e.target as HTMLInputElement).value; if (v) setDay(v) }} /></label>
    <button class="iconbtn" aria-label="Next day" onClick={() => setDay(addDays(day, 1))}><IRight /></button>
    {day !== t && <button class="today link" onClick={() => setDay(t)}>Today</button>}
  </div>
}

export function MacroRows({ t, tg }: { t: Macros; tg: Macros | null }) {
  const rows: [string, number, number | undefined][] = [['Protein', t.protein, tg?.protein], ['Carbs', t.carbs, tg?.carbs], ['Fat', t.fat, tg?.fat]]
  return <div class="stack" style="margin-top:12px">
    {rows.map(([l, v, g]) => <div class="macro">
      <span>{l}</span>
      {g ? <Bar value={v} max={g} label={l} /> : <span />}
      <span class="nowrap"><b class={g && v > g * 1.02 ? 'over' : ''}>{int(v)}</b><span class="muted">{g ? ' / ' + g : ''} g</span></span>
    </div>)}
  </div>
}

export function Today({ day, setDay, go, openLog }: { day: string; setDay: (d: string) => void; go: (tab: string) => void; openLog: (k: string) => void }) {
  const d = dayDoc(day)
  const pd = planDayFor(S.plan, day)
  const rx = cardioFor(S.plan, day)
  const t = totals(d), tg = phaseFor(S.plan, day)?.targets ?? null
  const u = unit()
  const w = latestWeight()
  const done = d.workouts
  const active = S.active
  const [close, setClose] = useState(false)

  const training = <section class="card hero" aria-label="Training">
    <div class="head"><IBar /><h2>{done.length ? 'Training done' : pd ? pd.title : 'No lifting planned'}</h2>{d.readiness ? <span class={'pill lvl ' + d.readiness.level}>{levelText[d.readiness.level]} {d.readiness.score}</span> : pd && !done.length && <span class="pill">{pd.exercises.length} lifts</span>}</div>
    {done.length ? done.map(wk => <div>
      {wk.groups.slice(0, 6).map(g => {
        const r = reviewH(g, wk, day)
        return <div class="rx"><span class="n">{g.name}</span><span class="s">{r.text}</span>
          {g.target && r.next && <span class="c">{r.ok ? 'Target met · next: ' + targetText(r.next, wk.unit) : (g.target.load && !g.target.repsMax ? r.total + ' reps over ' + r.workSets.length + ' sets vs ' + targetText(g.target, wk.unit) : 'Target ' + targetText(g.target, wk.unit)) + ' · next: ' + targetText(r.next, wk.unit)}</span>}</div>
      })}
    </div>) : pd ? <>
      {pd.exercises.slice(0, 3).map((pe, i) => {
        const nt = nextTarget(pe, S.plan!.unit, u, history(), gym(), pd.id, i, pd.exercises)
        return <div class="rx"><span class="n">{pe.name}</span><span class="s">{targetText(nt.target, u, pe.name, gym())}{pe.per === 'm' ? ' m' : pe.per ? ' per ' + pe.per : ''}</span>{pe.cue && <span class="c">{pe.cue}</span>}</div>
      })}
      {pd.exercises.length > 3 && <p class="tiny" style="margin-top:4px">+ {pd.exercises.slice(3).map(e => e.name).join(', ')}</p>}
      {d.readiness && day === today() && (() => { const n = adjustWorkout(buildFromPlan(pd), d.readiness!).changes.length; return n ? <p class="small" style="margin-top:8px;color:var(--gold2)">Readiness is {({ green: 'good', yellow: 'so-so', red: 'low' } as const)[d.readiness!.level]} today: {n} {n === 1 ? 'change' : 'changes'} will apply when you start.</p> : null })()}
      {day === today() && <WhyLine names={pd.exercises.map(e => e.name)} />}
      <div class="row" style="margin-top:14px">
        {active ? <button class="btn primary grow" onClick={() => startWorkout(active)}><IPlay size={18} />Resume workout</button>
          : day === today() ? <button class="btn primary grow" onClick={() => beginPlanned(pd)}><IPlay size={18} />Start {pd.title}</button>
            : <button class="btn grow" onClick={() => go('train')}>See this week</button>}
      </div>
    </> : <>
      <p class="muted">{S.plan ? 'Rest day on your plan.' : 'No plan yet.'} Log anything you did with + below.</p>
      {active && <button class="btn primary block" style="margin-top:12px" onClick={() => startWorkout(active)}><IPlay size={18} />Resume workout</button>}
    </>}
  </section>

  const cmin = cardioMinutes(d.cardio)
  const cardio = (rx || d.cardio.length > 0) && <section class="card" aria-label="Cardio">
    <div class="head"><IRun /><h2>{rx ? rx.mode : 'Cardio'}</h2>{rx && <span class={'pill' + (cmin >= rx.minutes ? ' gold' : '')}>{Math.round(cmin)} / {rx.minutes} min</span>}</div>
    {rx && <p class="muted small">{rx.brief}</p>}
    {d.cardio.map(c => <div class="rx"><span class="n">{c.activity}</span><span class="s">{clock(c.seconds)}{c.miles ? ' · ' + round(S.profile?.distUnit === 'km' ? c.miles * 1.609344 : c.miles, 2) + ' ' + (S.profile?.distUnit || 'mi') : ''}</span></div>)}
    <button class="btn slim" style="margin-top:12px" onClick={() => openLog('cardio')}>Log cardio</button>
  </section>

  const remaining = tg ? tg.calories - t.calories : null
  const food = <section class="card" aria-label="Food">
    <div class="head"><IFork /><h2>Food</h2>{d.flex && <span class="pill">Flexible day</span>}{d.foodDone && <span class="pill gold"><ICheck size={14} />Complete</span>}</div>
    <div class="spread">
      <div><span class="big">{int(t.calories)}</span><span class="unit">{tg ? '/ ' + int(tg.calories) + ' kcal' : 'kcal'}</span></div>
      {remaining !== null && <div class={'mid ' + (remaining < -tg!.calories * 0.02 ? 'over' : '')} style="text-align:right">{remaining >= 0 ? int(remaining) : int(-remaining)}<span class="unit">{remaining >= 0 ? 'left' : 'over'}</span></div>}
    </div>
    {tg && <div style="margin-top:10px"><Bar value={t.calories} max={tg.calories} label="Calories" /></div>}
    <MacroRows t={t} tg={tg} />
    {!tg && <p class="tiny" style="margin-top:8px">{phaseFor(S.plan, day)?.title ? phaseFor(S.plan, day)!.title + ': no calorie target in this phase.' : 'Set targets in You → Plan.'}</p>}
    <div class="row" style="margin-top:14px"><button class="btn slim grow" onClick={() => openLog('food')}>Add food</button>{tg && remaining! > 120 ? <button class="btn slim" onClick={() => setClose(true)}>Close my macros</button> : <button class="btn slim" onClick={() => go('food')}>{d.meals.length} meals</button>}</div>
    {close && <CloseMacrosSheet day={day} onClose={() => setClose(false)} />}
  </section>

  return <div>
    <DateBar day={day} setDay={setDay} />
    {S.planUpdate && S.rt?.owner && S.profile?.planUpdate !== S.planUpdate.version && <PlanUpdateCard />}
    {shell.banner?.()}
    <CommentsCard />
    <WinsCard day={day} />
    {day === today() && <PartnersCard />}
    {day === today() && <PlanCard />}
    {day === today() && <DueCard go={go} />}
    {training}
    {cardio}
    {food}
    <WaterCard day={day} />
    <StepsCard day={day} />
    <BodyCard day={day} />
    <CoachCard day={day} />
    {w.last && <p class="foot">Latest weigh-in {w.last.v} {u}{w.avg && w.avg.n >= 3 ? ' · 7-day average ' + w.avg.v : ''}.</p>}
  </div>
}

function StepsCard({ day }: { day: string }) {
  const d = dayDoc(day), target = S.plan?.steps
  const [v, setV] = useState('')
  if (!target && d.steps == null) return null
  const save = () => {
    const n = num(v.replace(/[ ,.]/g, ''))
    if (n == null || n < 0 || n > 150000) { toast('Enter today’s total steps', 'bad'); return }
    updateDay(day, x => { x.steps = Math.round(n) }); setV(''); toast('Steps saved', 'good')
  }
  return <section class="card" aria-label="Steps">
    <div class="head"><IRun /><h2>Steps</h2><span class="mid">{int(d.steps ?? 0)}{target ? <span class="unit">/ {int(target)}</span> : null}</span></div>
    {target ? <Bar value={d.steps ?? 0} max={target} label="Steps" /> : null}
    <form class="row" style="margin-top:12px" onSubmit={e => { e.preventDefault(); save() }}>
      <input class="input grow" inputMode="numeric" aria-label="Total steps today" placeholder={d.steps ? 'Update total' : 'Total so far'} value={v} onInput={e => setV((e.target as HTMLInputElement).value)} />
      <button class="btn primary" type="submit" disabled={!v.trim()}>Save</button>
    </form>
    <p class="tiny" style="margin-top:8px">Copy the total from your phone’s health app. Treadmill sessions count on top.</p>
  </section>
}

function BodyCard({ day }: { day: string }) {
  const d = dayDoc(day), u = unit()
  const [v, setV] = useState('')
  const cur = d.checkin?.weight != null ? round(convert(d.checkin.weight, d.checkin.unit, u), 1) : null
  const save = () => {
    const n = num(v)
    if (n == null || n < 20 || n > 1500) { toast('Enter a weight between 20 and 1,500', 'bad'); return }
    updateDay(day, x => { x.checkin = { ...(x.checkin ?? { unit: u, lenUnit: S.profile?.lenUnit || 'in' }), unit: u, weight: n, at: Date.now() } })
    setV(''); toast('Weigh-in saved', 'good')
  }
  return <section class="card" aria-label="Weigh-in">
    <div class="head"><IScale /><h2>Weigh-in</h2>{cur != null && <span class="mid">{fmt(cur)}<span class="unit">{u}</span></span>}</div>
    {cur == null ? <form class="row" onSubmit={e => { e.preventDefault(); save() }}>
      <div class="suffix grow"><input class="input" inputMode="decimal" aria-label={'Body weight in ' + u} placeholder={'Morning weight'} value={v} onInput={e => setV((e.target as HTMLInputElement).value)} /><em>{u}</em></div>
      <button class="btn primary" type="submit" disabled={!v.trim()}>Save</button>
    </form> : <p class="tiny">Logged. Edit or add measurements and lipids from Progress.</p>}
  </section>
}

function CoachCard({ day }: { day: string }) {
  const d = dayDoc(day)
  const a = useAsync(), q = useAsync()
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState('')
  if (S.profile?.coach === false) return null
  const available = !!S.rt?.sample
  return <section class="card" aria-label="Coach">
    <div class="head"><ISpark /><h2>Coach</h2>{d.note && <span class="tiny">{d.note.by === 'ChatGPT' ? 'earlier note' : 'Claude'}</span>}</div>
    {d.note ? <div class="note coach">{d.note.text}</div> : <p class="muted small">Claude reads today's log, your plan and your goals, then gives one finding and one next step.</p>}
    {available ? <>
      <button class="btn block" style="margin-top:12px" disabled={a.busy} onClick={() => a.run(async () => {
        const text = await dailyNote(day)
        if (text) await updateDay(day, x => { x.note = { text, at: Date.now(), by: 'Claude' } })
      })}>{a.busy ? <Spinner label="Writing note" /> : <ISpark size={18} />}{d.note ? 'Refresh note' : 'Get today’s note'}</button>
      {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
      <form class="row" style="margin-top:12px" onSubmit={e => { e.preventDefault(); if (question.trim()) q.run(async () => setAnswer(await askCoach(question.trim(), day))) }}>
        <input class="input grow" aria-label="Ask the coach" placeholder="Ask about your training or food" value={question} onInput={e => setQuestion((e.target as HTMLInputElement).value)} />
        <button class="iconbtn" type="submit" aria-label="Send question" disabled={q.busy || !question.trim()}>{q.busy ? <Spinner /> : <ISend />}</button>
      </form>
      {answer && <div class="note" style="margin-top:10px">{answer}</div>}
      {q.error && <p class="over small" style="margin-top:8px">{q.error}</p>}
      <p class="tiny" style="margin-top:10px">Sends the relevant parts of your log to Claude when you ask. Turn the coach off in You.</p>
    </> : <p class="tiny" style="margin-top:8px">Open Setpoint inside Claude to use the coach.</p>}
  </section>
}

function PlanUpdateCard() {
  const u = S.planUpdate
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!u) return null
  const apply = async () => { setBusy(true); setOpen(false); await applyPlanUpdate(); toast('New routine is live. Goals, phases and your history are unchanged.', 'good') }
  return <section class="card hero" aria-label="Routine update">
    <div class="head"><ISpark /><h2>{u.title || 'Routine update'}</h2></div>
    <ul class="small muted" style="margin:0 0 12px 18px;padding:0">{(u.summary || []).map((x: string) => <li style="margin-bottom:4px">{x}</li>)}</ul>
    <div class="row"><button class="btn slim" onClick={() => setOpen(true)}>See the days</button><button class="btn primary slim grow" disabled={busy} onClick={apply}>{busy ? <Spinner /> : null}Use new routine</button></div>
    {open && <Sheet title={u.title || 'Routine update'} onClose={() => setOpen(false)} footer={<button class="btn primary" disabled={busy} onClick={apply}>Use new routine</button>}>
      {(u.days || []).map((d: { weekday: number; title: string; exercises: { name: string; sets: number; reps: number; repsMax?: number; load: number; per?: string; cue?: string }[] }) => <div class="card" style="background:var(--raise)">
        <b>{WEEKDAYS[d.weekday]} · {d.title}</b>
        {d.exercises.map(e => <div class="rx"><span class="n">{e.name}</span><span class="s">{e.sets} × {e.reps}{e.repsMax ? '–' + e.repsMax : ''}{e.per === 'm' ? ' m' : e.per ? ' per ' + e.per : ''}{e.load ? ' @ ' + e.load : ''}</span>{e.cue && <span class="c">{e.cue}</span>}</div>)}
      </div>)}
      {(u.rules || []).map((r: { title: string; text: string }) => <p class="small" style="margin-bottom:8px"><b>{r.title}.</b> {r.text}</p>)}
    </Sheet>}
  </section>
}
