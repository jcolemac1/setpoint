import { h, Fragment } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import type { Goal, Intake, Plan, Unit } from '../types'
import { S, history, saveProfile, savePresets, today } from '../store'
import { generatePlan, readGoal } from '../coach'
import { PACE_NAME, macrosFor, realityCheck, type GoalRead, type Pace, type PaceOption, type Reality } from '../goals'
import { adoptPlan } from '../lifecycle'
import { bestByDay, e1rm, TRACKED } from '../progression'
import { addDays, dayDiff, fullDate, int, num, round, shortDate, uid } from '../util'
import { setpointData } from '../cards'
import { Field, Logo, Seg, Spinner, useAsync } from './kit'
import { BandChart } from './Band'
import { newProfile, PlanPreview } from './Onboarding'
import { ISpark } from '../icons'

const EXAMPLES = ['Lose 20 lb', 'Look leaner', 'Build muscle', 'Bigger glutes', 'Get stronger', 'Bench 225']
const WHEN: [string, string][] = [['', 'No deadline'], ['4', '1 month'], ['9', '2 months'], ['13', '3 months'], ['26', '6 months'], ['date', 'By a date']]
const LB = 2.2046226

/** From "I want to lose 20 pounds" to a plan someone can actually finish, with the honest timeline in between. */
export function Studio({ onDone, onCancel }: { onDone: () => void; onCancel?: () => void }) {
  const prev = S.profile
  const i0 = prev?.intake
  const [step, setStep] = useState(0)
  const [unit, setUnit] = useState<Unit>(prev?.unit || 'lb')
  const [name, setName] = useState(prev?.name || S.rt?.me?.name?.split(' ')[0] || '')
  const [f, setF] = useState({
    words: '', when: '', date: addDays(today(), 7 * 12),
    sex: i0?.sex || '', age: i0?.age ? String(i0.age) : '', height: i0?.heightCm ? String(unit === 'lb' ? round(i0.heightCm / 2.54, 0) : i0.heightCm) : '',
    weight: i0?.weight ? String(i0.weight) : '', experience: i0?.experience || 'regular', equipment: i0?.equipment || 'full',
    days: String(i0?.days || 4), minutes: String(i0?.minutes || 60), other: '', diet: i0?.diet || '', exclusions: i0?.exclusions || '', best: '',
  })
  const set = (k: keyof typeof f) => (v: string) => setF(x => ({ ...x, [k]: v }))
  const [read, setRead] = useState<GoalRead | null>(null)
  const [pace, setPace] = useState<Pace>('moderate')
  const [built, setBuilt] = useState<{ plan: Plan; method: string; by: 'claude' | 'template'; why?: string } | null>(null)
  const a = useAsync()

  const weight = num(f.weight), heightCm = num(f.height) ? (unit === 'lb' ? round(num(f.height)! * 2.54, 1) : num(f.height)) : undefined
  const wishWeeks = f.when === 'date' ? Math.max(1, Math.round(dayDiff(f.date, today()) / 7)) : f.when ? Number(f.when) : undefined
  const read2 = read ? { ...read, wishWeeks: wishWeeks ?? read.wishWeeks } : null
  const liftNow = useMemo(() => liftMax(read2, unit, f.best), [read2?.lift?.id, unit, f.best])
  const reality: Reality | null = useMemo(() => read2 ? realityCheck({
    read: read2, unit, weight, heightCm, age: num(f.age), sex: (f.sex || undefined) as 'male' | 'female' | undefined,
    days: Math.round(num(f.days) || 4), experience: f.experience as Intake['experience'], start: today(), liftNow,
  }) : null, [read2?.kind, read2?.weightChange, read2?.lift?.target, read2?.wishWeeks, unit, weight, heightCm, f.age, f.sex, f.days, f.experience, liftNow])
  useEffect(() => { if (reality) setPace(reality.recommended) }, [reality?.recommended, reality?.verdict])
  const opt: PaceOption | undefined = reality?.options.find(o => o.pace === pace) ?? reality?.options[0]

  const understand = () => a.run(async () => {
    setStep(3)
    setRead(null)
    const r = await readGoal(f.words.trim(), { unit, weight, sex: f.sex || undefined, age: num(f.age), experience: f.experience, today: today(), lifts: f.best ? [parseBest(f.best)].filter(Boolean) as Intake['lifts'] : undefined })
    setRead(r)
  })

  const intake = (): Intake => ({
    goal: [f.words.trim(), read2 ? '→ ' + read2.headline : '', opt ? '(' + PACE_NAME[opt.pace].toLowerCase() + ' pace, ' + opt.weeks + ' weeks)' : '', f.other.trim() ? 'Also does: ' + f.other.trim() : ''].filter(Boolean).join(' '),
    sex: (f.sex || undefined) as Intake['sex'], age: num(f.age), heightCm, weight,
    targetWeight: opt?.model?.kind === 'weight' ? opt.model.target : undefined,
    experience: f.experience as Intake['experience'], equipment: f.equipment as Intake['equipment'],
    days: Math.min(6, Math.max(2, Math.round(num(f.days) || 4))), minutes: Math.round(num(f.minutes) || 60), focus: read2?.focus ?? [],
    start: today(), end: opt?.end ?? addDays(today(), 84), diet: f.diet.trim() || undefined, exclusions: f.exclusions.trim() || undefined,
    lifts: f.best ? [parseBest(f.best)].filter(Boolean) as Intake['lifts'] : undefined,
  })

  const build = () => a.run(async () => {
    setStep(5); setBuilt(null)
    const i = intake()
    const g = await generatePlan(i, unit, name || 'you')
    setBuilt(g)
  })

  const finalPlan = (): Plan | null => {
    if (!built || !read2 || !reality || !opt) return null
    const i = intake()
    const goalW = opt.model?.kind === 'weight' ? opt.model.target : weight
    const targets = opt.calories && weight ? macrosFor(opt.calories, weight, goalW ?? weight, unit) : built.plan.phases[0]?.targets ?? null
    const goals: Goal[] = []
    if (opt.model?.kind === 'weight') goals.push({ id: 'g-weight', label: read2.headline, metric: 'weight', target: opt.model.target, start: opt.model.startW, by: opt.end })
    if (opt.model?.kind === 'lift') goals.push({ id: 'g-' + opt.model.lift, label: read2.headline, metric: 'lift', lift: opt.model.lift, target: opt.model.target, by: opt.end })
    return {
      ...built.plan, id: uid(), mode: 'goal', name: opt.part ? read2.headline + ' · part 1' : read2.headline, start: i.start, end: opt.end, goals,
      phases: [{ start: i.start, title: PACE_NAME[opt.pace] + ' pace', targets }],
      studio: { words: f.words.trim(), headline: read2.headline, kind: read2.kind, pace: opt.pace, verdict: reality.verdictText, assumptions: read2.assumptions, model: opt.model, milestones: opt.milestones, part: opt.part, fullChange: read2.weightChange },
    }
  }

  const accept = () => a.run(async () => {
    const plan = finalPlan(); if (!plan) return
    const i = intake()
    const p = prev ? { ...prev, intake: i, name: name || prev.name } : { ...newProfile(name || 'Athlete', unit), intake: i }
    if (!prev) p.unit = unit
    await saveProfile(p)
    await adoptPlan(plan)
    if (!S.presets) await savePresets({ kind: 'presets', meals: [], foods: [] })
    // The share sheet says it: no toast on top of it.
    S.moment = setpointData(S.plan ?? plan)
    onDone()
  })

  const steps = ['Goal', 'You', 'Week', 'Reality', 'Food', 'Plan']
  const valid = [f.words.trim().length > 2, name.trim().length > 0 && !!weight, true, !!reality && !!opt, true, !!built]
  return <div class="onb">
    <div class="spread"><div class="brand"><Logo />Setpoint</div>{onCancel && <button class="btn ghost slim" onClick={onCancel}>Cancel</button>}</div>
    <div class="steps" aria-label={'Step ' + (step + 1) + ' of ' + steps.length}>{steps.map((_, k) => <i class={k <= step ? 'on' : ''} />)}</div>

    {step === 0 && <>
      <h1>What do you want to change?</h1>
      <p class="muted">Say it however it comes out. We’ll turn it into a plan you can actually hit, and show you what on track looks like every week.</p>
      <label class="field" for="g-words" style="margin-top:16px"><span>Your goal</span><textarea class="input" id="g-words" data-autofocus rows={3} value={f.words} onInput={e => set('words')((e.target as HTMLTextAreaElement).value)} placeholder="Lose 20 pounds before my wedding. Look leaner. Bench 225." /></label>
      <div class="row wrap" style="margin-bottom:14px">{EXAMPLES.map(x => <button type="button" class="chip" onClick={() => set('words')(x)}>{x}</button>)}</div>
      <div class="label" style="margin-bottom:6px">By when? <span class="tiny">(optional)</span></div>
      <div class="row wrap">{WHEN.map(([v, l]) => <button type="button" class={'chip' + (f.when === v ? ' on' : '')} aria-pressed={f.when === v} onClick={() => set('when')(v)}>{l}</button>)}</div>
      {f.when === 'date' && <div style="margin-top:10px"><Field id="g-date" label="Date" type="date" value={f.date} onInput={set('date')} /></div>}
    </>}

    {step === 1 && <>
      <h1>About you</h1>
      <p class="muted" style="margin-bottom:14px">These set your calories and how fast is realistic for your body.</p>
      <Field id="g-name" label="First name" value={name} onInput={setName} autocomplete="given-name" />
      {!prev && <><div class="label" style="margin-bottom:6px">Units</div><Seg label="Units" value={unit} onChange={setUnit} options={[['lb', 'Pounds, inches'], ['kg', 'Kilograms, cm']]} /><div style="height:12px" /></>}
      <div class="grid2">
        <Field id="g-w" label="Weight now" value={f.weight} onInput={set('weight')} mode="decimal" suffix={unit} />
        <Field id="g-h" label="Height" value={f.height} onInput={set('height')} mode="decimal" suffix={unit === 'lb' ? 'in' : 'cm'} />
        <Field id="g-age" label="Age" value={f.age} onInput={set('age')} mode="numeric" />
        <label class="field" for="g-sex"><span>Sex (for calories)</span><select class="input" id="g-sex" value={f.sex} onChange={e => set('sex')((e.target as HTMLSelectElement).value)}><option value="">Prefer not to say</option><option value="female">Female</option><option value="male">Male</option></select></label>
      </div>
      <div class="label" style="margin:4px 0 6px">Training experience</div>
      <Seg label="Experience" value={f.experience} onChange={set('experience')} options={[['new', 'Under 1 year'], ['regular', '1–3 years'], ['experienced', '3+ years']]} />
      <div style="height:12px" />
      <Field id="g-best" label="A recent best set (optional)" value={f.best} onInput={set('best')} placeholder="Bench 185x5" />
      {num(f.age) != null && num(f.age)! < 18 && <p class="over small">Setpoint is for adults. Please plan calorie changes with a parent and a doctor.</p>}
    </>}

    {step === 2 && <>
      <h1>Your week</h1>
      <div class="label" style="margin-bottom:6px">Days you can lift</div>
      <Seg label="Days per week" value={f.days} onChange={set('days')} options={['2', '3', '4', '5', '6'].map(x => [x, x] as [string, string])} />
      <div class="label" style="margin:14px 0 6px">Minutes per session</div>
      <Seg label="Minutes" value={f.minutes} onChange={set('minutes')} options={[['30', '30'], ['45', '45'], ['60', '60'], ['75', '75'], ['90', '90']]} />
      <div class="label" style="margin:14px 0 6px">Equipment</div>
      <Seg label="Equipment" value={f.equipment} onChange={set('equipment')} options={[['full', 'Full gym'], ['dumbbells', 'Dumbbells'], ['bodyweight', 'Bodyweight']]} />
      <div style="height:12px" />
      <Field id="g-other" label="Classes, sports or runs to plan around (optional)" value={f.other} onInput={set('other')} placeholder="Pilates Tue and Thu, Sunday soccer" />
    </>}

    {step === 3 && <>
      <h1>{reality ? 'Here’s what it really takes' : 'Reading your goal'}</h1>
      {!reality && a.busy && <p class="muted"><Spinner /> Turning “{f.words.trim()}” into numbers…</p>}
      {read2 && reality && <Reality read={read2} setRead={setRead} reality={reality} pace={pace} setPace={setPace} unit={unit} weight={weight} />}
      {read2 && !reality && !a.busy && <p class="over small">Add your weight on the previous step so the timeline can be worked out.</p>}
    </>}

    {step === 4 && <>
      <h1>Food</h1>
      {opt?.calories && weight ? (() => { const m = macrosFor(opt.calories!, weight, opt.model?.kind === 'weight' ? opt.model.target : weight, unit); return <div class="card hero"><div class="label">Your daily target</div><div class="goalhead"><span class="big">{int(m.calories)} kcal</span><span class="muted">{m.protein} g protein · {m.carbs} g carbs · {m.fat} g fat</span></div><p class="tiny" style="margin-top:8px">{opt.floored ? 'Held at a safe minimum, so this pace runs a little slower. ' : ''}Protein stays high so the weight you lose is fat, not muscle. These adjust each week from your real weigh-ins.</p></div> })() : <p class="muted">Add age and height to get calorie targets.</p>}
      <Field id="g-diet" label="How you eat (optional)" value={f.diet} onInput={set('diet')} placeholder="Omnivore, vegetarian, high protein…" />
      <Field id="g-ex" label="Allergies or foods to avoid" value={f.exclusions} onInput={set('exclusions')} placeholder="Shellfish, mushrooms" />
    </>}

    {step === 5 && <>
      <h1>{a.busy ? 'Building your plan' : 'Your plan'}</h1>
      {a.busy && <p class="muted"><Spinner /> Laying out {f.days} training days around “{read2?.headline}”…</p>}
      {built && opt && read2 && <>
        <div class="card hero">
          <div class="label">{opt.part ? 'Plan 1 of ' + opt.part.of : 'The plan'}</div>
          <div class="goalhead"><span class="big">{read2.headline}</span></div>
          <p class="small muted" style="margin-top:4px">{PACE_NAME[opt.pace]} pace · {opt.weeks} weeks · {fullDate(today())} to {fullDate(opt.end)}</p>
          {opt.milestones.length > 0 && <ul class="miles">{opt.milestones.map(m => <li><span>{shortDate(m.day)} · week {m.week}</span><span>{m.label}</span></li>)}</ul>}
        </div>
        <PlanPreview plan={built.plan} method={built.method} by={built.by} why={built.why} />
      </>}
    </>}

    <div class="row" style="margin-top:18px">
      {step > 0 && <button class="btn" disabled={a.busy} onClick={() => setStep(step === 5 ? 4 : step - 1)}>Back</button>}
      {step < 2 && <button class="btn primary grow" disabled={!valid[step]} onClick={() => setStep(step + 1)}>Continue</button>}
      {step === 2 && <button class="btn primary grow" disabled={a.busy} onClick={understand}><ISpark size={18} />See what it takes</button>}
      {step === 3 && reality && <button class="btn primary grow" disabled={!valid[3]} onClick={() => setStep(4)}>Use the {PACE_NAME[pace].toLowerCase()} pace</button>}
      {step === 4 && <button class="btn primary grow" onClick={build}><ISpark size={18} />Build my plan</button>}
      {step === 5 && built && !a.busy && <><button class="btn" onClick={build}>Try again</button><button class="btn primary grow" onClick={accept}>{prev && S.plan ? 'Lock in this setpoint' : 'Lock in my setpoint'}</button></>}
    </div>
    {a.error && <p class="over small" style="margin-top:10px">{a.error}</p>}
  </div>
}

function Reality({ read, setRead, reality, pace, setPace, unit, weight }: { read: GoalRead; setRead: (r: GoalRead) => void; reality: Reality; pace: Pace; setPace: (p: Pace) => void; unit: Unit; weight?: number }) {
  const opt = reality.options.find(o => o.pace === pace) ?? reality.options[0]
  const amount = read.weightChange != null ? Math.abs(read.weightChange) : read.lift?.target
  const step = unit === 'lb' ? 1 : 0.5
  const change = (n: number) => {
    if (read.weightChange != null) { const v = Math.max(step, round(Math.abs(read.weightChange) + n, 1)); setRead({ ...read, weightChange: Math.sign(read.weightChange) * v, headline: (read.weightChange < 0 ? 'Lose ' : 'Gain ') + v + ' ' + unit }) }
    else if (read.lift) { const v = Math.max(1, read.lift.target + n * 5); setRead({ ...read, lift: { ...read.lift, target: v }, headline: read.lift.name + ' ' + v + ' ' + unit }) }
  }
  return <>
    <div class="goalhead" style="margin-bottom:6px">
      <span class="big">{read.headline}</span>
      {amount != null && <span class="stepper"><button aria-label="Less" onClick={() => change(-step)}>−</button><input aria-label="Amount" inputMode="decimal" value={amount} onChange={e => { const v = num((e.target as HTMLInputElement).value); if (v) change(v - amount) }} /><button aria-label="More" onClick={() => change(step)}>+</button></span>}
    </div>
    {read.assumptions.map(x => <p class="tiny">{x}</p>)}
    <div class={'verdict ' + reality.verdict}>
      <b>{reality.verdict === 'unrealistic' ? 'That timeline won’t hold' : reality.verdict === 'tight' ? 'Possible, but tight' : reality.verdict === 'fits' ? 'Your timeline works' : 'What it takes'}</b>
      <p class="small" style="margin-top:4px">{reality.verdictText}</p>
    </div>
    {reality.options.length > 1 && <><div class="label">Choose your pace</div>
      <div class="paces" role="radiogroup" aria-label="Pace">{reality.options.map(o => <button role="radio" aria-checked={o.pace === pace} class={'paceopt' + (o.pace === pace ? ' on' : '')} onClick={() => setPace(o.pace)}>
        <div class="t"><b>{PACE_NAME[o.pace]}</b>{o.pace === reality.recommended && <span class="tag">Recommended</span>}<span class="when">{o.weeks} weeks · done {shortDate(o.end)}</span></div>
        <div class="nums">{o.perWeek !== 0 && <div><span>{(o.perWeek < 0 ? '−' : '+') + round(Math.abs(o.perWeek), unit === 'kg' ? 2 : 1)} {unit}</span> a week</div>}{o.calories && <div><span>{int(o.calories)}</span> kcal a day</div>}{o.part && <div>plan <span>1 of {o.part.of}</span></div>}</div>
        <p class="tiny">{o.feel}</p>
      </button>)}</div></>}
    {opt.model && <div class="card">
      <h2>What on track looks like</h2>
      <p class="small muted" style="margin:4px 0 8px">{opt.monthOne}</p>
      <BandChart model={opt.model} end={opt.end} milestones={opt.milestones} />
      <ul class="miles">{opt.milestones.map(m => <li><span>{shortDate(m.day)} · week {m.week}</span><span>{m.label}</span></li>)}</ul>
      {opt.part && <p class="tiny" style="margin-top:10px">This setpoint takes you {round(Math.abs(opt.reach), 0)} of your {round(Math.abs(read.weightChange ?? opt.reach), 0)} {unit}. At that checkpoint you hold for a few weeks, then set the next setpoint. About {opt.part.totalWeeks} weeks in all.</p>}
    </div>}
    <p class="why">Most people quit when month one shows 4 pounds instead of 20. Real change runs about half to one percent of your body weight a week, so Setpoint shows you the range that counts as on track every week. A “slow” month usually isn’t.</p>
    {reality.notes.map(n => <p class="tiny" style="margin-bottom:4px">{n}</p>)}
    {weight == null && <p class="over small">Add your weight to see the timeline.</p>}
  </>
}

function parseBest(s: string) {
  const m = s.match(/(.+?)\s+(\d+(?:\.\d+)?)\s*[x×]\s*(\d+)/i)
  return m ? { name: m[1].trim(), load: Number(m[2]), reps: Number(m[3]) } : null
}

/** Current estimated max for a strength goal: from logged history first, then from the set they typed. */
function liftMax(read: GoalRead | null, u: Unit, best: string) {
  if (!read?.lift) return undefined
  const keys = TRACKED.find(t => t.id === read.lift!.id)?.keys ?? [read.lift.name.toLowerCase()]
  const pts = bestByDay(history(), keys, u, 'e1rm').filter(p => p.d >= addDays(today(), -56))
  if (pts.length) return Math.max(...pts.map(p => p.v))
  const b = parseBest(best)
  if (b && b.name.toLowerCase().includes(read.lift.id.slice(0, 4))) return round(e1rm({ load: b.load, reps: b.reps }), 0)
  return read.lift.current
}
void Fragment; void LB
