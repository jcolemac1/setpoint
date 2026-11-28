import { h, Fragment } from 'preact'
import { useState } from 'preact/hooks'
import type { Intake, Plan, Profile, Unit } from '../types'
import { S, applyPlanUpdate, emit, loadArchive, saveProfile, savePlan, savePresets, today, toast, write } from '../store'
import { generatePlan } from '../coach'
import { macroTargets } from '../plan'
import { standardGym } from '../units'
import { addDays, clock, fullDate, num, round, WEEKDAYS } from '../util'
import { Field, Logo, Seg, Spinner, useAsync } from './kit'
import { IDown, ISpark } from '../icons'
import { shell } from '../shell'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

export function newProfile(name: string, unit: Unit): Profile {
  const g = standardGym(unit)
  return { kind: 'profile', v: 1, name, unit, lenUnit: unit === 'lb' ? 'in' : 'cm', distUnit: unit === 'lb' ? 'mi' : 'km', tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', gyms: { selected: g.id, list: [g, standardGym(unit === 'lb' ? 'kg' : 'lb')] }, coach: true, created: Date.now() }
}

export function Welcome({ onSetup }: { onSetup: () => void }) {
  const a = useAsync()
  const [done, setDone] = useState('')
  const inbox = S.inbox
  return <div class="onb">
    <div class="brand"><Logo />Setpoint</div>
    <h1>{inbox ? 'Welcome back' : 'Goals you can actually hit'}</h1>
    <p class="muted">{inbox ? 'Your history from the old Setpoint is ready to move in: ' + inbox.summary + '.' : 'Tell us what you want in your own words: lose 20 pounds, look leaner, bench 225. Setpoint shows you what it really takes, builds the training and food plan, and tells you every week whether you’re on track.'}</p>
    {!inbox && <ul class="pitch"><li><b>An honest timeline.</b> Most people quit when month one shows 4 pounds instead of 20. Here you’ll know 4 was right on track.</li><li><b>A real plan.</b> Lifts, cardio and calories built around your week, adjusted from your actual weigh-ins.</li><li><b>Setpoint to checkpoint.</b> Lock in a setpoint, reach the checkpoint, hold it while it sticks, then set the next one.</li></ul>}
    {inbox ? <>
      <button class="btn primary block" style="margin-top:20px" disabled={a.busy || !!done} onClick={() => a.run(async () => { await runImport(setDone); })}>{a.busy ? <Spinner /> : null}{a.busy ? done || 'Moving your history…' : 'Bring over my history'}</button>
      <button class="btn block" style="margin-top:10px" disabled={a.busy} onClick={onSetup}>Start fresh instead</button>
      {a.error && <p class="over small" style="margin-top:10px">{a.error} Nothing was lost; try again.</p>}
    </> : <button class="btn primary block" style="margin-top:20px" onClick={onSetup}>Set my goal</button>}
    <p class="foot">{shell.web ? 'Your log is private to your account: nobody else on this Setpoint can read it.' : 'Your log is private to your Claude account inside this app.'} Coaching features send the relevant parts of it to Claude only when you ask.</p>
  </div>
}

async function runImport(progress: (s: string) => void) {
  const db = S.rt!.db
  const m = await db.doc('import/manifest').get()
  if (!m.exists) throw new Error('The import is no longer available.')
  const man = m.data() as Any
  const get = async (id: string) => { const d = await db.doc('import/' + id).get(); return d.exists ? d.data() : null }
  progress('Copying your plan…')
  const prof = await get('profile'), plan = await get('plan'), presets = await get('presets')
  if (plan) await savePlan(plan as Plan)
  if (presets) await savePresets(presets as Any)
  let n = 0
  for (const id of man.days as string[]) {
    const part = await get(id)
    for (const d of (part?.days ?? []) as Any[]) { await write('d-' + d.day, d); S.days.set(d.day, d); n++; progress('Copying day ' + n + ' of ' + man.dayCount + '…') }
  }
  for (const id of (man.weeks ?? []) as string[]) { const part = await get(id); for (const w of (part?.weeks ?? []) as Any[]) await write('w-' + w.week, w) }
  let k = 0
  for (const id of man.archive as string[]) { const part = await get(id); if (part) { k++; progress('Copying imported workouts (' + k + ' of ' + man.archive.length + ')…'); await write(id, part) } }
  const p: Profile = { ...newProfile(prof?.name || S.rt?.me?.name || 'Athlete', prof?.unit || 'lb'), ...(prof ?? {}), kind: 'profile', v: 1, imported: man.version, created: Date.now() }
  await saveProfile(p)
  const upd = await db.doc('import/plan-update').get()
  if (upd.exists && plan) { S.planUpdate = upd.data(); progress('Applying your new routine…'); await applyPlanUpdate() }
  progress('Tidying up…')
  for (const id of ['profile', 'plan', 'presets', ...man.days, ...(man.weeks ?? []), ...man.archive, 'manifest']) { try { await db.doc('import/' + id).delete() } catch { /* owner can clear later */ } }
  S.inbox = null
  await loadArchive()
  emit()
  toast('Your history is here: ' + n + ' days' + (man.sessions ? ' and ' + man.sessions + ' imported workouts.' : '. Add your Hevy workouts from You → Your data.'), 'good')
}

const FOCUS = ['Strength', 'Muscle', 'Fat loss', 'Conditioning', 'Glutes', 'Arms', 'Back', 'Shoulders', 'Chest', 'Core', 'Mobility']

export function Onboarding({ onDone, nextBlock }: { onDone: () => void; nextBlock?: boolean }) {
  const prev = S.profile
  const [step, setStep] = useState(0)
  const [unit, setUnit] = useState<Unit>(prev?.unit || 'lb')
  const [name, setName] = useState(prev?.name || S.rt?.me?.name?.split(' ')[0] || '')
  const i0 = prev?.intake
  const [f, setF] = useState({
    goal: i0?.goal || '', sex: i0?.sex || '', age: i0?.age ? String(i0.age) : '', height: i0?.heightCm ? String(unit === 'lb' ? round(i0.heightCm / 2.54, 0) : i0.heightCm) : '',
    weight: i0?.weight ? String(i0.weight) : '', target: i0?.targetWeight ? String(i0.targetWeight) : '', experience: i0?.experience || 'regular', equipment: i0?.equipment || 'full',
    days: String(i0?.days || 4), minutes: String(i0?.minutes || 60), focus: i0?.focus || [] as string[], start: today(), end: addDays(today(), 7 * 12),
    diet: i0?.diet || '', exclusions: i0?.exclusions || '', lifts: '',
  })
  const [result, setResult] = useState<Awaited<ReturnType<typeof generatePlan>> | null>(null)
  const a = useAsync()
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v })
  const intake = (): Intake => ({
    goal: f.goal.trim(), sex: (f.sex || undefined) as Intake['sex'], age: num(f.age), heightCm: num(f.height) ? (unit === 'lb' ? round(num(f.height)! * 2.54, 1) : num(f.height)) : undefined,
    weight: num(f.weight), targetWeight: num(f.target), experience: f.experience as Intake['experience'], equipment: f.equipment as Intake['equipment'],
    days: Math.min(6, Math.max(2, Math.round(num(f.days) || 4))), minutes: Math.round(num(f.minutes) || 60), focus: f.focus, start: f.start, end: f.end,
    diet: f.diet.trim() || undefined, exclusions: f.exclusions.trim() || undefined,
    lifts: f.lifts.trim() ? f.lifts.split(/[,;\n]/).map(s => { const m = s.match(/(.+?)\s+(\d+(?:\.\d+)?)\s*[x×]\s*(\d+)/i); return m ? { name: m[1].trim(), load: Number(m[2]), reps: Number(m[3]) } : null }).filter(Boolean) as Intake['lifts'] : undefined,
  })
  const build = () => a.run(async () => { setStep(4); setResult(await generatePlan(intake(), unit, name || 'you')) })
  const accept = async () => {
    const i = intake()
    const p = prev ? { ...prev, intake: i, name: name || prev.name } : { ...newProfile(name || 'Athlete', unit), intake: i }
    if (!prev) p.unit = unit
    const plan: Plan = { ...result!.plan, goals: goalsFrom(i, unit, result!.plan) }
    await saveProfile(p)
    await savePlan(plan)
    if (!S.presets) await savePresets({ kind: 'presets', meals: [], foods: [] })
    toast(nextBlock ? 'New block saved' : 'You’re set. Start with today’s session.', 'good')
    onDone()
  }
  const steps = ['You', 'Goal', 'Week', 'Food', 'Plan']
  const valid = [name.trim().length > 0, f.goal.trim().length > 3 || f.focus.length > 0, true, true, !!result]
  return <div class="onb">
    <div class="spread"><div class="brand"><Logo />Setpoint</div>{nextBlock && <button class="btn ghost slim" onClick={onDone}>Cancel</button>}</div>
    <div class="steps" aria-label={'Step ' + (step + 1) + ' of 5'}>{steps.map((_, i) => <i class={i <= step ? 'on' : ''} />)}</div>
    {step === 0 && <>
      <h1>{nextBlock ? 'Next block' : 'About you'}</h1>
      <Field id="o-name" label="First name" value={name} onInput={setName} autofocus />
      {!prev && <><div class="label" style="margin-bottom:6px">Units</div><Seg label="Units" value={unit} onChange={setUnit} options={[['lb', 'Pounds, inches'], ['kg', 'Kilograms, cm']]} /><div style="height:12px" /></>}
      <div class="grid2">
        <label class="field" for="o-sex"><span>Sex (for calorie estimate)</span><select class="input" id="o-sex" value={f.sex} onChange={e => set('sex')((e.target as HTMLSelectElement).value)}><option value="">Prefer not to say</option><option value="female">Female</option><option value="male">Male</option></select></label>
        <Field id="o-age" label="Age" value={f.age} onInput={set('age')} mode="numeric" />
        <Field id="o-h" label="Height" value={f.height} onInput={set('height')} mode="decimal" suffix={unit === 'lb' ? 'in' : 'cm'} />
        <Field id="o-w" label="Weight now" value={f.weight} onInput={set('weight')} mode="decimal" suffix={unit} />
      </div>
      <Field id="o-t" label="Goal weight (optional)" value={f.target} onInput={set('target')} mode="decimal" suffix={unit} />
    </>}
    {step === 1 && <>
      <h1>What are you training for?</h1>
      <label class="field" for="o-goal"><span>In your words</span><textarea class="input" id="o-goal" data-autofocus value={f.goal} onInput={e => set('goal')((e.target as HTMLTextAreaElement).value)} placeholder="Bench 315 by summer, lean out around the waist, keep running twice a week" /></label>
      <div class="label" style="margin-bottom:6px">Focus</div>
      <div class="row wrap" style="margin-bottom:12px">{FOCUS.map(x => <button type="button" class={'chip' + (f.focus.includes(x) ? ' on' : '')} aria-pressed={f.focus.includes(x)} onClick={() => setF({ ...f, focus: f.focus.includes(x) ? f.focus.filter(y => y !== x) : [...f.focus, x] })}>{x}</button>)}</div>
      <div class="grid2"><Field id="o-s" label="Start" type="date" value={f.start} onInput={set('start')} /><Field id="o-e" label="Review on" type="date" value={f.end} onInput={set('end')} /></div>
      <label class="field" for="o-l"><span>Recent best sets (optional)</span><input class="input" id="o-l" value={f.lifts} onInput={e => set('lifts')((e.target as HTMLInputElement).value)} placeholder={'Bench 185x5, Squat 225x5'} /></label>
    </>}
    {step === 2 && <>
      <h1>Your week</h1>
      <div class="label" style="margin-bottom:6px">Lifting days per week</div>
      <Seg label="Days per week" value={f.days} onChange={set('days')} options={['2', '3', '4', '5', '6'].map(x => [x, x] as [string, string])} />
      <div class="label" style="margin:14px 0 6px">Minutes per session</div>
      <Seg label="Minutes" value={f.minutes} onChange={set('minutes')} options={[['45', '45'], ['60', '60'], ['75', '75'], ['90', '90']]} />
      <div class="label" style="margin:14px 0 6px">Experience</div>
      <Seg label="Experience" value={f.experience} onChange={set('experience')} options={[['new', 'New'], ['regular', 'Regular'], ['experienced', 'Experienced']]} />
      <div class="label" style="margin:14px 0 6px">Equipment</div>
      <Seg label="Equipment" value={f.equipment} onChange={set('equipment')} options={[['full', 'Full gym'], ['dumbbells', 'Dumbbells'], ['bodyweight', 'Bodyweight']]} />
      <p class="tiny" style="margin-top:12px">Mention classes or sports (Pilates twice a week, Sunday soccer) in your goal and they’ll be planned around.</p>
    </>}
    {step === 3 && <>
      <h1>Food</h1>
      <Field id="o-diet" label="How you eat (optional)" value={f.diet} onInput={set('diet')} placeholder="Omnivore, vegetarian, high protein…" />
      <Field id="o-ex" label="Allergies or foods to avoid" value={f.exclusions} onInput={set('exclusions')} placeholder="Mushrooms, shellfish" />
      {(() => { const m = macroTargets(intake(), unit); return m.targets ? <div class="card" style="background:var(--raise)"><b>{m.targets.calories} kcal · {m.targets.protein} g protein</b><p class="tiny" style="margin-top:6px">{m.method}</p></div> : <p class="tiny">{m.method}</p> })()}
    </>}
    {step === 4 && <>
      <h1>{a.busy ? 'Building your plan' : 'Your plan'}</h1>
      {a.busy && <p class="muted"><Spinner /> Claude is laying out {f.days} days around your goal…</p>}
      {result && <PlanPreview plan={result.plan} method={result.method} by={result.by} why={result.why} />}
    </>}
    <div class="row" style="margin-top:18px">
      {step > 0 && <button class="btn" disabled={a.busy} onClick={() => setStep(step - 1)}>Back</button>}
      {step < 3 && <button class="btn primary grow" disabled={!valid[step]} onClick={() => setStep(step + 1)}>Continue</button>}
      {step === 3 && <button class="btn primary grow" onClick={build}><ISpark size={18} />Build my plan</button>}
      {step === 4 && result && !a.busy && <><button class="btn" onClick={build}>Try again</button><button class="btn primary grow" onClick={accept}>{nextBlock ? 'Replace my plan' : 'Use this plan'}</button></>}
    </div>
    {a.error && <p class="over small" style="margin-top:10px">{a.error}</p>}
  </div>
}

function goalsFrom(i: Intake, u: Unit, plan: Plan) {
  const goals = (S.plan?.goals ?? []).filter(g => !(i.targetWeight && g.metric === 'weight'))
  void u
  if (i.targetWeight) goals.push({ id: 'g-weight', label: 'Body weight', metric: 'weight' as const, target: i.targetWeight, start: i.weight, by: plan.end })
  return goals
}

export function PlanPreview({ plan, method, by, why }: { plan: Plan; method: string; by: string; why?: string }) {
  const t = plan.phases[0]?.targets
  return <div>
    <p class="muted small" style="margin-bottom:10px">{plan.name} · {fullDate(plan.start)} to {fullDate(plan.end)}{by === 'template' ? ' · standard template' + (why ? ' (Claude: ' + why + ')' : '') : ' · designed by Claude'}</p>
    {plan.days.map(d => <details class="card more" open={plan.days.length <= 3}>
      <summary><span>{WEEKDAYS[d.weekday]} · {d.title}</span><IDown /></summary>
      {d.exercises.map(e => <div class="rx"><span class="n">{e.name}</span><span class="s">{e.sets} × {e.reps}{e.repsMax ? '–' + e.repsMax : ''}{e.load ? ' @ ' + e.load + ' ' + plan.unit : ''}</span>{(e.cue || e.rest) && <span class="c">{e.cue ? e.cue + ' · ' : ''}rest {clock(e.rest)}</span>}</div>)}
    </details>)}
    {plan.cardio.slots.length > 0 && <div class="card"><b>Cardio and classes</b>{plan.cardio.slots.map((c, j) => <div class="cardiorow"><div class="d">{WEEKDAYS[c.weekday]}</div><div class="m"><span>{c.mode}</span><span>{plan.cardio.weeks[0]?.minutes[j]} min</span></div><p>{c.brief}</p></div>)}</div>}
    {t && <div class="card"><b>{t.calories} kcal · {t.protein} g protein · {t.carbs} g carbs · {t.fat} g fat</b><p class="tiny" style="margin-top:6px">{method}</p></div>}
    {plan.rules.length > 0 && <div class="card">{plan.rules.map(r => <p class="small" style="margin-bottom:6px">{r.text}</p>)}</div>}
    <p class="tiny">You can edit any day, exercise, load or target later in You.</p>
  </div>
}
void Fragment
