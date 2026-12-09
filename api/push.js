// Reminders by web push.
//   GET  ?do=key   the public key a browser subscribes with
//   POST ?do=test  sends a test reminder to the signed-in person's devices
//   POST ?do=tick  sends the reminders that are due; run every 15 minutes by .github/workflows/reminders.yml
// The server reads people's reminder settings with a Firebase service account (FIREBASE_SERVICE_ACCOUNT, the
// JSON key, set in Vercel). Its push keys are made on first use and kept in Firestore, where no browser can read them.
import { createRemoteJWKSet, jwtVerify, decodeJwt, SignJWT, importPKCS8 } from 'jose'
import webpush from 'web-push'

const PROJECT = process.env.FIREBASE_PROJECT_ID
const EMU = process.env.FIRESTORE_EMULATOR_HOST
const FIRESTORE = EMU ? `http://${EMU}` : 'https://firestore.googleapis.com'
const DOCS = () => `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents`
const NAME = path => `projects/${PROJECT}/databases/(default)/documents/${path}`
const JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'))

/* ---------------- Firestore over REST, as the service account ---------------- */

let cached = null
async function adminToken() {
  if (EMU) return 'owner'
  if (cached && cached.exp > Date.now() + 60_000) return cached.token
  let sa
  try { sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '') } catch { sa = null }
  if (!sa?.client_email || !sa?.private_key) throw Object.assign(new Error('Reminders aren’t set up on the server yet.'), { status: 503 })
  const key = await importPKCS8(sa.private_key, 'RS256')
  const now = Math.floor(Date.now() / 1000)
  const jwt = await new SignJWT({ scope: 'https://www.googleapis.com/auth/datastore' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' }).setIssuer(sa.client_email).setSubject(sa.client_email)
    .setAudience('https://oauth2.googleapis.com/token').setIssuedAt(now).setExpirationTime(now + 3600).sign(key)
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || !j.access_token) throw Object.assign(new Error('The server couldn’t sign in to the database.'), { status: 503 })
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 }
  return cached.token
}

const dec = v => v == null ? null : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? Number(v.integerValue) : 'doubleValue' in v ? v.doubleValue
  : 'booleanValue' in v ? v.booleanValue : 'mapValue' in v ? decFields(v.mapValue.fields || {}) : 'arrayValue' in v ? (v.arrayValue.values || []).map(dec)
  : 'timestampValue' in v ? v.timestampValue : null
const decFields = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, dec(v)]))
const enc = x => x == null ? { nullValue: null } : typeof x === 'string' ? { stringValue: x } : typeof x === 'boolean' ? { booleanValue: x }
  : typeof x === 'number' ? (Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x }) : Array.isArray(x) ? { arrayValue: { values: x.map(enc) } }
  : { mapValue: { fields: encFields(x) } }
const encFields = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, enc(v)]))

async function fs(method, url, body) {
  const r = await fetch(url, { method, headers: { authorization: `Bearer ${await adminToken()}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, json: await r.json().catch(() => ({})) }
}
async function getDoc(path) {
  const r = await fs('GET', `${DOCS()}/${path}`)
  if (r.status === 404) return null
  if (r.status !== 200) throw Object.assign(new Error('Database read failed (' + r.status + ')'), { status: 502 })
  return decFields(r.json.fields || {})
}
/** Sets only the named fields, creating the document if it's missing. */
async function patchDoc(path, data) {
  const mask = Object.keys(data).map(k => 'updateMask.fieldPaths=' + encodeURIComponent(k)).join('&')
  const r = await fs('PATCH', `${DOCS()}/${path}?${mask}`, { fields: encFields(data) })
  return r.status === 200
}
async function createDoc(collection, id, data) {
  const r = await fs('POST', `${DOCS()}/${collection}?documentId=${encodeURIComponent(id)}`, { fields: encFields(data) })
  return r.status === 200
}
async function people() {
  const ids = []
  let pageToken
  do {
    const r = await fs('POST', `${DOCS()}/data/users:listCollectionIds`, { pageSize: 500, ...(pageToken ? { pageToken } : {}) })
    if (r.status !== 200) throw Object.assign(new Error('Couldn’t list people (' + r.status + ')'), { status: 502 })
    ids.push(...(r.json.collectionIds || []))
    pageToken = r.json.nextPageToken
  } while (pageToken)
  return ids
}

/* ---------------- push ---------------- */

/** The server's push keys, made once and kept where only the server can read them. */
async function vapid() {
  let v = await getDoc('config/push')
  if (!v?.publicKey) {
    const k = webpush.generateVAPIDKeys()
    if (!(await createDoc('config', 'push', { publicKey: k.publicKey, privateKey: k.privateKey, at: Date.now() }))) v = await getDoc('config/push')
    else v = k
  }
  if (!v?.publicKey || !v?.privateKey) throw Object.assign(new Error('Couldn’t set up push keys.'), { status: 503 })
  return v
}

/** Sends to each device; returns the ones that still work (a device that's been reset or uninstalled answers 404 or 410). */
async function sendAll(subs, msg, keys, subject) {
  const live = []
  let sent = 0
  for (const s of subs || []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(msg), { TTL: 3 * 3600, urgency: 'normal', vapidDetails: { subject, publicKey: keys.publicKey, privateKey: keys.privateKey } })
      live.push(s); sent++
    } catch (e) {
      if (e?.statusCode !== 404 && e?.statusCode !== 410) live.push(s)
      else console.log('push: dropping a device that no longer accepts reminders')
    }
  }
  return { live, sent }
}

/* ---------------- what to say ---------------- */

function localNow(tz, at = Date.now()) {
  let parts
  try { parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)) }
  catch { parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)) }
  const g = t => parts.find(p => p.type === t)?.value
  return { day: `${g('year')}-${g('month')}-${g('day')}`, min: Number(g('hour')) * 60 + Number(g('minute')) }
}
const toMin = hhmm => { const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null }
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many)

/** The reminder for `kind` given what the app last reported about today, or null when it isn't needed. */
export function message(kind, status, day) {
  const fresh = status?.day === day
  const streak = status?.streak >= 2 ? status.streak : 0
  if (kind === 'weigh') {
    if (fresh && status.weighed) return null
    return { title: 'Weigh-in time', body: 'Step on the scale before you eat or drink, then log it.' + (streak ? ' Your streak: ' + streak + ' days.' : ''), tag: 'sp-weigh', url: '/' }
  }
  if (fresh && status.counts) return null
  if (fresh) {
    const left = (status.left || []).slice(0, 3)
    return { title: plural(Math.max(1, status.need || 1), 'more win', 'more wins') + ' and today counts', body: (left.length ? 'Left: ' + left.join(', ') + '. ' : '') + (streak ? 'Keep your ' + streak + '-day streak going.' : 'Start a streak today.'), tag: 'sp-evening', url: '/' }
  }
  return { title: 'Log today', body: 'Add today’s food and training so it counts' + (streak ? ' toward your ' + streak + '-day streak.' : '.'), tag: 'sp-evening', url: '/' }
}

/** Which reminders are due now for one person's settings: inside two hours after the set time, and not sent yet today. */
export function due(doc, sent, at = Date.now()) {
  const { day, min } = localNow(doc.tz || 'UTC', at)
  const out = []
  for (const kind of ['weigh', 'evening']) {
    const r = doc.reminders?.[kind], t = toMin(r?.time)
    if (!r?.on || t == null || sent?.[kind] === day) continue
    if (min >= t && min < t + 120) out.push({ kind, day })
  }
  return out
}

async function tick(subject) {
  const last = await getDoc('config/pushTick')
  if (last?.at && Date.now() - last.at < 4 * 60_000) return { skipped: true }
  await patchDoc('config/pushTick', { at: Date.now() })
  const keys = await vapid()
  let checked = 0, sent = 0
  for (const uid of await people()) {
    const doc = await getDoc(`data/users/${uid}/push`)
    if (!doc?.subs?.length) continue
    checked++
    const log = (await getDoc(`data/users/${uid}/pushlog`))?.sent || {}
    const todo = due(doc, log)
    if (!todo.length) continue
    let subs = doc.subs
    for (const { kind, day } of todo) {
      const msg = message(kind, doc.status, day)
      if (msg) { const r = await sendAll(subs, msg, keys, subject); sent += r.sent; subs = r.live }
      log[kind] = day
    }
    await patchDoc(`data/users/${uid}/pushlog`, { kind: 'pushlog', sent: log })
    if (subs.length !== doc.subs.length) await patchDoc(`data/users/${uid}/push`, { subs })
  }
  return { checked, sent }
}

async function who(token) {
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST) return decodeJwt(token)
  const { payload } = await jwtVerify(token, JWKS, { issuer: `https://securetoken.google.com/${PROJECT}`, audience: PROJECT })
  return payload
}

export default async function handler(req, res) {
  const what = new URL(req.url, 'http://x').searchParams.get('do')
  const subject = process.env.PUSH_SUBJECT || 'https://' + (req.headers.host || 'setpoint.app')
  try {
    if (!PROJECT) return res.status(503).json({ error: 'Reminders aren’t set up on the server yet.' })
    if (what === 'key' && req.method === 'GET') {
      res.setHeader('cache-control', 'public, max-age=3600')
      return res.status(200).json({ key: (await vapid()).publicKey })
    }
    if (what === 'tick') return res.status(200).json(await tick(subject))
    if (what === 'test' && req.method === 'POST') {
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
      let user
      try { user = await who(token) } catch { return res.status(401).json({ error: 'Sign in again to test reminders.' }) }
      const uid = user.user_id || user.sub
      if (!uid || user.email_verified !== true) return res.status(401).json({ error: 'Confirm your email first.' })
      const doc = await getDoc(`data/users/${uid}/push`)
      if (!doc?.subs?.length) return res.status(400).json({ error: 'Turn reminders on first.' })
      const r = await sendAll(doc.subs, { title: 'Reminders are on', body: 'This is what a Setpoint reminder looks like.', tag: 'sp-test', url: '/' }, await vapid(), subject)
      if (r.live.length !== doc.subs.length) await patchDoc(`data/users/${uid}/push`, { subs: r.live })
      return res.status(200).json({ sent: r.sent })
    }
    return res.status(400).json({ error: 'Unknown request.' })
  } catch (e) {
    console.error('push', e?.message)
    return res.status(e?.status || 500).json({ error: e?.status ? e.message : 'Reminders hit an error.' })
  }
}
