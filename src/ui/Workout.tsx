import { h, Fragment } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { LiftGroup, LiftSet, SetType, Workout } from '../types'
import { S, emit, gym, history, setActive, toast, unit, updateDay } from '../store'
import { exKey, findPRs, lastPerformed, review, targetText } from '../progression'
import { isBarbell, platePlan, standardGym } from '../units'
import { clock, num, round } from '../util'
import { newGroup, warmupRamp, workoutDay } from '../session'
import { exerciseNames } from '../catalog'
import { sessionTake } from '../coach'
import { autoregulate, roundLoad } from '../insights'
import { ExerciseSheet } from './Exercise'
import { ShareCards } from './ShareCards'
import { reviewH } from '../stats'
import { Dialog, Sheet, Spinner, useAsync } from './kit'
import { ICheck, IDown, IInfo, IMore, INote, IPlus, ISpark, ISwap, ITrash, ITrophy, IX } from '../icons'
import { WhyLine } from './Wins'

/* ---------- sound and screen helpers (best effort inside the sandbox) ---------- */
let audio: AudioContext | null = null
export function primeAudio() {
  try {
    if (!audio) audio = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()
    if (audio.state === 'suspended') audio.resume()
  } catch { audio = null }
}
function beep() {
  try {
    if (!audio) return
    const t = audio.currentTime
    for (let i = 0; i < 3; i++) {
      const o = audio.createOscillator(), g = audio.createGain()
      o.frequency.value = i === 2 ? 1175 : 880; o.type = 'sine'
      g.gain.setValueAtTime(0.0001, t + i * 0.28); g.gain.exponentialRampToValueAtTime(0.35, t + i * 0.28 + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.28 + 0.22)
      o.connect(g).connect(audio.destination); o.start(t + i * 0.28); o.stop(t + i * 0.28 + 0.25)
    }
  } catch { /* audio refused */ }
  try { navigator.vibrate?.([200, 100, 200]) } catch { /* no vibration */ }
}
let wake: { release: () => Promise<void> } | null = null
async function keepAwake(on: boolean) {
  try {
    if (on && !wake && 'wakeLock' in navigator) wake = await (navigator as unknown as { wakeLock: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock.request('screen')
    if (!on && wake) { await wake.release(); wake = null }
  } catch { wake = null }
}

type W = Workout & { restEnd?: number; restTotal?: number; restLabel?: string; restAlerted?: boolean; cur?: number }

const TYPES: [SetType, string, string][] = [['warmup', 'W', 'Warm-up'], ['working', '', 'Working'], ['single', '1', 'Top single'], ['drop', 'D', 'Drop set'], ['failure', 'F', 'To failure']]
const badge = (s: LiftSet, n: number) => s.type === 'working' ? String(n) : TYPES.find(t => t[0] === s.type)?.[1] || String(n)

function fmtPrev(s: LiftSet | undefined, u: string) {
  if (!s) return '—'
  return (s.load ? round(s.load, 2) : 'BW') + '×' + s.reps + (s.rpe ? ' @' + s.rpe : '') + (u ? '' : '')
}

export function WorkoutScreen({ onClose }: { onClose: () => void }) {
  const w = S.active as W
  const [now, setNow] = useState(Date.now())
  const [rpeFor, setRpeFor] = useState<string | null>(null)
  const [menu, setMenu] = useState<null | 'workout' | number>(null)
  const [typeFor, setTypeFor] = useState<[number, number] | null>(null)
  const [plates, setPlates] = useState<number | null>(null)
  const [swap, setSwap] = useState<number | 'add' | null>(null)
  const [noteFor, setNoteFor] = useState<number | null>(null)
  const [finish, setFinish] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [about, setAbout] = useState<number | null>(null)
  const [warmFor, setWarmFor] = useState<number | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const u = w.unit
  const g0 = gym()
  const gy = g0 && g0.unit === u ? g0 : standardGym(u)

  useEffect(() => { keepAwake(true); const t = setInterval(() => setNow(Date.now()), 250); const v = () => { if (document.visibilityState === 'visible') { setNow(Date.now()); keepAwake(true) } }; document.addEventListener('visibilitychange', v); return () => { clearInterval(t); document.removeEventListener('visibilitychange', v); keepAwake(false) } }, [])

  const restLeft = w.restEnd ? (w.restEnd - now) / 1000 : null
  useEffect(() => {
    if (w.restEnd && restLeft !== null && restLeft <= 0 && !w.restAlerted) { beep(); change({ ...cur(), restAlerted: true }) }
  }, [restLeft !== null && restLeft <= 0])

  const prevs = useMemo(() => {
    const hist = history()
    return w.groups.map(g => lastPerformed(hist, g.name, w.planDayId, g.planIndex, w.groups.filter(x => exKey(x.name) === exKey(g.name)).length <= 1))
  }, [w.groups.map(g => g.name).join('|')])

  function change(next: W, immediate = false) { setActive(next, immediate) }
  const cur = () => S.active as W
  function upGroup(i: number, fn: (g: LiftGroup) => LiftGroup) { const c = cur(); change({ ...c, groups: c.groups.map((g, j) => j === i ? fn(structuredClone(g)) : g) }) }
  function upSet(i: number, j: number, patch: Partial<LiftSet>) { upGroup(i, g => { g.sets[j] = { ...g.sets[j], ...patch }; return g }) }

  function tick(i: number, j: number) {
    primeAudio()
    const w = cur()
    const g = w.groups[i], s = g.sets[j]
    if (s.done) { upSet(i, j, { done: false }); setRpeFor(null); return }
    const groups = w.groups.map((x, a) => a === i ? { ...x, sets: x.sets.map((y, b) => b === j ? { ...y, done: true } : y) } : x)
    const restSec = s.type === 'warmup' ? 60 : g.rest || 120
    const lastOfGroup = groups[i].sets.every(x => x.done)
    let nextLabel = ''
    const nj = groups[i].sets.findIndex(x => !x.done)
    const lbl = (x: LiftSet) => (x.load ? round(x.load, 2) + ' ' + u + ' × ' : '') + x.reps + (x.load ? '' : ' reps')
    if (nj >= 0) nextLabel = g.name + ' · set ' + (nj + 1) + ': ' + lbl(groups[i].sets[nj])
    else {
      const ni = groups.findIndex((x, a) => a > i && x.sets.some(y => !y.done))
      if (ni >= 0) { const ns = groups[ni].sets.find(y => !y.done)!; nextLabel = 'Next: ' + groups[ni].name + ', ' + lbl(ns) }
    }
    const allDone = groups.every(x => x.sets.every(y => y.done))
    change({ ...w, groups, restEnd: allDone ? undefined : Date.now() + restSec * 1000, restTotal: restSec, restLabel: nextLabel, restAlerted: false }, true)
    if (s.type !== 'warmup') setRpeFor(i + ':' + j)
    else if (!w.warm && isBarbell(g.name) && g.target?.load && groups[i].sets.filter(x => x.type === 'warmup').every(x => x.done)) setWarmFor(i)
    if (lastOfGroup) setTimeout(() => {
      const el = scroller.current?.querySelector<HTMLElement>('[data-ex="' + (i + 1) + '"]')
      el?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
    }, 350)
  }

  function setRpe(i: number, j: number, r: number | undefined) {
    setRpeFor(null)
    const before = cur()
    const withRpe: W = { ...before, groups: before.groups.map((g, a) => a === i ? { ...g, sets: g.sets.map((x, b) => b === j ? { ...x, rpe: r } : x) } : g) }
    const adj = r != null ? autoregulate(withRpe, i, j, r) : null
    change(adj ? { ...withRpe, groups: adj.groups } : withRpe, true)
    if (adj?.groups[i]?.offer && !withRpe.groups[i].offer) {
      const o = adj.groups[i].offer!
      toast(adj.msg, 'good', () => upGroup(i, x => { x.sets.push({ type: 'single', load: o.load, reps: 1 }); x.offer = undefined; return x }), 'Add it')
    } else if (adj) toast(adj.msg, undefined, () => change({ ...cur(), groups: withRpe.groups }, true))
  }
  function warmFeel(i: number, f: 'heavy' | 'normal' | 'light') {
    setWarmFor(null)
    const c = cur()
    if (f !== 'heavy') { change({ ...c, warm: f, groups: c.groups.map((g, a) => a === i && f === 'light' ? { ...g, auto: (g.auto ? g.auto + ' ' : '') + 'Warm-ups moved fast: take the work as written.' } : g) }, true); return }
    const g = c.groups[i], todo = g.sets.find(x => !x.done && x.type !== 'warmup')
    if (!todo) { change({ ...c, warm: f }, true); return }
    const after = roundLoad(todo.load * 0.95, g.name, u)
    const groups = c.groups.map((x, a) => a !== i ? x : { ...x, auto: 'Warm-ups felt heavy, so work sets dropped from ' + todo.load + ' to ' + after + ' ' + u + '.', sets: x.sets.map(y => y.done || y.type === 'warmup' ? y : { ...y, load: after }) })
    change({ ...c, warm: f, groups }, true)
    toast('Work sets dropped to ' + after + ' ' + u, undefined, () => change({ ...cur(), groups: c.groups }, true))
  }

  const doneSets = w.groups.reduce((n, g) => n + g.sets.filter(s => s.done).length, 0)
  const allSets = w.groups.reduce((n, g) => n + g.sets.length, 0)
  const curIdx = w.groups.findIndex(g => g.sets.some(s => !s.done))

  return <div class="wo" role="dialog" aria-label={'Workout: ' + w.title}>
    <div class="wohead">
      <button class="iconbtn" aria-label="Minimize workout" onClick={onClose}><IDown /></button>
      <div class="t"><b>{w.title}</b><small>{clock((now - w.started) / 1000)} · {doneSets}/{allSets} sets</small></div>
      <button class="iconbtn" aria-label="Workout options" onClick={() => setMenu('workout')}><IMore /></button>
      <button class={'btn slim' + (doneSets ? ' primary' : '')} disabled={!doneSets} onClick={() => setFinish(true)}>Finish</button>
    </div>
    <div class="scroll" ref={scroller}><div class="inner">
      {!doneSets && <WhyLine names={w.groups.map(g => g.name)} />}
      {w.groups.map((g, i) => {
        const past = prevs[i]
        const pastByType = (t: SetType, k: number) => {
          if (!past) return undefined
          const list = past.group.sets.filter(s => (t === 'warmup') === (s.type === 'warmup') && s.done !== false)
          return list[k]
        }
        const counters: Record<string, number> = {}
        const done = g.sets.filter(s => s.done).length
        return <section class={'ex' + (i === curIdx ? ' cur' : '')} data-ex={i} key={i + g.name}>
          <div class="exh">
            <div class="t">
              <h3>{g.name}</h3>
              {g.target ? <p>{targetText(g.target, u, g.name, gy)} · rest {clock(g.rest)}</p> : <p>Rest {clock(g.rest)}{past ? ' · last ' + past.day.slice(5).replace('-', '/') : ''}</p>}
              {g.target && <div class="cue">{!g.target.load ? (!past ? 'First time: pick a weight that leaves 1–2 good reps in the tank' : g.target.repsMax ? 'Work up to ' + g.target.repsMax + ' reps a set' : '') : g.target.repsMax ? 'Add load once every set reaches ' + g.target.repsMax : g.target.sets * g.target.reps === 1 ? 'A clean single at RPE 9 or less earns the next step' : 'Finish all ' + g.target.sets * g.target.reps + ' reps to earn the next step'}</div>}
              {g.cue && <p>{g.cue}</p>}
              {g.note && <p>Note: {g.note}</p>}
              {g.auto && <p class="auto">{g.auto}</p>}
            </div>
            <span class="done">{done}/{g.sets.length}</span>
            <button class="iconbtn" aria-label={'Options for ' + g.name} onClick={() => setMenu(i)}><IMore /></button>
          </div>
          <div class="sets">
            <div class="sethead"><span>Set</span><span>Previous</span><span>{u}</span><span>Reps</span><span class="sr">Done</span></div>
            {g.sets.map((s, j) => {
              const kind = s.type === 'warmup' ? 'w' : 'x'
              counters[kind] = (counters[kind] || 0) + 1
              const n = counters[kind]
              const p = pastByType(s.type, n - 1)
              const id = 'g' + i + 's' + j
              return <Fragment key={j}>
                <div class={'set' + (s.done ? ' is-done' : '')}>
                  <button class={'badge ' + s.type} aria-label={'Set ' + (j + 1) + ' type: ' + (TYPES.find(t => t[0] === s.type)?.[2]) + '. Change'} onClick={() => setTypeFor([i, j])}>{badge(s, n)}</button>
                  <span class="prev" title="Last time">{p ? fmtPrev(p, u) : '—'}</span>
                  <NumCell id={id + 'l'} label={g.name + ' set ' + (j + 1) + ' load in ' + u} mode="decimal" value={s.load} onValue={v => upSet(i, j, { load: v ?? 0 })} />
                  <NumCell id={id + 'r'} label={g.name + ' set ' + (j + 1) + ' reps'} mode="numeric" value={s.reps} onValue={v => upSet(i, j, { reps: v != null ? Math.max(0, Math.round(v)) : 0 })} />
                  <button class="ok" aria-label={(s.done ? 'Undo ' : 'Complete ') + g.name + ' set ' + (j + 1)} aria-pressed={!!s.done} disabled={!s.done && !s.reps} onClick={() => tick(i, j)}><ICheck /></button>
                </div>
                {rpeFor === i + ':' + j && s.done && <div class="rpe" role="group" aria-label="How hard was that set (RPE)">
                  <span class="cap">How hard? RPE (10 = nothing left)</span>
                  <div class="chs">{[7, 7.5, 8, 8.5, 9, 9.5, 10].map(r => <button class={s.rpe === r ? 'on' : ''} aria-pressed={s.rpe === r} onClick={() => setRpe(i, j, s.rpe === r ? undefined : r)}>{r}</button>)}</div>
                </div>}
              </Fragment>
            })}
          </div>
          {warmFor === i && <div class="rpe" role="group" aria-label="How did the warm-ups feel">
            <span class="cap">How did the warm-ups move?</span>
            <div class="chs">{([['heavy', 'Heavy'], ['normal', 'Normal'], ['light', 'Fast']] as const).map(([k, l]) => <button style="font:600 16px var(--txt)" onClick={() => warmFeel(i, k)}>{l}</button>)}</div>
          </div>}
          {g.offer && <div class="offer"><span>Optional: one more single at <b>{g.offer.load} {u}</b></span>
            <button class="btn slim primary" onClick={() => upGroup(i, x => { x.sets.push({ type: 'single', load: x.offer!.load, reps: 1 }); x.offer = undefined; return x })}>Add it</button>
            <button class="iconbtn" aria-label="No thanks" onClick={() => upGroup(i, x => { x.offer = undefined; return x })}><IX size={18} /></button></div>}
          <div class="exfoot">
            <button class="btn ghost slim" onClick={() => upGroup(i, x => { const last = x.sets.filter(y => y.type !== 'warmup').at(-1) || x.sets.at(-1); x.sets.push({ type: last?.type === 'warmup' ? 'working' : last?.type || 'working', load: last?.load || 0, reps: last?.reps || 0 }); return x })}><IPlus size={18} />Add set</button>
            {isBarbell(g.name) && !g.sets.some(s => s.type === 'warmup') && warmupRamp(g, u).length > 0 && <button class="btn ghost slim" onClick={() => upGroup(i, x => { x.sets = [...warmupRamp(x, u), ...x.sets]; return x })}><IPlus size={18} />Warm-ups</button>}
            {isBarbell(g.name) && <button class="btn ghost slim" onClick={() => setPlates(i)}>Plates</button>}
          </div>
        </section>
      })}
      <button class="btn block" onClick={() => setSwap('add')}><IPlus />Add exercise</button>
      {!w.groups.length && <p class="empty" style="margin-top:12px">Add your first exercise to start logging.</p>}
    </div></div>

    {restLeft !== null && <div class={'restbar' + (restLeft <= 0 && restLeft > -4 ? ' alert' : '')} role="timer" aria-live="off">
      <div class="inner" style="max-width:600px;margin:0 auto">
        <div class={'clock' + (restLeft <= 0 ? ' go' : '')} aria-label={restLeft > 0 ? 'Rest ' + clock(restLeft) + ' left' : 'Rest over'}>{restLeft > 0 ? clock(restLeft) : '+' + clock(-restLeft)}</div>
        <div class="what"><b>{restLeft > 0 ? 'Rest' : 'Go'}</b>{w.restLabel || 'Next set'}</div>
        <button class="adj" aria-label="Rest 15 seconds less" onClick={() => { const c = cur(); change({ ...c, restEnd: (c.restEnd || Date.now()) - 15000 }, true) }}>−15</button>
        <button class="adj" aria-label="Rest 15 seconds more" onClick={() => { const c = cur(); change({ ...c, restEnd: (c.restEnd || Date.now()) + 15000, restAlerted: false }, true) }}>+15</button>
        <button class="adj" aria-label="End rest" onClick={() => change({ ...cur(), restEnd: undefined }, true)}><IX size={20} /></button>
      </div>
      <div style="max-width:600px;margin:0 auto"><div class="prog"><i style={{ width: Math.max(0, Math.min(100, restLeft > 0 && w.restTotal ? 100 - restLeft / w.restTotal * 100 : 100)) + '%' }} /></div></div>
    </div>}

    {typeFor && (() => {
      const [i, j] = typeFor, s = w.groups[i].sets[j]
      return <Sheet title={'Set ' + (j + 1)} onClose={() => setTypeFor(null)}>
        <div class="list">
          {TYPES.map(([t, , l]) => <button class="item" onClick={() => { upSet(i, j, { type: t, reps: t === 'single' ? 1 : s.reps }); setTypeFor(null) }}><span class="t"><b>{l}</b></span>{s.type === t && <ICheck />}</button>)}
          <button class="item" onClick={() => { upGroup(i, g => { g.sets.splice(j, 1); return g }); setTypeFor(null) }}><span class="t"><b class="over">Delete this set</b></span><ITrash /></button>
        </div>
      </Sheet>
    })()}

    {typeof menu === 'number' && <Sheet title={w.groups[menu].name} onClose={() => setMenu(null)}>
      <div class="list">
        <button class="item" onClick={() => { setAbout(menu); setMenu(null) }}><IInfo /><span class="t"><b>About this exercise</b><small>Cues, muscles, your history</small></span></button>
        <button class="item" onClick={() => { setSwap(menu); setMenu(null) }}><ISwap /><span class="t"><b>Swap exercise</b><small>Keeps the sets; progression restarts for the new lift</small></span></button>
        <button class="item" onClick={() => { setNoteFor(menu); setMenu(null) }}><INote /><span class="t"><b>{w.groups[menu].note ? 'Edit note' : 'Add note'}</b></span></button>
        <div class="item"><span class="t"><b>Rest between sets</b></span>
          <div class="row">{[60, 90, 120, 180, 240].map(sec => <button class={'chip' + (w.groups[menu].rest === sec ? ' on' : '')} onClick={() => upGroup(menu, g => { g.rest = sec; return g })}>{clock(sec)}</button>)}</div></div>
        {menu > 0 && <button class="item" onClick={() => { const i = menu; const gs = [...w.groups];[gs[i - 1], gs[i]] = [gs[i], gs[i - 1]]; change({ ...w, groups: gs }); setMenu(null) }}><span class="t"><b>Move up</b></span></button>}
        <button class="item" onClick={() => { const i = menu; change({ ...w, groups: w.groups.filter((_, j) => j !== i) }); setMenu(null) }}><ITrash /><span class="t"><b class="over">Remove exercise</b></span></button>
      </div>
    </Sheet>}

    {menu === 'workout' && <WorkoutMenu w={w} onClose={() => setMenu(null)} onRename={t => change({ ...w, title: t })} onDiscard={() => { setMenu(null); setDiscard(true) }} onAdd={() => { setMenu(null); setSwap('add') }} />}

    {swap !== null && <ExercisePicker title={swap === 'add' ? 'Add exercise' : 'Swap ' + w.groups[swap].name} onClose={() => setSwap(null)} onPick={name => {
      if (swap === 'add') change({ ...w, groups: [...w.groups, newGroup(name)] })
      else upGroup(swap, g => ({ ...g, name, planIndex: undefined, target: undefined }))
      setSwap(null)
    }} />}

    {noteFor !== null && <NoteSheet value={w.groups[noteFor].note || ''} onClose={() => setNoteFor(null)} onSave={v => { upGroup(noteFor, g => ({ ...g, note: v || undefined })); setNoteFor(null) }} />}

    {plates !== null && <PlateSheet name={w.groups[plates].name} load={(w.groups[plates].sets.find(s => !s.done) || w.groups[plates].sets.at(-1))?.load || w.groups[plates].target?.load || 0} unit={u} onClose={() => setPlates(null)} />}

    {discard && <Dialog title="Discard this workout?" onClose={() => setDiscard(false)} actions={<><button class="btn" onClick={() => setDiscard(false)}>Keep</button><button class="btn danger" onClick={() => { setActive(null, true); setDiscard(false); onClose(); toast('Workout discarded') }}>Discard</button></>}>
      {doneSets ? doneSets + ' completed sets will be lost.' : 'Nothing has been logged yet.'}
    </Dialog>}

    {about !== null && w.groups[about] && <ExerciseSheet name={w.groups[about].name} cue={w.groups[about].cue} onClose={() => setAbout(null)} />}

    {finish && <FinishSheet w={w} onClose={() => setFinish(false)} onSaved={onClose} />}
  </div>
}

function NumCell({ id, label, value, mode, onValue }: { id: string; label: string; value: number; mode: 'decimal' | 'numeric'; onValue: (v: number | undefined) => void }) {
  const [text, setText] = useState(value ? String(round(value, 2)) : '')
  const focused = useRef(false)
  useEffect(() => { if (!focused.current) setText(value ? String(round(value, 2)) : '') }, [value])
  return <input id={id} aria-label={label} inputMode={mode} value={text} placeholder="0" enterKeyHint="done"
    onFocus={e => { focused.current = true; (e.target as HTMLInputElement).select() }}
    onBlur={() => { focused.current = false; setText(value ? String(round(value, 2)) : '') }}
    onInput={e => { const t = (e.target as HTMLInputElement).value; setText(t); const v = num(t); if (v !== undefined || t.trim() === '') onValue(v) }} />
}

function WorkoutMenu({ w, onClose, onRename, onDiscard, onAdd }: { w: Workout; onClose: () => void; onRename: (t: string) => void; onDiscard: () => void; onAdd: () => void }) {
  const [t, setT] = useState(w.title)
  return <Sheet title="Workout" onClose={onClose}>
    <label class="field" for="wo-title"><span>Name</span><input class="input" id="wo-title" value={t} onInput={e => setT((e.target as HTMLInputElement).value)} onBlur={() => t.trim() && onRename(t.trim())} /></label>
    <div class="list">
      <button class="item" onClick={onAdd}><IPlus /><span class="t"><b>Add exercise</b></span></button>
      <button class="item" onClick={onDiscard}><ITrash /><span class="t"><b class="over">Discard workout</b><small>Deletes this session without saving</small></span></button>
    </div>
  </Sheet>
}

export function ExercisePicker({ title, onClose, onPick }: { title: string; onClose: () => void; onPick: (n: string) => void }) {
  const [q, setQ] = useState('')
  const all = useMemo(exerciseNames, [])
  const hits = q.trim() ? all.filter(n => n.toLowerCase().includes(q.trim().toLowerCase())) : all
  return <Sheet title={title} onClose={onClose} tall>
    <label class="field" for="ex-q"><span>Search or type a new exercise</span><input class="input" id="ex-q" data-autofocus value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} placeholder="e.g. Incline dumbbell press" /></label>
    <div class="list">
      {q.trim() && !all.some(n => n.toLowerCase() === q.trim().toLowerCase()) && <button class="item" onClick={() => onPick(q.trim())}><IPlus /><span class="t"><b>Add “{q.trim()}”</b></span></button>}
      {hits.slice(0, 60).map(n => <button class="item" onClick={() => onPick(n)}><span class="t"><b>{n}</b></span></button>)}
    </div>
  </Sheet>
}

function NoteSheet({ value, onClose, onSave }: { value: string; onClose: () => void; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  return <Sheet title="Exercise note" onClose={onClose} footer={<button class="btn primary" onClick={() => onSave(v.trim())}>Save note</button>}>
    <label class="field" for="ex-note"><span>Cues, pain, setup, equipment</span><textarea class="input" id="ex-note" data-autofocus value={v} onInput={e => setV((e.target as HTMLTextAreaElement).value)} /></label>
  </Sheet>
}

export function PlateSheet({ name, load, unit: u, onClose }: { name: string; load: number; unit: 'lb' | 'kg'; onClose: () => void }) {
  const g0 = gym()
  const gy = g0 && g0.unit === u ? g0 : standardGym(u)
  const [v, setV] = useState(load ? String(load) : '')
  const total = num(v) ?? 0
  const plan = total ? platePlan(gy, total) : null
  return <Sheet title="Load the bar" onClose={onClose}>
    <p class="muted small" style="margin-bottom:10px">{name} · {gy.name}, {gy.bar} {u} bar</p>
    <label class="field" for="pl-total"><span>Total weight</span><div class="suffix"><input class="input" id="pl-total" inputMode="decimal" value={v} onInput={e => setV((e.target as HTMLInputElement).value)} /><em>{u}</em></div></label>
    {plan ? <>
      <div class="label">Each side</div>
      {plan.side.length ? <div class="plates">{plan.side.map(p => <span>{p}</span>)}</div> : <p class="muted">Empty bar</p>}
      {Math.abs(plan.made - total) > 0.01 && <p class="over small" style="margin-top:10px">Closest you can load is {plan.made} {u}.</p>}
    </> : total > 0 && total < gy.bar ? <p class="over small">Lighter than the bar ({gy.bar} {u}).</p> : null}
  </Sheet>
}

function FinishSheet({ w, onClose, onSaved }: { w: W; onClose: () => void; onSaved: () => void }) {
  const day = workoutDay(w)
  const [notes, setNotes] = useState(w.notes || '')
  const [busy, setBusy] = useState(false)
  const final: Workout = useMemo(() => {
    const groups = w.groups.map(({ offer, ...g }) => { void offer; return { ...g, sets: g.sets.filter(s => s.done).map(s => ({ ...s, done: true })) } }).filter(g => g.sets.length)
    const { restEnd, restTotal, restLabel, restAlerted, cur, ...rest } = w; void restEnd; void restTotal; void restLabel; void restAlerted; void cur
    return { ...rest, groups, ended: Date.now(), notes: notes.trim() || undefined }
  }, [w, notes])
  const prs = useMemo(() => findPRs(final, day, history(), unit()), [final])
  const skipped = w.groups.reduce((n, g) => n + g.sets.filter(s => !s.done).length, 0)

  async function save() {
    setBusy(true)
    const done = { ...final, ended: Date.now() }
    S.saved = { w: done, day, prs }
    S.showWorkout = false
    await updateDay(day, d => { d.workouts = [...d.workouts.filter(x => x.id !== done.id), done] })
    setActive(null, true)
    emit()
    onSaved()
  }

  return <Sheet title="Finish workout" onClose={onClose} footer={<><button class="btn" onClick={onClose}>Back</button><button class="btn primary" disabled={busy} onClick={save}>Save workout</button></>}>
    <Summary w={final} prs={prs} />
    {skipped > 0 && <p class="tiny" style="margin:8px 0">{skipped} unticked {skipped === 1 ? 'set is' : 'sets are'} left out.</p>}
    <label class="field" for="wo-notes" style="margin-top:12px"><span>Session notes (optional)</span><textarea class="input" id="wo-notes" value={notes} onInput={e => setNotes((e.target as HTMLTextAreaElement).value)} placeholder="Sleep, energy, no spotter, anything to remember" /></label>
  </Sheet>
}

export function SavedSheet() {
  const sv = S.saved!
  const [take, setTake] = useState('')
  const coach = useAsync()
  const close = () => { S.saved = null; emit() }
  return <Sheet title="Workout saved" onClose={close} footer={<button class="btn" onClick={close}>Done</button>}>
    <ShareCards w={sv.w} day={sv.day} />
    <div class="label" style="margin-top:18px">This session</div>
    <Summary w={sv.w} prs={sv.prs} />
    {S.profile?.coach !== false && S.rt?.sample && <div style="margin-top:14px">
      {take ? <div class="note coach">{take}</div> :
        <button class="btn block" disabled={coach.busy} onClick={() => coach.run(async () => setTake(await sessionTake(sv.w, sv.day)))}>{coach.busy ? <Spinner /> : <ISpark />}Ask the coach about this session</button>}
      {coach.error && <p class="over small" style="margin-top:8px">{coach.error}</p>}
    </div>}
  </Sheet>
}

export function Summary({ w, prs }: { w: Workout; prs?: string[] }) {
  const u = w.unit
  const g0 = gym()
  return <div class="summary">
    <p class="muted small" style="margin-bottom:6px">{w.ended ? clock((w.ended - w.started) / 1000) + ' · ' : ''}{w.groups.reduce((n, g) => n + g.sets.length, 0)} sets</p>
    {w.groups.map(g => {
      const r = reviewH(g, w, workoutDay(w))
      return <div class="rx">
        <span class="n">{g.name}</span>
        <span class="s">{r.text}</span>
        {g.target && <span class="c">
          {g.target.load && !g.target.repsMax
            ? r.total + ' reps over ' + r.workSets.length + ' sets · target ' + targetText(g.target, u) + (r.within !== r.total ? ' (' + r.within + ' of ' + r.goal + ' inside it)' : '') + '. '
            : 'Target ' + targetText(g.target, u) + '. '}
          {r.next && (r.ok ? 'Next: ' + targetText(r.next, u) + '.' : 'Next: repeat ' + targetText(r.next, u) + '. ' + r.reason)}
        </span>}
      </div>
    })}
    {prs && prs.length > 0 && <div style="margin-top:10px">{prs.map(p => <div class="pr"><ITrophy size={20} /><span>{p}</span></div>)}</div>}
  </div>
}
