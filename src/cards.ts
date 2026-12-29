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
import { addDays, dayDiff, fullDate, round, shortDate } from './util'
import { rangeText, signed, spanText, type Snapshot } from './snapshot'

export type CardKind = 'summary' | 'records' | 'plan' | 'photo' | 'sticker' | 'setpoint' | 'checkpoint' | 'snapshot' | 'streak'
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
  kind: 'setpoint' | 'checkpoint' | 'snapshot' | 'streak'
  title: string; day: string; unit: Unit
  headline: string; start: string; end: string; weeks: number
  pace?: string; part?: string; first?: string
  chart?: CardChart
  /** The checkpoint's headline number: how far the plan moved you. */
  hero?: { value: string; unit: string; tail: string; lift?: string }
  reached?: boolean; workouts?: number; records?: number
  /** A weight snapshot's path, as change from its start by day. Never the weight itself. */
  snap?: { pts: { x: number; v: number }[]; days: number; perWeek?: number; count: number; declared: boolean; workouts: number; cardioMin: number }
  /** A streak (days in a row) or a landmark day of the plan. */
  mile?: { what: 'streak' | 'day'; n: number; of?: number; best?: boolean }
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
    hero = { value: (g < 0 ? '−' : '+') + num(Math.abs(round(g, 0))), unit: m.unit, tail: 'on ' + m.name.toLowerCase() + ' in ' + Math.max(1, Math.round(dayDiff(end, m.start) / 7)) + ' weeks', lift: m.name }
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

export const KIND_NAME: Record<CardKind, string> = { summary: 'Summary', records: 'Records', plan: 'Plan', photo: 'Your photo', sticker: 'Sticker', setpoint: 'Setpoint', checkpoint: 'Checkpoint', snapshot: 'Snapshot', streak: 'Streak' }

export function momentAlt(m: MomentData) {
  if (m.kind === 'streak') return m.mile!.what === 'streak' ? m.mile!.n + ' days in a row on Setpoint' + (m.mile!.best ? ', a best streak' : '') : 'Day ' + m.mile!.n + ' of ' + m.mile!.of + ': ' + m.headline
  if (m.kind === 'snapshot') return 'Weight snapshot: ' + m.hero!.value + ' ' + m.unit + ' ' + m.hero!.tail + ', ' + rangeText(m.start, m.end)
  return m.kind === 'setpoint' ? 'New setpoint: ' + m.headline + ', ' + m.weeks + ' weeks to ' + fullDate(m.end)
    : 'Checkpoint: ' + m.headline + (m.hero ? ', ' + m.hero.value + ' ' + m.hero.unit + ' ' + m.hero.tail : '') + (m.reached ? ', goal reached' : '')
}

export function cardAlt(kind: CardKind, d: CardData) {
  const s = two(d).map(x => x.value + (x.unit ? ' ' + x.unit : '') + ' ' + x.label.toLowerCase()).join(', ')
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

/** The mark: the bull on its own, then the wordmark. */
async function mark(c: X, x: number, y: number, s: number, shadow = false) {
  const img = await logo()
  if (shadow) { c.save(); c.shadowColor = 'rgba(0,0,0,0.55)'; c.shadowBlur = 18 }
  c.drawImage(img, x - s * 0.06, y, s, s)
  c.textBaseline = 'middle'; font(c, 600, Math.round(s * 0.46), NUM); c.fillStyle = C.gold
  spaced(c, 'SETPOINT', x + s * 0.98, y + s * 0.56, 6)
  if (shadow) c.restore()
}

interface Stat { label: string; value: string; unit?: string; gold?: boolean }
/** Big numbers say "15.4K", not "15,390". */
const short = (n: number) => n >= 10000 ? round(n / 1000, n >= 100000 ? 0 : 1).toLocaleString('en-US') + 'K' : num(n)
const dur = (m: number) => m < 60 ? m + ' MIN' : Math.floor(m / 60) + ' HR' + (m % 60 ? ' ' + (m % 60) + ' MIN' : '')
/** The two numbers a workout is shared with: how much, and how long. */
function two(d: CardData): Stat[] {
  const a: Stat = d.volume > 0 ? { label: 'Volume', value: short(d.volume), unit: d.unit } : { label: 'Reps', value: num(d.reps) }
  const b: Stat = !d.minutes ? { label: 'Sets', value: String(d.sets) }
    : d.minutes < 60 ? { label: 'Time', value: String(d.minutes), unit: 'min' }
    : { label: 'Time', value: Math.floor(d.minutes / 60) + ':' + String(d.minutes % 60).padStart(2, '0'), unit: 'hr' }
  return [a, b]
}

/** A stat value with its unit trailing in a smaller, quieter size. */
function statValue(c: X, s: Stat, x: number, y: number, size: number) {
  font(c, 700, size, NUM); const vw = c.measureText(s.value).width
  c.textBaseline = 'alphabetic'; c.textAlign = 'left'
  c.fillStyle = s.gold ? C.gold : C.ink; c.fillText(s.value, x, y)
  if (s.unit) { font(c, 600, Math.round(size * 0.42), NUM); c.fillStyle = C.mute; c.fillText(' ' + s.unit, x + vw, y) }
}
/** Values over labels in columns, for the photo and the sticker. */
function statRow(c: X, list: Stat[], x: number, y: number, w: number, px: number, lpx: number) {
  const widthAt = (s: Stat, size: number) => {
    font(c, 700, size, NUM); const vw = c.measureText(s.value).width
    font(c, 600, Math.round(size * 0.42), NUM); const uw = s.unit ? c.measureText(' ' + s.unit).width : 0
    font(c, 600, lpx); const lw = spacedW(c, s.label.toUpperCase(), lpx * 0.12)
    return Math.max(vw + uw, lw)
  }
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
  font(c, 700, floor, NUM)
  let k = 1
  while (k < words.length && c.measureText(words.slice(0, k + 1).join(' ')).width <= maxW) k++
  return words.length > 1 ? { size: floor, lines: [clip(c, words.slice(0, k).join(' '), maxW), clip(c, words.slice(k).join(' '), maxW)] } : { size: one, lines: [clip(c, text, maxW)] }
}

/** Artwork painted ahead of time for each card: the mascot lit up, left side dark for the words. Null when it can't load (offline). */
const artCache: Record<string, Promise<HTMLImageElement | null>> = {}
const art = (src: string) => artCache[src] ??= new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src })

/** Letter-spaced text broken into lines that fit, at most `max` of them, the last cut short if it must be. */
function spacedLines(c: X, text: string, maxW: number, gap: number, max = 2) {
  const out: string[] = []
  let cur = ''
  for (const w of text.split(' ')) {
    const t = cur ? cur + ' ' + w : w
    if (!cur || spacedW(c, t, gap) <= maxW) cur = t
    else { out.push(cur); cur = w }
  }
  if (cur) out.push(cur)
  if (out.length > max) out.splice(max - 1, out.length, out.slice(max - 1).join(' '))
  return out.map(l => clipSpaced(c, l, maxW, gap))
}
/** The size at which letter-spaced text fits on one line, or the floor. */
function spacedFit(c: X, text: string, maxW: number, px: number, min: number, weight: number, gapK: number) {
  for (let s = px; ; s -= 2) { font(c, weight, s, NUM); if (spacedW(c, text, s * gapK) <= maxW || s <= min) return s }
}

/**
 * Every share card says one thing: one big number, what it is, and over how long. The words sit on black at
 * the left; the card's own bull art fills the right and fades into it.
 */
interface Hype { kicker?: string; trophy?: boolean; big: string; line: string; sub?: string }
async function hype(c: X, f: CardFormat, kind: CardKind, artName: string, h: Hype) {
  h = { ...h, kicker: h.kicker?.toUpperCase(), line: h.line.toUpperCase(), sub: h.sub?.toUpperCase() }
  const [W, H] = SIZE[f], story = f === 'story', P = story ? 96 : 88
  const pic = await art('/cards/' + artName + '-' + f + '.webp')
  if (pic) c.drawImage(pic, 0, 0, W, H)
  else { ground(c, W, H); motifFor(c, W, H, kind, f) }
  const fade = c.createLinearGradient(0, 0, W, 0)
  fade.addColorStop(0, 'rgba(13,13,12,1)'); fade.addColorStop(0.34, 'rgba(13,13,12,0.95)')
  fade.addColorStop(0.52, 'rgba(13,13,12,0.5)'); fade.addColorStop(0.7, 'rgba(13,13,12,0)')
  c.fillStyle = fade; c.fillRect(0, 0, W, H)
  await mark(c, P, story ? 120 : 92, story ? 104 : 92)

  // Size everything first, so the block can be centred as a whole.
  const col = W * 0.44 - P * 0.2
  const kpx = story ? 46 : 40, kgap = kpx * 0.18
  font(c, 700, kpx, NUM)
  const tw = h.trophy ? kpx * 1.5 : 0
  const kick = h.kicker ? clipSpaced(c, h.kicker, col - tw, kgap) : ''
  const big = fit(c, h.big, W * 0.4, story ? 520 : 440, 150, 700, NUM)
  const lpx = spacedFit(c, h.line, col, story ? 92 : 80, story ? 64 : 56, 700, 0.09)
  font(c, 700, lpx, NUM); const lines = spacedLines(c, h.line, col, lpx * 0.09, 3)
  const spx = story ? 58 : 50
  font(c, 600, spx, NUM); const subs = h.sub ? spacedLines(c, h.sub, col, 6) : []
  const kH = kick ? kpx * 0.72 + (story ? 56 : 46) : 0
  const bigH = big * 0.74
  const lineH = 18 + lpx * 0.72 + (lines.length - 1) * lpx
  const barGap = story ? 46 : 40
  const subH = subs.length ? 50 + spx * 0.72 + (subs.length - 1) * spx * 1.08 : 0
  const block = kH + bigH + lineH + barGap + 6 + subH
  let y = Math.round((H - block) / 2 + (story ? 30 : 40))

  c.textBaseline = 'alphabetic'
  if (kick) {
    const base = y + kpx * 0.72
    if (h.trophy) trophy(c, P - 2, base - kpx * 1.04, kpx * 1.2, C.gold2)
    font(c, 700, kpx, NUM); c.fillStyle = C.gold; spaced(c, kick, P + tw, base, kgap)
    y += kH
  }
  // the number: hot gold, with a dark halo first so it never melts into the gold bull behind it
  c.save(); font(c, 700, big, NUM)
  c.shadowColor = 'rgba(0,0,0,0.85)'; c.shadowBlur = 60; c.fillStyle = 'rgba(13,13,12,0.9)'
  c.fillText(h.big, P - big * 0.03, y + bigH)
  const g = c.createLinearGradient(0, y, 0, y + bigH)
  g.addColorStop(0, '#ffe7a3'); g.addColorStop(1, C.gold)
  c.shadowColor = 'rgba(250,201,80,0.45)'; c.shadowBlur = 40
  c.fillStyle = g; c.fillText(h.big, P - big * 0.03, y + bigH)
  c.restore()
  y += bigH + 18 + lpx * 0.72
  c.textBaseline = 'alphabetic'
  font(c, 700, lpx, NUM); c.fillStyle = C.ink
  lines.forEach((l, i) => spaced(c, l, P, y + i * lpx, lpx * 0.09))
  y += (lines.length - 1) * lpx + barGap
  c.fillStyle = C.gold; c.fillRect(P, y, story ? 120 : 104, 6)
  if (!subs.length) return
  y += 6 + 50 + spx * 0.72
  font(c, 600, spx, NUM); c.fillStyle = C.soft
  subs.forEach((l, i) => spaced(c, l, P, y + i * spx * 1.08, 6))
}

/** A workout: how much it moved, and how long it took. */
async function summary(c: X, d: CardData, f: CardFormat) {
  const vol = d.volume > 0
  await hype(c, f, 'summary', 'workout', {
    kicker: d.title.toUpperCase(),
    big: vol ? short(d.volume) : num(d.reps),
    line: vol ? d.unit.toUpperCase() + ' MOVED' : 'REPS',
    sub: d.minutes ? 'IN ' + dur(d.minutes) : d.sets + ' SETS',
  })
}

function recordGain(r: LiftRecord) {
  const g = r.kind === 'max' ? r.e1rm - r.prev : r.load - r.prev
  return r.prev > 0 && g > 0 ? '+' + num(round(g, 1)) + ' ' + r.unit : ''
}
/** The biggest record of the day, as the set that did it. */
async function records(c: X, d: CardData, f: CardFormat) {
  const n = d.records.length
  const r = d.records.reduce((a, b) => b.e1rm > a.e1rm ? b : a)
  const gain = recordGain(r)
  const sub = !gain ? 'Personal record' : r.kind === 'max' ? gain + ' est. max' : r.kind === 'heaviest' ? gain + ' PR' : gain + ' at ' + r.reps + ' reps'
  await hype(c, f, 'records', 'records', {
    kicker: n === 1 ? 'NEW RECORD' : n + ' NEW RECORDS', trophy: true,
    big: r.load > 0 ? num(r.load) + (r.reps > 1 ? '×' + r.reps : '') : String(r.reps),
    line: (r.load > 0 ? r.unit + ' ' : 'reps ') + r.name.toUpperCase(),
    sub,
  })
}

/** Partway through a plan: which week, and how it's going. */
async function plan(c: X, d: CardData, f: CardFormat) {
  const p = d.plan!
  const left = p.weeks - p.week
  const sub = p.change || p.status || (p.maintain ? '' : left ? left + (left === 1 ? ' week' : ' weeks') + ' to go' : 'Final week')
  await hype(c, f, 'plan', 'plan', {
    kicker: (p.maintain ? 'Maintenance' : p.headline).toUpperCase(),
    big: String(p.week),
    line: p.maintain ? (p.week === 1 ? 'WEEK MAINTAINING' : 'WEEKS MAINTAINING') : 'OF ' + p.weeks + ' WEEKS',
    sub,
  })
}

/** The start of a plan: day one, and where it's headed. */
async function setpointCard(c: X, m: MomentData, f: CardFormat) {
  await hype(c, f, 'setpoint', 'setpoint', { kicker: 'NEW SETPOINT', big: 'DAY 1', line: m.headline.toUpperCase(), sub: m.weeks + '-week plan' })
}

/** The finish of a plan: how far it moved you. */
async function checkpointCard(c: X, m: MomentData, f: CardFormat) {
  const h = m.hero!, kicker = m.reached ? 'GOAL REACHED' : 'CHECKPOINT', sub = 'In ' + m.weeks + (m.weeks === 1 ? ' week' : ' weeks')
  if (h.lift) await hype(c, f, 'checkpoint', 'checkpoint', { kicker, big: h.value, line: h.unit + ' ON ' + h.lift.toUpperCase(), sub })
  else if (h.unit !== 'weeks') await hype(c, f, 'checkpoint', 'checkpoint', { kicker, big: h.value.replace(/^[−+-]/, ''), line: h.unit + (h.value.startsWith('+') ? ' GAINED' : ' LOST'), sub })
  else await hype(c, f, 'checkpoint', 'checkpoint', { kicker, big: String(m.weeks), line: 'WEEKS OF TRAINING', sub: m.workouts ? m.workouts + ' workouts' : undefined })
}

/** A weight snapshot, said in two facts: how much, and in how many days. Only the change is printed, never the weight. */
async function snapshotCard(c: X, m: MomentData, f: CardFormat) {
  const n = Math.abs(Number(m.hero!.value.replace('−', '-').replace(/,/g, '')))
  const days = m.snap!.days
  await hype(c, f, 'snapshot', 'weight', {
    big: n.toLocaleString('en-US', { maximumFractionDigits: 1 }),
    line: m.unit + (m.hero!.value.startsWith('+') ? ' GAINED' : ' LOST'),
    sub: 'In ' + days + (days === 1 ? ' day' : ' days'),
  })
}

/** A streak, or a landmark day of the plan, for sharing. Just the count: nothing from the log itself. */
export function streakData(mile: NonNullable<MomentData['mile']>, plan: Plan | null | undefined, day: string, u: Unit): MomentData {
  const headline = plan?.studio?.headline || plan?.name || 'Setpoint'
  return {
    kind: 'streak', title: mile.what === 'streak' ? mile.n + '-day streak' : 'Day ' + mile.n, day, unit: u, headline,
    start: plan?.start ?? day, end: plan?.end ?? day, weeks: plan ? Math.max(1, Math.round(dayDiff(plan.end, plan.start) / 7)) : 0, mile,
  }
}

/** Days in a row, or day N of the plan, over a ring of fire. */
async function streakCard(c: X, m: MomentData, f: CardFormat) {
  const k = m.mile!
  if (k.what === 'streak') await hype(c, f, 'streak', 'streak', { kicker: 'Streak', big: String(k.n), line: k.n === 1 ? 'day in a row' : 'days in a row', sub: k.best ? 'Best streak yet' : undefined })
  else await hype(c, f, 'streak', 'streak', { kicker: m.headline, big: 'DAY ' + k.n, line: k.n === k.of ? 'Plan complete' : 'of ' + k.of, sub: k.of && k.n < k.of ? (k.of - k.n) + (k.of - k.n === 1 ? ' day to go' : ' days to go') : undefined })
}

/** Their own photo behind the numbers. Dark at the top and bottom so the text always reads. */
async function photo(c: X, d: CardData, f: CardFormat, img: CanvasImageSource & { width: number; height: number }) {
  const [W, H] = SIZE[f], story = f === 'story', P = 80
  c.fillStyle = C.bg; c.fillRect(0, 0, W, H)
  const k = Math.max(W / img.width, H / img.height), iw = img.width * k, ih = img.height * k
  c.drawImage(img, (W - iw) / 2, (H - ih) / 2, iw, ih)
  const top = c.createLinearGradient(0, 0, 0, H * 0.22); top.addColorStop(0, 'rgba(0,0,0,0.6)'); top.addColorStop(1, 'rgba(0,0,0,0)')
  c.fillStyle = top; c.fillRect(0, 0, W, H * 0.22)
  const b0 = H * (story ? 0.52 : 0.42), bot = c.createLinearGradient(0, b0, 0, H); bot.addColorStop(0, 'rgba(0,0,0,0)'); bot.addColorStop(0.45, 'rgba(0,0,0,0.62)'); bot.addColorStop(1, 'rgba(0,0,0,0.9)')
  c.fillStyle = bot; c.fillRect(0, b0, W, H - b0)
  await mark(c, P, story ? 96 : 70, story ? 92 : 80, true)
  const statsY = H - (story ? 190 : 126)
  statRow(c, two(d), P, statsY, W * 0.7, story ? 110 : 92, story ? 26 : 22)
  const t = wrapTitle(c, d.title.toUpperCase(), W - 2 * P, story ? 140 : 116, 72)
  const lastBase = statsY - (story ? 150 : 124)
  font(c, 700, t.size, NUM); c.fillStyle = C.ink; c.textBaseline = 'alphabetic'
  t.lines.forEach((l, i) => c.fillText(l, P, lastBase - (t.lines.length - 1 - i) * t.size * 0.92))
  const n = d.records.length
  if (!n) return
  const kickY = lastBase - (t.lines.length - 1) * t.size * 0.92 - t.size * 0.78 - (story ? 36 : 30)
  font(c, 600, story ? 32 : 28); c.fillStyle = C.gold
  trophy(c, P - 2, kickY - (story ? 34 : 29), story ? 42 : 36)
  spaced(c, (n + (n === 1 ? ' new record' : ' new records')).toUpperCase(), P + (story ? 54 : 46), kickY, 3)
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
  await mark(c, P, 44, 96)
  const t = d.title.toUpperCase()
  fit(c, t, W - 2 * P, 118, 64, 700, NUM)
  c.fillStyle = C.ink; c.textBaseline = 'alphabetic'
  c.fillText(clip(c, t, W - 2 * P), P, 272)
  statRow(c, two(d), P, H - 112, W * 0.62, 104, 24)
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
  else if (kind === 'streak') await streakCard(c, data as MomentData, f)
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
