import { h } from 'preact'
import { useState } from 'preact/hooks'
import { connect, mount } from '../app'
import { shell } from '../shell'
import { S, emit, stopAll, toast } from '../store'
import { safeLocal, saveLocal } from '../util'
import { Field, Logo, Spinner, useAsync } from '../ui/kit'
import { ImportBackupCard } from '../ui/ImportBackup'
import { IShare, IUser, IX } from '../icons'
import { account, auth, db, downloads, membership, sample, saveMembers, type Members } from './platform'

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
      <button class="btn primary block" type="submit" disabled={a.busy || !email.trim() || (mode !== 'reset' && pw.length < (mode === 'new' ? 8 : 1))}>{a.busy ? <Spinner /> : null}{mode === 'new' ? 'Create account' : mode === 'reset' ? 'Send reset link' : 'Sign in'}</button>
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
  const [add, setAdd] = useState('')
  const [m, setM] = useState(members)
  const a = useAsync()
  if (!u) return null
  const owner = !!m && m.owner === (u.email || '').toLowerCase()
  const save = (next: Members) => a.run(async () => { await saveMembers(next); members = next; setM(next); setAdd('') })
  return <section class="card">
    <div class="head"><IUser /><h2>Account</h2></div>
    <p class="small">Signed in as <b>{u.email}</b></p>
    {owner && m && <>
      <div class="label" style="margin-top:14px">People</div>
      <p class="tiny" style="margin-bottom:6px">Only these addresses can sign in to this Setpoint and use the coach. Each person’s log is private to them.</p>
      {m.emails.map(e => <div class="spread" style="min-height:44px"><span class="small">{e}{e === m.owner ? ' (you)' : ''}</span>
        {e !== m.owner && <button class="iconbtn" aria-label={'Remove ' + e} disabled={a.busy} onClick={() => save({ ...m, emails: m.emails.filter(x => x !== e) })}><IX size={18} /></button>}</div>)}
      <form class="row" style="margin-top:8px" onSubmit={e => { e.preventDefault(); if (/^\S+@\S+\.\S+$/.test(add.trim())) save({ ...m, emails: [...m.emails, add.trim().toLowerCase()] }) }}>
        <input class="input grow" type="email" aria-label="Email to add" placeholder="name@example.com" value={add} onInput={e => setAdd((e.target as HTMLInputElement).value)} />
        <button class="btn primary" type="submit" disabled={a.busy || !add.trim()}>Add</button>
      </form>
      {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
    </>}
    <button class="btn block" style="margin-top:14px" onClick={async () => { await account.signOut(); location.reload() }}>Sign out</button>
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
  connect({
    db, sample, downloads, uid: u.uid, owner: r.m.owner === email, me: { name: u.displayName || email.split('@')[0] },
    user: { id: async () => u.uid, isOwner: async () => r.m.owner === email, me: async () => ({ id: u.uid, name: u.displayName || email.split('@')[0] }) },
  })
}

shell.web = true
shell.auth = () => <AuthScreen />
shell.you = () => <AccountCard />
shell.banner = () => <InstallHint />
shell.welcome = () => <ImportBackupCard welcome />

mount()
let lastUid: string | null | undefined
account.onChange(u => {
  // A different person signing in on the same phone starts from a clean slate.
  if (lastUid !== undefined && lastUid !== (u?.uid ?? null) && S.rt) { stopAll(); location.reload(); return }
  lastUid = u?.uid ?? null
  gate(u).catch(() => { step = 'offline'; S.status = 'auth'; emit() })
})

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => { /* works without it */ })
void h
