import { h } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import type { Macros, Meal, NutriCheck } from '../types'
import { S, dayDoc, saveNutri, savePlan, today, toast, unit, updateDay } from '../store'
import { phaseFor } from '../plan'
import { totals } from '../stats'
import { checkinNote, macroIdeas, type MacroIdea } from '../coach'
import { ENERGY, calorieFloor, expenditure, macroCombos, nutriList, suggestRate, targetsForRate, type Combo } from '../insights'
import { addDays, dayDiff, fmt, int, round, shortDate, uid } from '../util'
import { Bar, Sheet, Spinner, useAsync } from './kit'
import { ICheck, ISpark, IScale } from '../icons'

const confText = { none: 'Not enough data', low: 'Low confidence', medium: 'Medium confidence', high: 'High confidence' } as const

export function CheckinCard() {
  const [open, setOpen] = useState(false)
  const [hist, setHist] = useState(false)
  const t = today()
  const exp = useMemo(() => expenditure(t), [S.version])
  const last = nutriList().at(-1)
  const due = exp.conf !== 'none' && (!last || dayDiff(t, last.day) >= 7)
  const list = nutriList().reverse()
  return <section class={'card' + (due ? ' hero' : '')} aria-label="Weekly nutrition check-in">
    <div class="head"><IScale /><h2>Weekly check-in</h2>{exp.conf !== 'none' && <span class="pill">{confText[exp.conf]}</span>}</div>
    {exp.conf === 'none' ? <>
      <p class="small muted">Setpoint learns your real calorie burn from what you eat and how your weight moves, then adjusts your targets each week.</p>
      <div class="stack" style="margin-top:10px">
        <Need label="Complete food days" have={exp.days} want={7} />
        <Need label="Weigh-ins" have={exp.weighIns} want={5} />
        <Need label="Days between first and last weigh-in" have={exp.span} want={10} />
      </div>
      <p class="tiny" style="margin-top:8px">Counts the last 21 days. Mark a food day complete only when everything is logged.</p>
    </> : <>
      <div class="spread"><div><span class="big">{int(exp.tdee!)}</span><span class="unit">kcal/day burned</span></div></div>
      <p class="tiny" style="margin-top:4px">From {exp.days} complete food days averaging {int(exp.intake!)} kcal and a weight trend of {exp.rate! > 0 ? '+' : ''}{exp.rate} {unit()}/week.</p>
      {due ? <button class="btn primary block" style="margin-top:12px" onClick={() => setOpen(true)}>Do this week’s check-in</button>
        : <div class="row" style="margin-top:12px"><span class="tiny grow">Next check-in {shortDate(addDays(last!.day, 7))}.</span><button class="btn slim" onClick={() => setOpen(true)}>Check in early</button></div>}
    </>}
    {list.length > 0 && <button class="link" onClick={() => setHist(!hist)} aria-expanded={hist}>{hist ? 'Hide' : 'Show'} past check-ins ({list.length})</button>}
    {hist && <div class="list">{list.map(n => <div class="item"><span class="t"><b>{shortDate(n.day)} · {int(n.tdee)} kcal burned</b><small>Trend {n.rate > 0 ? '+' : ''}{n.rate} {n.unit}/wk · target {n.before ? int(n.before.calories) + ' → ' : ''}{int(n.after.calories)} kcal</small>{n.note && <small>{n.note}</small>}</span></div>)}</div>}
    {open && <NutritionCheckSheet onClose={() => setOpen(false)} />}
  </section>
}

function Need({ label, have, want }: { label: string; have: number; want: number }) {
  return <div><div class="spread small"><span>{label}</span><b>{Math.min(have, want)} / {want}</b></div><Bar value={have} max={want} label={label} /></div>
}

export function NutritionCheckSheet({ onClose }: { onClose: () => void }) {
  const u = unit(), t = today()
  const exp = useMemo(() => expenditure(t, u), [])
  const sug = useMemo(() => suggestRate(exp, u), [])
  const step = u === 'lb' ? 0.5 : 0.25
  // Never default to a rate that would put targets under the calorie floor.
  const ph0 = phaseFor(S.plan, t)
  const bump0 = ph0?.flex && ph0.base ? (ph0.flex.calories - ph0.base.calories) * (ph0.flexPerWeek ?? 2) / 7 : 0
  const floorRate = exp.tdee ? (calorieFloor() + bump0 - exp.tdee) * 7 / ENERGY(u) : -Infinity
  const start = sug.rate < floorRate ? round(Math.ceil(floorRate / (step / 2)) * (step / 2), 2) : sug.rate
  const [rate, setRate] = useState(start)
  const [note, setNote] = useState('')
  const a = useAsync()
  const ph = phaseFor(S.plan, t)
  const base = ph?.base ?? null
  if (exp.conf === 'none' || !exp.tdee) return <Sheet title="Weekly check-in" onClose={onClose}><p class="empty">Not enough data yet: {exp.need.join(', ')}.</p></Sheet>
  const bw = exp.trend![1]
  const { targets, flex, floored } = targetsForRate(exp.tdee, rate, u, base ?? ph?.regular ?? null, bw, ph?.flex, ph?.flexPerWeek ?? 2)
  const cur = ph?.regular ?? null, curFlex = ph?.flexTargets ?? null
  const nFlex = ph?.flexPerWeek ?? 2
  const opts = new Set<number>([0, sug.rate, start])
  for (let r = step; r <= sug.max + 1e-9; r += step) opts.add(-round(r, 2))
  opts.add(u === 'lb' ? 0.5 : 0.25)
  const rates = [...opts].sort((x, y) => x - y)
  const label = (r: number) => r === 0 ? 'Maintain' : (r < 0 ? 'Lose ' : 'Gain ') + Math.abs(r)
  const apply = () => a.run(async () => {
    if (!S.plan) throw new Error('Set up a plan first.')
    const from = addDays(t, 1)
    const adjust = [...(S.plan.adjust ?? []).filter(x => x.start !== from), { start: from, targets, ...(flex ? { flex } : {}), phase: ph?.title }]
    await savePlan({ ...S.plan, adjust })
    const doc: NutriCheck = { kind: 'nutri', day: t, at: Date.now(), tdee: exp.tdee!, observed: exp.observed!, conf: exp.conf as NutriCheck['conf'], intake: exp.intake!, days: exp.days, weighIns: exp.weighIns, rate: exp.rate!, unit: u, trend: exp.trend!, goalRate: rate, before: cur, after: targets, note: note || undefined }
    await saveNutri(doc)
    toast('New targets from tomorrow: ' + int(targets.calories) + ' kcal, ' + targets.protein + ' g protein', 'good')
    onClose()
  })
  return <Sheet title="Weekly check-in" onClose={onClose} footer={<><button class="btn" onClick={onClose}>Not now</button><button class="btn primary" disabled={a.busy || !S.plan} onClick={apply}>{a.busy ? <Spinner /> : null}Apply targets</button></>}>
    <div class="spread"><div><div class="label">Estimated burn</div><span class="big">{int(exp.tdee)}</span><span class="unit">kcal/day</span></div><span class="pill">{confText[exp.conf]}</span></div>
    <div class="stack small" style="margin:12px 0">
      <div class="spread"><span class="muted">Average intake, {exp.days} complete days</span><b>{int(exp.intake!)} kcal</b></div>
      <div class="spread"><span class="muted">Weight trend</span><b class="nowrap">{fmt(exp.trend![0])} → {fmt(exp.trend![1])} {u}</b></div>
      <div class="spread"><span class="muted">Rate</span><b>{exp.rate! > 0 ? '+' : ''}{exp.rate} {u}/week</b></div>
      <div class="spread"><span class="muted">Window</span><b>{shortDate(exp.from)} – {shortDate(exp.to)}</b></div>
    </div>
    {exp.prior && Math.abs(exp.observed! - exp.tdee) > 30 && <p class="tiny" style="margin-bottom:10px">This week’s reading was {int(exp.observed!)} kcal; the estimate moves part of the way from last check-in’s {int(exp.prior.tdee)} so one noisy week can’t swing your targets.</p>}
    <div class="label" style="margin-bottom:6px">Weekly goal ({u})</div>
    <div class="chips wrap5" role="radiogroup" aria-label="Weekly goal">{rates.map(r => <button role="radio" aria-checked={rate === r} class={'chip' + (rate === r ? ' on' : '')} onClick={() => setRate(r)}>{label(r)}</button>)}</div>
    <p class="tiny" style="margin-top:6px">{sug.why}{start !== sug.rate ? ' At your current burn, the ' + int(calorieFloor()) + ' kcal floor allows at most ' + start + ' ' + u + '/week, so that’s the default.' : ''}</p>
    <div class="label" style="margin:14px 0 4px">{flex ? 'Regular days from tomorrow' : 'Targets from tomorrow'}</div>
    <MacroTable cur={cur} next={targets} />
    {flex && <><div class="label" style="margin:12px 0 4px">Flexible days ({nFlex} a week)</div><MacroTable cur={curFlex} next={flex} />
      <p class="tiny" style="margin-top:6px">Week: {int(targets.calories * (7 - nFlex) + flex.calories * nFlex)} kcal, about {int((targets.calories * (7 - nFlex) + flex.calories * nFlex) / 7)} a day.</p></>}
    {floored && <p class="small over" style="margin-top:8px">That rate would put you under the calorie floor, so targets stop at {int(targets.calories)} kcal. Expect slower loss than the goal says.</p>}
    <p class="tiny" style="margin-top:8px">Protein stays at your phase target; fat keeps its share of calories; carbs fill the rest. 1 {u} of body weight is counted as {u === 'lb' ? '3,500' : '7,700'} kcal.</p>
    {S.rt?.sample && S.profile?.coach !== false && <div style="margin-top:12px">
      {note ? <div class="note coach">{note}</div> : <button class="btn block" disabled={a.busy} onClick={() => a.run(async () => setNote(await checkinNote({ estimate: exp, chosen_rate_per_week: rate, unit: u, current_targets: cur, new_targets: targets, floored, phase: ph?.title, previous_checkins: nutriList().slice(-3).map(n => ({ day: n.day, tdee: n.tdee, rate: n.rate })) })))}>{a.busy ? <Spinner /> : <ISpark />}Ask Claude to explain</button>}
    </div>}
    {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
  </Sheet>
}

function MacroTable({ cur, next }: { cur: Macros | null; next: Macros }) {
  return <table class="tbl"><thead><tr><th></th><th>Now</th><th>New</th></tr></thead><tbody>
    {(['calories', 'protein', 'carbs', 'fat'] as (keyof Macros)[]).map(k => <tr><td>{k[0].toUpperCase() + k.slice(1)}</td><td>{cur ? int(cur[k] ?? 0) : '—'}</td><td><b>{int(next[k] ?? 0)}</b>{k === 'calories' ? '' : ' g'}</td></tr>)}
  </tbody></table>
}

export function CloseMacrosSheet({ day, onClose }: { day: string; onClose: () => void }) {
  const d = dayDoc(day), t = totals(d), tg = phaseFor(S.plan, day)?.targets
  const ideas = useAsync()
  const [more, setMore] = useState<MacroIdea[] | null>(null)
  const rem: Macros | null = tg ? { calories: tg.calories - t.calories, protein: tg.protein - t.protein, carbs: tg.carbs - t.carbs, fat: tg.fat - t.fat } : null
  const combos = useMemo(() => rem ? macroCombos(rem) : [], [day, S.version])
  const log = (meals: Meal[], label: string) => {
    const ids = meals.map(m => m.id)
    updateDay(day, x => { x.meals.push(...meals) })
    toast('Added ' + label, 'good', () => updateDay(day, x => { x.meals = x.meals.filter(m => !ids.includes(m.id)) }))
    onClose()
  }
  const fromCombo = (c: Combo): Meal[] => c.items.map(i => ({ id: uid(), at: Date.now(), name: i.k === 1 ? i.name : i.name + ' × ' + i.k, calories: Math.round(i.m.calories), protein: round(i.m.protein, 1), carbs: round(i.m.carbs, 1), fat: round(i.m.fat, 1), source: i.preset ? 'preset' : 'manual' }))
  return <Sheet title="Close my macros" onClose={onClose}>
    {!rem ? <p class="empty">No targets for this day’s phase. Set them in You → Nutrition phases or do a weekly check-in.</p> : <>
      <p class="small" style="margin-bottom:12px">Left today: <b>{int(Math.max(0, rem.calories))} kcal</b> · <b>{int(Math.max(0, rem.protein))} g protein</b> · {int(Math.max(0, rem.carbs))} g carbs · {int(Math.max(0, rem.fat))} g fat</p>
      {rem.calories < 60 && rem.protein < 8 ? <p class="empty">You’re already there for today.</p> : combos.length ? <div class="stack">{combos.map(c => <div class="card" style="background:var(--raise);margin:0">
        <b>{c.items.map(i => (i.k === 1 ? '' : i.k + ' × ') + i.name).join(' + ')}</b>
        <p class="tiny" style="margin:4px 0 8px">{int(c.total.calories)} kcal · {int(c.total.protein)} g protein · {int(c.total.carbs)} C · {int(c.total.fat)} F. Leaves {int(c.left.calories)} kcal and {int(Math.max(0, c.left.protein))} g protein.</p>
        <button class="btn slim primary" onClick={() => log(fromCombo(c), c.items.map(i => i.name).join(' + '))}>Log it</button>
      </div>)}</div> : <p class="empty">Save a few meals as presets and Setpoint will build combinations from them.</p>}
      <p class="tiny" style="margin-top:10px">Built from your saved meals and the last 30 days of food. Protein comes first; it avoids going over calories.</p>
      {S.rt?.sample && S.profile?.coach !== false && <div style="margin-top:12px">
        {more ? <div class="stack">{more.map(m => <div class="item" style="padding:10px 0"><span class="t"><b>{m.name}</b><small>{int(m.calories)} kcal · {int(m.protein)} g protein · {m.why}</small></span>
          <button class="btn slim" onClick={() => log([{ id: uid(), at: Date.now(), name: m.name, calories: Math.round(m.calories), protein: round(m.protein, 1), carbs: round(m.carbs, 1), fat: round(m.fat, 1), source: 'estimate', estimate: true }], m.name)}>Add</button></div>)}</div>
          : <button class="btn block" disabled={ideas.busy} onClick={() => ideas.run(async () => setMore(await macroIdeas(rem, combos.flatMap(c => c.items.map(i => i.name)).concat((S.presets?.meals ?? []).map(p => p.name)))))}>{ideas.busy ? <Spinner /> : <ISpark />}Something new from Claude</button>}
        {ideas.error && <p class="over small" style="margin-top:8px">{ideas.error}</p>}
      </div>}
    </>}
  </Sheet>
}
void h
