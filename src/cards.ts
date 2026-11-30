/**
 * Share cards: the picture someone posts after a workout. Drawn on a canvas at full size
 * (Story 1080×1920, Post 1080×1350; the sticker has a clear background), in the logo's gold.
 * Nothing here leaves the phone unless the person shares it. Body weight is never printed.
 */
import type { Plan, PlanRecord, Unit, Workout } from './types'
import { S, history, today, unit } from './store'
import { e1rm, findRecords, isWork, type LiftRecord } from './progression'
import { currentFor, modelOf } from './lifecycle'
import { PACE_NAME, expected, trackOf, type Model } from './goals'
import { volumeOf } from './muscles'
import { avgSeries, latestWeight } from './stats'
import { BULL_IMG } from './ui/logo'
import { BULL_DETAILS, BULL_SILHOUETTE, HORN_TIP } from './bull'
import { addDays, dayDiff, fullDate, round, shortDate, smoothPath } from './util'
import { rangeText, signed, spanText, type Snapshot } from './snapshot'

export type CardKind = 'summary' | 'records' | 'plan' | 'photo' | 'sticker' | 'setpoint' | 'checkpoint' | 'snapshot'
export type CardFormat = 'story' | 'post'
export const SIZE: Record<CardFormat, [number, number]> = { story: [1080, 1920], post: [1080, 1350] }

export interface CardLift { name: string; sets: number; top: string; record: boolean }
/** The on-track range over the plan, as change from the start (signed: negative for a loss). */
export interface CardChart {
  weeks: number; dir: number; full: number; unit: Unit; pts: { w: number; low: number; high: number; mid: number }[]
  /** Where "now" is, in weeks; below zero leaves it off. */
  nowW: number; nowV?: number
  /** The path actually taken, as progress toward the goal by week. */
  actual?: { w: number; v: number }[]
}
export interface CardPlan { headline: string; week: number; weeks: number; workout: number; status?: string; change?: string; maintain?: boolean; chart?: CardChart; next?: string }
export interface CardData {
  title: string; day: string; unit: Unit
  minutes?: number; sets: number; volume: number; reps: number
  lifts: CardLift[]; records: LiftRecord[]; plan?: CardPlan; muscles: string[]
}

const num = (n: number) => round(n, n % 1 ? 1 : 0).toLocaleString('en-US')

/* ---------------- what goes on the card ---------------- */

export function cardData(w: Workout, day: string): CardData {
  const u = w.unit
  const records = findRecords(w, day, history(), u)
  let sets = 0, volume = 0, reps = 0
  const lifts: CardLift[] = []
  for (const g of w.groups) {
    const done = g.sets.filter(s => s.done !== false && s.reps > 0)
    sets += done.length
    const work = done.filter(isWork)
    for (const s of work) { reps += s.reps; volume += (s.load || 0) * s.reps }
    if (!work.length) continue
    const weighted = work.filter(s => s.load > 0)
    const top = weighted.length ? weighted.reduce((a, s) => e1rm(s) > e1rm(a) ? s : a) : work.reduce((a, s) => s.reps > a.reps ? s : a)
    lifts.push({ name: g.name, sets: work.length, top: top.load > 0 ? num(top.load) + ' ' + u + ' × ' + top.reps : top.reps + ' reps', record: records.some(r => r.name === g.name) })
  }
  const mins = w.ended && w.started ? Math.round((w.ended - w.started) / 60000) : undefined
  const vol = volumeOf([{ w }])
  const muscles = [...vol.entries()].filter(([, n]) => n >= 1).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m]) => m[0].toUpperCase() + m.slice(1))
  return { title: w.title || 'Workout', day, unit: u, minutes: mins && mins > 0 && mins < 600 ? mins : undefined, sets, volume: Math.round(volume), reps, lifts, records, plan: planFor(w, day), muscles }
}

function planFor(w: Workout, day: string): CardPlan | undefined {
  const p = S.plan
  if (!p || day < p.start || day > p.end) return undefined
  const weeks = Math.max(1, Math.round(dayDiff(p.end, p.start) / 7))
  const week = Math.min(weeks, Math.floor(dayDiff(day, p.start) / 7) + 1)
  const mine = history().filter(h => h.day >= p.start && (h.day < day || (h.day === day && (h.w.started || 0) <= (w.started || 0))))
  const workout = mine.length + (mine.some(h => h.w.id === w.id) ? 0 : 1)
  if (p.mode === 'maintain') {
    const sp = p.setpoint, cur = latestWeight(unit()).avg?.v
    const holding = sp && cur != null && dayDiff(today(), day) <= 2 && Math.abs(cur - sp.weight) <= sp.band
    return { headline: 'Holding my checkpoint', week, weeks, workout, maintain: true, status: holding ? 'Holding steady' : undefined }
  }
  const out: CardPlan = { headline: p.studio?.headline || p.name, week, weeks, workout }
  const nx = p.studio?.milestones?.find(x => x.day > day)
  if (nx) out.next = 'Next milestone ' + shortDate(nx.day) + ': ' + nx.label
  const m = modelOf(p)
  if (!m) return out
  const ch = chartOf(m, p.end), dir = ch.dir
  out.chart = { ...ch, nowW: Math.min(ch.weeks, Math.max(0, dayDiff(day, m.start) / 7)) }
  // Status reflects where things stand now, so it only goes on cards for recent sessions, and only when it's good news.
  if (dayDiff(today(), day) <= 2) {
    const t = trackOf(m, today(), currentFor(m))
    out.status = ({ on: 'On track', ahead: 'Ahead of plan', done: 'Goal reached' } as Record<string, string>)[t.track]
    if (t.change && t.change > 0 && out.status) {
      out.change = (dir < 0 ? '−' : '+') + num(round(t.change, 1)) + ' ' + m.unit + (m.kind === 'lift' ? ' on ' + m.name.toLowerCase() : ' so far')
      out.chart.nowV = t.change
    }
  }
  return out
}

function chartOf(m: Model, end: string): CardChart {
  const span = Math.max(1, Math.round(dayDiff(end, m.start) / 7))
  const delta = m.kind === 'weight' ? m.target - m.startW : m.target - m.startV
  const pts = Array.from({ length: span + 1 }, (_, i) => { const e = expected(m, addDays(m.start, i * 7)); return { w: i, low: e.low, high: e.high, mid: e.mid } })
  return { weeks: span, dir: Math.sign(delta) || -1, full: Math.abs(delta), unit: m.unit, pts, nowW: -1 }
}

/* ---------------- the start and the finish of a plan: setpoint and checkpoint ---------------- */

export interface MomentData {
  kind: 'setpoint' | 'checkpoint' | 'snapshot'
  title: string; day: string; unit: Unit
  headline: string; start: string; end: string; weeks: number
  pace?: string; part?: string; first?: string
  chart?: CardChart
  /** The checkpoint's headline number: how far the plan moved you. */
  hero?: { value: string; unit: string; tail: string }
  reached?: boolean; workouts?: number; records?: number
  /** A weight snapshot's path, as change from its start by day. Never the weight itself. */
  snap?: { pts: { x: number; v: number }[]; days: number; perWeek?: number; count: number; declared: boolean; workouts: number; cardioMin: number }
}

/** A new plan, shared as the setpoint: what, how long, and what on track looks like. */
export function setpointData(p: Plan): MomentData {
  const sd = p.studio, m = modelOf(p), headline = sd?.headline || p.name
  const first = sd?.milestones?.[0]
  return {
    kind: 'setpoint', title: headline, day: p.start, unit: m?.unit ?? p.unit, headline, start: p.start, end: p.end,
    weeks: Math.max(1, Math.round(dayDiff(p.end, p.start) / 7)),
    pace: sd ? PACE_NAME[sd.pace] : undefined,
    part: sd?.part && sd.part.of > 1 ? 'Part ' + sd.part.n + ' of ' + sd.part.of + ' · about ' + sd.part.totalWeeks + ' weeks in all' : undefined,
    first: first ? 'First milestone ' + shortDate(first.day) + ': ' + first.label : undefined,
    chart: m ? chartOf(m, p.end) : undefined,
  }
}

/** A finished plan, shared as a checkpoint: what it moved, with the path it took inside the on-track range. */
export function checkpointData(p: Plan, res: PlanRecord['result'], ended: string): MomentData {
  const sd = p.studio, m = modelOf(p), headline = sd?.headline || p.name, u = m?.unit ?? unit()
  const end = ended < p.end ? ended : p.end
  const weeks = Math.max(1, Math.round(dayDiff(end, p.start) / 7))
  const all = history(), inPlan = all.filter(h => h.day >= p.start && h.day <= end)
  let records = 0
  for (const h of inPlan) records += findRecords(h.w, h.day, all, h.w.unit).length
  let hero: MomentData['hero'], reached = false
  const chart = m ? chartOf(m, p.end) : undefined
  if (m?.kind === 'weight' && res.change != null) {
    const losing = m.target < m.startW
    reached = (losing ? -res.change : res.change) >= Math.abs(m.target - m.startW) - 0.05
    hero = { value: (res.change < 0 ? '−' : res.change > 0 ? '+' : '') + num(Math.abs(round(res.change, 1))), unit: m.unit, tail: 'in ' + weeks + ' weeks' }
    const pts = avgSeries(m.unit).filter(x => x.d >= m.start && x.d <= end).map(x => ({ w: dayDiff(x.d, m.start) / 7, v: losing ? m.startW - x.v : x.v - m.startW }))
    if (chart && pts.length > 1) chart.actual = pts
  } else if (m?.kind === 'lift' && res.liftEnd != null && res.liftStart != null) {
    const g = res.liftEnd - res.liftStart
    reached = res.liftEnd >= m.target
    hero = { value: (g < 0 ? '−' : '+') + num(Math.abs(round(g, 0))), unit: m.unit, tail: 'on ' + m.name.toLowerCase() + ' in ' + weeks + ' weeks' }
  }
  return {
    kind: 'checkpoint', title: headline, day: end, unit: u, headline, start: p.start, end, weeks, chart,
    hero: hero ?? { value: String(weeks), unit: 'weeks', tail: 'of training' }, reached, workouts: res.sessions || inPlan.length, records,
  }
}

/** A stretch of weigh-ins, shared as the change: how much, over how long. */
export function snapshotData(s: Snapshot): MomentData {
  return {
    kind: 'snapshot', title: 'Weight snapshot', day: s.to.d, unit: s.unit, headline: 'Weight snapshot', start: s.from.d, end: s.to.d,
    weeks: Math.max(1, Math.round(s.days / 7)),
    hero: { value: signed(s.change), unit: s.unit, tail: spanText(s.days) },
    snap: { pts: s.pts.map(p => ({ x: dayDiff(p.d, s.from.d), v: round(p.v - s.from.v, 1) })), days: s.days, perWeek: s.perWeek, count: s.count, declared: !!s.from.declared, workouts: s.workouts, cardioMin: s.cardioMin },
  }
}

export function kindsFor(d: CardData): CardKind[] {
  return ['summary', ...(d.records.length ? ['records' as const] : []), ...(d.plan ? ['plan' as const] : []), 'photo', 'sticker']
}

export const KIND_NAME: Record<CardKind, string> = { summary: 'Summary', records: 'Records', plan: 'Plan', photo: 'Your photo', sticker: 'Sticker', setpoint: 'Setpoint', checkpoint: 'Checkpoint', snapshot: 'Snapshot' }

export function momentAlt(m: MomentData) {
  if (m.kind === 'snapshot') return 'Weight snapshot: ' + m.hero!.value + ' ' + m.unit + ' ' + m.hero!.tail + ', ' + rangeText(m.start, m.end)
  return m.kind === 'setpoint' ? 'New setpoint: ' + m.headline + ', ' + m.weeks + ' weeks to ' + fullDate(m.end)
    : 'Checkpoint: ' + m.headline + (m.hero ? ', ' + m.hero.value + ' ' + m.hero.unit + ' ' + m.hero.tail : '') + (m.reached ? ', goal reached' : '')
}

export function cardAlt(kind: CardKind, d: CardData) {
  const s = stats(d).map(x => x.value + (x.unit ? ' ' + x.unit : '') + ' ' + x.label.toLowerCase()).join(', ')
  if (kind === 'records') return d.records.length + (d.records.length === 1 ? ' new record' : ' new records') + ': ' + d.records.map(r => r.name).join(', ')
  if (kind === 'plan' && d.plan) return d.plan.headline + ', week ' + d.plan.week + ' of ' + d.plan.weeks + (d.plan.status ? ', ' + d.plan.status.toLowerCase() : '')
  return d.title + ': ' + s
}

/* ---------------- drawing ---------------- */

const C = { bg: '#0b0b0a', panel: 'rgba(24,23,19,0.86)', line: '#2c2a24', ink: '#f3f0e8', soft: '#bcb8ad', mute: '#8f8b80', gold: '#eeb63c', gold2: '#fac950', goldink: '#1b1508' }
const NUM = '"Barlow Condensed", "Arial Narrow", sans-serif'
const TXT = 'Geist, "Helvetica Neue", Arial, sans-serif'
type X = CanvasRenderingContext2D

export async function fontsReady() {
  const f = (document as Document & { fonts?: FontFaceSet }).fonts
  if (!f?.load) return
  const want = ['700 100px "Barlow Condensed"', '600 100px "Barlow Condensed"', '400 40px Geist', '500 40px Geist', '600 40px Geist']
  await Promise.race([Promise.all(want.map(x => f.load(x).catch(() => null))), new Promise(r => setTimeout(r, 2500))])
}

let logoImg: Promise<HTMLImageElement> | null = null
const logo = () => logoImg ??= new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = BULL_IMG })
let bullPath: Path2D | null = null
const bullShape = () => bullPath ??= new Path2D(BULL_SILHOUETTE + BULL_DETAILS)

const font = (c: X, weight: number, px: number, fam = TXT) => { c.font = weight + ' ' + px + 'px ' + fam }
function fit(c: X, text: string, maxW: number, px: number, min: number, weight: number, fam = TXT) {
  let s = px
  for (;;) { font(c, weight, s, fam); if (c.measureText(text).width <= maxW || s <= min) return s; s -= 2 }
}
function clip(c: X, text: string, maxW: number) {
  if (c.measureText(text).width <= maxW) return text
  let t = text
  while (t.length > 1 && c.measureText(t + '…').width > maxW) t = t.slice(0, -1)
  return t.trimEnd() + '…'
}
/** Letter-spaced text, drawn a character at a time so it works on every browser. Returns its width. */
function spaced(c: X, text: string, x: number, y: number, gap: number, align: 'left' | 'right' | 'center' = 'left') {
  const chars = [...text]
  const w = chars.reduce((n, ch) => n + c.measureText(ch).width, 0) + gap * Math.max(0, chars.length - 1)
  let cx = align === 'left' ? x : align === 'right' ? x - w : x - w / 2
  const a = c.textAlign; c.textAlign = 'left'
  for (const ch of chars) { c.fillText(ch, cx, y); cx += c.measureText(ch).width + gap }
  c.textAlign = a
  return w
}
function clipSpaced(c: X, text: string, maxW: number, gap: number) {
  if (spacedW(c, text, gap) <= maxW) return text
  let t = text
  while (t.length > 1 && spacedW(c, t + '…', gap) > maxW) t = t.slice(0, -1)
  return t.trimEnd() + '…'
}
const spacedW = (c: X, text: string, gap: number) => [...text].reduce((n, ch) => n + c.measureText(ch).width, 0) + gap * Math.max(0, [...text].length - 1)
function rr(c: X, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath()
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r)
  c.closePath()
}
const TROPHY = 'M7.5 4h9v5a4.5 4.5 0 0 1-9 0zM12 13.5V17M8 20.5h8M9.5 17h5v3.5h-5zM7.5 6H4.5a3 3 0 0 0 3 4M16.5 6h3a3 3 0 0 1-3 4'
function trophy(c: X, x: number, y: number, size: number, color = C.gold) {
  c.save(); c.translate(x, y); c.scale(size / 24, size / 24)
  c.strokeStyle = color; c.lineWidth = 1.8; c.lineCap = 'round'; c.lineJoin = 'round'
  c.stroke(new Path2D(TROPHY)); c.restore()
}

/** Near-black ground with a faint warm light from the top corner. */
function ground(c: X, W: number, H: number) {
  c.fillStyle = C.bg; c.fillRect(0, 0, W, H)
  const g = c.createRadialGradient(W, 0, 0, W, 0, W * 1.1)
  g.addColorStop(0, 'rgba(238,182,60,0.10)'); g.addColorStop(0.5, 'rgba(238,182,60,0.03)'); g.addColorStop(1, 'rgba(238,182,60,0)')
  c.fillStyle = g; c.fillRect(0, 0, W, H)
}

/** A soft glint: the point of Setpoint, at the tip of the horn. */
function glint(c: X, x: number, y: number, r: number, strength = 1) {
  const g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, 'rgba(255,230,150,' + 0.55 * strength + ')'); g.addColorStop(0.18, 'rgba(250,201,80,' + 0.2 * strength + ')'); g.addColorStop(1, 'rgba(250,201,80,0)')
  c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill()
  c.save(); c.translate(x, y); c.fillStyle = 'rgba(255,238,180,' + 0.85 * strength + ')'
  const l = r * 0.5, w = Math.max(1.5, r * 0.04)
  for (const a of [0, Math.PI / 2]) {
    c.save(); c.rotate(a); c.beginPath(); c.moveTo(0, -l); c.quadraticCurveTo(w, 0, 0, l); c.quadraticCurveTo(-w, 0, 0, -l); c.fill(); c.restore()
  }
  c.restore()
}

/** The bull in the background: large, barely there, with the eye and markings left open and a glint on the horn. */
function motif(c: X, x: number, y: number, size: number, strength = 1) {
  c.save(); c.translate(x, y); c.scale(size / 1000, size / 1000)
  const g = c.createLinearGradient(1000, 0, 200, 1000)
  g.addColorStop(0, 'rgba(238,182,60,' + 0.075 * strength + ')'); g.addColorStop(1, 'rgba(238,182,60,' + 0.02 * strength + ')')
  c.fillStyle = g; c.fill(bullShape(), 'evenodd')
  c.lineWidth = 2.2 * 1000 / size; c.lineJoin = 'round'; c.strokeStyle = 'rgba(250,201,80,' + 0.16 * strength + ')'; c.stroke(bullShape())
  c.restore()
  glint(c, x + HORN_TIP[0] * size / 1000, y + HORN_TIP[1] * size / 1000, size * 0.11, strength)
}

/** Where the background bull sits on each card: to the right, its horn rising toward the top corner. */
function motifFor(c: X, W: number, H: number, kind: CardKind, f: CardFormat) {
  const v = (globalThis as unknown as { __motif?: (W: number, H: number, k: string, f: string) => [number, number, number] | null }).__motif?.(W, H, kind, f)
  if (v === null) return
  const [tipX, tipY, size] = v ?? (f === 'story' ? [W - 64, 262, 860] : [W - 56, 214, 700])
  motif(c, tipX - HORN_TIP[0] * size / 1000, tipY - HORN_TIP[1] * size / 1000, size)
}

/** The mark: the bull on its own, then the wordmark; the date on the right. */
async function header(c: X, W: number, y: number, P: number, d: { day: string }, s = 96, shadow = false) {
  const img = await logo()
  if (shadow) { c.save(); c.shadowColor = 'rgba(0,0,0,0.55)'; c.shadowBlur = 18 }
  c.drawImage(img, P - s * 0.06, y, s, s)
  c.textBaseline = 'middle'
  font(c, 600, Math.round(s * 0.46), NUM); c.fillStyle = C.gold; spaced(c, 'SETPOINT', P + s * 0.98, y + s * 0.56, 6)
  font(c, 600, Math.round(s * 0.27)); c.fillStyle = shadow ? C.ink : C.soft
  spaced(c, fullDate(d.day).toUpperCase(), W - P, y + s * 0.56, 3, 'right')
  if (shadow) c.restore()
}

interface Stat { label: string; value: string; unit?: string; gold?: boolean }
function stats(d: CardData): Stat[] {
  const out: Stat[] = []
  if (d.minutes) out.push(d.minutes < 60 ? { label: 'Time', value: String(d.minutes), unit: 'min' } : { label: 'Time', value: Math.floor(d.minutes / 60) + ':' + String(d.minutes % 60).padStart(2, '0'), unit: 'hr' })
  out.push(d.volume >= 100000 ? { label: 'Volume', value: num(Math.round(d.volume / 1000)) + 'k', unit: d.unit } : d.volume > 0 ? { label: 'Volume', value: num(d.volume), unit: d.unit } : { label: 'Reps', value: num(d.reps) })
  out.push({ label: 'Sets', value: String(d.sets) })
  // A record count only when there is one: "0 records" is nothing to post.
  if (d.records.length) out.push({ label: d.records.length === 1 ? 'Record' : 'Records', value: String(d.records.length), gold: true })
  if (out.length < 4) out.push({ label: 'Exercises', value: String(d.lifts.length) })
  if (out.length < 4 && d.volume > 0) out.push({ label: 'Reps', value: num(d.reps) })
  return out.slice(0, 4)
}

/** One size for every value in a group, the largest at which all of them fit. */
function statSize(c: X, list: Stat[], maxW: number, px: number) {
  let size = px
  for (const s of list) for (;;) {
    font(c, 700, size, NUM); const vw = c.measureText(s.value).width
    font(c, 600, Math.round(size * 0.42), NUM); const uw = s.unit ? c.measureText(' ' + s.unit).width : 0
    if (vw + uw <= maxW || size <= 36) break
    size -= 4
  }
  return size
}
/** A stat value with its unit trailing in a smaller, quieter size. */
function statValue(c: X, s: Stat, x: number, y: number, size: number, align: 'left' | 'center' = 'left') {
  font(c, 700, size, NUM); const vw = c.measureText(s.value).width
  font(c, 600, Math.round(size * 0.42), NUM); const uw = s.unit ? c.measureText(' ' + s.unit).width : 0
  const x0 = align === 'center' ? x - (vw + uw) / 2 : x
  c.textBaseline = 'alphabetic'; c.textAlign = 'left'
  font(c, 700, size, NUM); c.fillStyle = s.gold ? C.gold : C.ink; c.fillText(s.value, x0, y)
  if (s.unit) { font(c, 600, Math.round(size * 0.42), NUM); c.fillStyle = C.mute; c.fillText(' ' + s.unit, x0 + vw, y) }
}
/** Values over labels in equal columns, for photo and sticker cards. */
function statRow(c: X, list: Stat[], x: number, y: number, w: number, px: number, lpx: number) {
  const widthAt = (s: Stat, size: number) => {
    font(c, 700, size, NUM); const vw = c.measureText(s.value).width
    font(c, 600, Math.round(size * 0.42), NUM); const uw = s.unit ? c.measureText(' ' + s.unit).width : 0
    font(c, 600, lpx); const lw = spacedW(c, s.label.toUpperCase(), lpx * 0.12)
    return Math.max(vw + uw, lw)
  }
  // Natural widths with even gaps; shrink everything together if the row is too wide.
  let size = px, widths = list.map(s => widthAt(s, size))
  while (widths.reduce((a, b) => a + b, 0) + 48 * (list.length - 1) > w && size > 40) { size -= 4; widths = list.map(s => widthAt(s, size)) }
  const gap = Math.min(96, (w - widths.reduce((a, b) => a + b, 0)) / Math.max(1, list.length - 1))
  let cx = x
  list.forEach((s, i) => { statValue(c, s, cx, y, size); label(c, s.label, cx, y + lpx * 1.9, lpx, C.soft); cx += widths[i] + gap })
}

function label(c: X, text: string, x: number, y: number, px = 28, color = C.mute, align: 'left' | 'right' | 'center' = 'left') {
  font(c, 600, px); c.fillStyle = color; c.textBaseline = 'alphabetic'
  return spaced(c, text.toUpperCase(), x, y, px * 0.12, align)
}

function kicker(d: CardData) {
  return d.plan ? (d.plan.maintain ? 'Maintenance · week ' + d.plan.week : 'Week ' + d.plan.week + ' of ' + d.plan.weeks + ' · ' + d.plan.headline) : 'Workout complete'
}

/** Fits a title on one line, or on two at a larger size when one line would get too small. */
function wrapTitle(c: X, text: string, maxW: number, px: number, min: number) {
  const one = fit(c, text, maxW, px, min, 700, NUM)
  font(c, 700, one, NUM)
  if (c.measureText(text).width <= maxW && one >= px * 0.72) return { size: one, lines: [text] }
  const words = text.split(' ')
  const floor = Math.round(min * 0.72)
  for (let s = px * 0.86; s >= floor; s -= 2) {
    font(c, 700, s, NUM)
    for (let k = words.length - 1; k > 0; k--) {
      const a = words.slice(0, k).join(' '), b = words.slice(k).join(' ')
      if (c.measureText(a).width <= maxW && c.measureText(b).width <= maxW) return { size: s, lines: [a, b] }
    }
  }
  // Still too long: two lines at the floor size, the second one cut short.
  font(c, 700, floor, NUM)
  let k = 1
  while (k < words.length && c.measureText(words.slice(0, k + 1).join(' ')).width <= maxW) k++
  return words.length > 1 ? { size: floor, lines: [clip(c, words.slice(0, k).join(' '), maxW), clip(c, words.slice(k).join(' '), maxW)] } : { size: one, lines: [clip(c, text, maxW)] }
}

/** Draws content on a clear layer, then places it lower when it's short, so the card isn't top-heavy. */
async function centred(c: X, W: number, H: number, top: number, bottom: number, draw: (l: X, y: number) => Promise<number> | number) {
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H
  const end = await draw(cv.getContext('2d')!, top)
  const free = bottom - end
  c.drawImage(cv, 0, free > 0 ? Math.round(free * 0.42) : 0)
  cv.width = cv.height = 0
}

/** Draws a title from its top edge; returns the height used. */
function title(c: X, text: string, x: number, y: number, maxW: number, px: number, min: number) {
  const t = wrapTitle(c, text.toUpperCase(), maxW, px, min)
  font(c, 700, t.size, NUM); c.fillStyle = C.ink; c.textBaseline = 'alphabetic'
  t.lines.forEach((l, i) => c.fillText(l, x, y + t.size * 0.78 + i * t.size * 0.92))
  return t.size * 0.78 + (t.lines.length - 1) * t.size * 0.92
}

function box(c: X, x: number, y: number, w: number, h: number, r: number) {
  rr(c, x, y, w, h, r); c.fillStyle = C.panel; c.fill(); c.strokeStyle = C.line; c.lineWidth = 2; c.stroke()
}

async function summary(c: X, d: CardData, f: CardFormat) {
  const [W, H] = SIZE[f], story = f === 'story', P = 88
  ground(c, W, H); motifFor(c, W, H, 'summary', f); await header(c, W, story ? 96 : 80, P, d)
  const footer = d.muscles.length ? (story ? 180 : 130) : 70
  await centred(c, W, H, story ? 330 : 262, H - footer - (story ? 20 : 10), (c, y) => {
    font(c, 600, story ? 32 : 28); c.fillStyle = C.gold; c.textBaseline = 'alphabetic'
    spaced(c, clipSpaced(c, kicker(d).toUpperCase(), W - 2 * P, 3), P, y, 3)
    y += story ? 34 : 26
    y += title(c, d.title, P, y, W - 2 * P, story ? 172 : 136, story ? 96 : 80) + (story ? 72 : 52)
    const st = stats(d)
    if (story) {
      // Two to a row; an odd last one spans the width.
      const gap = 24, half = (W - 2 * P - gap) / 2, bh = 226
      const size = statSize(c, st, half - 72, 124)
      st.forEach((s, i) => {
        const row = Math.floor(i / 2), wide = i === st.length - 1 && st.length % 2 === 1
        const bx = P + (wide ? 0 : (i % 2) * (half + gap)), by = y + row * (bh + gap), bw = wide ? W - 2 * P : half
        box(c, bx, by, bw, bh, 34)
        label(c, s.label, bx + 36, by + 62, 28)
        statValue(c, s, bx + 36, by + bh - 40, size)
      })
      y += Math.ceil(st.length / 2) * (bh + gap) - gap + 76
    } else {
      const gap = 16, bw = (W - 2 * P - gap * (st.length - 1)) / st.length, bh = 176
      const size = statSize(c, st, bw - 28, 84)
      st.forEach((s, i) => {
        const bx = P + i * (bw + gap)
        box(c, bx, y, bw, bh, 28)
        label(c, s.label, bx + bw / 2, y + 50, 22, C.mute, 'center')
        statValue(c, s, bx + bw / 2, y + bh - 34, size, 'center')
      })
      y += bh + 64
    }
    // Exercises: name on the left, the best set on the right, a trophy where a record fell.
    const rowH = story ? 92 : 80
    label(c, 'Exercises', P, y, story ? 28 : 24)
    y += story ? 26 : 20
    const room = Math.max(1, Math.floor((H - footer - y) / rowH))
    const shown = d.lifts.length > room ? d.lifts.slice(0, room - 1) : d.lifts
    for (const l of shown) {
      c.strokeStyle = C.line; c.lineWidth = 2; c.beginPath(); c.moveTo(P, y); c.lineTo(W - P, y); c.stroke()
      // Name and best set share one baseline, so the row reads as a single line.
      const mid = y + rowH / 2, base = mid + (story ? 15 : 13)
      font(c, 600, story ? 54 : 48, NUM); const tw = c.measureText(l.top).width
      c.textBaseline = 'alphabetic'; c.textAlign = 'right'; c.fillStyle = l.record ? C.gold2 : C.ink; c.fillText(l.top, W - P, base); c.textAlign = 'left'
      const tx = W - P - tw - (l.record ? (story ? 58 : 50) : 0)
      if (l.record) trophy(c, tx + 4, base - (story ? 40 : 35), story ? 42 : 36, C.gold2)
      font(c, 500, story ? 40 : 36); c.fillStyle = C.ink
      c.fillText(clip(c, l.name, tx - P - 28), P, base)
      y += rowH
    }
    if (shown.length < d.lifts.length) {
      c.strokeStyle = C.line; c.beginPath(); c.moveTo(P, y); c.lineTo(W - P, y); c.stroke()
      const more = d.lifts.length - shown.length
      font(c, 500, story ? 36 : 32); c.fillStyle = C.mute; c.textBaseline = 'middle'; c.fillText('+' + more + ' more ' + (more === 1 ? 'exercise' : 'exercises'), P, y + rowH / 2)
      y += rowH
    }
    return y
  })
  if (footer > 70) {
    c.fillStyle = C.gold; c.fillRect(P, H - (story ? 176 : 122), 64, 4)
    font(c, 500, story ? 34 : 30); c.fillStyle = C.soft; c.textBaseline = 'alphabetic'
    c.fillText(clip(c, d.muscles.join(' · '), W - 2 * P), P, H - (story ? 112 : 70))
  }
}

function recordLine(r: LiftRecord) {
  const u = r.unit
  return r.kind === 'max' ? 'Est. max ' + num(r.e1rm) + ' ' + u + ' · ' + num(r.load) + ' × ' + r.reps
    : (r.kind === 'heaviest' ? 'Heaviest weight · ' : 'Rep record · ') + num(r.load) + ' ' + u + ' × ' + r.reps
}
function recordGain(r: LiftRecord) {
  const g = r.kind === 'max' ? r.e1rm - r.prev : r.load - r.prev
  return r.prev > 0 && g > 0 ? '+' + num(round(g, 1)) + ' ' + r.unit : ''
}

async function records(c: X, d: CardData, f: CardFormat) {
  const [W, H] = SIZE[f], story = f === 'story', P = 88
  ground(c, W, H); motifFor(c, W, H, 'records', f); await header(c, W, story ? 96 : 80, P, d)
  const n = d.records.length
  const ts = story ? 136 : 96, big = n > 2 ? (story ? 260 : 180) : (story ? 380 : 260)
  const rowH = story ? 176 : 150, gap = story ? 20 : 16
  const top0 = story ? 260 : 210, bottom0 = H - (story ? 110 : 70)
  const head = ts + (story ? 6 : 0) + big * 0.76 + (story ? 96 : 72) + (story ? 66 : 52) + (story ? 76 : 50)
  const room = Math.max(1, Math.floor((bottom0 - top0 - head + gap) / (rowH + gap)))
  const rows = Math.min(n, room)
  // Few records: centre the block rather than leave the bottom empty.
  let y = Math.max(top0, top0 + (bottom0 - top0 - (head + rows * (rowH + gap) - gap)) / 2 - (story ? 40 : 20))
  trophy(c, W / 2 - ts / 2, y, ts)
  y += ts + (story ? 6 : 0)
  font(c, 700, big, NUM); c.fillStyle = C.gold; c.textAlign = 'center'; c.textBaseline = 'alphabetic'
  c.fillText(String(n), W / 2, y + big * 0.76); c.textAlign = 'left'
  y += big * 0.76 + (story ? 96 : 72)
  font(c, 600, story ? 84 : 66, NUM); c.fillStyle = C.ink
  spaced(c, n === 1 ? 'NEW RECORD' : 'NEW RECORDS', W / 2, y, story ? 8 : 6, 'center')
  y += story ? 66 : 52
  font(c, 500, story ? 36 : 30); c.fillStyle = C.soft; c.textAlign = 'center'
  c.fillText(clip(c, d.title, W - 2 * P), W / 2, y); c.textAlign = 'left'
  y += story ? 76 : 50
  const shown = n > room ? d.records.slice(0, room - 1) : d.records
  for (const r of shown) {
    box(c, P, y, W - 2 * P, rowH, 32)
    const gain = recordGain(r)
    font(c, 700, story ? 70 : 60, NUM); const gw = gain ? c.measureText(gain).width + 40 : 0
    if (gain) { c.fillStyle = C.gold; c.textAlign = 'right'; c.textBaseline = 'middle'; c.fillText(gain, W - P - 40, y + rowH / 2 + 4); c.textAlign = 'left' }
    const maxW = W - 2 * P - 80 - gw
    c.textBaseline = 'alphabetic'
    font(c, 600, story ? 44 : 40); c.fillStyle = C.ink; c.fillText(clip(c, r.name, maxW), P + 40, y + (story ? 72 : 62))
    font(c, 400, story ? 34 : 30); c.fillStyle = C.gold2; c.fillText(clip(c, recordLine(r), maxW), P + 40, y + (story ? 130 : 112))
    y += rowH + gap
  }
  if (shown.length < n) {
    font(c, 500, story ? 36 : 30); c.fillStyle = C.mute; c.textBaseline = 'middle'
    c.fillText('+' + (n - shown.length) + ' more', P + 40, y + (story ? 30 : 24))
  }
}

/** The on-track range from start to goal, the expected path dashed, and where they are now. */
function chart(c: X, ch: CardChart, x: number, y: number, w: number, h: number, story: boolean) {
  const pad = Math.max(ch.full * 0.1, 1)
  const lo = Math.min(0, ch.dir * ch.full) - (ch.dir < 0 ? pad : 0), hi = Math.max(0, ch.dir * ch.full) + (ch.dir > 0 ? pad : 0)
  const X0 = (wk: number) => x + wk / ch.weeks * w, Y0 = (v: number) => y + (hi - v) / (hi - lo) * h
  // band
  c.beginPath()
  ch.pts.forEach((p, i) => { const px = X0(p.w), py = Y0(ch.dir * p.low); if (i) c.lineTo(px, py); else c.moveTo(px, py) })
  for (let i = ch.pts.length - 1; i >= 0; i--) c.lineTo(X0(ch.pts[i].w), Y0(ch.dir * ch.pts[i].high))
  c.closePath(); c.fillStyle = 'rgba(238,182,60,0.22)'; c.fill()
  // start and goal lines
  c.lineWidth = 2; c.strokeStyle = C.line; c.setLineDash([])
  c.beginPath(); c.moveTo(x, Y0(0)); c.lineTo(x + w, Y0(0)); c.stroke()
  c.strokeStyle = 'rgba(243,240,232,0.35)'; c.setLineDash([10, 12])
  c.beginPath(); c.moveTo(x, Y0(ch.dir * ch.full)); c.lineTo(x + w, Y0(ch.dir * ch.full)); c.stroke()
  // expected path
  c.strokeStyle = C.gold2; c.lineWidth = story ? 5 : 4; c.setLineDash([16, 12])
  c.beginPath(); ch.pts.forEach((p, i) => { const px = X0(p.w), py = Y0(ch.dir * p.mid); if (i) c.lineTo(px, py); else c.moveTo(px, py) }); c.stroke()
  c.setLineDash([])
  // labels
  const lp = story ? 30 : 26
  // The goal label sits at the start of the goal line, where the band hasn't reached yet.
  font(c, 600, lp); c.textBaseline = 'alphabetic'; c.fillStyle = C.soft
  c.fillText('Goal ' + (ch.dir < 0 ? '−' : '+') + num(round(ch.full, 1)) + ' ' + ch.unit, x, ch.dir < 0 ? Y0(-ch.full) - 14 : Y0(ch.full) + lp + 10)
  font(c, 500, lp - 2); c.fillStyle = C.mute
  for (let wk = 4; wk <= ch.weeks; wk += 4) { c.textAlign = wk === ch.weeks ? 'right' : 'center'; c.fillText('W' + wk, X0(wk), y + h + lp + 14) }
  c.textAlign = 'left'
  const dot = (px: number, py: number) => {
    const r = story ? 16 : 13
    c.beginPath(); c.arc(px, py, r, 0, Math.PI * 2); c.fillStyle = C.gold; c.fill(); c.lineWidth = 6; c.strokeStyle = C.bg; c.stroke()
  }
  // the path actually taken
  if (ch.actual?.length) {
    const a = ch.actual
    c.strokeStyle = C.ink; c.lineWidth = story ? 5 : 4; c.lineJoin = 'round'; c.lineCap = 'round'
    c.beginPath(); a.forEach((p, i) => { const px = X0(Math.min(p.w, ch.weeks)), py = Y0(ch.dir * p.v); if (i) c.lineTo(px, py); else c.moveTo(px, py) }); c.stroke()
    const last = a[a.length - 1]; dot(X0(Math.min(last.w, ch.weeks)), Y0(ch.dir * last.v))
  }
  // now
  if (ch.nowW < 0) return
  const nx = X0(ch.nowW)
  c.strokeStyle = 'rgba(238,182,60,0.7)'; c.lineWidth = 3; c.setLineDash([4, 8])
  c.beginPath(); c.moveTo(nx, y - 8); c.lineTo(nx, y + h); c.stroke(); c.setLineDash([])
  font(c, 700, lp, TXT); c.fillStyle = C.gold; c.textAlign = nx > x + w - 60 ? 'right' : nx < x + 60 ? 'left' : 'center'
  c.fillText('NOW', nx, y - 20); c.textAlign = 'left'
  if (ch.nowV != null) dot(nx, Y0(ch.dir * ch.nowV))
}

async function plan(c: X, d: CardData, f: CardFormat) {
  const p = d.plan!, [W, H] = SIZE[f], story = f === 'story', P = 88
  ground(c, W, H); motifFor(c, W, H, 'plan', f); await header(c, W, story ? 96 : 80, P, d)
  const foot = H - (story ? 110 : 64)
  const lines = [p.next, 'Workout ' + p.workout + (p.maintain ? '' : ' of this plan') + ' · ' + d.title].filter(Boolean) as string[]
  const lineH = story ? 54 : 44, linesH = lines.length * lineH
  const writeLines = (c: X, base: number) => {
    font(c, 500, story ? 36 : 30); c.textBaseline = 'alphabetic'
    lines.forEach((l, i) => { c.fillStyle = i === 0 && p.next ? C.ink : C.soft; c.fillText(clip(c, l, W - 2 * P), P, base + i * lineH) })
  }
  let charted = false
  await centred(c, W, H, story ? 330 : 258, foot, (c, y) => {
    label(c, p.maintain ? 'Between plans' : 'My plan', P, y, story ? 32 : 28, C.gold)
    y += story ? 34 : 24
    y += title(c, p.headline, P, y, W - 2 * P, story ? 140 : 112, 72) + (story ? 120 : 84)
    // WEEK 6 / 14, the week number as the hero
    const big = p.chart ? (story ? 300 : 190) : (story ? 420 : 260)
    font(c, 600, story ? 64 : 50, NUM); c.fillStyle = C.soft; c.textBaseline = 'alphabetic'; spaced(c, 'WEEK', P, y, 6)
    y += 6
    font(c, 700, big, NUM); c.fillStyle = C.gold; const bw = c.measureText(String(p.week)).width
    c.fillText(String(p.week), P - big * 0.03, y + big * 0.76)
    if (!p.maintain) { font(c, 600, Math.round(big * 0.27), NUM); c.fillStyle = C.ink; c.fillText('/ ' + p.weeks, P + bw + 20, y + big * 0.76) }
    y += big * 0.76 + (story ? 56 : 40)
    if (!p.maintain) {
      const gap = p.weeks > 16 ? 6 : 10, sw = (W - 2 * P - gap * (p.weeks - 1)) / p.weeks, sh = story ? 16 : 12
      for (let i = 0; i < p.weeks; i++) { rr(c, P + i * (sw + gap), y, sw, sh, sh / 2); c.fillStyle = i < p.week ? C.gold : C.line; c.fill() }
      y += sh + (story ? 64 : 44)
    }
    if (p.status) {
      font(c, 700, story ? 36 : 30); const t = p.status.toUpperCase(); const tw = spacedW(c, t, 3) + 56, th = story ? 72 : 60
      rr(c, P, y, tw, th, th / 2); c.fillStyle = C.gold; c.fill()
      c.fillStyle = C.goldink; c.textBaseline = 'middle'; spaced(c, t, P + 28, y + th / 2 + 2, 3)
      if (p.change) { font(c, 600, story ? 60 : 50, NUM); c.fillStyle = C.ink; c.fillText(clip(c, p.change, W - 2 * P - tw - 30), P + tw + 30, y + th / 2 + 2) }
      y += th + (story ? 56 : 40)
    }
    if (p.chart) {
      const top = y + (story ? 66 : 50), bottom = foot - linesH - (story ? 70 : 56)
      if (bottom - top >= (story ? 280 : 170)) {
        label(c, 'What on track looks like', P, y + (story ? 8 : 4), story ? 26 : 22)
        chart(c, p.chart, P, top + (story ? 30 : 24), W - 2 * P, bottom - top - (story ? 30 : 24), story)
        charted = true
        return foot
      }
    }
    // No chart: the lines follow the content and the whole block is centred.
    writeLines(c, y + (story ? 30 : 20))
    return y + (story ? 30 : 20) + linesH
  })
  if (charted) writeLines(c, foot - (lines.length - 1) * lineH)
}

/** Lines under a moment card's content: kept at the foot when a chart fills the space, else right after the content. */
function momentLines(lines: string[], story: boolean, W: number, P: number) {
  const lineH = story ? 54 : 44
  return {
    height: lines.length * lineH,
    draw(c: X, base: number) {
      font(c, 500, story ? 36 : 30); c.textBaseline = 'alphabetic'
      lines.forEach((l, i) => { c.fillStyle = i === 0 ? C.ink : C.soft; c.fillText(clip(c, l, W - 2 * P), P, base + i * lineH) })
    },
    last: (foot: number) => foot - (lines.length - 1) * lineH,
  }
}

/** Fill the space left with the on-track chart, if there's room for it. Returns whether it was drawn. */
function momentChart(c: X, ch: CardChart | undefined, y: number, bottom: number, W: number, P: number, story: boolean, finished = false) {
  if (!ch) return false
  const top = y + (story ? 66 : 50)
  if (bottom - top < (story ? 280 : 170)) return false
  label(c, ch.actual ? 'The path inside the range' : finished ? 'The on-track range' : 'What on track looks like', P, y + (story ? 8 : 4), story ? 26 : 22)
  chart(c, ch, P, top + (story ? 30 : 24), W - 2 * P, bottom - top - (story ? 30 : 24), story)
  return true
}

/** The start of a plan: the setpoint. */
async function setpointCard(c: X, m: MomentData, f: CardFormat) {
  const [W, H] = SIZE[f], story = f === 'story', P = 88
  ground(c, W, H); motifFor(c, W, H, 'setpoint', f); await header(c, W, story ? 96 : 80, P, m)
  const foot = H - (story ? 110 : 64)
  const ln = momentLines([m.first, m.part].filter(Boolean) as string[], story, W, P)
  let charted = false
  await centred(c, W, H, story ? 330 : 258, foot, (c, y) => {
    label(c, 'New setpoint', P, y, story ? 32 : 28, C.gold)
    y += story ? 34 : 24
    y += title(c, m.headline, P, y, W - 2 * P, story ? 168 : 128, 80) + (story ? 84 : 60)
    const vs = story ? 112 : 88, lpx = story ? 26 : 22
    const facts: Stat[] = [{ label: 'Weeks', value: String(m.weeks) }, { label: 'Finish', value: shortDate(m.end) }, ...(m.pace ? [{ label: 'Pace', value: m.pace }] : [])]
    y += vs * 0.72
    statRow(c, facts, P, y, W - 2 * P, vs, lpx)
    y += lpx * 1.9 + (story ? 84 : 66)
    if (momentChart(c, m.chart, y, foot - ln.height - (story ? 70 : 56), W, P, story)) { charted = true; return foot }
    ln.draw(c, y + (story ? 30 : 20))
    return y + (story ? 30 : 20) + ln.height
  })
  if (charted) ln.draw(c, ln.last(foot))
}

/** The finish of a plan: a checkpoint, with how far it moved you. */
async function checkpointCard(c: X, m: MomentData, f: CardFormat) {
  const [W, H] = SIZE[f], story = f === 'story', P = 88
  ground(c, W, H); motifFor(c, W, H, 'checkpoint', f); await header(c, W, story ? 96 : 80, P, m)
  const foot = H - (story ? 110 : 64)
  const ln = momentLines([shortDate(m.start) + ', ' + m.start.slice(0, 4) + ' to ' + fullDate(m.end)], story, W, P)
  let charted = false
  await centred(c, W, H, story ? 330 : 258, foot, (c, y) => {
    label(c, m.reached ? 'Checkpoint · goal reached' : 'Checkpoint', P, y, story ? 32 : 28, C.gold)
    y += story ? 34 : 24
    y += title(c, m.headline, P, y, W - 2 * P, story ? 140 : 112, 72) + (story ? 100 : 72)
    const hero = m.hero!, big = story ? 290 : 200
    font(c, 700, big, NUM); c.fillStyle = C.gold; c.textBaseline = 'alphabetic'
    const vw = c.measureText(hero.value).width
    c.fillText(hero.value, P - big * 0.02, y + big * 0.74)
    font(c, 600, Math.round(big * 0.34), NUM); c.fillStyle = C.ink; c.fillText(hero.unit, P + vw + big * 0.06, y + big * 0.74)
    y += big * 0.74 + (story ? 62 : 46)
    font(c, 500, story ? 40 : 34); c.fillStyle = C.soft; c.fillText(clip(c, hero.tail, W - 2 * P), P, y)
    y += story ? 76 : 56
    const vs = story ? 104 : 84, lpx = story ? 26 : 22
    const facts: Stat[] = [{ label: 'Weeks', value: String(m.weeks) }, ...(m.workouts ? [{ label: 'Workouts', value: String(m.workouts) }] : []), ...(m.records ? [{ label: m.records === 1 ? 'Record' : 'Records', value: String(m.records), gold: true }] : [])]
    y += vs * 0.72
    statRow(c, facts, P, y, W - 2 * P, vs, lpx)
    y += lpx * 1.9 + (story ? 84 : 66)
    if (momentChart(c, m.chart, y, foot - ln.height - (story ? 70 : 56), W, P, story, true)) { charted = true; return foot }
    ln.draw(c, y + (story ? 30 : 20))
    return y + (story ? 30 : 20) + ln.height
  })
  if (charted) ln.draw(c, ln.last(foot))
}

/** A weight snapshot: the change as the hero, then the path it took, drawn as change from the start so no weight is printed. */
async function snapshotCard(c: X, m: MomentData, f: CardFormat) {
  const [W, H] = SIZE[f], story = f === 'story', P = 88, sn = m.snap!
  ground(c, W, H); motifFor(c, W, H, 'snapshot', f); await header(c, W, story ? 96 : 80, P, m)
  const foot = H - (story ? 110 : 64)
  const ln = momentLines([rangeText(m.start, m.end) + ', ' + m.end.slice(0, 4), ...(sn.declared ? ['From my plan’s starting weight'] : [])], story, W, P)
  let charted = false
  await centred(c, W, H, story ? 330 : 258, foot, (c, y) => {
    label(c, 'Weight snapshot', P, y, story ? 32 : 28, C.gold)
    y += story ? 40 : 28
    const hero = m.hero!, big = story ? 360 : 250
    font(c, 700, big, NUM); c.fillStyle = C.gold2; c.textBaseline = 'alphabetic'
    const vw = c.measureText(hero.value).width
    c.fillText(hero.value, P - big * 0.03, y + big * 0.74)
    font(c, 600, Math.round(big * 0.3), NUM); c.fillStyle = C.ink; c.fillText(hero.unit, P + vw + big * 0.05, y + big * 0.74)
    y += big * 0.74 + (story ? 70 : 52)
    font(c, 500, story ? 48 : 40); c.fillStyle = C.soft; c.fillText(clip(c, hero.tail, W - 2 * P), P, y)
    y += story ? 80 : 60
    const vs = story ? 104 : 84, lpx = story ? 26 : 22
    // The work behind the number. Nothing here gives away the weight itself.
    const facts: Stat[] = [
      ...(sn.perWeek != null ? [{ label: 'Per week', value: signed(sn.perWeek), unit: m.unit }] : []),
      ...(sn.workouts ? [{ label: sn.workouts === 1 ? 'Workout' : 'Workouts', value: String(sn.workouts) }] : []),
      ...(sn.cardioMin >= 60 ? [{ label: 'Cardio', value: num(round(sn.cardioMin / 60, 1)), unit: 'hr' }] : sn.cardioMin ? [{ label: 'Cardio', value: String(sn.cardioMin), unit: 'min' }] : []),
      { label: 'Weigh-ins', value: String(sn.count) },
    ].slice(0, 3)
    y += vs * 0.72
    statRow(c, facts, P, y, W - 2 * P, vs, lpx)
    y += lpx * 1.9 + (story ? 84 : 60)
    const top = y, bottom = foot - ln.height - (story ? 70 : 56)
    if (sn.pts.length > 1 && bottom - top >= (story ? 300 : 180)) {
      snapChart(c, sn, m.start, m.end, P, top, W - 2 * P, bottom - top - (story ? 48 : 40), story)
      charted = true
      return foot
    }
    ln.draw(c, y + (story ? 30 : 20))
    return y + (story ? 30 : 20) + ln.height
  })
  if (charted) ln.draw(c, ln.last(foot))
}

function snapChart(c: X, s: NonNullable<MomentData['snap']>, start: string, end: string, x: number, y: number, w: number, h: number, story: boolean) {
  const vs = s.pts.map(p => p.v)
  let lo = Math.min(0, ...vs), hi = Math.max(0, ...vs)
  const pad = Math.max((hi - lo) * 0.14, 0.3); lo -= pad; hi += pad
  const span = Math.max(1, s.days)
  const X0 = (d: number) => x + d / span * w, Y0 = (v: number) => y + (hi - v) / (hi - lo) * h
  const pts = s.pts.map(p => [X0(p.x), Y0(p.v)] as [number, number])
  const line = smoothPath(pts), base = y + h, first = pts[0], last = pts[pts.length - 1]
  const g = c.createLinearGradient(0, y, 0, base)
  g.addColorStop(0, 'rgba(238,182,60,0.36)'); g.addColorStop(1, 'rgba(238,182,60,0)')
  c.fillStyle = g; c.fill(new Path2D(line + 'L' + last[0].toFixed(1) + ' ' + base + 'L' + first[0].toFixed(1) + ' ' + base + 'Z'))
  // where it started
  const z = Y0(0), lp = story ? 28 : 24, down = (vs.at(-1) ?? 0) <= 0
  c.strokeStyle = 'rgba(243,240,232,0.35)'; c.lineWidth = 2; c.setLineDash([10, 12])
  c.beginPath(); c.moveTo(x, z); c.lineTo(x + w, z); c.stroke(); c.setLineDash([])
  font(c, 600, lp); c.fillStyle = C.soft; c.textAlign = 'right'; c.textBaseline = 'alphabetic'
  c.fillText('Start', x + w, down ? z - 16 : z + lp + 10); c.textAlign = 'left'
  // the path
  c.strokeStyle = C.gold2; c.lineWidth = story ? 7 : 6; c.lineJoin = 'round'; c.lineCap = 'round'
  c.stroke(new Path2D(line))
  const r = story ? 7 : 6
  for (const p of pts.slice(1, -1)) { c.beginPath(); c.arc(p[0], p[1], r, 0, Math.PI * 2); c.fillStyle = C.gold2; c.fill() }
  c.beginPath(); c.arc(first[0], first[1], story ? 13 : 11, 0, Math.PI * 2); c.fillStyle = C.bg; c.fill(); c.lineWidth = 5; c.strokeStyle = C.gold2; c.stroke()
  c.beginPath(); c.arc(last[0], last[1], story ? 18 : 15, 0, Math.PI * 2); c.fillStyle = C.gold; c.fill(); c.lineWidth = 6; c.strokeStyle = C.bg; c.stroke()
  // the two dates
  font(c, 500, lp - 2); c.fillStyle = C.mute; c.textBaseline = 'alphabetic'
  c.fillText(shortDate(start), x, base + lp + 18)
  c.textAlign = 'right'; c.fillText(shortDate(end), x + w, base + lp + 18); c.textAlign = 'left'
}

/** Their own photo behind the numbers. Dark at the top and bottom so the text always reads. */
async function photo(c: X, d: CardData, f: CardFormat, img: CanvasImageSource & { width: number; height: number }) {
  const [W, H] = SIZE[f], story = f === 'story', P = 80
  c.fillStyle = C.bg; c.fillRect(0, 0, W, H)
  const k = Math.max(W / img.width, H / img.height), iw = img.width * k, ih = img.height * k
  c.drawImage(img, (W - iw) / 2, (H - ih) / 2, iw, ih)
  const top = c.createLinearGradient(0, 0, 0, H * 0.22); top.addColorStop(0, 'rgba(0,0,0,0.6)'); top.addColorStop(1, 'rgba(0,0,0,0)')
  c.fillStyle = top; c.fillRect(0, 0, W, H * 0.22)
  const b0 = H * (story ? 0.48 : 0.36), bot = c.createLinearGradient(0, b0, 0, H); bot.addColorStop(0, 'rgba(0,0,0,0)'); bot.addColorStop(0.45, 'rgba(0,0,0,0.62)'); bot.addColorStop(1, 'rgba(0,0,0,0.9)')
  c.fillStyle = bot; c.fillRect(0, b0, W, H - b0)
  await header(c, W, story ? 96 : 70, P, d, story ? 92 : 80, true)
  const statsY = H - (story ? 190 : 126)
  statRow(c, stats(d), P, statsY, W - 2 * P, story ? 100 : 84, story ? 26 : 22)
  const t = wrapTitle(c, d.title.toUpperCase(), W - 2 * P, story ? 140 : 116, 72)
  const lastBase = statsY - (story ? 150 : 124)
  font(c, 700, t.size, NUM); c.fillStyle = C.ink; c.textBaseline = 'alphabetic'
  t.lines.forEach((l, i) => c.fillText(l, P, lastBase - (t.lines.length - 1 - i) * t.size * 0.92))
  const kickY = lastBase - (t.lines.length - 1) * t.size * 0.92 - t.size * 0.78 - (story ? 36 : 30)
  font(c, 600, story ? 32 : 28); c.fillStyle = C.gold
  const n = d.records.length
  if (n) {
    trophy(c, P - 2, kickY - (story ? 34 : 29), story ? 42 : 36)
    spaced(c, (n + (n === 1 ? ' new record' : ' new records')).toUpperCase(), P + (story ? 54 : 46), kickY, 3)
  } else spaced(c, clipSpaced(c, kicker(d).toUpperCase(), W - 2 * P, 3), P, kickY, 3)
}

const STICKER: [number, number] = [1080, 560]
/** The sticker is its outline: everything outside the gold border is clear, so it pastes onto a photo as that shape. */
async function sticker(c: X, d: CardData) {
  const [W, H] = STICKER, P = 64, line = 5, R = 72
  rr(c, line / 2, line / 2, W - line, H - line, R)
  c.save(); c.clip()
  c.fillStyle = 'rgba(11,11,10,0.96)'; c.fillRect(0, 0, W, H)
  const g = c.createRadialGradient(W, 0, 0, W, 0, W * 0.8)
  g.addColorStop(0, 'rgba(238,182,60,0.12)'); g.addColorStop(1, 'rgba(238,182,60,0)')
  c.fillStyle = g; c.fillRect(0, 0, W, H)
  motif(c, W - 64 - HORN_TIP[0] * 0.56, 34 - HORN_TIP[1] * 0.56, 560, 0.9)
  c.restore()
  rr(c, line / 2, line / 2, W - line, H - line, R); c.strokeStyle = C.gold; c.lineWidth = line; c.stroke()
  await header(c, W, 44, P, d, 96)
  const t = d.title.toUpperCase()
  fit(c, t, W - 2 * P, 118, 64, 700, NUM)
  c.fillStyle = C.ink; c.textBaseline = 'alphabetic'
  c.fillText(clip(c, t, W - 2 * P), P, 272)
  statRow(c, stats(d), P, H - 112, W - 2 * P, 96, 24)
}

export function canvasFor(kind: CardKind, f: CardFormat) {
  const [w, h] = kind === 'sticker' ? STICKER : SIZE[f]
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h
  return cv
}

/** Draws one card and returns it as an image file's contents. A photo card is a JPEG; the rest are PNG (the sticker keeps its clear background). */
export async function drawCard(kind: CardKind, f: CardFormat, data: CardData | MomentData, img?: CanvasImageSource & { width: number; height: number }): Promise<Blob> {
  await fontsReady()
  const cv = canvasFor(kind, f), c = cv.getContext('2d')!
  const d = data as CardData
  if (kind === 'setpoint') await setpointCard(c, data as MomentData, f)
  else if (kind === 'checkpoint') await checkpointCard(c, data as MomentData, f)
  else if (kind === 'snapshot') await snapshotCard(c, data as MomentData, f)
  else if (kind === 'summary') await summary(c, d, f)
  else if (kind === 'records') await records(c, d, f)
  else if (kind === 'plan') await plan(c, d, f)
  else if (kind === 'photo') await photo(c, d, f, img!)
  else await sticker(c, d)
  const type = kind === 'photo' ? 'image/jpeg' : 'image/png'
  const blob = await new Promise<Blob | null>(r => cv.toBlob(r, type, 0.92))
  cv.width = cv.height = 0
  if (!blob) throw new Error('Couldn’t make the image.')
  return blob
}

export function fileName(d: { title: string; day: string }, kind: CardKind, f: CardFormat) {
  const slug = d.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workout'
  return 'setpoint-' + slug + '-' + d.day + '-' + kind + (kind === 'sticker' ? '' : '-' + f) + (kind === 'photo' ? '.jpg' : '.png')
}
