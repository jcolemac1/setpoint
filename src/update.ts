import type { Goal, Macros, Plan, Unit } from './types'
import type { LiftModel, Milestone } from './goals'
import { convert } from './units'
import { dayDiff, round, uid } from './util'

/**
 * A plan change Claude writes in a chat and the person pastes into Setpoint: a new goal, targets and dates, with
 * nothing to fill in. It only touches those. The program, cardio, log, day count and streak stay as they are.
 */
export interface PlanUpdate {
  title: string
  words?: string
  unit: Unit
  from: string
  end: string
  /** Lifts to track by their heaviest single, from where they are now to this plan's target. */
  lifts: { lift: LiftId; start: number; target: number }[]
  /** These replace the goals you have for the same thing (a lift or body weight). Other goals stay. */
  goals: Omit<Goal, 'id'>[]
  targets?: Macros
  next: { day: string; label: string }[]
}

export const LIFT_NAME = { bench: 'Bench', squat: 'Squat', ohp: 'Overhead press', deadlift: 'Deadlift' } as const
type LiftId = keyof typeof LIFT_NAME

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T12:00:00Z'))
const isNum = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max
const isLift = (v: unknown): v is LiftId => typeof v === 'string' && Object.hasOwn(LIFT_NAME, v)
const list = (v: unknown): Any[] => Array.isArray(v) ? v.slice(0, 12) : []

function parse(raw: string): Any {
  // Copying from a chat can bring a few words along or turn the quotes curly.
  const body = raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)
  for (const t of [body, body.replace(/[\u201C\u201D]/g, '"')]) try { return JSON.parse(t) } catch { /* try the next */ }
  return undefined
}

/** Read a pasted update, keeping only what it is allowed to change. Errors say what to do next. */
export function readUpdate(raw: string): PlanUpdate {
  const d = parse(raw)
  if (!d || typeof d !== 'object' || d.app !== 'Setpoint update') throw new Error('That isn’t a Setpoint update. In the chat, copy the whole box Claude gave you, then paste it here.')
  if (!isText(d.title, 60) || !isDay(d.from) || !isDay(d.end) || d.end <= d.from) throw new Error('Part of the update is missing. Copy the whole box again.')
  const t = d.targets
  const targets = t && isNum(t.calories, 1200, 6000) && isNum(t.protein, 40, 400) && isNum(t.carbs, 0, 900) && isNum(t.fat, 20, 300)
    ? { calories: t.calories, protein: t.protein, carbs: t.carbs, fat: t.fat } : undefined
  if (t && !targets) throw new Error('The calories in this update don’t look right, so nothing was changed. Ask Claude to check it.')
  const lifts = list(d.lifts).filter(x => isLift(x?.lift) && isNum(x.start, 20, 1200) && isNum(x.target, 20, 1200) && x.target > x.start).map(x => ({ lift: x.lift, start: x.start, target: x.target }))
  const goals = list(d.goals).filter(g => isText(g?.label, 60) && isDay(g.by) && ((g.metric === 'lift' && isLift(g.lift)) || g.metric === 'weight') && isNum(g.target, 20, 1200))
    .map(g => ({ label: g.label.trim(), metric: g.metric, target: g.target, by: g.by, ...(g.metric === 'lift' ? { lift: g.lift } : {}), ...(g.milestone === true ? { milestone: true } : {}), ...(g.metric === 'weight' && isNum(g.band, 0.5, 20) ? { band: g.band } : {}) }))
  if (!lifts.length && !goals.length && !targets) throw new Error('This update doesn’t change anything. Copy the whole box again.')
  return {
    title: d.title.trim(), words: isText(d.words, 300) ? d.words.trim() : undefined, unit: d.unit === 'kg' ? 'kg' : 'lb', from: d.from, end: d.end, lifts, goals, targets,
    next: list(d.next).filter(x => isDay(x?.day) && isText(x.label, 80)).map(x => ({ day: x.day, label: x.label.trim() })),
  }
}

/** The plan with the update applied. Everything it doesn't name is carried over untouched. */
export function mergeUpdate(plan: Plan, x: PlanUpdate): Plan {
  const c = (v: number) => round(convert(v, x.unit, plan.unit), 1)
  const same = (a: Pick<Goal, 'metric' | 'lift'>, b: Pick<Goal, 'metric' | 'lift'>) => a.metric === b.metric && (a.metric !== 'lift' || a.lift === b.lift)
  const weeks = Math.max(1, dayDiff(x.end, x.from) / 7)
  const models: LiftModel[] = x.lifts.map(l => ({
    kind: 'lift', start: x.from, lift: l.lift, name: LIFT_NAME[l.lift], startV: c(l.start), perWeek: round((c(l.target) - c(l.start)) / weeks, 2), target: c(l.target), unit: plan.unit, measure: 'single',
  }))
  const milestones: Milestone[] = x.next.map(n => ({ day: n.day, week: Math.max(1, Math.round(dayDiff(n.day, x.from) / 7)), label: n.label, low: 0, high: 0, mid: 0 }))
  const was = plan.goals.find(g => g.metric === 'weight')
  return {
    ...plan, name: x.title, end: x.end, mode: 'goal', setpoint: undefined,
    goals: [
      // The weight you started the plan at stays on record, so progress since then still adds up.
      ...x.goals.map(g => ({ ...g, id: uid(), target: c(g.target), ...(g.band ? { band: c(g.band) } : {}), ...(g.metric === 'weight' && was?.start != null ? { start: was.start } : {}) })),
      ...plan.goals.filter(g => !x.goals.some(n => same(n, g))),
    ],
    ...(x.targets ? {
      phases: [...plan.phases.filter(p => p.start < x.from), { start: x.from, title: x.title, targets: x.targets }],
      adjust: (plan.adjust ?? []).filter(a => a.start < x.from),
    } : {}),
    studio: models.length ? { words: x.words ?? '', headline: x.title, kind: 'strength', pace: 'aggressive', verdict: '', assumptions: [], model: models[0], also: models.slice(1), milestones } : undefined,
  }
}
