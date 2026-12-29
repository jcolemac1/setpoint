import { h, Fragment } from 'preact'
import { useState } from 'preact/hooks'
import type { Goal, Gym, Plan, PlanDay, PlanExercise, Profile, Unit } from '../types'
import { S, col, emit, history, loadArchive, savePlan, saveProfile, sortedDays, stopAll, subscribe, toast, unit, write } from '../store'
import { importWorkoutCSV, packArchive } from '../importers'
import { defaultRest } from '../plan'
import { standardGym } from '../units'
import { clock, fullDate, num, parseClock, round, uid, WEEKDAYS } from '../util'
import { Dialog, Field, Seg, Sheet, Spinner, useAsync } from './kit'
import { ExercisePicker } from './Workout'
import { ICopy, IDownload, IDown, ITrash, IUpload, IPlus, IInfo, ISpark, IUser } from '../icons'
import { SharedView, SharedWithYou, ShareSettingsSheet } from './Share'
import type { ShareDoc } from '../share'
import { stopSharing } from '../share'
import { StarterOffer } from './Starter'
import { shell } from '../shell'
import { ImportBackupCard } from './ImportBackup'
import { PasteUpdate } from './PasteUpdate'

export function You({ onNewBlock, section }: { onNewBlock: () => void; section?: string }) {
  const p = S.profile!
  const [sheet, setSheet] = useState<string | null>(section === 'program' ? 'program' : null)
  const [shared, setShared] = useState<ShareDoc | null>(null)
  const set = (patch: Partial<Profile>) => saveProfile({ ...p, ...patch })
  return <div>
    <StarterOffer />
    <section class="card">
      <div class="head"><h2>Profile</h2></div>
      <NameField p={p} />
      <div class="label" style="margin-bottom:6px">Weight unit</div>
      <Seg label="Weight unit" value={p.unit} onChange={(u: Unit) => set({ unit: u, gyms: ensureGym(p, u) })} options={[['lb', 'Pounds'], ['kg', 'Kilograms']]} />
      <div class="grid2" style="margin-top:12px">
        <div><div class="label" style="margin-bottom:6px">Body measurements</div><Seg label="Length unit" value={p.lenUnit} onChange={v => set({ lenUnit: v })} options={[['in', 'in'], ['cm', 'cm']]} /></div>
        <div><div class="label" style="margin-bottom:6px">Distance</div><Seg label="Distance unit" value={p.distUnit} onChange={v => set({ distUnit: v })} options={[['mi', 'mi'], ['km', 'km']]} /></div>
      </div>
      <label class="field" for="tz" style="margin-top:12px"><span>Time zone (sets when your day starts)</span>
        <select class="input" id="tz" value={p.tz} onChange={e => set({ tz: (e.target as HTMLSelectElement).value })}>{zones(p.tz).map(z => <option>{z}</option>)}</select></label>
    </section>

    <section class="card">
      <div class="head"><h2>Training</h2></div>
      <div class="list">
        <button class="item" onClick={() => setSheet('program')}><span class="t"><b>Program</b><small>{S.plan ? S.plan.name + ' · ' + S.plan.days.length + ' days' : 'No plan yet'}</small></span></button>
        <button class="item" onClick={() => setSheet('goals')}><span class="t"><b>Goals and dates</b><small>{S.plan?.goals.length ? S.plan.goals.map(g => g.label).join(', ') : 'None set'}</small></span></button>
        <button class="item" onClick={() => setSheet('nutrition')}><span class="t"><b>Nutrition phases</b><small>{S.plan?.phases.length ? S.plan.phases.map(x => x.title).join(' → ') : 'No targets'}</small></span></button>
        <button class="item" onClick={() => setSheet('gyms')}><span class="t"><b>Gym and plates</b><small>{(p.gyms.list.find(g => g.id === p.gyms.selected) || p.gyms.list[0])?.name}</small></span></button>
        {S.plan && <button class="item" onClick={() => setSheet('update')}><ICopy /><span class="t"><b>Update from Claude</b><small>Paste a plan change from a chat; nothing to fill in</small></span></button>}
        <button class="item" onClick={onNewBlock}><ISpark /><span class="t"><b>New plan from a goal</b><small>Say what you want; see what it really takes before anything changes</small></span></button>
      </div>
    </section>

    <section class="card">
      <div class="head"><h2>Coach</h2></div>
      <label class="check"><input type="checkbox" checked={p.coach !== false} onChange={e => set({ coach: (e.target as HTMLInputElement).checked })} />Use Claude for notes, reviews, label reading and plans</label>
      <label class="check"><input type="checkbox" checked={p.readiness !== false} onChange={e => set({ readiness: (e.target as HTMLInputElement).checked })} />Ask how I feel before planned sessions</label>
      <p class="tiny">Nothing is sent until you press a coach button. Then Setpoint sends Claude the parts of your log that question needs (sets, food totals, weigh-ins, goals). Claude’s notes are coaching, not medical advice.</p>
    </section>

    <section class="card">
      <div class="head"><IUser /><h2>Partner or coach</h2></div>
      <div class="list"><button class="item" onClick={() => setSheet('share')}><span class="t"><b>Share my training</b><small>{p.share?.on ? 'On' + (p.share.weight ? ' · with body weight' : '') + (p.share.food ? ' · with food totals' : '') : 'Off'}</small></span></button></div>
    </section>
    <SharedWithYou onOpen={setShared} />

    {shell.you?.()}
    <ImportBackupCard />
    <DataCard />

    <section class="card">
      <div class="head"><IInfo /><h2>About</h2></div>
      <p class="tiny">{shell.web ? 'Setpoint uses Claude as its coach. Your log is stored under your own account, and only you can read it: other people on this Setpoint, including the person who runs it, see only what you choose to share.' : 'Setpoint 2 runs on Claude. Your log lives in this app’s private storage under your Claude account: other people with access to the app can’t read it, including its owner.'} Calorie targets use the Mifflin–St Jeor equation and are estimates; talk to a doctor before big changes, especially with lipid or other health concerns.</p>
    </section>

    {sheet === 'program' && <ProgramEditor onClose={() => setSheet(null)} />}
    {sheet === 'goals' && <GoalsEditor onClose={() => setSheet(null)} />}
    {sheet === 'nutrition' && <PhasesEditor onClose={() => setSheet(null)} />}
    {sheet === 'gyms' && <GymEditor onClose={() => setSheet(null)} />}
    {sheet === 'update' && <PasteUpdate onClose={() => setSheet(null)} />}
    {sheet === 'share' && <ShareSettingsSheet onClose={() => setSheet(null)} />}
    {shared && <SharedView share={shared} onClose={() => setShared(null)} />}
  </div>
}

function NameField({ p }: { p: Profile }) {
  const [v, setV] = useState(p.name)
  return <label class="field" for="nm"><span>Name</span><input class="input" id="nm" value={v} onInput={e => setV((e.target as HTMLInputElement).value)} onBlur={() => v.trim() && v.trim() !== p.name && saveProfile({ ...p, name: v.trim() })} /></label>
}

function zones(cur: string) {
  let list: string[] = []
  try { list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [] } catch { /* old browser */ }
  if (!list.includes(cur)) list = [cur, ...list]
  return list.length ? list : [cur]
}

function ensureGym(p: Profile, u: Unit) {
  if (p.gyms.list.some(g => g.unit === u)) return { ...p.gyms, selected: p.gyms.list.find(g => g.unit === u)!.id }
  const g = standardGym(u)
  return { selected: g.id, list: [...p.gyms.list, g] }
}

/* ---------------- program editor ---------------- */
function ProgramEditor({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(S.plan ? structuredClone(S.plan) : null)
  const [open, setOpen] = useState<number | null>(0)
  const [picker, setPicker] = useState<number | null>(null)
  if (!plan) return <Sheet title="Program" onClose={onClose}><p class="empty">Set up a plan first from You → Plan a new block.</p></Sheet>
  const up = (fn: (p: Plan) => void) => { const x = structuredClone(plan); fn(x); setPlan(x) }
  const freeDays = WEEKDAYS.map((_, i) => i).filter(i => !plan.days.some(d => d.weekday === i))
  return <><Sheet title="Program" onClose={onClose} footer={<><button class="btn" onClick={onClose}>Cancel</button><button class="btn primary" onClick={() => { savePlan({ ...plan, days: [...plan.days].sort((a, b) => a.weekday - b.weekday) }); toast('Program saved', 'good'); onClose() }}>Save program</button></>}>
    <Field id="pl-name" label="Block name" value={plan.name} onInput={v => up(p => { p.name = v })} />
    <p class="tiny" style="margin:-4px 0 12px">Loads are in {plan.unit}. Leave load at 0 to carry forward whatever you lifted last time. Rep ranges add load once every set reaches the top.</p>
    {plan.days.map((d, i) => <div class="card" style="background:var(--raise)">
      <button class="spread" style="width:100%;min-height:44px" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}><b>{WEEKDAYS[d.weekday]} · {d.title}</b><IDown /></button>
      {open === i && <DayEditor d={d} unit={plan.unit} freeDays={freeDays} onChange={nd => up(p => { p.days[i] = nd })} onRemove={() => up(p => { p.days.splice(i, 1) })} onPick={() => setPicker(i)} />}
    </div>)}
    {freeDays.length > 0 && <button class="btn block" onClick={() => { up(p => { p.days.push({ id: uid(), weekday: freeDays[0], title: 'New day', exercises: [] }) }); setOpen(plan.days.length) }}><IPlus />Add a training day</button>}
  </Sheet>
    {picker !== null && <ExercisePicker title="Add exercise" onClose={() => setPicker(null)} onPick={n => { up(p => { p.days[picker].exercises.push({ name: n, sets: 3, reps: 8, repsMax: 10, load: 0, type: 'working', rest: defaultRest(n, 'working') }) }); setPicker(null) }} />}
  </>
}

function DayEditor({ d, unit: u, freeDays, onChange, onRemove, onPick }: { d: PlanDay; unit: Unit; freeDays: number[]; onChange: (d: PlanDay) => void; onRemove: () => void; onPick: () => void }) {
  const ch = (fn: (x: PlanDay) => void) => { const x = structuredClone(d); fn(x); onChange(x) }
  const ex = (j: number, k: keyof PlanExercise, v: string) => ch(x => {
    const e = x.exercises[j]
    if (k === 'rest') { const s = parseClock(v); if (Number.isFinite(s)) e.rest = Math.round(s) }
    else if (k === 'repsMax' || k === 'loadMax') { const n = num(v); (e as unknown as Record<string, unknown>)[k] = n || undefined }
    else (e as unknown as Record<string, unknown>)[k] = num(v) ?? 0
  })
  return <div style="margin-top:8px">
    <div class="grid2">
      <Field id={'dt' + d.id} label="Title" value={d.title} onInput={v => ch(x => { x.title = v })} />
      <label class="field" for={'dw' + d.id}><span>Day</span><select class="input" id={'dw' + d.id} value={d.weekday} onChange={e => ch(x => { x.weekday = Number((e.target as HTMLSelectElement).value) })}>{[d.weekday, ...freeDays].sort().map(w => <option value={w}>{WEEKDAYS[w]}</option>)}</select></label>
    </div>
    {d.exercises.map((e, j) => <div style="border-top:1px solid var(--line);padding:10px 0">
      <div class="spread"><b>{e.name}</b><span class="row">
        {j > 0 && <button class="btn ghost slim" aria-label={'Move ' + e.name + ' up'} onClick={() => ch(x => { [x.exercises[j - 1], x.exercises[j]] = [x.exercises[j], x.exercises[j - 1]] })}>Up</button>}
        <button class="iconbtn" aria-label={'Remove ' + e.name} onClick={() => ch(x => { x.exercises.splice(j, 1) })}><ITrash size={18} /></button></span></div>
      <div class="grid3" style="margin-top:6px">
        <Field id={'s' + d.id + j} label="Sets" value={String(e.sets)} onInput={v => ex(j, 'sets', v)} mode="numeric" />
        <Field id={'r' + d.id + j} label="Reps" value={String(e.reps)} onInput={v => ex(j, 'reps', v)} mode="numeric" />
        <Field id={'rm' + d.id + j} label="To (range)" value={e.repsMax ? String(e.repsMax) : ''} onInput={v => ex(j, 'repsMax', v)} mode="numeric" placeholder="—" />
        <Field id={'l' + d.id + j} label={'Load ' + u} value={e.load ? String(e.load) : ''} onInput={v => ex(j, 'load', v)} mode="decimal" placeholder="0" />
        <Field id={'rs' + d.id + j} label="Rest m:ss" value={clock(e.rest)} onInput={v => ex(j, 'rest', v)} mode="decimal" />
        <label class="field" for={'ty' + d.id + j}><span>Type</span><select class="input" id={'ty' + d.id + j} value={e.type} onChange={ev => ch(x => { x.exercises[j].type = (ev.target as HTMLSelectElement).value as PlanExercise['type'] })}><option value="working">Sets</option><option value="single">Single</option></select></label>
      </div>
    </div>)}
    <div class="row wrap"><button class="btn slim" onClick={onPick}><IPlus size={18} />Exercise</button><button class="btn slim danger" onClick={onRemove}>Remove day</button></div>
  </div>
}

/* ---------------- goals ---------------- */
function GoalsEditor({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<Plan>(structuredClone(S.plan!))
  if (!S.plan) return <Sheet title="Goals" onClose={onClose}><p class="empty">Set up a plan first.</p></Sheet>
  const up = (fn: (p: Plan) => void) => { const x = structuredClone(plan); fn(x); setPlan(x) }
  return <Sheet title="Goals and dates" onClose={onClose} footer={<button class="btn primary" onClick={() => { savePlan(plan); toast('Goals saved', 'good'); onClose() }}>Save</button>}>
    <div class="grid2"><Field id="gs" label="Block start" type="date" value={plan.start} onInput={v => up(p => { p.start = v })} /><Field id="ge" label="Block end" type="date" value={plan.end} onInput={v => up(p => { p.end = v })} /></div>
    {plan.goals.map((g, i) => <div style="border-top:1px solid var(--line);padding-top:10px">
      <div class="spread"><b>{g.label}</b><button class="iconbtn" aria-label={'Remove ' + g.label} onClick={() => up(p => { p.goals.splice(i, 1) })}><ITrash size={18} /></button></div>
      <div class="grid2">
        <Field id={'gl' + i} label="Label" value={g.label} onInput={v => up(p => { p.goals[i].label = v })} />
        <Field id={'gt' + i} label={g.metric === 'mile' ? 'Target (m:ss)' : 'Target ' + (g.metric === 'weight' || g.metric === 'lift' ? plan.unit : g.metric === 'ldl' ? 'mg/dL' : '')} value={g.metric === 'mile' ? clock(g.target) : String(g.target)} mode="decimal"
          onInput={v => up(p => { const n = g.metric === 'mile' ? parseClock(v) : num(v); if (n && Number.isFinite(n)) p.goals[i].target = n })} />
        <Field id={'gb' + i} label="By" type="date" value={g.by || plan.end} onInput={v => up(p => { p.goals[i].by = v })} />
      </div>
    </div>)}
    <div class="label" style="margin:10px 0 6px">Add a goal</div>
    <div class="row wrap">{([['weight', 'Body weight'], ['lift:bench', 'Bench'], ['lift:squat', 'Squat'], ['lift:deadlift', 'Deadlift'], ['mile', 'Mile time'], ['waist', 'Waist'], ['ldl', 'LDL']] as [string, string][]).map(([k, l]) =>
      <button class="chip" onClick={() => up(p => { const [m, lift] = k.split(':'); p.goals.push({ id: uid(), label: l, metric: m as Goal['metric'], lift, target: m === 'mile' ? 480 : m === 'weight' ? 180 : m === 'ldl' ? 100 : m === 'waist' ? 34 : 225, by: p.end }) })}>{l}</button>)}</div>
  </Sheet>
}

function PhasesEditor({ onClose }: { onClose: () => void }) {
  const [plan, setPlan] = useState<Plan>(structuredClone(S.plan!))
  if (!S.plan) return <Sheet title="Nutrition" onClose={onClose}><p class="empty">Set up a plan first.</p></Sheet>
  const up = (fn: (p: Plan) => void) => { const x = structuredClone(plan); fn(x); setPlan(x) }
  return <Sheet title="Nutrition phases" onClose={onClose} footer={<button class="btn primary" onClick={() => { savePlan({ ...plan, phases: [...plan.phases].sort((a, b) => a.start < b.start ? -1 : 1) }); toast('Targets saved', 'good'); onClose() }}>Save</button>}>
    <p class="tiny" style="margin-bottom:10px">Each phase runs from its start date until the next one. A phase without calories shows intake without a target.</p>
    {plan.phases.map((ph, i) => <div style="border-top:1px solid var(--line);padding-top:10px">
      <div class="grid2"><Field id={'pt' + i} label="Phase" value={ph.title} onInput={v => up(p => { p.phases[i].title = v })} /><Field id={'pd' + i} label="Starts" type="date" value={ph.start} onInput={v => up(p => { p.phases[i].start = v })} /></div>
      <div class="grid2">{(['calories', 'protein', 'carbs', 'fat'] as const).map(k => <Field id={'p' + k + i} label={k[0].toUpperCase() + k.slice(1)} suffix={k === 'calories' ? 'kcal' : 'g'} mode="decimal" value={ph.targets?.[k] != null ? String(ph.targets[k]) : ''}
        onInput={v => up(p => { const n = num(v); const t = p.phases[i].targets ?? { calories: 0, protein: 0, carbs: 0, fat: 0 }; t[k] = n ?? 0; p.phases[i].targets = t.calories ? t : t.protein || t.carbs || t.fat ? t : null })} />)}</div>
      <label class="check"><input type="checkbox" checked={!!ph.flex} onChange={e => up(p => { p.phases[i].flex = (e.target as HTMLInputElement).checked ? (ph.targets ? { ...ph.targets, calories: ph.targets.calories + 600, carbs: ph.targets.carbs + 105, fat: ph.targets.fat + 20 } : null) : undefined })} />Flexible days with higher targets</label>
      {ph.flex && <><div class="grid2">{(['calories', 'protein', 'carbs', 'fat'] as const).map(k => <Field id={'pf' + k + i} label={'Flexible ' + k} suffix={k === 'calories' ? 'kcal' : 'g'} mode="decimal" value={String(ph.flex![k] ?? '')}
        onInput={v => up(p => { const f = p.phases[i].flex!; f[k] = num(v) ?? 0 })} />)}</div>
        <Field id={'pn' + i} label="Flexible days a week" mode="numeric" value={String(ph.flexPerWeek ?? 2)} onInput={v => up(p => { p.phases[i].flexPerWeek = Math.max(1, Math.min(3, Math.round(num(v) ?? 2))) })} /></>}
      <button class="btn slim danger" onClick={() => up(p => { p.phases.splice(i, 1) })}>Remove phase</button>
    </div>)}
    <button class="btn block" style="margin-top:12px" onClick={() => up(p => { p.phases.push({ start: p.end, title: 'New phase', targets: p.phases.at(-1)?.targets ?? null }) })}><IPlus />Add phase</button>
  </Sheet>
}

function GymEditor({ onClose }: { onClose: () => void }) {
  const p = S.profile!
  const [gyms, setGyms] = useState(structuredClone(p.gyms))
  const g = gyms.list.find(x => x.id === gyms.selected) || gyms.list[0]
  const up = (fn: (x: Gym) => void) => { const n = structuredClone(gyms); fn(n.list.find(x => x.id === g.id)!); setGyms(n) }
  return <Sheet title="Gym and plates" onClose={onClose} footer={<button class="btn primary" onClick={() => { saveProfile({ ...p, gyms }); toast('Gym saved', 'good'); onClose() }}>Save</button>}>
    <label class="field" for="gy"><span>Gym</span><select class="input" id="gy" value={gyms.selected} onChange={e => setGyms({ ...gyms, selected: (e.target as HTMLSelectElement).value })}>{gyms.list.map(x => <option value={x.id}>{x.name} ({x.unit})</option>)}</select></label>
    <div class="grid2"><Field id="gn" label="Name" value={g.name} onInput={v => up(x => { x.name = v })} /><Field id="gb" label="Bar" suffix={g.unit} mode="decimal" value={String(g.bar)} onInput={v => up(x => { x.bar = num(v) ?? x.bar })} /></div>
    <div class="label" style="margin-bottom:6px">Plates (pairs available)</div>
    {g.plates.map((pl, i) => <div class="row" style="margin-bottom:8px">
      <div class="suffix grow"><input class="input" inputMode="decimal" aria-label="Plate weight" value={String(pl.weight)} onInput={e => up(x => { x.plates[i].weight = num((e.target as HTMLInputElement).value) ?? pl.weight })} /><em>{g.unit}</em></div>
      <div class="suffix grow"><input class="input" inputMode="numeric" aria-label="Pairs" value={String(pl.pairs)} onInput={e => up(x => { x.plates[i].pairs = Math.max(1, Math.round(num((e.target as HTMLInputElement).value) ?? 1)) })} /><em>pairs</em></div>
      <button class="iconbtn" aria-label="Remove plate" onClick={() => up(x => { x.plates.splice(i, 1) })}><ITrash size={18} /></button>
    </div>)}
    <div class="row wrap"><button class="btn slim" onClick={() => up(x => { x.plates.push({ weight: g.unit === 'lb' ? 1.25 : 0.5, pairs: 1 }) })}><IPlus size={18} />Plate</button>
      <button class="btn slim" onClick={() => { const n = { ...standardGym(g.unit === 'lb' ? 'kg' : 'lb'), id: 'gym-' + uid().slice(0, 6) }; setGyms({ selected: n.id, list: [...gyms.list, n] }) }}>Add a {g.unit === 'lb' ? 'kilo' : 'pound'} gym</button></div>
    <p class="tiny" style="margin-top:10px">Barbell targets round to what this gym can load: the smallest plate pair is {round(Math.min(...g.plates.map(x => x.weight)) * 2, 2)} {g.unit}.</p>
  </Sheet>
}

/* ---------------- data ---------------- */
function DataCard() {
  const [del, setDel] = useState(false)
  const [typed, setTyped] = useState('')
  const [csv, setCsv] = useState<ReturnType<typeof importWorkoutCSV> | null>(null)
  const a = useAsync()
  const days = sortedDays()
  const save = async (filename: string, data: string) => {
    const d = S.rt?.downloads
    if (!d) { try { await navigator.clipboard.writeText(data); toast('Copied to clipboard (downloads aren’t available here)') } catch { toast('Downloads aren’t available in this view', 'bad') } return }
    try { await d.save({ filename, data }) } catch (e) { const c = (e as { code?: string }).code; if (c !== 'declined') toast('Couldn’t save the file' + (c ? ' (' + c + ')' : ''), 'bad') }
  }
  const exportJson = async () => {
    // Photos, form checks and reports aren't kept in memory, so fetch them for the export.
    const kind = async (k: string) => { try { return (await col().where('kind', '==', k).get()).docs.map((d: { data: () => unknown }) => d.data()) } catch { return [] } }
    const [photos, forms, reports] = await Promise.all([kind('photo'), kind('form'), kind('report')])
    await save('setpoint-' + new Date().toISOString().slice(0, 10) + '.json', JSON.stringify({ app: 'Setpoint 2', exported: new Date().toISOString(), profile: S.profile, plan: S.plan, presets: S.presets, days, weeks: [...S.weeks.values()], checkins: [...S.nutri.values()], archive: S.archive, photos, forms, reports }))
  }
  const exportCsv = () => {
    const q = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
    const rows = [['date', 'workout', 'exercise', 'set', 'type', 'load', 'unit', 'reps', 'rpe', 'source']]
    for (const h of [...history()].reverse()) h.w.groups.forEach(g => g.sets.forEach((s, i) => rows.push([h.day, h.w.title, g.name, String(i + 1), s.type, String(s.load), h.w.unit, String(s.reps), s.rpe != null ? String(s.rpe) : '', h.w.source || 'setpoint'])))
    save('setpoint-sets-' + new Date().toISOString().slice(0, 10) + '.csv', rows.map(r => r.map(q).join(',')).join('\n'))
  }
  const importCsv = async (f: File) => {
    const text = await f.text()
    setCsv(importWorkoutCSV(text, unit()))
  }
  const commitCsv = () => a.run(async () => {
    if (!csv) return
    const known = new Set(history().map(h => h.day + '|' + h.w.title))
    const fresh = csv.sessions.filter(s => !known.has(s.day + '|' + s.title))
    const docs = packArchive(fresh, Date.now())
    for (const d of docs) await write(d.id, d.data)
    await loadArchive()
    toast('Imported ' + fresh.length + ' sessions' + (csv.sessions.length - fresh.length ? ' (' + (csv.sessions.length - fresh.length) + ' already here)' : ''), 'good')
    setCsv(null)
  })
  const wipe = () => a.run(async () => {
    await stopSharing()
    stopAll()
    for (let round = 0; round < 30; round++) {
      const snap = await col().limit(500).get()
      if (snap.empty) break
      for (const d of snap.docs) await col().doc(d.id).delete()
    }
    try { localStorage.removeItem('sp.active'); localStorage.removeItem('sp.outbox') } catch { /* no storage */ }
    S.profile = null; S.plan = null; S.presets = null; S.days = new Map(); S.weeks = new Map(); S.archive = []; S.active = null
    setDel(false); emit(); subscribe()
    toast('All your Setpoint data was deleted')
  })
  return <section class="card">
    <div class="head"><h2>Your data</h2></div>
    <p class="tiny" style="margin-bottom:8px">{days.length} days logged · {history().length} sessions{S.archive.length ? ' (' + S.archive.length + ' imported)' : ''}</p>
    <div class="list">
      <button class="item" onClick={exportJson}><IDownload /><span class="t"><b>Export everything (JSON)</b><small>Profile, plan, every day, check-ins, photos, reports and imported history</small></span></button>
      <button class="item" onClick={exportCsv}><IDownload /><span class="t"><b>Export sets (CSV)</b><small>One row per set, for spreadsheets</small></span></button>
      <label class="item" style="position:relative;cursor:pointer"><IUpload /><span class="t"><b>Import Hevy or Strong history</b><small>Their workout CSV export; duplicates are skipped</small></span>
        <input type="file" accept=".csv,text/csv" style="position:absolute;inset:0;opacity:0" onChange={e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) importCsv(f).catch(er => toast((er as Error).message, 'bad')) }} /></label>
      <button class="item" onClick={() => setDel(true)}><ITrash /><span class="t"><b class="over">Delete all my data</b><small>Removes your log, plan and settings from Setpoint</small></span></button>
    </div>
    {csv && <Sheet title={'Import from ' + csv.source} onClose={() => setCsv(null)} footer={<button class="btn primary" disabled={a.busy} onClick={commitCsv}>{a.busy ? <Spinner /> : null}Import {csv.sessions.length} sessions</button>}>
      <p>{csv.sessions.length} sessions, {csv.sets} sets, {csv.sessions[0] ? fullDate(csv.sessions[0].day) + ' to ' + fullDate(csv.sessions.at(-1)!.day) : ''}.</p>
      {csv.fixed.length > 0 && <><p class="small" style="margin-top:10px">Fixed {csv.fixed.length} sets where weight and reps looked swapped:</p><ul class="tiny">{csv.fixed.slice(0, 8).map(x => <li>{x}</li>)}</ul></>}
      {csv.skipped > 0 && <p class="tiny">{csv.skipped} rows skipped (no exercise, date or numbers).</p>}
      <p class="tiny" style="margin-top:10px">Imported sessions count toward records, charts and “previous” numbers. They’re read-only.</p>
      {a.error && <p class="over small">{a.error}</p>}
    </Sheet>}
    {del && <Dialog title="Delete everything?" onClose={() => setDel(false)} actions={<><button class="btn" onClick={() => setDel(false)}>Cancel</button><button class="btn danger" disabled={typed !== 'DELETE' || a.busy} onClick={wipe}>{a.busy ? <Spinner /> : null}Delete</button></>}>
      <p>This permanently removes your workouts, food, check-ins, notes, plan and settings. Export first if you want a copy. It can’t be undone.</p>
      <label class="field" for="del-c" style="margin-top:12px"><span>Type DELETE to confirm</span><input class="input" id="del-c" autocomplete="off" value={typed} onInput={e => setTyped((e.target as HTMLInputElement).value)} /></label>
    </Dialog>}
  </section>
}
void Fragment
