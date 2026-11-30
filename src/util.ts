export const uid = () => {
  try { return crypto.randomUUID().replace(/-/g, '').slice(0, 16) } catch { return Math.random().toString(36).slice(2) + Date.now().toString(36) }
}

export function todayIn(tz: string, at = Date.now()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
  } catch {
    return new Date(at).toISOString().slice(0, 10)
  }
}
export const dateObj = (d: string) => new Date(d + 'T12:00:00Z')
export function addDays(d: string, n: number) { const x = dateObj(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
export const dayDiff = (a: string, b: string) => Math.round((dateObj(a).getTime() - dateObj(b).getTime()) / 864e5)
/** 0 = Monday … 6 = Sunday */
export const weekdayOf = (d: string) => (dateObj(d).getUTCDay() + 6) % 7
export const mondayOf = (d: string) => addDays(d, -weekdayOf(d))
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
export const WD = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function shortDate(d: string) { return MON[Number(d.slice(5, 7)) - 1] + ' ' + Number(d.slice(8, 10)) }
export function longDate(d: string) { return WEEKDAYS[weekdayOf(d)] + ', ' + shortDate(d) }
export function fullDate(d: string) { return shortDate(d) + ', ' + d.slice(0, 4) }

export const round = (n: number, p = 1) => { const f = 10 ** p; return Math.round(n * f) / f }
export const fmt = (n: number | undefined | null, p = 1) => n == null || !Number.isFinite(n) ? '—' : round(n, p).toLocaleString('en-US')
export const int = (n: number) => Math.round(n).toLocaleString('en-US')
export function clock(sec: number) {
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(r).padStart(2, '0')
}
export function parseClock(v: string) {
  const t = v.trim()
  if (!t) return NaN
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t) * 60
  const p = t.split(':').map(Number)
  if (p.some(n => !Number.isFinite(n))) return NaN
  return p.reduce((a, n) => a * 60 + n, 0)
}
export const num = (v: string) => { const n = Number(String(v).replace(',', '.')); return v.trim() === '' || !Number.isFinite(n) ? undefined : n }
export const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n))
export const plural = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many)
export const keyOf = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

export function niceTicks(lo: number, hi: number, count = 4) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { lo: 0, hi: 1, step: 1, ticks: [0, 1] }
  if (lo === hi) { lo -= 1; hi += 1 }
  const raw = (hi - lo) / count
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || 10 * mag
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step
  const ticks: number[] = []
  for (let v = a; v <= b + step / 2; v += step) ticks.push(round(v, 6))
  return { lo: a, hi: b, step, ticks }
}

export function safeLocal<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) as T : fallback } catch { return fallback }
}
export function saveLocal(key: string, v: unknown) {
  try { if (v === undefined || v === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)) } catch { /* storage unavailable */ }
}

/**
 * A smooth line through points (in drawing coordinates, x increasing) that never overshoots them:
 * monotone cubic (Fritsch–Carlson), as an SVG path string. Canvas takes it through Path2D.
 */
export function smoothPath(p: [number, number][]) {
  const f = (n: number) => n.toFixed(1), n = p.length
  if (!n) return ''
  if (n < 3) return p.map((q, i) => (i ? 'L' : 'M') + f(q[0]) + ' ' + f(q[1])).join('')
  const dx: number[] = [], s: number[] = []
  for (let i = 0; i < n - 1; i++) { dx[i] = p[i + 1][0] - p[i][0]; s[i] = dx[i] ? (p[i + 1][1] - p[i][1]) / dx[i] : 0 }
  const m: number[] = [s[0]]
  for (let i = 1; i < n - 1; i++) m[i] = s[i - 1] * s[i] <= 0 ? 0 : (s[i - 1] + s[i]) / 2
  m[n - 1] = s[n - 2]
  for (let i = 0; i < n - 1; i++) {
    if (!s[i]) { m[i] = 0; m[i + 1] = 0; continue }
    const a = m[i] / s[i], b = m[i + 1] / s[i], h = a * a + b * b
    if (h > 9) { const k = 3 / Math.sqrt(h); m[i] = k * a * s[i]; m[i + 1] = k * b * s[i] }
  }
  let d = 'M' + f(p[0][0]) + ' ' + f(p[0][1])
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3
    d += 'C' + f(p[i][0] + h) + ' ' + f(p[i][1] + m[i] * h) + ' ' + f(p[i + 1][0] - h) + ' ' + f(p[i + 1][1] - m[i + 1] * h) + ' ' + f(p[i + 1][0]) + ' ' + f(p[i + 1][1])
  }
  return d
}
