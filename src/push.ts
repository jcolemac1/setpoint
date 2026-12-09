import { S, col, dayListeners, today, tz } from './store'
import { needed, streakOf, winsFor } from './wins'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

/**
 * Reminders by web push (web app only). Each device that turns them on saves its push subscription in the
 * person's own `push` document, with the reminder times and a small status of today (which wins are left).
 * The server reads that every 15 minutes and sends what's due, skipping a reminder that isn't needed.
 */
export interface Reminder { on: boolean; time: string }
export interface Reminders { weigh: Reminder; evening: Reminder }
export const DEFAULT_REMINDERS: Reminders = { weigh: { on: true, time: '07:30' }, evening: { on: true, time: '20:30' } }
interface Sub { endpoint: string; keys: { p256dh: string; auth: string }; at: number; device: string }
export interface PushDoc { kind: 'push'; subs: Sub[]; reminders: Reminders; tz: string; status?: Status; updated: number }
interface Status { day: string; weighed: boolean; left: string[]; need: number; counts: boolean; streak: number }

/** Whether this browser can get reminders, and if not, why: iPhones need Setpoint added to the Home Screen first. */
export function support(): { ok: true } | { ok: false; why: 'home' | 'browser' } {
  const nav = navigator as Any
  const ios = /iphone|ipad|ipod/i.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)
  const standalone = matchMedia('(display-mode: standalone)').matches || nav.standalone === true
  if (ios && !standalone) return { ok: false, why: 'home' }
  if (!('serviceWorker' in nav) || !('PushManager' in window) || !('Notification' in window)) return { ok: false, why: 'browser' }
  return { ok: true }
}

const ref = () => col().doc('push')
export async function loadPush(): Promise<PushDoc | null> {
  const s = await ref().get()
  return s.exists ? s.data() as PushDoc : null
}

export function statusNow(): Status {
  const t = today(), opts = { water: S.profile?.water }
  const ws = winsFor(t, S.days.get(t), S.plan, opts), st = streakOf(S.days, S.plan, t, opts)
  const done = ws.filter(w => w.done).length
  return { day: t, weighed: S.days.get(t)?.checkin?.weight != null, left: ws.filter(w => !w.done).map(w => w.label), need: Math.max(0, needed(ws) - done), counts: st.todayCounts, streak: st.current }
}

const b64 = (s: string) => { const p = '='.repeat((4 - s.length % 4) % 4), raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)) }
const device = () => { const u = navigator.userAgent; return /iphone/i.test(u) ? 'iPhone' : /ipad/i.test(u) ? 'iPad' : /android/i.test(u) ? 'Android' : /mac/i.test(u) ? 'Mac' : /windows/i.test(u) ? 'Windows' : 'Browser' }

async function subscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration()
  return reg ? reg.pushManager.getSubscription() : null
}
/** Whether this device is subscribed. */
export async function thisDeviceOn() {
  try { return !!(await subscription()) } catch { return false }
}

/** Asks for permission, subscribes this device and saves the reminder times. */
export async function enableReminders(rem: Reminders) {
  const sp = support()
  if (!sp.ok) throw new Error(sp.why === 'home' ? 'Add Setpoint to your Home Screen first, then open it from there.' : 'This browser can’t show reminders.')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('Notifications are off for Setpoint. Allow them in your phone’s settings, then try again.')
  const r = await fetch('/api/push?do=key')
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.key) throw new Error(j.error || 'Reminders aren’t available right now.')
  const reg = await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(j.key) })
  const raw = sub.toJSON() as Any
  const cur = await loadPush()
  const subs = [...(cur?.subs ?? []).filter(s => s.endpoint !== raw.endpoint), { endpoint: raw.endpoint, keys: raw.keys, at: Date.now(), device: device() }].slice(-6)
  await ref().set({ kind: 'push', subs, reminders: rem, tz: tz(), status: statusNow(), updated: Date.now() } satisfies PushDoc)
  live = true
}

/** Saves new times for every device. */
export async function saveReminders(rem: Reminders) {
  const cur = await loadPush()
  if (!cur) return
  await ref().set({ ...cur, reminders: rem, tz: tz(), updated: Date.now() })
}

/** Stops reminders on this device; the others keep theirs. */
export async function disableHere() {
  const sub = await subscription().catch(() => null)
  const cur = await loadPush()
  if (sub) { try { await sub.unsubscribe() } catch { /* already gone */ } }
  if (!cur) return
  const subs = cur.subs.filter(s => s.endpoint !== sub?.endpoint)
  if (subs.length) await ref().set({ ...cur, subs, updated: Date.now() })
  else { await ref().delete(); live = false }
}

export async function sendTest(token: string) {
  const r = await fetch('/api/push?do=test', { method: 'POST', headers: { authorization: 'Bearer ' + token } })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Couldn’t send a test.')
  return j.sent as number
}

/* Keep the server's picture of today current, so it can skip reminders that aren't needed. */
let live = false, timer: ReturnType<typeof setTimeout> | undefined, lastSent = ''
function pushStatus() {
  if (!live || !S.rt?.uid) return
  clearTimeout(timer)
  timer = setTimeout(async () => {
    const st = statusNow(), key = JSON.stringify(st)
    if (key === lastSent) return
    try { await ref().update({ status: st, tz: tz() }); lastSent = key } catch { /* next change retries */ }
  }, 8000)
}
dayListeners.push(pushStatus)

/** Called once the log has loaded: notes whether reminders are set up, and refreshes today's status (a new day may have started). */
export async function startPushStatus() {
  try { live = !!(await loadPush()) } catch { live = false }
  pushStatus()
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pushStatus() })
}
