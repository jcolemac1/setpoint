// Calls Claude for signed-in Setpoint members. The API key lives only in this server's environment.
import { createRemoteJWKSet, jwtVerify, decodeJwt } from 'jose'

const PROJECT = process.env.FIREBASE_PROJECT_ID
const JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'))
const MODELS = { quick: 'claude-haiku-5-5', default: 'claude-sonnet-5-5', complex: 'claude-sonnet-5-5' }
const ANTHROPIC = process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com'
const FIRESTORE = process.env.FIRESTORE_EMULATOR_HOST ? `http://${process.env.FIRESTORE_EMULATOR_HOST}` : 'https://firestore.googleapis.com'

async function who(token) {
  // Local testing against the Firebase emulator only; production always verifies Google's signature.
  if (process.env.FIREBASE_AUTH_EMULATOR_HOST) return decodeJwt(token)
  const { payload } = await jwtVerify(token, JWKS, { issuer: `https://securetoken.google.com/${PROJECT}`, audience: PROJECT })
  return payload
}

const DAILY = Number(process.env.COACH_DAILY_LIMIT || 40)
const DOCS = () => `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents`

/** Count this call against the person's daily allowance. Written as the person, so the database rules guarantee the count only goes up. */
async function spend(token, uid) {
  const day = String(Math.floor(Date.now() / 86400000))
  const path = `usage/${uid}/days/${day}`
  const r = await fetch(`${DOCS()}/${path}`, { headers: { authorization: `Bearer ${token}` } })
  const used = r.ok ? Number((await r.json()).fields?.count?.integerValue || 0) : r.status === 404 ? 0 : NaN
  if (!Number.isFinite(used)) return { ok: false, status: 503, error: 'Couldn’t check your coach allowance. Try again in a minute.' }
  if (used >= DAILY) return { ok: false, status: 429, error: 'You’ve used today’s ' + DAILY + ' coach requests. They reset at midnight UTC.' }
  const w = await fetch(`${DOCS()}:commit`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ writes: [{ update: { name: `projects/${PROJECT}/databases/(default)/documents/${path}`, fields: {} }, updateMask: { fieldPaths: [] }, updateTransforms: [{ fieldPath: 'count', increment: { integerValue: '1' } }] }] }),
  })
  if (!w.ok) return { ok: false, status: 503, error: 'Couldn’t check your coach allowance. Try again in a minute.' }
  return { ok: true, left: DAILY - used - 1 }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  if (!PROJECT || !process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: 'The coach isn’t set up on the server yet.' })
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  let user
  try { user = await who(token) } catch { return res.status(401).json({ error: 'Sign in again to use the coach.' }) }
  if (!user?.email || user.email_verified !== true) return res.status(401).json({ error: 'Confirm your email to use the coach.' })
  const allowance = await spend(token, user.user_id || user.sub)
  if (!allowance.ok) return res.status(allowance.status).json({ error: allowance.error, code: allowance.status === 429 ? 'quota' : 'unavailable' })

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {})
  const prompt = String(body.prompt || '').slice(0, 60000)
  if (!prompt) return res.status(400).json({ error: 'Nothing to ask.' })
  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 4)
    .filter(i => /^image\/(jpeg|png|webp|gif)$/.test(i?.media_type) && typeof i.data === 'string' && i.data.length < 7_000_000)
  const tier = MODELS[body.tier] ? body.tier : 'default'
  const content = [
    ...images.map(i => ({ type: 'image', source: { type: 'base64', media_type: i.media_type, data: i.data } })),
    { type: 'text', text: body.json ? prompt + '\n\nReply with valid JSON only, no code fences or commentary.' : prompt },
  ]
  const r = await fetch(ANTHROPIC + '/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: process.env.CLAUDE_MODEL_OVERRIDE || MODELS[tier], max_tokens: tier === 'complex' ? 4000 : 2000, messages: [{ role: 'user', content }] }),
  })
  const out = await r.json().catch(() => ({}))
  const msg = String(out?.error?.message || '')
  if (!r.ok) console.error('Anthropic', r.status, msg)
  // Out of credits or over the Console spend limit: that's the owner's to fix, not something to show members.
  if (!r.ok && /credit balance|billing|usage limit|spend limit/i.test(msg)) return res.status(503).json({ error: 'The coach is paused for now. Logging and everything else still work.', code: 'paused' })
  if (r.status === 429 || r.status === 529) return res.status(429).json({ error: 'Claude is busy. Try again in a minute.' })
  if (!r.ok) return res.status(502).json({ error: msg ? 'Claude: ' + msg : 'Claude couldn’t answer.' })
  const text = (out.content || []).filter(c => c.type === 'text').map(c => c.text).join('').trim()
  if (!body.json) return res.status(200).json({ text })
  const m = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/)
  try { return res.status(200).json({ text, json: m ? JSON.parse(m[0]) : undefined }) } catch { return res.status(200).json({ text }) }
}
