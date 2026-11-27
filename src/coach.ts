import type { DayDoc, FormResult, Intake, Macros, Plan, PlanDay, Unit, Workout } from './types'
import { S, dayDoc, gym, history, unit } from './store'
import { cardioFor, cardioWeek, defaultRest, macroTargets, phaseFor, planDayFor, templatePlan } from './plan'
import { goalStatus, latestWeight, reviewH, totals, weekStats, weeklyRate } from './stats'
import { findPRs, review } from './progression'
import { addDays, round, shortDate, uid, WEEKDAYS } from './util'
import { convert } from './units'
import { readGoalLocally, type GoalRead } from './goals'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

export class CoachError extends Error { code: string; constructor(code: string, msg: string) { super(msg); this.code = code } }

const VOICE = 'You are the coach inside Setpoint, a strength, conditioning and nutrition log. Be specific and plain-spoken, like a good strength coach texting an athlete. Use only numbers that appear in the data; never invent sets, weights or dates. Separate warm-ups and drop sets from working sets. Treat intake as unknown unless the food log is marked complete. Do not diagnose or give medical advice; for lipids or health questions suggest checking with their doctor. Never suggest eating below 1,200 kcal a day for women or 1,500 for men, fasting to make up for a day, purging, or losing more than about 1% of body weight a week. If someone describes restricting, bingeing or purging, or sounds distressed about food or their body, respond with care, don’t give numbers, and suggest talking to a doctor or an eating disorder professional.'

async function ask(prompt: string, opts: Any = {}): Promise<string> {
  const sample = S.rt?.sample
  if (!sample) throw new CoachError('unavailable', 'Claude isn’t available in this view.')
  try {
    const r = await sample(prompt, { modelTier: 'default', cache: false, ...opts })
    return String(r?.text ?? '').trim()
  } catch (e: Any) {
    throw new CoachError(e?.code || 'error', e?.code === 'not_granted' ? 'Coach features were declined. You can allow them next time you ask.' : e?.code === 'rate_limited' ? 'Claude is busy. Try again in a minute.' : (e?.message || 'Claude couldn’t answer.'))
  }
}

async function askJson<T>(prompt: string, opts: Any = {}): Promise<T> {
  const sample = S.rt?.sample
  if (!sample) throw new CoachError('unavailable', 'Claude isn’t available in this view.')
  try {
    if (typeof sample.json === 'function') return await sample.json(prompt, { modelTier: 'default', ...opts }) as T
  } catch (e: Any) {
    if (e?.code === 'not_granted' || e?.code === 'rate_limited') throw new CoachError(e.code, e.code === 'rate_limited' ? 'Claude is busy. Try again in a minute.' : 'Coach features were declined.')
  }
  const text = await ask(prompt + '\n\nReply with JSON only.', opts)
  const m = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/)
  if (!m) throw new CoachError('parse', 'Claude’s answer wasn’t in the expected format. Try again.')
  return JSON.parse(m[0]) as T
}

function workoutBrief(w: Workout, day: string) {
  const u = unit()
  return {
    title: w.title, minutes: w.ended ? Math.round((w.ended - w.started) / 60000) : undefined,
    exercises: w.groups.map(g => {
      const r = reviewH(g, w, day)
      return {
        name: g.name,
        prescribed: g.target ? g.target.sets + 'x' + g.target.reps + (g.target.repsMax ? '-' + g.target.repsMax : '') + (g.target.load ? ' @ ' + round(convert(g.target.load, w.unit, u), 1) + ' ' + u : '') : null,
        sets: g.sets.filter(s => s.done !== false).map(s => s.type + ' ' + round(convert(s.load, w.unit, u), 1) + 'x' + s.reps + (s.rpe ? ' @' + s.rpe : '')),
        within_prescription: g.target ? r.within + '/' + r.goal : null, total_working_reps: r.total,
        next: r.next ? r.next.sets + 'x' + r.next.reps + (r.next.load ? ' @ ' + round(convert(r.next.load, w.unit, u), 1) + ' ' + u : '') : null,
        note: g.note || undefined,
      }
    }),
    records: findPRs(w, day, history(), u),
    notes: w.notes || undefined,
  }
}

function dayBrief(d: DayDoc) {
  const u = unit(), t = totals(d), tg = phaseFor(S.plan, d.day)?.targets
  return {
    date: d.day, weekday: WEEKDAYS[(new Date(d.day + 'T12:00:00Z').getUTCDay() + 6) % 7],
    food_log_complete: !!d.foodDone,
    intake: d.meals.length ? { calories: Math.round(t.calories), protein: Math.round(t.protein), carbs: Math.round(t.carbs), fat: Math.round(t.fat) } : null,
    targets: tg ?? null,
    workouts: d.workouts.map(w => workoutBrief(w, d.day)),
    cardio: d.cardio.map(c => ({ activity: c.activity, minutes: Math.round(c.seconds / 60), miles: c.miles ? round(c.miles, 2) : undefined, mile_test: c.mileTest || undefined })),
    weight: d.checkin?.weight ? round(convert(d.checkin.weight, d.checkin.unit, u), 1) + ' ' + u : undefined,
    readiness: d.readiness ? { score: d.readiness.score, level: d.readiness.level, sleep: d.readiness.sleep, energy: d.readiness.energy, sore_or_pain: d.readiness.sore } : undefined,
    lipids: d.checkin?.ldl || d.checkin?.hdl || d.checkin?.tg ? { ldl: d.checkin.ldl, hdl: d.checkin.hdl, tg: d.checkin.tg } : undefined,
  }
}

function planned(d: string) {
  const pd = planDayFor(S.plan, d), cx = cardioFor(S.plan, d)
  return { lift: pd ? pd.title + ': ' + pd.exercises.map(e => e.name + ' ' + e.sets + 'x' + e.reps + (e.repsMax ? '-' + e.repsMax : '') + (e.load ? ' @' + e.load + (e.loadMax ? '-' + e.loadMax : '') + ' ' + S.plan!.unit : '')).join('; ') : 'rest day', cardio: cx ? cx.mode + ' ' + cx.minutes + ' min: ' + cx.brief : null }
}

function goalsBrief() {
  return (S.plan?.goals ?? []).map(g => { const s = goalStatus(g); return { goal: g.label, by: g.by, current: s.currentText, detail: s.detail } })
}

export async function dailyNote(day: string) {
  const d = dayDoc(day)
  const recent = Array.from({ length: 6 }, (_, i) => S.days.get(addDays(day, -(i + 1)))).filter(Boolean).map(x => dayBrief(x!))
  const w = latestWeight()
  const ctx = {
    athlete: S.profile?.name, units: unit(), today: dayBrief(d), planned_today: planned(day), phase: phaseFor(S.plan, day)?.title,
    weight_trend: { latest: w.last, seven_day_average: w.avg, weekly_change: weeklyRate() }, goals: goalsBrief(), previous_six_days: recent,
  }
  const text = await ask(VOICE + '\n\nWrite today\'s note for ' + (S.profile?.name || 'the athlete') + '. Exactly two short lines. Line 1 starts with "Insight: " and states the most useful specific finding from today. Line 2 gives the logged result behind it and one concrete next step (a load, rep, minute or food action). Under 70 words total. If little is logged, say what to log next.\n\nData:\n' + JSON.stringify(ctx))
  return text.replace(/\n{2,}/g, '\n')
}

export async function weeklyReview(monday: string) {
  const days = Array.from({ length: 7 }, (_, i) => S.days.get(addDays(monday, i))).filter(Boolean).map(x => dayBrief(x!))
  const ws = weekStats(monday), cw = cardioWeek(S.plan, monday)
  const ctx = { week: shortDate(monday) + ' to ' + shortDate(addDays(monday, 6)), stats: ws, cardio_target_minutes: cw.rows.reduce((n, r) => n + r.minutes, 0) || null, goals: goalsBrief(), weekly_weight_change: weeklyRate(), days }
  return ask(VOICE + '\n\nWrite the weekly review for ' + (S.profile?.name || 'the athlete') + '. Three short paragraphs: what moved toward each goal with the logged numbers (compare like working blocks; singles separately), conditioning minutes against target and any mile work, and nutrition using only days marked complete (say how many). End with one specific action for next week. No headings, under 170 words.\n\nData:\n' + JSON.stringify(ctx))
}

export async function askCoach(question: string, day: string) {
  const ctx = { today: dayBrief(dayDoc(day)), planned_today: planned(day), goals: goalsBrief(), recent: history().slice(0, 8).map(h => ({ day: h.day, ...workoutBrief(h.w, h.day) })) }
  return ask(VOICE + '\n\nAnswer the athlete\'s question in under 120 words, using their data where it helps.\n\nQuestion: ' + question + '\n\nData:\n' + JSON.stringify(ctx))
}

export async function sessionTake(w: Workout, day: string) {
  return ask(VOICE + '\n\nThe athlete just finished this session. In two or three sentences: the result that matters most against the prescription, and the target for next time.\n\n' + JSON.stringify({ session: workoutBrief(w, day), plan_rules: S.plan?.rules?.slice(0, 2) }))
}

/* ---------------- plan generation ---------------- */
interface GenPlan { name: string; days: { weekday: number; title: string; exercises: { name: string; sets: number; reps: number; repsMax?: number; load?: number; restSeconds?: number; cue?: string }[] }[]; cardio?: { weekday: number; activity: string; mode: string; minutes: number; brief: string }[]; notes?: string[] }

export async function generatePlan(i: Intake, u: Unit, name: string): Promise<{ plan: Plan; method: string; by: 'claude' | 'template'; why?: string }> {
  const { targets, method } = macroTargets(i, u)
  const base = templatePlan(i, u, 'Block 1')
  const prompt = VOICE + '\n\nDesign a training block for ' + name + '. Return JSON with this shape: {"name": string (2-4 words), "days": [{"weekday": 0-6 (0 = Monday), "title": string, "exercises": [{"name": string, "sets": int, "reps": int, "repsMax": int or omitted, "load": number in ' + u + ' or 0 when unknown, "restSeconds": int, "cue": short string}]}], "cardio": [{"weekday": 0-6, "activity": "Walk"|"Run / walk"|"Bike"|"Pilates"|"Yoga"|"Other", "mode": short name, "minutes": int, "brief": one sentence}], "notes": [2-3 short coaching rules]}.\n' +
    'Rules: exactly ' + i.days + ' lifting days; sessions fit about ' + i.minutes + ' minutes; 4-6 exercises a day; use only ' + (i.equipment === 'full' ? 'a full gym' : i.equipment === 'dumbbells' ? 'dumbbells and a bench' : 'bodyweight and bands') + '; prioritise the stated goal and focus areas; leave about two reps in reserve; give loads only where starting lifts below support them, else 0. Include classes or sports they mention as cardio entries.\n\nIntake: ' + JSON.stringify({ ...i, unit: u })
  try {
    const g = await askJson<GenPlan>(prompt, { modelTier: 'complex' })
    const days: PlanDay[] = (g.days || []).filter(d => Number.isInteger(d.weekday) && d.weekday >= 0 && d.weekday <= 6 && Array.isArray(d.exercises) && d.exercises.length)
      .slice(0, 7).map(d => ({
        id: uid(), weekday: d.weekday, title: String(d.title || 'Session').slice(0, 40),
        exercises: d.exercises.slice(0, 8).filter(e => e && e.name && e.sets > 0 && e.reps > 0).map(e => ({
          name: String(e.name).slice(0, 60), sets: Math.min(8, Math.round(e.sets)), reps: Math.min(50, Math.round(e.reps)),
          repsMax: e.repsMax && e.repsMax > e.reps ? Math.min(60, Math.round(e.repsMax)) : undefined,
          load: e.load && e.load > 0 ? round(e.load, 1) : 0, type: 'working' as const,
          rest: e.restSeconds && e.restSeconds >= 30 && e.restSeconds <= 360 ? Math.round(e.restSeconds) : defaultRest(String(e.name), 'working'),
          cue: e.cue ? String(e.cue).slice(0, 90) : undefined,
        })),
      })).filter(d => d.exercises.length)
    if (days.length < Math.min(2, i.days)) throw new CoachError('parse', 'The plan came back incomplete.')
    const seen = new Set<number>(); const uniq = days.filter(d => !seen.has(d.weekday) && seen.add(d.weekday))
    const cardio = (g.cardio || []).filter(c => Number.isInteger(c.weekday) && c.minutes > 0).slice(0, 7)
    const plan: Plan = {
      ...base, name: String(g.name || 'Block 1').slice(0, 40), days: uniq.sort((a, b) => a.weekday - b.weekday),
      cardio: cardio.length ? { slots: cardio.map(c => ({ weekday: c.weekday, activity: c.activity || 'Other', mode: String(c.mode || c.activity).slice(0, 40), brief: String(c.brief || '').slice(0, 200) })), weeks: [{ start: i.start, minutes: cardio.map(c => Math.round(c.minutes)), focus: 'Steady', repeat: true }] } : base.cardio,
      phases: [{ start: i.start, title: 'Block 1', targets }],
      rules: (g.notes || []).slice(0, 4).map((t, k) => ({ title: 'Note ' + (k + 1), text: String(t).slice(0, 300) })),
      by: 'claude',
    }
    return { plan, method, by: 'claude' }
  } catch (e: Any) {
    return { plan: { ...base, phases: [{ start: i.start, title: 'Block 1', targets }] }, method, by: 'template', why: e?.message }
  }
}

/* ---------------- food ---------------- */
export interface LabelRead { name: string; servingGrams: number; perServing: { calories: number; protein: number; carbs: number; fat: number; fiber?: number; satFat?: number } }
export async function readLabel(image: Blob): Promise<LabelRead> {
  const r = await askJson<LabelRead>('Read this nutrition label. Return JSON {"name": product name or best short description, "servingGrams": serving size in grams (convert from ml for drinks assuming 1 g/ml), "perServing": {"calories", "protein", "carbs", "fat", "fiber", "satFat"}} with numbers per serving as printed. Use null for anything not printed. If the image is not a nutrition label, return {"name": ""}.', { images: [image], modelTier: 'quick' })
  if (!r?.name || !r.perServing || !(r.servingGrams > 0)) throw new CoachError('parse', 'Couldn’t read a nutrition label in that photo. Try a closer, flatter shot.')
  return r
}

export interface MealGuess { name: string; items: { name: string; grams: number; calories: number; protein: number; carbs: number; fat: number }[]; confidence: 'low' | 'medium' | 'high' }
export async function estimateMeal(text: string): Promise<MealGuess> {
  const r = await askJson<MealGuess>('Estimate the nutrition of this meal as eaten. Return JSON {"name": short meal name, "items": [{"name", "grams", "calories", "protein", "carbs", "fat"}], "confidence": "low"|"medium"|"high"}. Use typical portions and published nutrition for named restaurant items; grams are edible weight.\n\nMeal: ' + text, { modelTier: 'quick' })
  if (!r?.items?.length) throw new CoachError('parse', 'Couldn’t estimate that meal. Add more detail, like portions.')
  return r
}

/* ---------------- weekly nutrition check-in ---------------- */
export async function checkinNote(ctx: Any) {
  return ask(VOICE + '\n\nThe athlete is doing their weekly nutrition check-in. In two or three short sentences, explain what the numbers say (estimated expenditure versus intake and the weight trend) and why the new targets follow. If confidence is low, say what would sharpen it. Mention early-cut water loss only if this is one of the first two check-ins of a cut. No headings.\n\nData:\n' + JSON.stringify(ctx))
}

/* ---------------- plateau fixes as plan changes ---------------- */
export interface PlanChange { weekday: number; index?: number; action: 'modify' | 'replace' | 'remove' | 'add'; name?: string; sets?: number; reps?: number; repsMax?: number; load?: number; why: string }
export interface PlanFix { diagnosis: string; summary: string[]; changes: PlanChange[] }

export async function planFix(stalls: Any[], extra: Any): Promise<PlanFix> {
  const plan = S.plan!
  const days = plan.days.map(d => ({ weekday: d.weekday, day: WEEKDAYS[d.weekday], title: d.title, exercises: d.exercises.map((e, i) => ({ index: i, name: e.name, sets: e.sets, reps: e.reps, repsMax: e.repsMax, load: e.load || 0, type: e.type })) }))
  const recent = history().slice(0, 14).map(h => ({ day: h.day, ...workoutBrief(h.w, h.day) }))
  const r = await askJson<PlanFix>(VOICE + '\n\nThese lifts have stalled. Propose a small, specific program change that addresses the likely cause. Return JSON {"diagnosis": two or three sentences on the most likely cause, using the signals, "summary": [2-4 short bullet strings of what changes], "changes": [{"weekday": 0-6 from the plan, "index": exercise index in that day (for modify, replace, remove; for add, the position to insert), "action": "modify"|"replace"|"remove"|"add", "name": new exercise name (replace and add only), "sets", "reps", "repsMax" (only for rep ranges), "load" (in ' + plan.unit + ', 0 to carry forward), "why": one short sentence}]}. Rules: at most 4 changes; keep the same training days; change loads by no more than 10%; prefer changing sets, reps, rest or a variation over adding work during a calorie deficit; never touch exercises unrelated to the stalled lifts unless recovery is the cause.\n\nData:\n' + JSON.stringify({ stalls, plan: { name: plan.name, unit: plan.unit, days, rules: plan.rules.map(x => x.title + ': ' + x.text).slice(0, 4) }, goals: goalsBrief(), recent_sessions: recent, ...extra }), { modelTier: 'complex' })
  if (!r || !Array.isArray(r.changes)) throw new CoachError('parse', 'Claude’s suggestion came back incomplete. Try again.')
  return { diagnosis: String(r.diagnosis || ''), summary: (r.summary || []).map(String).slice(0, 5), changes: r.changes.slice(0, 6) }
}

/** Apply suggested changes to a copy of the plan, keeping only changes that pass sanity checks. */
export function applyFix(plan: Plan, fix: PlanFix): { plan: Plan; lines: string[]; skipped: string[] } {
  const p: Plan = structuredClone(plan)
  const lines: string[] = [], skipped: string[] = []
  const rx = (e: { sets: number; reps: number; repsMax?: number; load: number }) => e.sets + ' × ' + e.reps + (e.repsMax ? '–' + e.repsMax : '') + (e.load ? ' @ ' + e.load : '')
  const int = (v: unknown, lo: number, hi: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined }
  let adds = 0, removes = 0
  // Apply removals last so indexes Claude gave stay valid.
  const order = [...fix.changes].sort((a, b) => (a.action === 'remove' ? 1 : 0) - (b.action === 'remove' ? 1 : 0) || (b.index ?? 0) - (a.index ?? 0))
  for (const c of order) {
    const d = p.days.find(x => x.weekday === Number(c.weekday))
    const label = (d ? WEEKDAYS[d.weekday].slice(0, 3) : 'Day ' + c.weekday)
    if (!d) { skipped.push(label + ': no training on that day'); continue }
    const i = int(c.index, 0, 20)
    const e = i != null ? d.exercises[i] : undefined
    if (c.action === 'add') {
      const name = String(c.name || '').trim().slice(0, 60)
      if (adds >= 2 || name.length < 2) { skipped.push(label + ': add ' + (name || 'exercise')); continue }
      const ne = { name, sets: int(c.sets, 1, 6) ?? 3, reps: int(c.reps, 1, 20) ?? 8, repsMax: int(c.repsMax, 2, 30), load: Math.max(0, Number(c.load) || 0), type: 'working' as const, rest: defaultRest(name, 'working') }
      if (ne.repsMax && ne.repsMax <= ne.reps) ne.repsMax = undefined
      d.exercises.splice(Math.min(i ?? d.exercises.length, d.exercises.length), 0, ne); adds++
      lines.push(label + ' · add ' + name + ' ' + rx(ne) + (c.why ? '. ' + c.why : ''))
      continue
    }
    if (!e) { skipped.push(label + ': exercise ' + (c.index ?? '?') + ' not found'); continue }
    if (c.action === 'remove') {
      if (removes >= 1) { skipped.push(label + ': remove ' + e.name); continue }
      d.exercises.splice(i!, 1); removes++
      lines.push(label + ' · remove ' + e.name + (c.why ? '. ' + c.why : ''))
      continue
    }
    const before = rx(e), oldName = e.name
    if (c.action === 'replace') { const n = String(c.name || '').trim().slice(0, 60); if (n.length < 2) { skipped.push(label + ': replace ' + e.name); continue } e.name = n; e.rest = defaultRest(n, e.type) }
    const sets = int(c.sets, 1, 8), reps = int(c.reps, 1, 20), rmax = c.repsMax === undefined ? undefined : int(c.repsMax, 2, 30)
    if (sets) e.sets = sets
    if (reps) e.reps = reps
    if (e.type === 'single' && e.sets * e.reps > 1) e.type = 'working'
    if (c.repsMax !== undefined) e.repsMax = rmax && rmax > e.reps ? rmax : undefined
    const load = Number(c.load)
    if (Number.isFinite(load) && load > 0) { if (!e.load || (load >= e.load * 0.85 && load <= e.load * 1.12)) e.load = Math.round(load * 2) / 2; else skipped.push(label + ' · ' + oldName + ': load ' + load + ' is too big a jump') }
    const after = rx(e)
    if (after === before && e.name === oldName) { skipped.push(label + ' · ' + oldName + ': no change'); continue }
    lines.push(label + ' · ' + (e.name !== oldName ? oldName + ' → ' + e.name : e.name) + ': ' + before + (after !== before ? ' → ' + after : '') + (c.why ? '. ' + c.why : ''))
  }
  p.by = 'claude'
  return { plan: p, lines, skipped }
}

/* ---------------- form check ---------------- */
export async function formFeedback(frames: Blob[], lift: string, note: string, cues: string[]): Promise<FormResult> {
  const r = await askJson<FormResult>('You are a strength coach reviewing ' + frames.length + ' still frames, in order, from one set of ' + lift + '. ' + (note ? 'The lifter asks: ' + note + '. ' : '') + 'Coaching cues they use: ' + cues.join('; ') + '. Comment only on what the frames actually show, and say when the camera angle or frame timing hides something (for example depth, bar path or elbow position). Return JSON {"summary": one or two sentences, "good": [up to 3 short points], "fix": [up to 3 short, specific points, most important first], "cue": one short cue for the next set, "limits": what these frames can\'t show}. Do not diagnose injuries; if something looks likely to hurt, suggest a qualified coach or physio look in person.', { images: frames, modelTier: 'default' })
  if (!r || typeof r.summary !== 'string') throw new CoachError('parse', 'Couldn’t read those frames. Try clearer shots from the side.')
  return { summary: r.summary, good: (r.good || []).map(String).slice(0, 3), fix: (r.fix || []).map(String).slice(0, 3), cue: String(r.cue || ''), limits: r.limits ? String(r.limits) : undefined }
}

/* ---------------- block report ---------------- */
export async function reportText(stats: Any) {
  return ask(VOICE + '\n\nWrite an end-of-block report for ' + (S.profile?.name || 'the athlete') + ' from these numbers. Four short paragraphs with these lead-ins in bold markdown: **What moved**, **What held you back**, **Body and food**, **Next block**. Use the numbers given; under 230 words. The last paragraph gives two or three specific changes.\n\nData:\n' + JSON.stringify({ ...stats, goals: goalsBrief() }))
}

/* ---------------- close my macros ---------------- */
export interface MacroIdea { name: string; why: string; calories: number; protein: number; carbs: number; fat: number }
export async function macroIdeas(rem: Macros, liked: string[]): Promise<MacroIdea[]> {
  const r = await askJson<{ ideas: MacroIdea[] }>('Suggest 3 simple foods or meals that fit what this person has left today: ' + JSON.stringify({ calories: Math.round(rem.calories), protein: Math.round(rem.protein), carbs: Math.round(rem.carbs), fat: Math.round(rem.fat) }) + '. They regularly eat: ' + liked.slice(0, 15).join('; ') + '. Prioritise hitting protein without going over calories. Return JSON {"ideas": [{"name": with portion, "why": under 12 words, "calories", "protein", "carbs", "fat"}]} using typical published nutrition.', { modelTier: 'quick' })
  return (r?.ideas || []).filter(x => x && x.name && x.calories >= 0).slice(0, 3)
}

export { cardioWeek }

/* ---------------- goals in plain words ---------------- */

/** Turns "lose 20 pounds", "look leaner" or "bigger glutes by summer" into numbers the realism engine can work with. */
export async function readGoal(words: string, about: { unit: Unit; weight?: number; sex?: string; age?: number; experience: string; today: string; lifts?: { name: string; load: number; reps: number }[] }): Promise<GoalRead> {
  const local = readGoalLocally(words, about.unit, about.weight)
  const prompt = VOICE + '\n\nSomeone described what they want in their own words. Translate it into measurable targets. Most people state goals vaguely ("look leaner", "get toned", "lose some weight"); pick sensible, conservative numbers and say what you assumed in one short sentence each. Do not judge whether their timeline is realistic; another step does that.\n' +
    'Return JSON: {"kind": "lose"|"gain"|"recomp"|"strength"|"maintain", "headline": short phrase in their spirit with the number (e.g. "Lose 20 lb", "Lean out: about 8 lb of fat", "Bench 225 lb"), "weightChange": signed number in ' + about.unit + ' or null, "lift": {"id": "bench"|"squat"|"deadlift"|"ohp"|other short id, "name": string, "target": number in ' + about.unit + '} or null, "waistChange": signed number in ' + (about.unit === 'lb' ? 'in' : 'cm') + ' or null, "wishWeeks": weeks until the date they mentioned (today is ' + about.today + ') or null if none, "focus": up to 4 body areas or qualities, "assumptions": up to 3 short sentences}.\n' +
    'Guides: "leaner"/"toned"/"defined" with no number = lose about 5-8% of body weight while keeping strength; "bigger"/"build muscle" for a specific area = recomp unless they want to gain weight; a lift number = strength. For weight loss, a sensible goal weight never goes below a healthy BMI.\n\n' +
    'Their words: ' + JSON.stringify(words) + '\nAbout them: ' + JSON.stringify(about)
  try {
    const g = await askJson<Any>(prompt, { modelTier: 'quick' })
    const kind = ['lose', 'gain', 'recomp', 'strength', 'maintain'].includes(g?.kind) ? g.kind : local.kind
    const n = (v: Any) => typeof v === 'number' && Number.isFinite(v) ? v : undefined
    let weightChange = n(g?.weightChange)
    if (weightChange != null && about.weight && Math.abs(weightChange) > about.weight * 0.35) weightChange = Math.sign(weightChange) * round(about.weight * 0.35, 0)
    if (kind === 'lose' && weightChange != null) weightChange = -Math.abs(weightChange)
    if (kind === 'gain' && weightChange != null) weightChange = Math.abs(weightChange)
    const lift = g?.lift && n(g.lift.target) ? { id: String(g.lift.id || 'lift').toLowerCase().slice(0, 20), name: String(g.lift.name || g.lift.id).slice(0, 40), target: round(g.lift.target, 1) } : undefined
    return {
      kind, headline: String(g?.headline || local.headline).slice(0, 60), weightChange: weightChange ?? local.weightChange, lift: lift ?? local.lift,
      waistChange: n(g?.waistChange), wishWeeks: n(g?.wishWeeks) && g.wishWeeks > 0 ? Math.round(g.wishWeeks) : local.wishWeeks,
      focus: Array.isArray(g?.focus) ? g.focus.slice(0, 4).map((x: Any) => String(x).slice(0, 24)) : [],
      assumptions: Array.isArray(g?.assumptions) ? g.assumptions.slice(0, 3).map((x: Any) => String(x).slice(0, 200)) : local.assumptions,
    }
  } catch {
    return local
  }
}
