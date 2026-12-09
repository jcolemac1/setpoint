import { h, render, Fragment } from 'preact'
import { shell } from './shell'
export { shell }
import { useEffect, useState } from 'preact/hooks'
import { S, emit, flushOutbox, hooks, listen, reconnect, subscribe, syncStale, today } from './store'
import { Today } from './ui/Today'
import { Train } from './ui/Train'
import { Food, AddFoodSheet } from './ui/Food'
import { Progress } from './ui/Progress'
import { You } from './ui/You'
import { WorkoutScreen, SavedSheet } from './ui/Workout'
import { PlusMenu, CardioSheet, CheckinSheet } from './ui/LogSheets'
import { Welcome } from './ui/Onboarding'
import { Studio } from './ui/Studio'
import { Logo, Sheet, Spinner } from './ui/kit'
import { ShareCards } from './ui/ShareCards'
import { ReadinessSheet } from './ui/Readiness'
import { StarterGate } from './ui/Starter'
import { SharedView, SharedWithYou } from './ui/Share'
import { publishShare, refreshComments, type ShareDoc } from './share'
import { IBar, IChart, IFork, IPlus, ISun, IWarn } from './icons'
import { longDate } from './util'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any
const TABS = ['today', 'train', 'food', 'progress', 'you'] as const
type Tab = typeof TABS[number]

function readHash(): { tab: Tab; workout: boolean } {
  let h = ''
  try { h = location.hash.replace('#', '') } catch { /* no hash */ }
  if (h === 'workout') return { tab: 'today', workout: true }
  return { tab: (TABS as readonly string[]).includes(h) ? h as Tab : 'today', workout: false }
}

function App() {
  const [, force] = useState(0)
  const [route, setRoute] = useState(readHash())
  const [day, setDay] = useState(today())
  const [trainDay, setTrainDay] = useState(today())
  const [log, setLog] = useState<string | null>(null)
  const [setup, setSetup] = useState(false)
  hooks.newPlan = () => setSetup(true)
  const [youSection, setYouSection] = useState<string | undefined>()
  const [shared, setShared] = useState<ShareDoc | null>(null)
  // Re-check once listening: sign-in can resolve before this first effect runs, and that change must not be lost.
  useEffect(() => { const off = listen(() => force(n => n + 1)); force(n => n + 1); return off }, [])
  // Once the log is loaded: refresh the shared summary (if on) and pick up comments. Then every few minutes.
  useEffect(() => {
    if (S.status !== 'ready' || !S.profile) return
    const tick = () => { publishShare().catch(() => { /* next time */ }); refreshComments() }
    tick()
    const iv = setInterval(tick, 180000)
    return () => clearInterval(iv)
  }, [S.status === 'ready' && !!S.profile])
  useEffect(() => {
    const on = () => setRoute(readHash())
    window.addEventListener('hashchange', on)
    const online = () => { reconnect() }
    const offline = () => syncStale()
    const front = () => { if (document.visibilityState === 'visible' && S.stale) reconnect() }
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    document.addEventListener('visibilitychange', front)
    let lastToday = today()
    const iv = setInterval(() => { flushOutbox(); const t = today(); setDay(d => d === lastToday ? t : d); setTrainDay(d => d === lastToday ? t : d); lastToday = t }, 30000)
    return () => { window.removeEventListener('hashchange', on); window.removeEventListener('online', online); window.removeEventListener('offline', offline); document.removeEventListener('visibilitychange', front); clearInterval(iv) }
  }, [])
  const go = (t: string) => {
    if (t === 'workout') { S.showWorkout = true; emit(); return }
    if (t === 'you-program') { setYouSection('program'); t = 'you' } else setYouSection(undefined)
    try { location.hash = t } catch { /* ignore */ } setRoute({ tab: t as Tab, workout: false }); window.scrollTo(0, 0)
  }

  if (S.status === 'connecting' || (S.status === 'loading' && !S.profileLoaded)) return <Opening />
  if (S.status === 'auth' && shell.auth) return <>{shell.auth()}</>
  if (S.status === 'nohost') return <div class="center"><div style="max-width:420px"><Logo size={48} /><h1 class="mid" style="margin:14px 0 8px">Open Setpoint in Claude</h1><p class="muted">Setpoint keeps your log in your Claude account. Open this page from claude.ai or the Claude app, signed in.</p></div></div>
  if (S.status === 'signedout') return <div class="center"><div style="max-width:420px"><Logo size={48} /><h1 class="mid" style="margin:14px 0 8px">Sign in to Claude</h1><p class="muted">Setpoint saves your training to your Claude account, so you need to be signed in. If you are, ask the person who shared it to give you Contributor access.</p></div></div>

  if (!S.profile || setup) {
    if (shared) return <SharedView share={shared} onClose={() => setShared(null)} />
    if (!setup) return <StarterGate onDone={() => go('today')} fallback={<><Welcome onSetup={() => setSetup(true)} /><div class="onb" style="padding-top:0">{shell.welcome?.()}<SharedWithYou onOpen={setShared} /></div></>} />
    return <Studio onDone={() => { setSetup(false); go('today') }} onCancel={() => setSetup(false)} />
  }

  if ((route.workout || S.showWorkout) && S.active) return <WorkoutScreen onClose={() => { S.showWorkout = false; try { if (location.hash === '#workout') location.hash = 'today' } catch { /* ignore */ } setRoute({ tab: 'today', workout: false }); emit() }} />

  const tab = route.tab
  const title = tab === 'today' ? (day === today() ? 'Today' : longDate(day)) : tab === 'train' ? 'Train' : tab === 'food' ? 'Food' : tab === 'progress' ? 'Progress' : 'You'
  const initial = (S.profile.name || '?').trim()[0]?.toUpperCase()
  return <>
    <div class="app">
      <header class="top">
        <h1>{title}{tab === 'today' && S.plan && <span class="sub">{S.plan.name}</span>}</h1>
        {tab !== 'you' ? <button class="avatar" aria-label="You: profile and settings" onClick={() => go('you')}>{initial}</button> : <span />}
      </header>
      {S.stale && <div class="banner" role="status"><IWarn size={18} /><span>{typeof navigator !== 'undefined' && navigator.onLine === false ? 'You’re offline.' : 'Can’t reach your saved data right now.'} Changes are kept on this device and sync when the connection returns.{S.staleWhy && <small class="why"> ({S.staleWhy})</small>}</span>
        <button class="btn slim" onClick={() => reconnect()}>Try again</button></div>}
      {S.readOnly && <div class="banner" role="status"><IWarn size={18} /><span>You can view but not save. Ask the owner for Contributor access.</span></div>}
      {S.active && <button class="btn primary block" style="margin-bottom:12px" onClick={() => go('workout')}>Resume workout · {S.active.title}</button>}
      {tab === 'today' && <Today day={day} setDay={setDay} go={go} openLog={setLog} />}
      {tab === 'train' && <Train day={trainDay} setDay={setTrainDay} go={go} />}
      {tab === 'food' && <Food day={day} setDay={setDay} openLog={setLog} />}
      {tab === 'progress' && <Progress />}
      {tab === 'you' && <You section={youSection} onNewBlock={() => setSetup(true)} />}
    </div>
    <div class="tabs"><nav aria-label="Main">
      <a href="#today" class={tab === 'today' ? 'on' : ''} aria-current={tab === 'today' ? 'page' : undefined} onClick={e => { e.preventDefault(); if (tab === 'today') setDay(today()); go('today') }}><ISun />Today</a>
      <a href="#train" class={tab === 'train' ? 'on' : ''} aria-current={tab === 'train' ? 'page' : undefined} onClick={e => { e.preventDefault(); if (tab === 'train') setTrainDay(today()); go('train') }}><IBar />Train</a>
      <a href="#log" class="plus" aria-label="Log something" onClick={e => { e.preventDefault(); setLog('menu') }}><span><IPlus size={26} /></span></a>
      <a href="#food" class={tab === 'food' ? 'on' : ''} aria-current={tab === 'food' ? 'page' : undefined} onClick={e => { e.preventDefault(); go('food') }}><IFork />Food</a>
      <a href="#progress" class={tab === 'progress' ? 'on' : ''} aria-current={tab === 'progress' ? 'page' : undefined} onClick={e => { e.preventDefault(); go('progress') }}><IChart />Progress</a>
    </nav></div>
    {log === 'menu' && <PlusMenu day={day} onClose={() => setLog(null)} open={k => setLog(k)} />}
    {log === 'food' && <AddFoodSheet day={day} onClose={() => setLog(null)} />}
    {log === 'cardio' && <CardioSheet day={day} onClose={() => setLog(null)} />}
    {log === 'checkin' && <CheckinSheet day={day} onClose={() => setLog(null)} />}
    {S.saved && <SavedSheet />}
    {S.moment && <MomentSheet />}
    {S.readyFor && <ReadinessSheet />}
    {S.toast && <div class={'toast ' + (S.toast.tone || '')} role="status">{S.toast.text}{S.toast.undo && <button class="btn ghost slim" onClick={() => { S.toast!.undo!(); S.toast = null; emit() }}>{S.toast.action || 'Undo'}</button>}</div>}
  </>
}

export function mount() { render(<App />, document.getElementById('app')!) }

/** Inside Claude: storage, sign-in and Claude calls come from the artifact runtime. */
export async function bootClaude() {
  const c = (window as Any).claude
  if (!c?.use) { S.status = 'nohost'; emit(); return }
  const use = (n: string) => c.use(n).catch(() => null)
  const [db, user, sample, downloads] = await Promise.all([use('db'), use('user'), use('sample'), use('downloads')])
  if (!db || !user) { S.status = db ? 'signedout' : 'signedout'; emit(); return }
  const uid = await user.id().catch(() => null)
  if (!uid) { S.status = 'signedout'; emit(); return }
  const owner = (await user.isOwner().catch(() => false)) ?? false
  let me: Any
  try { me = await user.me() } catch { me = undefined }
  connect({ db, user, sample, downloads, uid, owner, me })
}

export function connect(rt: NonNullable<typeof S.rt>) {
  S.rt = rt
  S.status = 'loading'; emit()
  subscribe()
  flushOutbox()
}

/** The start and the finish of a plan, ready to share: a new setpoint, or a checkpoint reached. */
function MomentSheet() {
  const m = S.moment!
  const close = () => { S.moment = null; emit() }
  const mile = m.mile
  return <Sheet title={m.kind === 'streak' && mile ? (mile.what === 'streak' ? mile.n + (mile.n === 1 ? ' day' : ' days') + ' in a row' : 'Day ' + mile.n + ' of ' + mile.of) : m.kind === 'setpoint' ? 'Setpoint locked in' : m.kind === 'snapshot' ? 'Share your progress' : 'Checkpoint reached'} onClose={close} footer={<button class="btn" onClick={close}>Done</button>}>
    <p class="small muted" style="margin-bottom:12px">{m.kind === 'streak' ? 'Only the count goes on the card. Nothing from your log.' : m.kind === 'snapshot' ? 'Only the change goes on the card, never your weight.' : m.kind === 'setpoint'
      ? 'Week 1 starts ' + (m.start === today() ? 'today' : longDate(m.start)) + '. Share where you’re starting from, so the checkpoint means more.'
      : 'Banked. Hold here for a few weeks so it sticks, then set your next setpoint.'}</p>
    <ShareCards moment={m} />
  </Sheet>
}

/** The first screen. Sign-in or the first read can stall on a weak connection, so after a while it says so and offers a fresh start instead of spinning silently. */
function Opening() {
  const [slow, setSlow] = useState(false)
  useEffect(() => { const t = setTimeout(() => setSlow(true), 10000); return () => clearTimeout(t) }, [])
  return <div class="center"><div style="display:flex;flex-direction:column;align-items:center;text-align:center;max-width:340px"><Logo size={48} /><p class="muted" style="margin-top:14px"><Spinner /> Opening your log…</p>
    {(slow || S.stale) && <><p class="tiny" style="margin-top:10px">This is taking longer than usual. Check your connection, then try again.</p>
      <button class="btn slim" style="margin-top:10px" onClick={() => location.reload()}>Try again</button></>}
  </div></div>
}
