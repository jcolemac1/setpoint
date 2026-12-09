import { h } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { S, toast } from '../store'
import { DEFAULT_REMINDERS, disableHere, enableReminders, loadPush, saveReminders, sendTest, support, thisDeviceOn, type Reminders } from '../push'
import { Spinner, useAsync } from '../ui/kit'
import { auth } from './platform'
import { ITimer } from '../icons'

/** You → Reminders: a morning weigh-in and an evening check, sent only when they're still needed. */
export function RemindersCard() {
  const [on, setOn] = useState<boolean | null>(null)
  const [rem, setRem] = useState<Reminders>(DEFAULT_REMINDERS)
  const [n, setN] = useState(0)
  const a = useAsync()
  const sp = support()
  useEffect(() => {
    if (!S.rt?.uid) return
    Promise.all([thisDeviceOn(), loadPush().catch(() => null)]).then(([here, doc]) => { setOn(here && !!doc); if (doc) { setRem(doc.reminders ?? DEFAULT_REMINDERS); setN(doc.subs.length) } })
  }, [S.rt?.uid])
  const change = (k: keyof Reminders, v: Partial<Reminders[keyof Reminders]>) => {
    const next = { ...rem, [k]: { ...rem[k], ...v } }
    setRem(next)
    if (on) a.run(async () => { await saveReminders(next); toast('Reminders updated', 'good') })
  }
  const row = (k: keyof Reminders, title: string, note: string) => <div class="remrow">
    <label class="check grow"><input type="checkbox" checked={rem[k].on} onChange={e => change(k, { on: (e.target as HTMLInputElement).checked })} /><span><b>{title}</b><small>{note}</small></span></label>
    <input class="input time" type="time" aria-label={title + ' time'} value={rem[k].time} disabled={!rem[k].on} onChange={e => { const v = (e.target as HTMLInputElement).value; if (v) change(k, { time: v }) }} />
  </div>
  return <section class="card" aria-label="Reminders">
    <div class="head"><ITimer /><h2>Reminders</h2>{on && <span class="pill gold">On</span>}</div>
    {row('weigh', 'Morning weigh-in', 'Skipped once you’ve weighed in')}
    {row('evening', 'Evening check', 'Only if today doesn’t count yet')}
    {!sp.ok ? <p class="small muted" style="margin-top:10px">{sp.why === 'home' ? 'On iPhone, reminders work once Setpoint is on your Home Screen: tap Share, then Add to Home Screen, and open it from there.' : 'This browser can’t show reminders. Try Chrome, Edge or Safari, or the Home Screen app on iPhone.'}</p>
      : on === null ? <p class="tiny" style="margin-top:10px"><Spinner /> Checking…</p>
      : on ? <div class="row" style="margin-top:12px">
          <button class="btn slim grow" disabled={a.busy} onClick={() => a.run(async () => { const t = await auth.currentUser?.getIdToken(); if (!t) throw new Error('Sign in again.'); await sendTest(t); toast('Test sent. It can take a few seconds.', 'good') })}>Send a test</button>
          <button class="btn slim" disabled={a.busy} onClick={() => a.run(async () => { await disableHere(); setOn(false); toast('Reminders off on this device') })}>Turn off here</button>
        </div>
      : <button class="btn primary block" style="margin-top:12px" disabled={a.busy} onClick={() => a.run(async () => { await enableReminders(rem); setOn(true); setN(x => x + 1); toast('Reminders are on', 'good') })}>{a.busy ? <Spinner /> : null}Turn on reminders</button>}
    {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
    {on && n > 1 && <p class="tiny" style="margin-top:8px">On {n} devices. Times are the same on each.</p>}
  </section>
}
void h
