import { h, Fragment } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { connect, mount } from '../app'
import { shell } from '../shell'
import { S, emit, stopAll, toast } from '../store'
import { safeLocal, saveLocal } from '../util'
import { Dialog, Field, Logo, Spinner, useAsync } from '../ui/kit'
import { peers, refreshComments } from '../share'
import { ImportBackupCard } from '../ui/ImportBackup'
import { IShare, IUser, IX } from '../icons'
import { RemindersCard } from './Reminders'
import { startPushStatus } from '../push'
import { account, auth, db, downloads, membership, people, sample, type Members, type Person } from './platform'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

let members: Members | null = null
let step: 'signin' | 'verify' | 'not-member' | 'offline' = 'signin'

const standalone = () => (navigator as Any).standalone === true || matchMedia('(display-mode: standalone)').matches
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/* ---------------- sign-in ---------------- */

function AuthScreen() {
  const [mode, setMode] = useState<'in' | 'new' | 'reset'>('in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState(safeLocal<string>('sp.email', ''))
  const [pw, setPw] = useState('')
  const [agree, setAgree] = useState(false)
  const a = useAsync()
  const u = auth.currentUser
  const nice = (e: Any) => {
    const c = String(e?.code || '')
    return c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found') ? 'That email and password don’t match. Try again, or reset your password.'
      : c.includes('email-already-in-use') ? 'There’s already an account with that email. Sign in instead.'
        : c.includes('weak-password') ? 'Use at least 8 characters.'
          : c.includes('invalid-email') ? 'Check the email address.'
            : c.includes('too-many-requests') ? 'Too many tries. Wait a few minutes.'
              : c.includes('network') ? 'You’re offline.' : (e?.message || 'Something went wrong.')
  }
  const run = (fn: () => Promise<unknown>) => a.run(async () => { try { await fn() } catch (e) { throw new Error(nice(e)) } })

  if (u && step === 'verify') return <Frame title="Check your email">
    <p class="muted">We sent a link to <b>{u.email}</b>. Tap it to confirm it’s you, then come back here.</p>
    <button class="btn primary block" style="margin-top:18px" disabled={a.busy} onClick={() => run(async () => { await account.refresh(); await gate(auth.currentUser) })}>{a.busy ? <Spinner /> : null}I’ve confirmed it</button>
    <button class="btn block" style="margin-top:10px" disabled={a.busy} onClick={() => run(async () => { await account.resendVerification(); toast('Sent again', 'good') })}>Send the link again</button>
    <button class="link" style="margin-top:8px" onClick={() => account.signOut()}>Use a different account</button>
    {a.error && <p class="over small" style="margin-top:10px">{a.error}</p>}
  </Frame>

  if (u && step === 'not-member') return <Frame title="This Setpoint is private">
    <p class="muted">You’re signed in as <b>{u.email}</b>, but that address isn’t on the list. Ask the person who runs this Setpoint to add it in You → People, then try again.</p>
    <button class="btn primary block" style="margin-top:18px" disabled={a.busy} onClick={() => run(async () => { await account.refresh(); await gate(auth.currentUser) })}>{a.busy ? <Spinner /> : null}Try again</button>
    <button class="link" style="margin-top:8px" onClick={() => account.signOut()}>Sign out</button>
    {a.error && <p class="over small" style="margin-top:10px">{a.error}</p>}
  </Frame>

  if (u && step === 'offline') return <Frame title="You’re offline">
    <p class="muted">Setpoint needs a connection the first time you sign in on this phone.</p>
    <button class="btn primary block" style="margin-top:18px" onClick={() => gate(auth.currentUser)}>Try again</button>
  </Frame>

  return <Frame title={mode === 'new' ? 'Create your account' : mode === 'reset' ? 'Reset your password' : 'Sign in'}>
    <form onSubmit={e => {
      e.preventDefault(); saveLocal('sp.email', email.trim())
      if (mode === 'in') run(() => account.signIn(email, pw))
      else if (mode === 'new') run(() => account.create(name, email, pw))
      else run(async () => { await account.reset(email); toast('Check your email for a reset link', 'good'); setMode('in') })
    }}>
      {mode === 'new' && <Field id="a-name" label="Your name" value={name} onInput={setName} autocomplete="name" />}
      <Field id="a-email" label="Email" type="email" value={email} onInput={setEmail} autocomplete="email" />
      {mode !== 'reset' && <Field id="a-pw" label="Password" type="password" value={pw} onInput={setPw} autocomplete={mode === 'new' ? 'new-password' : 'current-password'} />}
      {mode === 'new' && <label class="check" style="margin:2px 0 14px"><input type="checkbox" checked={agree} onChange={e => setAgree((e.target as HTMLInputElement).checked)} /><span class="small">I’m 18 or older and agree to the <a href="/terms.html" target="_blank" rel="noopener">Terms</a> and <a href="/privacy.html" target="_blank" rel="noopener">Privacy Policy</a>. Setpoint gives general fitness guidance, not medical advice.</span></label>}
      <button class="btn primary block" type="submit" disabled={a.busy || !email.trim() || (mode === 'new' && !agree) || (mode !== 'reset' && pw.length < (mode === 'new' ? 8 : 1))}>{a.busy ? <Spinner /> : null}{mode === 'new' ? 'Create account' : mode === 'reset' ? 'Send reset link' : 'Sign in'}</button>
    </form>
    {a.error && <p class="over small" style="margin-top:10px">{a.error}</p>}
    <div class="row wrap" style="margin-top:14px;justify-content:center">
      {mode !== 'in' && <button class="link" onClick={() => setMode('in')}>I have an account</button>}
      {mode !== 'new' && <button class="link" onClick={() => setMode('new')}>Create an account</button>}
      {mode === 'in' && <button class="link" onClick={() => setMode('reset')}>Forgot password</button>}
    </div>
  </Frame>
}

function Frame({ title, children }: { title: string; children: Any }) {
  return <div class="onb"><div class="brand"><Logo />Setpoint</div><h1 style="margin-bottom:14px">{title}</h1>{children}</div>
}

/* ---------------- account card in You ---------------- */

function AccountCard() {
  const u = auth.currentUser
  const [list, setList] = useState<Person[] | null>(null)
  const [link, setLink] = useState('')
  const [del, setDel] = useState(false)
  const a = useAsync()
  useEffect(() => { people.list().then(setList) }, [])
  if (!u) return null
  const invite = () => a.run(async () => {
    const inv = await people.invite()
    setLink(inv.url)
    const text = (u.displayName || 'I') + ' invited you to follow along on Setpoint.'
    try { if (navigator.share) { await navigator.share({ title: 'Setpoint', text, url: inv.url }); return } } catch { /* fall back to copy */ }
    try { await navigator.clipboard.writeText(inv.url); toast('Invite link copied', 'good') } catch { /* shown below */ }
  })
  return <section class="card">
    <div class="head"><IUser /><h2>Account and people</h2></div>
    <p class="small">Signed in as <b>{u.email}</b></p>
    <div class="label" style="margin-top:16px">People you share with</div>
    <p class="tiny" style="margin:2px 0 8px">Connected people see each other’s shared progress (from Share, above) and can comment. Your full log stays private.</p>
    {list == null ? <p class="small muted"><Spinner /> Loading…</p> : !list.length ? <p class="small muted">No one yet.</p>
      : list.map(p => <div class="spread" style="min-height:44px"><span class="small">{p.name}</span>
        <button class="iconbtn" aria-label={'Stop sharing with ' + p.name} disabled={a.busy} onClick={() => a.run(async () => { await people.remove(p.uid); setList(await people.list()); refreshComments() })}><IX size={18} /></button></div>)}
    <button class="btn block" style="margin-top:10px" disabled={a.busy} onClick={invite}>{a.busy ? <Spinner /> : <IShare size={18} />}Invite someone</button>
    {link && <p class="tiny" style="margin-top:8px;word-break:break-all">One-time link: {link}</p>}
    {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
    <button class="btn block" style="margin-top:16px" onClick={async () => { await account.signOut(); location.reload() }}>Sign out</button>
    <div class="row" style="margin-top:12px;justify-content:space-between">
      <span class="tiny"><a class="tap" href="/terms.html" target="_blank" rel="noopener">Terms</a> · <a class="tap" href="/privacy.html" target="_blank" rel="noopener">Privacy</a></span>
      <button class="link" style="color:var(--bad)" onClick={() => setDel(true)}>Delete account</button>
    </div>
    {del && <DeleteAccount onClose={() => setDel(false)} />}
  </section>
}

function DeleteAccount({ onClose }: { onClose: () => void }) {
  const [pw, setPw] = useState('')
  const [sure, setSure] = useState(false)
  const [msg, setMsg] = useState('')
  const a = useAsync()
  const go = () => a.run(async () => {
    try { await account.deleteEverything(pw, setMsg) } catch (e: Any) {
      throw new Error(String(e?.code || '').includes('wrong-password') || String(e?.code || '').includes('invalid-credential') ? 'That password isn’t right.' : e?.message || 'Couldn’t delete. Nothing else was changed.')
    }
    location.hash = ''; location.reload()
  })
  return <Dialog title="Delete your account?" onClose={onClose} actions={<><button class="btn" disabled={a.busy} onClick={onClose}>Cancel</button>
    <button class="btn danger" disabled={a.busy || !sure || !pw} onClick={go}>{a.busy ? <Spinner /> : null}{a.busy ? msg || 'Deleting…' : 'Delete forever'}</button></>}>
    <p class="small">This permanently deletes your log, plans, photos, shared progress and comments, then your sign-in. It can’t be undone. Export everything first from Your data if you want a copy.</p>
    <Field id="del-pw" label="Your password" type="password" value={pw} onInput={setPw} autocomplete="current-password" />
    <label class="check"><input type="checkbox" checked={sure} onChange={e => setSure((e.target as HTMLInputElement).checked)} /><span class="small">I understand this can’t be undone</span></label>
    {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
  </Dialog>
}

/* ---------------- invite links ---------------- */

const JOIN_KEY = 'sp.join'
/** Keep an invite code from the link until the person has an account to connect with, even across sign-up and email confirmation. */
function captureJoin() {
  const m = location.hash.match(/join=([a-z0-9]{16,40})/)
  if (!m) return
  saveLocal(JOIN_KEY, m[1]); history.replaceState(null, '', location.pathname); window.dispatchEvent(new Event('sp-join'))
}
captureJoin()
window.addEventListener('hashchange', captureJoin)

function JoinCard() {
  const [c, setC] = useState(safeLocal<string>(JOIN_KEY, ''))
  const [inv, setInv] = useState<{ from: string; name: string } | null | undefined>(undefined)
  const a = useAsync()
  useEffect(() => { const on = () => setC(safeLocal<string>(JOIN_KEY, '')); window.addEventListener('sp-join', on); return () => window.removeEventListener('sp-join', on) }, [])
  useEffect(() => { if (c) { setInv(undefined); people.peek(c).then(setInv) } }, [c])
  if (!c || inv === undefined) return null
  const clear = () => { saveLocal(JOIN_KEY, ''); setC('') }
  if (!inv) return <section class="card" aria-label="Invite"><p class="small">That invite link has been used or cancelled. Ask for a new one.</p><button class="btn slim" style="margin-top:10px" onClick={clear}>OK</button></section>
  return <section class="card hero" aria-label="Invite">
    <div class="head"><IUser /><h2>Connect with {inv.name}?</h2></div>
    <p class="small muted">You’ll each see the other’s shared progress and can comment on sessions. Your full log stays private, and either of you can disconnect any time.</p>
    <div class="row" style="margin-top:12px"><button class="btn" disabled={a.busy} onClick={clear}>Not now</button>
      <button class="btn primary grow" disabled={a.busy} onClick={() => a.run(async () => { await people.join(c); clear(); toast('Connected with ' + inv.name, 'good'); refreshComments() })}>{a.busy ? <Spinner /> : null}Connect</button></div>
    {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
  </section>
}

/* ---------------- Home Screen hint ---------------- */

function InstallHint() {
  const [hidden, setHidden] = useState(!!safeLocal<string>('sp.installHint', '') || standalone() || !isIOS())
  if (hidden) return null
  return <section class="card" aria-label="Add to Home Screen">
    <div class="head"><IShare /><h2>Put Setpoint on your Home Screen</h2><button class="iconbtn" aria-label="Dismiss" onClick={() => { saveLocal('sp.installHint', '1'); setHidden(true) }}><IX size={18} /></button></div>
    <p class="small">In Safari, tap the Share button, then <b>Add to Home Screen</b>. Setpoint then opens full screen like an app, and you stay signed in.</p>
  </section>
}

/* ---------------- start ---------------- */

async function gate(u: typeof auth.currentUser) {
  if (!u) { step = 'signin'; S.status = 'auth'; emit(); return }
  const r = await membership(u)
  if (!r.ok) { step = r.reason; S.status = 'auth'; emit(); return }
  members = r.m
  if (S.rt?.uid === u.uid) return
  const email = (u.email || '').toLowerCase()
  waitReady().then(startPushStatus)
  connect({
    db, sample, downloads, uid: u.uid, owner: r.m.owner === email, me: { name: u.displayName || email.split('@')[0] },
    user: { id: async () => u.uid, isOwner: async () => r.m.owner === email, me: async () => ({ id: u.uid, name: u.displayName || email.split('@')[0] }) },
  })
}

/** Resolves once the log has loaded (or after two minutes, whichever comes first). */
const waitReady = () => new Promise<void>(res => { const t0 = Date.now(); const i = setInterval(() => { if (S.status === 'ready' || Date.now() - t0 > 120000) { clearInterval(i); res() } }, 1000) })

shell.web = true
shell.auth = () => <AuthScreen />
shell.you = () => <><AccountCard /><RemindersCard /></>
shell.banner = () => <><JoinCard /><InstallHint /></>
peers.list = async () => (await people.list()).map(p => p.uid)
shell.welcome = () => <><JoinCard /><ImportBackupCard welcome /></>

mount()
let lastUid: string | null | undefined
account.onChange(u => {
  // A different person signing in on the same phone starts from a clean slate.
  if (lastUid !== undefined && lastUid !== (u?.uid ?? null) && S.rt) { stopAll(); location.reload(); return }
  lastUid = u?.uid ?? null
  gate(u).catch(() => { step = 'offline'; S.status = 'auth'; emit() })
})

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => { /* works without it */ })
void h; void Fragment
