import type { LiftGroup, SetType, Unit, Workout } from './types'
import { round, uid } from './util'

export function parseCSV(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else q = false }
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.some(x => x.trim()))
}

const MON: Record<string, string> = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' }
/** "3 Nov 2026, 16:34" (Hevy) or "2026-11-03 16:34:00" (Strong) → day + local timestamp */
export function parseWhen(s: string): { day: string; ms: number } | null {
  let m = s.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4}),?\s+(\d{1,2}):(\d{2})/)
  if (m) { const day = m[3] + '-' + MON[m[2].toLowerCase()] + '-' + m[1].padStart(2, '0'); return { day, ms: Date.parse(day + 'T' + m[4].padStart(2, '0') + ':' + m[5] + ':00Z') } }
  m = s.match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})/)
  if (m) { const day = m[1] + '-' + m[2] + '-' + m[3]; return { day, ms: Date.parse(day + 'T' + m[4].padStart(2, '0') + ':' + m[5] + ':00Z') } }
  return null
}

export interface Imported { sessions: (Workout & { day: string })[]; sets: number; fixed: string[]; skipped: number; source: string }

/** Hevy or Strong workout export → sessions. */
export function importWorkoutCSV(text: string, fallbackUnit: Unit): Imported {
  const rows = parseCSV(text)
  if (rows.length < 2) throw new Error('That file has no rows.')
  const head = rows[0].map(h => h.trim().toLowerCase())
  const ix = (...names: string[]) => names.map(n => head.indexOf(n)).find(i => i >= 0) ?? -1
  const hevy = head.includes('exercise_title')
  const c = hevy
    ? { title: ix('title'), start: ix('start_time'), end: ix('end_time'), ex: ix('exercise_title'), type: ix('set_type'), lbs: ix('weight_lbs'), kg: ix('weight_kg'), reps: ix('reps'), rpe: ix('rpe'), note: ix('exercise_notes'), dist: ix('distance_miles', 'distance_km'), dur: ix('duration_seconds') }
    : { title: ix('workout name'), start: ix('date'), end: -1, ex: ix('exercise name'), type: ix('set order'), lbs: -1, kg: -1, reps: ix('reps'), rpe: ix('rpe'), note: ix('notes'), dist: ix('distance'), dur: ix('seconds') }
  const weightCol = hevy ? -1 : ix('weight')
  if (c.ex < 0 || c.start < 0 || c.reps < 0) throw new Error('This doesn’t look like a Hevy or Strong export.')
  const unit: Unit = hevy ? (c.kg >= 0 && c.lbs < 0 ? 'kg' : 'lb') : fallbackUnit
  const byKey = new Map<string, Workout & { day: string }>()
  const fixed: string[] = []
  let sets = 0, skipped = 0
  for (const r of rows.slice(1)) {
    const when = parseWhen(r[c.start] || '')
    const name = (r[c.ex] || '').trim()
    if (!when || !name) { skipped++; continue }
    const key = (r[c.title] || '') + '|' + r[c.start]
    let w = byKey.get(key)
    if (!w) {
      const end = c.end >= 0 ? parseWhen(r[c.end] || '') : null
      w = { id: 'imp-' + uid(), day: when.day, title: (r[c.title] || 'Workout').trim(), unit, started: when.ms, ended: end?.ms, groups: [], source: 'hevy' }
      byKey.set(key, w)
    }
    let g: LiftGroup | undefined = w.groups.at(-1)
    if (!g || g.name !== name) { g = { name, rest: 120, sets: [], note: (r[c.note] || '').trim() || undefined }; w.groups.push(g) }
    let load = Number(r[hevy ? (c.lbs >= 0 ? c.lbs : c.kg) : weightCol] || 0) || 0
    let reps = Number(r[c.reps] || 0) || 0
    if (!reps && !load) { skipped++; continue }
    if (reps >= 60 && load > 0 && load <= 30) { fixed.push(w.day + ' ' + name + ': ' + load + ' × ' + reps + ' read as ' + reps + ' × ' + load); [load, reps] = [reps, load] }
    const t = (r[c.type] || '').toLowerCase()
    const type: SetType = hevy ? (t === 'warmup' ? 'warmup' : t === 'dropset' ? 'drop' : t === 'failure' ? 'failure' : 'working') : (t === 'w' ? 'warmup' : t === 'd' ? 'drop' : t === 'f' ? 'failure' : 'working')
    const rpe = Number(r[c.rpe] || '') || undefined
    g.sets.push({ type, load: round(load, 2), reps: Math.round(reps), rpe, done: true })
    sets++
  }
  const sessions = [...byKey.values()].filter(w => w.groups.some(g => g.sets.length)).sort((a, b) => a.day < b.day ? -1 : 1)
  return { sessions, sets, fixed, skipped, source: hevy ? 'Hevy' : 'Strong' }
}

/* Archive documents store sets compactly: [load, reps, type?, rpe?] with type w/d/f/s (working omitted). */
const CODE: Record<string, string> = { warmup: 'w', drop: 'd', failure: 'f', single: 's' }
const TYPE: Record<string, SetType> = { w: 'warmup', d: 'drop', f: 'failure', s: 'single' }
type Packed = { id: string; day: string; title: string; unit: Unit; started: number; ended?: number; groups: { name: string; note?: string; sets: (number | string)[][] }[] }
export function packSession(w: Workout & { day: string }): Packed {
  return { id: w.id, day: w.day, title: w.title, unit: w.unit, started: w.started, ...(w.ended ? { ended: w.ended } : {}),
    groups: w.groups.map(g => ({ name: g.name, ...(g.note ? { note: g.note } : {}), sets: g.sets.map(s => { const a: (number | string)[] = [s.load, s.reps]; if (s.type !== 'working' || s.rpe != null) a.push(CODE[s.type] || ''); if (s.rpe != null) a.push(s.rpe); return a }) })) }
}
export function unpackSession(p: Packed | (Workout & { day: string })): Workout & { day: string } {
  if (!p.groups.length || !Array.isArray((p.groups[0] as { sets: unknown[] }).sets[0])) return p as Workout & { day: string }
  const q = p as Packed
  return { id: q.id, day: q.day, title: q.title, unit: q.unit, started: q.started, ended: q.ended, source: 'hevy',
    groups: q.groups.map(g => ({ name: g.name, note: g.note, rest: 120, sets: g.sets.map(a => ({ load: Number(a[0]), reps: Number(a[1]), type: TYPE[String(a[2] || '')] || 'working', rpe: a[3] != null ? Number(a[3]) : undefined, done: true })) })) }
}
/** Pack sessions into archive documents under the 256 KiB limit. */
export function packArchive(sessions: (Workout & { day: string })[], startPart = 1) {
  const docs: { id: string; data: { kind: 'archive'; v: 2; part: number; sessions: Packed[] } }[] = []
  let cur: Packed[] = [], size = 0, part = startPart
  for (const s of sessions) {
    const pk = packSession(s), n = JSON.stringify(pk).length
    if (size + n > 180_000 && cur.length) { docs.push({ id: 'archive-' + part, data: { kind: 'archive', v: 2, part, sessions: cur } }); part++; cur = []; size = 0 }
    cur.push(pk); size += n
  }
  if (cur.length) docs.push({ id: 'archive-' + part, data: { kind: 'archive', v: 2, part, sessions: cur } })
  return docs
}
