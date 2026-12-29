import { h } from 'preact'
import { useState } from 'preact/hooks'
import type { Cardio, Checkin } from '../types'
import { S, dayDoc, today, toast, unit, updateDay } from '../store'
import { cardioFor, planDayFor } from '../plan'
import { ACTIVITIES } from '../catalog'
import { blankWorkout, startWorkout } from '../session'
import { beginPlanned } from './Readiness'
import { clock, num, parseClock, round, uid, shortDate } from '../util'
import { convert, kmh, mph } from '../units'
import { Dialog, Field, Seg, Sheet } from './kit'
import { primeAudio } from './Workout'
import { IBar, IFork, IRun, IScale, ITrash } from '../icons'

export function PlusMenu({ day, onClose, open }: { day: string; onClose: () => void; open: (k: string) => void }) {
  const pd = planDayFor(S.plan, today())
  const [pick, setPick] = useState(false)
  if (pick) return <Sheet title="Start a workout" onClose={onClose}>
    <div class="list">
      {(S.plan?.days ?? []).map(d => <button class="item" onClick={() => { onClose(); beginPlanned(d) }}><IBar /><span class="t"><b>{d.title}</b><small>{d.exercises.map(e => e.name).slice(0, 3).join(', ')}</small></span></button>)}
      <button class="item" onClick={() => { primeAudio(); startWorkout(blankWorkout()); onClose() }}><IBar /><span class="t"><b>Empty workout</b><small>Add exercises as you go</small></span></button>
    </div>
  </Sheet>
  return <Sheet title={'Log for ' + (day === today() ? 'today' : shortDate(day))} onClose={onClose}>
    <div class="list">
      {S.active ? <button class="item" onClick={() => { startWorkout(S.active!); onClose() }}><IBar /><span class="t"><b>Resume workout</b><small>{S.active.title}</small></span></button>
        : <button class="item" onClick={() => setPick(true)}><IBar /><span class="t"><b>Start workout</b><small>{pd ? 'Today: ' + pd.title : 'Pick a session or start empty'}</small></span></button>}
      <button class="item" onClick={() => open('food')}><IFork /><span class="t"><b>Food</b><small>Search, saved meals, label photo or a description</small></span></button>
      <button class="item" onClick={() => open('cardio')}><IRun /><span class="t"><b>Cardio</b><small>{cardioFor(S.plan, day) ? 'Planned: ' + cardioFor(S.plan, day)!.mode + ', ' + cardioFor(S.plan, day)!.minutes + ' min' : 'Walks, runs, classes, mile test'}</small></span></button>
      <button class="item" onClick={() => open('checkin')}><IScale /><span class="t"><b>Check-in</b><small>Weight, measurements, lipids</small></span></button>
    </div>
  </Sheet>
}

export function CardioSheet({ day, entry, onClose }: { day: string; entry?: Cardio; onClose: () => void }) {
  const rx = cardioFor(S.plan, day)
  const dist = S.profile?.distUnit || 'mi'
  const spd = S.profile?.distUnit === 'km' ? 'km/h' : 'mph'
  const slot = rx ? S.plan?.cardio.slots.find(x => x.weekday === rx.weekday && x.activity === rx.activity) : undefined
  const [act, setAct] = useState(entry?.activity || (rx?.activity === 'Run / walk' ? 'Run / walk' : rx?.activity) || 'Walk')
  const [time, setTime] = useState(entry ? clock(entry.seconds) : rx ? String(rx.minutes) : '')
  const [d, setD] = useState(entry?.miles ? String(round(dist === 'km' ? entry.miles * 1.609344 : entry.miles, 2)) : '')
  const sp0 = entry?.speed ?? (!entry ? slot?.speed : undefined)
  const [speed, setSpeed] = useState(sp0 ? String(round(spd === 'km/h' ? kmh(sp0) : mph(sp0), 1)) : '')
  const [incline, setIncline] = useState(entry?.incline != null ? String(entry.incline) : !entry && slot?.incline != null ? String(slot.incline) : '')
  const [notes, setNotes] = useState(entry?.notes || '')
  const [del, setDel] = useState(false)
  const mile = act === 'Mile test'
  const seconds = parseClock(time)
  const sp = num(speed)
  const distance = mile ? 1 : num(d) ?? (sp && seconds ? (spd === 'mph' ? sp : sp / 1.609344) * seconds / 3600 * (dist === 'km' ? 1.609344 : 1) : undefined)
  const ok = Number.isFinite(seconds) && seconds > 0
  const save = () => {
    const miles = distance != null ? (mile ? 1 : dist === 'km' ? distance / 1.609344 : distance) : undefined
    const c: Cardio = { id: entry?.id || uid(), activity: act, seconds: Math.round(seconds), miles: miles ? round(miles, 3) : undefined, speed: act === 'Treadmill' && sp ? { value: sp, unit: spd } : undefined, incline: act === 'Treadmill' ? num(incline) : undefined, notes: notes.trim() || undefined, mileTest: mile || undefined }
    for (const k of Object.keys(c) as (keyof Cardio)[]) if (c[k] === undefined) delete c[k]
    updateDay(day, x => { const i = x.cardio.findIndex(y => y.id === c.id); if (i >= 0) x.cardio[i] = c; else x.cardio.push(c) })
    toast('Cardio saved', 'good'); onClose()
  }
  return <><Sheet title={entry ? 'Edit cardio' : 'Log cardio'} onClose={onClose} footer={<>{entry && <button class="btn danger" aria-label="Delete" onClick={() => setDel(true)}><ITrash /></button>}<button class="btn primary" disabled={!ok} onClick={save}>Save</button></>}>
    {rx && !entry && <p class="muted small" style="margin-bottom:12px">Planned: {rx.mode}, {rx.minutes} min. {rx.brief}</p>}
    <label class="field" for="c-act"><span>Activity</span><select class="input" id="c-act" value={act} onChange={e => setAct((e.target as HTMLSelectElement).value)}>{ACTIVITIES.map(a => <option>{a}</option>)}</select></label>
    <Field id="c-time" label={mile ? 'Mile time (m:ss)' : 'Duration (minutes, or h:mm:ss)'} value={time} onInput={setTime} mode="decimal" placeholder={mile ? '9:45' : '30'} />
    {!mile && <div class="grid2">
      <Field id="c-dist" label={'Distance (optional)'} value={d} onInput={setD} mode="decimal" suffix={dist} />
      {act === 'Treadmill' ? <Field id="c-spd" label="Belt speed" value={speed} onInput={setSpeed} mode="decimal" suffix={spd} /> : <span />}
    </div>}
    {act === 'Treadmill' && <Field id="c-inc" label="Incline" value={incline} onInput={setIncline} mode="decimal" suffix="%" />}
    {!mile && distance && ok ? <p class="muted small" style="margin-bottom:12px">{round(distance, 2)} {dist} · pace {clock(seconds / distance)} per {dist}</p> : null}
    {mile && <p class="muted small" style="margin-bottom:12px">Time only the mile itself; log warm-up and cooldown separately.</p>}
    <label class="field" for="c-notes"><span>Notes</span><input class="input" id="c-notes" value={notes} onInput={e => setNotes((e.target as HTMLInputElement).value)} /></label>
  </Sheet>
    {del && entry && <Dialog title="Delete this cardio?" onClose={() => setDel(false)} actions={<><button class="btn" onClick={() => setDel(false)}>Keep</button><button class="btn danger" onClick={() => { updateDay(day, x => { x.cardio = x.cardio.filter(y => y.id !== entry.id) }); onClose(); toast('Deleted') }}>Delete</button></>}>{entry.activity}, {clock(entry.seconds)}</Dialog>}
  </>
}

export function CheckinSheet({ day, onClose }: { day: string; onClose: () => void }) {
  const cur = dayDoc(day).checkin
  const u = unit(), lu = S.profile?.lenUnit || 'in'
  const v = (n?: number, from?: string) => n == null ? '' : String(round(from && from !== u && (from === 'lb' || from === 'kg') ? convert(n, from as 'lb' | 'kg', u) : n, 1))
  const vl = (n?: number) => n == null ? '' : String(round(cur && cur.lenUnit !== lu ? (lu === 'cm' ? n * 2.54 : n / 2.54) : n, 1))
  const [f, setF] = useState({ weight: v(cur?.weight, cur?.unit), waist: vl(cur?.waist), hips: vl(cur?.hips), thigh: vl(cur?.thigh), shoulders: vl(cur?.shoulders), chest: vl(cur?.chest), arm: vl(cur?.arm), ldl: cur?.ldl != null ? String(cur.ldl) : '', hdl: cur?.hdl != null ? String(cur.hdl) : '', tg: cur?.tg != null ? String(cur.tg) : '', notes: cur?.notes || '' })
  const set = (k: keyof typeof f) => (x: string) => setF({ ...f, [k]: x })
  const save = () => {
    const c: Checkin = { unit: u, lenUnit: lu, at: Date.now() }
    const put = (k: 'weight' | 'waist' | 'hips' | 'thigh' | 'shoulders' | 'chest' | 'arm' | 'ldl' | 'hdl' | 'tg', lo: number, hi: number) => { const n = num(f[k]); if (n != null) { if (n < lo || n > hi) throw new Error(k + ' looks off'); c[k] = n } }
    try { put('weight', 20, 1500); put('waist', 5, 300); put('hips', 5, 300); put('thigh', 3, 200); put('shoulders', 5, 400); put('chest', 5, 400); put('arm', 3, 150); put('ldl', 1, 2000); put('hdl', 1, 500); put('tg', 1, 20000) } catch (e) { toast((e as Error).message, 'bad'); return }
    if (f.notes.trim()) c.notes = f.notes.trim()
    const any = ['weight', 'waist', 'hips', 'thigh', 'shoulders', 'chest', 'arm', 'ldl', 'hdl', 'tg'].some(k => (c as unknown as Record<string, unknown>)[k] != null)
    updateDay(day, x => { if (any || c.notes) x.checkin = c; else delete x.checkin })
    toast('Check-in saved', 'good'); onClose()
  }
  return <Sheet title={'Check-in · ' + shortDate(day)} onClose={onClose} footer={<button class="btn primary" onClick={save}>Save</button>}>
    <Field id="ck-w" label="Body weight" value={f.weight} onInput={set('weight')} mode="decimal" suffix={u} autofocus />
    <div class="label" style="margin:6px 0 8px">Measurements (optional)</div>
    <div class="grid2">
      <Field id="ck-waist" label="Waist" value={f.waist} onInput={set('waist')} mode="decimal" suffix={lu} />
      <Field id="ck-sh" label="Shoulders" value={f.shoulders} onInput={set('shoulders')} mode="decimal" suffix={lu} />
      <Field id="ck-ch" label="Chest" value={f.chest} onInput={set('chest')} mode="decimal" suffix={lu} />
      <Field id="ck-arm" label="Arm (flexed)" value={f.arm} onInput={set('arm')} mode="decimal" suffix={lu} />
      <Field id="ck-hips" label="Hips" value={f.hips} onInput={set('hips')} mode="decimal" suffix={lu} />
      <Field id="ck-th" label="Thigh" value={f.thigh} onInput={set('thigh')} mode="decimal" suffix={lu} />
    </div>
    <p class="tiny" style="margin:-4px 0 12px">Measure in the morning: waist at the navel, shoulders around the widest point, arm and thigh at the biggest point.</p>
    <div class="label" style="margin:6px 0 8px">Fasting lipid panel (optional)</div>
    <div class="grid3">
      <Field id="ck-ldl" label="LDL" value={f.ldl} onInput={set('ldl')} mode="decimal" />
      <Field id="ck-hdl" label="HDL" value={f.hdl} onInput={set('hdl')} mode="decimal" />
      <Field id="ck-tg" label="Trig." value={f.tg} onInput={set('tg')} mode="decimal" />
    </div>
    <p class="tiny" style="margin:-4px 0 12px">mg/dL. Setpoint charts these values; your doctor interprets them.</p>
    <Field id="ck-n" label="Notes" value={f.notes} onInput={set('notes')} />
  </Sheet>
}

export { Seg }
