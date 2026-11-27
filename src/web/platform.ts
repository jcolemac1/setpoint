/**
 * The web build's stand-in for the Claude runtime: Firebase for storage and sign-in, and a small
 * server endpoint for Claude. The shapes match what the rest of the app already uses.
 */
import { initializeApp } from 'firebase/app'
import {
  connectAuthEmulator, createUserWithEmailAndPassword, getAuth, onAuthStateChanged, sendEmailVerification, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut, updateProfile, deleteUser, reauthenticateWithCredential, EmailAuthProvider, type User,
} from 'firebase/auth'
import {
  collection, connectFirestoreEmulator, deleteDoc, doc, getDoc, getDocs, initializeFirestore, onSnapshot, persistentLocalCache,
  persistentMultipleTabManager, query, setDoc, updateDoc, where, type DocumentSnapshot, type Firestore, type Query, type QuerySnapshot,
} from 'firebase/firestore'
import { CONFIG } from './config'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

declare const __EMULATOR__: boolean
export const app = initializeApp(__EMULATOR__ ? { apiKey: 'demo-key', authDomain: 'demo-setpoint.firebaseapp.com', projectId: 'demo-setpoint', appId: 'demo' } : CONFIG)
export const auth = getAuth(app)
let fs: Firestore
try {
  fs = initializeFirestore(app, { ignoreUndefinedProperties: true, localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) })
} catch {
  fs = initializeFirestore(app, { ignoreUndefinedProperties: true })
}
export const firestore = fs

if (__EMULATOR__) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(fs, '127.0.0.1', 8080)
}

/* ---------------- storage, in the artifact runtime's shape ---------------- */

const wrapDoc = (s: DocumentSnapshot) => ({ id: s.id, exists: s.exists(), data: () => s.data(), metadata: s.metadata })

function wrapQuery(s: QuerySnapshot, order?: [string, 'asc' | 'desc'], lim?: number) {
  let docs = s.docs.map(d => ({ id: d.id, exists: true, data: () => d.data(), metadata: d.metadata }))
  if (order) {
    const [f, dir] = order, k = dir === 'desc' ? -1 : 1
    docs = docs.sort((a, b) => { const x = (a.data() as Any)?.[f], y = (b.data() as Any)?.[f]; return x === y ? 0 : x < y ? -k : k })
  }
  if (lim != null) docs = docs.slice(0, lim)
  return { docs, size: docs.length, empty: !docs.length, metadata: s.metadata }
}

class DocRef {
  constructor(readonly path: string) {}
  private get ref() { return doc(firestore, this.path) }
  get id() { return this.path.split('/').pop()! }
  async get() { return wrapDoc(await getDoc(this.ref)) }
  set(data: Any) { return setDoc(this.ref, data) }
  update(data: Any) { return updateDoc(this.ref, data) }
  delete() { return deleteDoc(this.ref) }
  onSnapshot(next: (s: Any) => void, error?: (e: Any) => void) { return onSnapshot(this.ref, { includeMetadataChanges: false }, s => next(wrapDoc(s)), e => error?.(e)) }
}

/** Ordering and limits are applied on the device, so no composite indexes are needed. */
class Col {
  constructor(readonly path: string, private filters: [string, Any, Any][] = [], private order?: [string, 'asc' | 'desc'], private lim?: number) {}
  doc(id: string) { return new DocRef(this.path + '/' + id) }
  where(f: string, op: Any, v: Any) { return new Col(this.path, [...this.filters, [f, op, v]], this.order, this.lim) }
  orderBy(f: string, dir: 'asc' | 'desc' = 'asc') { return new Col(this.path, this.filters, [f, dir], this.lim) }
  limit(n: number) { return new Col(this.path, this.filters, this.order, n) }
  private get q(): Query { return query(collection(firestore, this.path), ...this.filters.map(([f, op, v]) => where(f, op, v))) }
  async get() { return wrapQuery(await getDocs(this.q), this.order, this.lim) }
  onSnapshot(next: (s: Any) => void, error?: (e: Any) => void) { return onSnapshot(this.q, s => next(wrapQuery(s, this.order, this.lim)), e => error?.(e)) }
}

export const db = {
  doc: (path: string) => new DocRef(path),
  collection: (path: string) => new Col(path),
}

/* ---------------- membership: anyone with a confirmed email ---------------- */

export interface Members { owner: string; emails: string[] }

/** Open sign-up: a confirmed email is enough. The original invite-only owner (if any) is still recognised. */
export async function membership(u: User): Promise<{ ok: true; m: Members } | { ok: false; reason: 'verify' | 'not-member' | 'offline' }> {
  if (!u.emailVerified) return { ok: false, reason: 'verify' }
  // A sign-in saved before the email was confirmed still carries an unconfirmed token, which the rules refuse.
  try { if ((await u.getIdTokenResult()).claims.email_verified !== true) await u.getIdToken(true) } catch { /* offline: the read below says so */ }
  const email = (u.email || '').toLowerCase()
  try {
    const s = await getDoc(doc(firestore, 'config/members'))
    const m = s.exists() ? s.data() as Members : { owner: '', emails: [] }
    return { ok: true, m: { owner: m.owner || '', emails: [...new Set([...(m.emails || []), email])] } }
  } catch (e: Any) {
    if (e?.code === 'unavailable') return { ok: false, reason: 'offline' }
    return { ok: true, m: { owner: '', emails: [email] } }
  }
}

/* ---------------- people: invites and connections ---------------- */

/** 24 characters from a 30-letter alphabet: about 117 bits, far past guessing. (The rules require at least 16.) */
const code = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 30]).join('')
export interface Person { uid: string; name: string; since: number }

export const people = {
  /** A one-person invite link. Whoever opens it can connect with you; you each see the other's shared progress. */
  async invite() {
    const u = auth.currentUser; if (!u) throw new Error('Sign in first.')
    const c = code()
    await setDoc(doc(firestore, 'invites/' + c), { from: u.uid, name: u.displayName || (u.email || '').split('@')[0], created: Date.now() })
    return { code: c, url: location.origin + '/#join=' + c }
  },
  async peek(c: string): Promise<{ from: string; name: string } | null> {
    try { const s = await getDoc(doc(firestore, 'invites/' + c)); return s.exists() ? s.data() as { from: string; name: string } : null } catch { return null }
  },
  /** Accept an invite: connect both ways, then use up the code. */
  async join(c: string) {
    const u = auth.currentUser; if (!u) throw new Error('Sign in first.')
    const inv = await people.peek(c)
    if (!inv) throw new Error('This invite has already been used or was cancelled.')
    if (inv.from === u.uid) throw new Error('That’s your own invite. Send it to someone else.')
    const myName = u.displayName || (u.email || '').split('@')[0]
    await setDoc(doc(firestore, `connections/${inv.from}/with/${u.uid}`), { code: c, name: myName, since: Date.now() })
    await setDoc(doc(firestore, `connections/${u.uid}/with/${inv.from}`), { name: inv.name, since: Date.now() })
    try { await deleteDoc(doc(firestore, 'invites/' + c)) } catch { /* the sender can still cancel it */ }
    return inv
  },
  async list(): Promise<Person[]> {
    const u = auth.currentUser; if (!u) return []
    try {
      const s = await getDocs(collection(firestore, `connections/${u.uid}/with`))
      return s.docs.map(d => ({ uid: d.id, name: String(d.data().name || 'Someone'), since: Number(d.data().since) || 0 }))
    } catch { return [] }
  },
  async remove(other: string) {
    const u = auth.currentUser; if (!u) return
    await Promise.allSettled([deleteDoc(doc(firestore, `connections/${u.uid}/with/${other}`)), deleteDoc(doc(firestore, `connections/${other}/with/${u.uid}`))])
  },
}

/* ---------------- account ---------------- */

export const account = {
  signIn: (email: string, password: string) => signInWithEmailAndPassword(auth, email.trim(), password),
  async create(name: string, email: string, password: string) {
    const c = await createUserWithEmailAndPassword(auth, email.trim(), password)
    if (name.trim()) await updateProfile(c.user, { displayName: name.trim() })
    await sendEmailVerification(c.user, { url: location.origin + '/' })
    return c.user
  },
  /** Delete everything: the log, shared progress, comments, connections, then the sign-in itself. */
  async deleteEverything(password: string, onStep: (t: string) => void = () => {}) {
    const u = auth.currentUser; if (!u || !u.email) throw new Error('Sign in first.')
    onStep('Checking it’s you…')
    await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, password))
    onStep('Deleting your log…')
    const mine = await getDocs(collection(firestore, `data/users/${u.uid}`))
    for (let i = 0; i < mine.docs.length; i += 20) await Promise.all(mine.docs.slice(i, i + 20).map(d => deleteDoc(d.ref)))
    onStep('Removing shared progress and connections…')
    for (const p of await people.list()) await people.remove(p.uid)
    await Promise.allSettled([deleteDoc(doc(firestore, 'shares/' + u.uid)), deleteDoc(doc(firestore, 'comments/' + u.uid))])
    onStep('Deleting your account…')
    await deleteUser(u)
  },
  resendVerification: () => auth.currentUser ? sendEmailVerification(auth.currentUser, { url: location.origin + '/' }) : Promise.resolve(),
  async refresh() { await auth.currentUser?.reload(); await auth.currentUser?.getIdToken(true); return auth.currentUser },
  reset: (email: string) => sendPasswordResetEmail(auth, email.trim(), { url: location.origin + '/' }),
  signOut: () => signOut(auth),
  onChange: (fn: (u: User | null) => void) => onAuthStateChanged(auth, fn),
}

/* ---------------- Claude, through the server so the key stays there ---------------- */

const toB64 = (b: Blob) => new Promise<{ media_type: string; data: string }>((res, rej) => {
  const r = new FileReader()
  r.onload = () => { const s = String(r.result); res({ media_type: s.slice(5, s.indexOf(';')) || 'image/jpeg', data: s.slice(s.indexOf(',') + 1) }) }
  r.onerror = () => rej(r.error)
  r.readAsDataURL(b)
})

async function shrinkForClaude(b: Blob): Promise<Blob> {
  // Phone photos are large; 1,568 px on the long side is plenty for reading a label or checking form.
  try {
    const bmp = await createImageBitmap(b)
    const k = Math.min(1, 1568 / Math.max(bmp.width, bmp.height))
    if (k === 1 && b.size < 1_500_000) return b
    const c = document.createElement('canvas')
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
    return await new Promise<Blob>(res => c.toBlob(x => res(x || b), 'image/jpeg', 0.85))
  } catch { return b }
}

class ClaudeError extends Error { constructor(readonly code: string, msg: string) { super(msg) } }

async function call(prompt: string, opts: Any, json: boolean) {
  const u = auth.currentUser
  if (!u) throw new ClaudeError('not_granted', 'Sign in to use the coach.')
  const images = await Promise.all(((opts?.images ?? []) as Blob[]).slice(0, 4).map(async b => toB64(await shrinkForClaude(b))))
  const r = await fetch('/api/claude', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + await u.getIdToken() },
    body: JSON.stringify({ prompt, images, tier: opts?.modelTier || 'default', json }),
  }).catch(() => { throw new ClaudeError('offline', 'You’re offline. The coach needs a connection.') })
  const body = await r.json().catch(() => ({}))
  if (r.status === 429 && body.code === 'quota') throw new ClaudeError('quota', body.error)
  if (r.status === 429) throw new ClaudeError('rate_limited', 'Claude is busy. Try again in a minute.')
  if (r.status === 401 || r.status === 403) throw new ClaudeError('not_granted', body.error || 'Your account can’t use the coach.')
  if (!r.ok) throw new ClaudeError('error', body.error || 'Claude couldn’t answer.')
  return body
}

export const sample = Object.assign(
  async (prompt: string, opts?: Any) => ({ text: String((await call(prompt, opts, false)).text ?? '') }),
  {
    json: async (prompt: string, opts?: Any) => {
      const r = await call(prompt, opts, true)
      if (r.json !== undefined) return r.json
      const m = String(r.text ?? '').match(/\{[\s\S]*\}|\[[\s\S]*\]/)
      if (!m) throw new ClaudeError('parse', 'Claude’s answer wasn’t in the expected format.')
      return JSON.parse(m[0])
    },
    limits: async () => ({ images: true }),
  },
)

/* ---------------- files ---------------- */

export const downloads = {
  async save({ filename, data, mimeType }: { filename: string; data: string | Blob; mimeType?: string }) {
    const type = mimeType || (filename.endsWith('.json') ? 'application/json' : filename.endsWith('.csv') ? 'text/csv' : 'text/plain')
    const blob = data instanceof Blob ? data : new Blob([data], { type })
    const file = new File([blob], filename, { type })
    // On iPhone the share sheet is the natural way to save a file ("Save to Files", AirDrop, Mail).
    if ((navigator as Any).canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return } catch (e: Any) { if (e?.name === 'AbortError') return }
    }
    const url = URL.createObjectURL(blob)
    const a = Object.assign(document.createElement('a'), { href: url, download: filename })
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  },
}
