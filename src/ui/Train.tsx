import { h, Fragment } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import type { Workout } from '../types'
import { S, dayDoc, gym, history, today, toast, unit, updateDay } from '../store'
import { cardioWeek, cardioMinutes, planDayFor } from '../plan'
import { nextTarget, records, targetText } from '../progression'
import { startWorkout } from '../session'
import { beginPlanned } from './Readiness'
import { ExerciseSheet } from './Exercise'
import { SessionComments } from './Share'
import { addDays, clock, fullDate, longDate, mondayOf, num, round, shortDate, WD, WEEKDAYS } from '../util'
import { Dialog, Sheet } from './kit'
import { Summary } from './Workout'
import { ShareCards } from './ShareCards'
import { CardioSheet } from './LogSheets'
import { IBar, ILeft, IPlay, IRight, IRun, IShare, ITrash, ITrophy, ICheck } from '../icons'

const perText = (p?: string) => p === 'm' ? ' m' : p ? ' per ' + p : ''

export function Train({ day, setDay, go }: { day: string; setDay: (d: string) => void; go: (t: string) => void }) {
  const [view, setView] = useState<{ day: string; w: Workout } | null>(null)
  const [cardioEdit, setCardioEdit] = useState<string | null>(null)
  const [more, setMore] = useState(20)
  const [about, setAbout] = useState<{ name: string; cue?: string } | null>(null)
  const mon = mondayOf(day)
  const t = today()
  const u = unit()
  const plan = S.plan
  const pd = planDayFor(plan, day)
  const cw = cardioWeek(plan, day)
  const recs = useMemo(() => records(history(), u), [S.version])
  const hist = history()
  const d = dayDoc(day)

  return <div>
    <div class="spread" style="margin-bottom:6px">
      <button class="iconbtn" aria-label="Previous week" onClick={() => setDay(addDays(mon, -7))}><ILeft /></button>
      <b>Week of {shortDate(mon)}{cw.week ? ' · ' + cw.week.focus : ''}</b>
      <button class="iconbtn" aria-label="Next week" onClick={() => setDay(addDays(mon, 7))}><IRight /></button>
    </div>
    <div class="week" role="group" aria-label="Days of the week">
      {Array.from({ length: 7 }, (_, j) => {
        const dd = addDays(mon, j), doc = S.days.get(dd), planned = planDayFor(plan, dd)
        const did = !!doc?.workouts.length
        return <button class={(dd === day ? 'sel ' : '') + (dd === t ? 'today' : '')} aria-pressed={dd === day} aria-label={longDate(dd) + (planned ? ', ' + planned.title : '') + (did ? ', done' : '')} onClick={() => setDay(dd)}>
          <span>{WD[j]}</span><b>{Number(dd.slice(8))}</b><i class={did ? 'done' : planned ? 'plan' : ''} />
        </button>
      })}
    </div>

    <section class="card hero" style="margin-top:12px">
      <div class="head"><IBar /><h2>{longDate(day)}</h2></div>
      {d.workouts.length ? d.workouts.map(w => <button class="item" style="padding:10px 0" onClick={() => setView({ day, w })}><span class="t"><b>{w.title}</b><small>{w.groups.length === 1 ? '1 lift' : w.groups.length + ' lifts'} · {w.groups.reduce((n, g) => n + g.sets.length, 0)} sets{w.ended ? ' · ' + clock((w.ended - w.started) / 1000) : ''}</small></span><ICheck /></button>)
        : pd ? <>
          <p class="muted small" style="margin-bottom:6px">{pd.title}</p>
          {pd.exercises.map((pe, i) => { const nt = nextTarget(pe, plan!.unit, u, hist, gym(), pd.id, i, pd.exercises); return <div class="rx"><button class="n exname" onClick={() => setAbout({ name: pe.name, cue: pe.cue })}>{pe.name}</button><span class="s">{targetText(nt.target, u, pe.name, gym())}{perText(pe.per)}</span><span class="c">{[pe.cue, nt.cue, 'rest ' + clock(pe.rest)].filter(Boolean).join(' · ')}</span></div> })}
          {S.active ? <button class="btn primary block" style="margin-top:12px" onClick={() => startWorkout(S.active!)}><IPlay size={18} />Resume workout</button>
            : <button class="btn primary block" style="margin-top:12px" onClick={() => beginPlanned(pd)}><IPlay size={18} />Start {day === t ? '' : 'this session '}now</button>}
        </> : <p class="muted">No lifting planned. {plan ? 'Use + to log anything extra.' : ''}</p>}
    </section>

    {cw.rows.length > 0 && <section class="card">
      <div class="head"><IRun /><h2>Cardio this week</h2><span class="pill">{Math.round(Array.from({ length: 7 }, (_, j) => cardioMinutes(S.days.get(addDays(mon, j))?.cardio ?? [])).reduce((a, b) => a + b, 0))} / {cw.rows.reduce((n, r) => n + r.minutes, 0)} min</span></div>
      {cw.rows.map(r => {
        const got = cardioMinutes(S.days.get(r.day)?.cardio ?? [])
        return <div class="cardiorow">
          <div class="d">{WEEKDAYS[r.weekday]} · {shortDate(r.day)}</div>
          <div class="m"><span>{r.mode}</span><span class={'nowrap ' + (got >= r.minutes ? 'good' : '')}>{got ? Math.round(got) + ' / ' : ''}{r.minutes} min</span></div>
          <p>{r.brief}</p>
          {r.day <= t && got < r.minutes && <button class="link" onClick={() => setCardioEdit(r.day)}>Log it</button>}
        </div>
      })}
    </section>}

    {plan && <section class="card">
      <div class="head"><IBar /><h2>{plan.name}</h2><button class="link" onClick={() => go('you-program')}>Edit</button></div>
      <p class="tiny" style="margin-bottom:6px">{shortDate(plan.start)} – {fullDate(plan.end)} · {plan.days.length} lifting days</p>
      <div class="list">{plan.days.map(p => <button class="item" onClick={() => setDay(addDays(mon, p.weekday))}><span class="t"><b>{WEEKDAYS[p.weekday]} · {p.title}</b><small>{p.exercises.map(e => e.name).join(', ')}</small></span></button>)}</div>
    </section>}

    {recs.length > 0 && <section class="card">
      <div class="head"><ITrophy /><h2>Records</h2></div>
      {recs.map(r => <div class="rx"><span class="n">{r.label}</span><span class="s">{r.single ? r.single.v + ' ' + u + ' single' : ''}</span>
        <span class="c">{r.single ? shortDate(r.single.d) + ' · ' : ''}{r.est ? 'best estimated max ' + r.est.v + ' ' + u + ' from ' + r.est.s + ', ' + shortDate(r.est.d) : ''}</span></div>)}
    </section>}

    <section class="card">
      <div class="head"><IBar /><h2>History</h2><span class="tiny">{hist.length} sessions</span></div>
      {hist.length ? <div class="list">{hist.slice(0, more).map(h => <button class="item" onClick={() => setView(h)}><span class="t"><b>{h.w.title}</b><small>{fullDate(h.day)} · {h.w.groups.length === 1 ? '1 lift' : h.w.groups.length + ' lifts'}{h.w.source === 'hevy' ? ' · imported' : ''}</small></span></button>)}</div> : <p class="empty">Finished workouts appear here.</p>}
      {hist.length > more && <button class="link" onClick={() => setMore(more + 40)}>Show more</button>}
    </section>

    {about && <ExerciseSheet name={about.name} cue={about.cue} onClose={() => setAbout(null)} />}
    {view && <SessionSheet day={view.day} w={view.w} onClose={() => setView(null)} />}
    {cardioEdit && <CardioSheet day={cardioEdit} onClose={() => setCardioEdit(null)} />}
  </div>
}

function SessionSheet({ day, w, onClose }: { day: string; w: Workout; onClose: () => void }) {
  const [edit, setEdit] = useState(false)
  const [draft, setDraft] = useState<Workout>(structuredClone(w))
  const [del, setDel] = useState(false)
  const [sharing, setSharing] = useState(false)
  const archived = w.source === 'hevy' && !S.days.get(day)?.workouts.some(x => x.id === w.id)
  const save = () => { updateDay(day, d => { d.workouts = d.workouts.map(x => x.id === w.id ? draft : x) }); toast('Session updated', 'good'); onClose() }
  return <><Sheet title={w.title} onClose={onClose} footer={archived ? <button class="btn" onClick={() => setSharing(true)}><IShare />Share</button> : edit ? <><button class="btn" onClick={() => setEdit(false)}>Cancel</button><button class="btn primary" onClick={save}>Save changes</button></> : <><button class="btn danger" aria-label="Delete session" onClick={() => setDel(true)}><ITrash /></button><button class="btn" onClick={() => setEdit(true)}>Edit sets</button><button class="btn" onClick={() => setSharing(true)}><IShare />Share</button></>}>
    <p class="tiny" style="margin-bottom:8px">{fullDate(day)}{archived ? ' · imported history (read-only)' : ''}</p>
    {!edit ? <>
      <Summary w={w} />
      <div style="margin-top:12px">{w.groups.map(g => <div class="rx"><span class="n">{g.name}</span><span class="s" style="white-space:normal;text-align:right">{g.sets.map(s => (s.type === 'warmup' ? 'w ' : s.type === 'drop' ? 'd ' : '') + (s.load ? round(s.load, 2) : 'BW') + '×' + s.reps + (s.rpe ? '@' + s.rpe : '')).join('  ')}</span>{g.note && <span class="c">{g.note}</span>}</div>)}</div>
      {w.notes && <div class="note" style="margin-top:12px">{w.notes}</div>}
      <SessionComments sid={w.id} />
    </> : <>
      {draft.groups.map((g, i) => <div style="margin-bottom:12px"><b>{g.name}</b>
        {g.sets.map((s, j) => <div class="row" style="margin-top:6px">
          <span class="tiny" style="width:28px">{j + 1}</span>
          <div class="suffix grow"><input class="input" inputMode="decimal" aria-label={g.name + ' set ' + (j + 1) + ' load'} value={String(s.load)} onInput={e => { const v = num((e.target as HTMLInputElement).value); const x = structuredClone(draft); x.groups[i].sets[j].load = v ?? 0; setDraft(x) }} /><em>{w.unit}</em></div>
          <div class="suffix grow"><input class="input" inputMode="numeric" aria-label={g.name + ' set ' + (j + 1) + ' reps'} value={String(s.reps)} onInput={e => { const v = num((e.target as HTMLInputElement).value); const x = structuredClone(draft); x.groups[i].sets[j].reps = Math.round(v ?? 0); setDraft(x) }} /><em>reps</em></div>
          <button class="iconbtn" aria-label={'Delete set ' + (j + 1)} onClick={() => { const x = structuredClone(draft); x.groups[i].sets.splice(j, 1); x.groups = x.groups.filter(y => y.sets.length); setDraft(x) }}><ITrash size={18} /></button>
        </div>)}
      </div>)}
    </>}
  </Sheet>
    {sharing && <Sheet title="Share workout" onClose={() => setSharing(false)}><ShareCards w={w} day={day} /></Sheet>}
    {del && <Dialog title="Delete this session?" onClose={() => setDel(false)} actions={<><button class="btn" onClick={() => setDel(false)}>Keep</button><button class="btn danger" onClick={() => { const removed = w; updateDay(day, d => { d.workouts = d.workouts.filter(x => x.id !== w.id) }); onClose(); toast('Session deleted', undefined, () => updateDay(day, d => { d.workouts.push(removed) })) }}>Delete</button></>}>Its sets come out of your records and next targets.</Dialog>}
  </>
}
void Fragment
