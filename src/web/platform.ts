/**
 * The web build's stand-in for the Claude runtime: Firebase for storage and sign-in, and a small
 * server endpoint for Claude. The shapes match what the rest of the app already uses.
 */
import { initializeApp } from 'firebase/app'
import {
  connectAuthEmulator, createUserWithEmailAndPassword, getAuth, onAuthStateChanged, sendEmailVerification, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut, updateProfile, type User,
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

/* ---------------- membership: who may use this Setpoint ---------------- */

export interface Members { owner: string; emails: string[] }

/** Read the member list; if nobody has claimed this Setpoint yet, the first verified person becomes its owner. */
export async function membership(u: User): Promise<{ ok: true; m: Members } | { ok: false; reason: 'verify' | 'not-member' | 'offline' }> {
  if (!u.emailVerified) return { ok: false, reason: 'verify' }
  // A sign-in saved before the email was confirmed still carries an unconfirmed token, which the rules refuse.
  try { if ((await u.getIdTokenResult()).claims.email_verified !== true) await u.getIdToken(true) } catch { /* offline: the reads below say so */ }
  const email = (u.email || '').toLowerCase()
  const ref = doc(firestore, 'config/members')
  const read = async () => { const s = await getDoc(ref); return s.exists() ? s.data() as Members : null }
  try {
    const m = await read()
    if (m) return { ok: true, m }
  } catch (e: Any) {
    if (e?.code === 'unavailable') return { ok: false, reason: 'offline' }
    // Not readable: either not a member, or the list doesn't exist yet. Try to claim it.
  }
  try {
    const m: Members = { owner: email, emails: [email] }
    await setDoc(ref, m)
    return { ok: true, m }
  } catch {
    // A just-refreshed token can take a moment to reach Firestore, so look once more before saying no.
    try {
      await u.getIdToken(true); await new Promise(r => setTimeout(r, 1200))
      const m = await read()
      if (m) return { ok: true, m }
    } catch { /* still not readable */ }
    return { ok: false, reason: 'not-member' }
  }
}

export async function saveMembers(m: Members) {
  await setDoc(doc(firestore, 'config/members'), { owner: m.owner, emails: [...new Set(m.emails.map(e => e.trim().toLowerCase()).filter(Boolean))] })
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
