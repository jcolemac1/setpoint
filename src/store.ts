import type { ArchiveDoc, DayDoc, NutriCheck, Plan, PresetsDoc, Profile, WeekDoc, Workout } from './types'
import { safeLocal, saveLocal, todayIn } from './util'
import { unpackSession } from './importers'
import { flexHook } from './plan'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

export interface Runtime { db: Any; user: Any; sample: Any; downloads: Any; uid: string | null; owner: boolean; me?: { name?: string } }

export interface State {
  status: 'connecting' | 'nohost' | 'signedout' | 'auth' | 'loading' | 'ready'
  rt: Runtime | null
  profile: Profile | null
  profileLoaded: boolean
  plan: Plan | null
  presets: PresetsDoc | null
  days: Map<string, DayDoc>
  weeks: Map<string, WeekDoc>
  nutri: Map<string, NutriCheck>
  readyFor: { pd: import('./types').PlanDay } | null
  comments: { id: string; to: string; sid: string; day: string; text: string; at: number; by: string; from: string }[]
  archive: (Workout & { day: string })[]
  active: Workout | null
  inbox: Any | null
  planUpdate: Any | null
  stale: boolean
  readOnly: boolean
  toast: { text: string; tone?: 'bad' | 'good'; undo?: () => void; action?: string } | null
  version: number
  showWorkout: boolean
  saved: { w: Workout; day: string; prs: string[] } | null
}

flexHook.isFlex = (d: string) => !!S.days.get(d)?.flex

export const S: State = {
  status: 'connecting', rt: null, profile: null, profileLoaded: false, plan: null, presets: null,
  days: new Map(), weeks: new Map(), nutri: new Map(), readyFor: null, comments: [], archive: [], active: safeLocal<Workout | null>('sp.active', null),
  inbox: null, planUpdate: null, stale: false, readOnly: false, toast: null, version: 0, showWorkout: false, saved: null,
}

const listeners = new Set<() => void>()
let queued = false
export function emit() {
  S.version++
  if (queued) return
  queued = true
  requestAnimationFrame(() => { queued = false; listeners.forEach(f => f()) })
}
export function listen(f: () => void) { listeners.add(f); return () => { listeners.delete(f) } }

let toastTimer: ReturnType<typeof setTimeout> | undefined
export function toast(text: string, tone?: 'bad' | 'good', undo?: () => void, action?: string) {
  S.toast = { text, tone, undo, action }
  emit()
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { S.toast = null; emit() }, undo ? 6000 : 3600)
}

export const tz = () => S.profile?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
export const today = () => todayIn(tz())
export const unit = () => S.profile?.unit || 'lb'
export const gym = () => { const g = S.profile?.gyms; return g?.list.find(x => x.id === g.selected) || g?.list[0] }

export function col() {
  const { db, uid } = S.rt!
  return db.collection('data/users/' + uid)
}

/* ---------- writes: one at a time per document, latest wins, retried when offline ---------- */
const inflight = new Map<string, Promise<void>>()
const pending = new Map<string, Any | null>()
const OUTBOX = 'sp.outbox'

async function sendNow(id: string, data: Any | null) {
  const ref = col().doc(id)
  const attempt = () => data === null ? ref.delete() : ref.set(data)
  try { await attempt() } catch (e: Any) {
    if (e?.code === 'unavailable' || !e?.code) {
      await new Promise(r => setTimeout(r, 600 + Math.random() * 900))
      try { await attempt(); return } catch { /* fall through */ }
      const box = safeLocal<Record<string, Any>>(OUTBOX, {}); box[id] = data; saveLocal(OUTBOX, box)
      S.stale = true; emit()
      return
    }
    if (e?.code === 'invalid_argument') { S.readOnly = true; toast('This copy is read-only for you. Ask the owner to make you a Contributor.', 'bad') }
    else if (e?.code === 'quota_exceeded') toast('Storage is full: ' + (e.message || 'delete old data in You → Data.'), 'bad')
    else toast('Couldn’t save: ' + (e?.message || 'unknown error'), 'bad')
    emit()
  }
}

export function write(id: string, data: Any | null) {
  if (!S.rt?.db || !S.rt.uid) return Promise.resolve()
  if (inflight.has(id)) { pending.set(id, data); return inflight.get(id)! }
  const run = (async () => {
    await sendNow(id, data)
    while (pending.has(id)) { const next = pending.get(id); pending.delete(id); await sendNow(id, next) }
  })().finally(() => inflight.delete(id))
  inflight.set(id, run)
  return run
}

export async function flushOutbox() {
  const box = safeLocal<Record<string, Any>>(OUTBOX, {})
  const ids = Object.keys(box)
  if (!ids.length) return
  saveLocal(OUTBOX, {})
  for (const id of ids) await write(id, box[id])
  if (!Object.keys(safeLocal(OUTBOX, {})).length) { S.stale = false; emit() }
}

/* ---------- convenience writers ---------- */
export const emptyDay = (day: string): DayDoc => ({ kind: 'day', day, meals: [], cardio: [], workouts: [] })
export function dayDoc(day: string) { return S.days.get(day) ?? emptyDay(day) }
export function updateDay(day: string, fn: (d: DayDoc) => DayDoc | void) {
  const cur: DayDoc = structuredClone(dayDoc(day))
  const next = (fn(cur) || cur) as DayDoc
  next.kind = 'day'; next.day = day
  S.days.set(day, next); emit()
  hooks.dayChanged?.()
  return write('d-' + day, next)
}
export function saveProfile(p: Profile) { S.profile = p; emit(); return write('profile', p) }
export function savePlan(p: Plan) { S.plan = p; emit(); return write('plan', p) }
export function savePresets(p: PresetsDoc) { S.presets = p; emit(); return write('presets', p) }
export function saveWeek(w: WeekDoc) { S.weeks.set(w.week, w); emit(); return write('w-' + w.week, w) }
export function saveNutri(n: NutriCheck) { S.nutri.set(n.day, n); emit(); return write('n-' + n.day, n) }

/** Runs after any day changes (set by the share module, so the store doesn't import it). */
export const hooks: { dayChanged?: () => void; newPlan?: () => void } = {}

let activeTimer: ReturnType<typeof setTimeout> | undefined
export function setActive(w: Workout | null, immediate = false) {
  S.active = w; saveLocal('sp.active', w); emit()
  clearTimeout(activeTimer)
  const send = () => write('active', w ? { kind: 'active', workout: w, at: Date.now() } : null)
  if (immediate || !w) send(); else activeTimer = setTimeout(send, 1200)
}

/* ---------- reads ---------- */
let unsubs: (() => void)[] = []
export function stopAll() { unsubs.forEach(u => { try { u() } catch { /* ignore */ } }); unsubs = [] }

export async function loadArchive() {
  try {
    const snap = await col().where('kind', '==', 'archive').get()
    const out: (Workout & { day: string })[] = []
    for (const d of snap.docs) { const a = d.data() as ArchiveDoc; for (const x of (a.sessions || [])) out.push(unpackSession(x as never)) }
    out.sort((a, b) => a.day < b.day ? 1 : -1)
    S.archive = out; emit()
  } catch { /* archive is optional */ }
}

export function subscribe() {
  stopAll()
  const c = col()
  let first = 0
  const need = 5
  const loaded = () => { if (++first === need) { S.status = 'ready'; clearTimeout(slow); emit() } }
  const slow = setTimeout(() => { S.stale = true; if (S.status === 'loading' && S.profileLoaded) S.status = 'ready'; emit() }, 10000)
  const err = (e: Any) => { if (e?.code !== 'revoked') S.stale = true; emit() }
  const onDoc = (id: string, set: (v: Any) => void) => {
    let seen = false
    unsubs.push(c.doc(id).onSnapshot((s: Any) => {
      set(s.exists ? structuredClone(s.data()) : null)
      if (!seen && !s.metadata?.fromCache) { seen = true; loaded() }
      else if (!seen && s.exists) { seen = true; loaded() }
      emit()
    }, (e: Any) => { if (!seen) { seen = true; loaded() } err(e) }))
  }
  onDoc('profile', v => { S.profile = v; S.profileLoaded = true })
  onDoc('plan', v => { S.plan = v })
  onDoc('presets', v => { S.presets = v })
  onDoc('active', v => {
    const remote: Workout | null = v?.workout ?? null
    const local = S.active
    if (remote && local && remote.id === local.id) return
    if (!remote && local) {
      // Finished elsewhere, or never synced: keep a local draft unless it's already saved in a day.
      const saved = [...S.days.values()].some(d => d.workouts.some(w => w.id === local.id))
      if (saved) { S.active = null; saveLocal('sp.active', null) }
      return
    }
    if (remote) { S.active = remote; saveLocal('sp.active', remote) }
  })
  let daysSeen = false
  unsubs.push(c.where('kind', '==', 'day').orderBy('day', 'desc').limit(1000).onSnapshot((snap: Any) => {
    const m = new Map<string, DayDoc>()
    for (const d of snap.docs) { const v = d.data() as DayDoc; if (v?.day) m.set(v.day, structuredClone(v)) }
    S.days = m
    if (!daysSeen) { daysSeen = true; loaded() }
    emit()
  }, (e: Any) => { if (!daysSeen) { daysSeen = true; loaded() } err(e) }))
  unsubs.push(c.where('kind', '==', 'week').onSnapshot((snap: Any) => {
    const m = new Map<string, WeekDoc>()
    for (const d of snap.docs) { const v = d.data() as WeekDoc; if (v?.week) m.set(v.week, structuredClone(v)) }
    S.weeks = m; emit()
  }, err))
  unsubs.push(c.where('kind', '==', 'nutri').onSnapshot((snap: Any) => {
    const m = new Map<string, NutriCheck>()
    for (const d of snap.docs) { const v = d.data() as NutriCheck; if (v?.day) m.set(v.day, structuredClone(v)) }
    S.nutri = m; emit()
  }, err))
  loadArchive()
  if (S.rt?.owner) checkInbox()
}

export async function checkInbox() {
  try {
    const m = await S.rt!.db.doc('import/manifest').get()
    S.inbox = m.exists ? m.data() : null
  } catch { S.inbox = null }
  try {
    const u = await S.rt!.db.doc('import/plan-update').get()
    S.planUpdate = u.exists ? u.data() : null
  } catch { S.planUpdate = null }
  emit()
}

/** Apply a routine update that Claude left in the owner's inbox: days, cardio and rules change; goals, phases and dates stay. */
export async function applyPlanUpdate() {
  const u = S.planUpdate
  if (!u || !S.plan || !S.profile) return
  await savePlan({ ...S.plan, days: u.days ?? S.plan.days, cardio: u.cardio ?? S.plan.cardio, rules: u.rules ?? S.plan.rules, by: 'claude' })
  await saveProfile({ ...S.profile, planUpdate: u.version })
  try { await S.rt!.db.doc('import/plan-update').delete() } catch { /* owner can clear later */ }
  S.planUpdate = null
  emit()
}

/** Every logged workout, newest first, with its day. */
let histCache: { v: number; list: { day: string; w: Workout }[] } = { v: -1, list: [] }
export function history() {
  if (histCache.v === S.version) return histCache.list
  const list: { day: string; w: Workout }[] = []
  for (const d of S.days.values()) for (const w of d.workouts) list.push({ day: d.day, w })
  for (const a of S.archive) list.push({ day: a.day, w: a })
  list.sort((a, b) => a.day === b.day ? (b.w.started || 0) - (a.w.started || 0) : a.day < b.day ? 1 : -1)
  histCache = { v: S.version, list }
  return list
}

export function sortedDays() { return [...S.days.values()].sort((a, b) => a.day < b.day ? -1 : 1) }
