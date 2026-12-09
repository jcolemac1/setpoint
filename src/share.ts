import type { Workout } from './types'
import { S, dayListeners, emit, history, today, unit } from './store'
import { goalStatus, totals, avgSeries } from './stats'
import { liftPace, scoreHistory, weightPace } from './insights'
import { convert } from './units'
import { addDays, round, safeLocal, saveLocal, uid } from './util'
import { counts, streakOf, winsFor } from './wins'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

export interface ShareDoc {
  kind: 'share'; uid: string; name: string; updated: number; unit: string; plan?: string
  goals: { label: string; current: string; target: string; pct?: number; pace?: string }[]
  scores: { m: string; s: number | null }[]
  sessions: { id: string; day: string; title: string; lines: string[]; notes?: string }[]
  weight?: { d: string; v: number }[]
  food?: { day: string; calories: number; protein: number }[]
  /** Daily wins as done-or-not only, never the numbers behind them. */
  wins?: { day: string; done: number; of: number; counts: boolean; items: { label: string; done: boolean }[]; streak: number; best: number; days: { d: string; c: boolean }[] }
}
export interface Comment { id: string; to: string; sid: string; day: string; text: string; at: number; by: string; from: string }

const setText = (w: Workout) => w.groups.map(g => g.name + ': ' + g.sets.filter(s => s.type !== 'warmup').map(s => (s.load ? round(s.load, 1) : 'BW') + '×' + s.reps + (s.rpe ? ' @' + s.rpe : '')).join(', '))

export function buildShare(): ShareDoc | null {
  const p = S.profile, plan = S.plan, me = S.rt?.uid
  if (!p || !me) return null
  const u = unit(), t = today(), opt = p.share ?? { on: false, weight: false, food: false }
  const goals = (plan?.goals ?? []).filter(g => opt.weight || g.metric !== 'weight').map(g => {
    const s = goalStatus(g, u)
    const pace = g.metric === 'lift' ? liftPace(g.lift || '', convert(g.target, plan!.unit, u), g.by, u) : g.metric === 'weight' ? weightPace(convert(g.target, plan!.unit, u), g.by, g.start, u) : undefined
    return { label: g.label, current: s.currentText, target: g.metric === 'mile' ? Math.floor(g.target / 60) + ':' + String(g.target % 60).padStart(2, '0') : g.metric === 'lift' || g.metric === 'weight' ? round(convert(g.target, plan!.unit, u), 1) + ' ' + u : String(g.target), pct: s.pct, pace: pace?.text }
  })
  const sessions = history().filter(h => h.day >= addDays(t, -42)).slice(0, 40).map(h => ({ id: h.w.id, day: h.day, title: h.w.title, lines: setText(h.w), notes: h.w.notes }))
  const doc: ShareDoc = { kind: 'share', uid: me, name: p.name, updated: Date.now(), unit: u, plan: plan?.name, goals, scores: scoreHistory(8), sessions }
  if (opt.weight) doc.weight = avgSeries(u).filter(x => x.d >= addDays(t, -84)).map(x => ({ d: x.d, v: x.v }))
  if (opt.wins) doc.wins = winsSummary(t)
  if (opt.food) doc.food = [...S.days.values()].filter(d => d.foodDone && d.day >= addDays(t, -14)).sort((a, b) => a.day < b.day ? -1 : 1).map(d => ({ day: d.day, calories: Math.round(totals(d).calories), protein: Math.round(totals(d).protein) }))
  return doc
}

function winsSummary(t: string): ShareDoc['wins'] {
  const opts = { water: S.profile?.water }
  const ws = winsFor(t, S.days.get(t), S.plan, opts), st = streakOf(S.days, S.plan, t, opts)
  const days = Array.from({ length: 13 }, (_, i) => addDays(t, i - 13)).map(d => ({ d, c: counts(winsFor(d, S.days.get(d), S.plan, opts)) }))
  return { day: t, done: ws.filter(w => w.done).length, of: ws.length, counts: st.todayCounts, items: ws.map(w => ({ label: w.label, done: w.done })), streak: st.current, best: st.best, days }
}

export async function publishShare(force = false) {
  const db = S.rt?.db, me = S.rt?.uid
  if (!db || !me || !S.profile?.share?.on) return
  const doc = buildShare()
  if (!doc) return
  const { updated, ...rest } = doc; void updated
  const hash = JSON.stringify(rest)
  if (!force && safeLocal<string>('sp.shareHash', '') === hash) return
  await db.doc('shares/' + me).set(doc)
  saveLocal('sp.shareHash', hash)
}

let timer: ReturnType<typeof setTimeout> | undefined
export function scheduleShare() {
  if (!S.profile?.share?.on) return
  clearTimeout(timer)
  timer = setTimeout(() => { publishShare().catch(() => { /* retried on the next change */ }) }, 15000)
}
dayListeners.push(scheduleShare)

export async function stopSharing() {
  const db = S.rt?.db, me = S.rt?.uid
  if (!db || !me) return
  try { await db.doc('shares/' + me).delete() } catch { /* already gone */ }
  saveLocal('sp.shareHash', '')
}

/** Where other people's documents come from: the web app lists only people you've connected with; in Claude, everyone on the artifact. */
export const peers: { list?: () => Promise<string[]> } = {}
async function peerDocs(name: 'shares' | 'comments'): Promise<{ docs: { id: string; data: () => Any }[] }> {
  const db = S.rt?.db
  if (!peers.list) return db.collection(name).get()
  const ids = [...new Set([...(await peers.list()), ...(S.rt?.uid ? [S.rt.uid] : [])])]
  const got = await Promise.all(ids.map(id => db.doc(name + '/' + id).get().catch(() => null)))
  return { docs: got.filter((d: Any) => d?.exists).map((d: Any) => ({ id: d.id, data: () => d.data() })) }
}

/** Shared summaries from other people this viewer can see. */
export async function loadShares(): Promise<ShareDoc[]> {
  const db = S.rt?.db
  if (!db) return []
  try {
    const snap = await peerDocs('shares')
    return snap.docs.map((d: Any) => d.data() as ShareDoc).filter((x: ShareDoc) => x?.kind === 'share' && x.uid !== S.rt?.uid && Array.isArray(x.sessions))
  } catch { return [] }
}

/** Every comment visible to this viewer, newest first. */
export async function allComments(): Promise<Comment[]> {
  const db = S.rt?.db
  if (!db) return []
  try {
    const snap = await peerDocs('comments')
    const out: Comment[] = []
    for (const d of snap.docs) {
      const v = d.data() as Any
      for (const it of (v?.items ?? []) as Any[]) if (it && typeof it.text === 'string') out.push({ id: String(it.id), to: String(it.to), sid: String(it.sid), day: String(it.day), text: it.text.slice(0, 1000), at: Number(it.at) || 0, by: String(v.name || 'Someone').slice(0, 60), from: d.id })
    }
    return out.sort((a, b) => b.at - a.at)
  } catch { return [] }
}

export async function refreshComments() {
  const me = S.rt?.uid
  if (!me) return
  S.comments = (await allComments()).filter(c => c.to === me)
  emit()
}

export async function postComment(to: string, sid: string, day: string, text: string) {
  const db = S.rt?.db, me = S.rt?.uid
  if (!db || !me) throw new Error('Sign in to comment.')
  const ref = db.doc('comments/' + me)
  const cur = await ref.get()
  const v = cur.exists ? cur.data() : { kind: 'comments', items: [] }
  const items = [...(v.items ?? []), { id: uid(), to, sid, day, text: text.trim().slice(0, 1000), at: Date.now() }].slice(-400)
  try { await ref.set({ kind: 'comments', name: S.rt?.me?.name || S.profile?.name || 'Coach', items }) } catch (e: Any) {
    throw new Error(e?.code === 'invalid_argument' || e?.code === 'permission_denied' ? 'You can read this summary but not comment. Ask the owner for Contributor access.' : 'Couldn’t post the comment.')
  }
}

export const unseen = () => { const seen = safeLocal<number>('sp.commentsSeen', 0); return S.comments.filter(c => c.at > seen).length }
export const markSeen = () => { saveLocal('sp.commentsSeen', Date.now()); emit() }
