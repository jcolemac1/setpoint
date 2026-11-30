import { h } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { niceTicks, shortDate, fmt } from '../util'

export interface Pt { d: string; v: number }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const t = (d: string) => Date.parse(d + 'T12:00:00Z')

/**
 * dots: faint extra points drawn under the line (the raw weigh-ins behind a 7-day average).
 * goalFit: false keeps the goal from stretching the scale; an off-scale goal shows as a label at the edge.
 * tag: what the unhovered headline value is ("latest" by default). detail: extra text for the headline point.
 */
export function LineChart({ pts, from, to, goal, guide, unit, label, fmtV = (v: number) => fmt(v), invertGood, zero, dots, goalFit = true, tag = 'latest', detail }: { pts: Pt[]; from: string; to: string; goal?: number; guide?: Pt[]; unit: string; label: string; fmtV?: (v: number) => string; invertGood?: boolean; zero?: boolean; dots?: Pt[]; goalFit?: boolean; tag?: string; detail?: (p: Pt) => string | undefined }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 340, h: 220 })
  const [hover, setHover] = useState<Pt | null>(null)
  useEffect(() => {
    const el = box.current; if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth || 340, h: el.clientHeight || 220 }))
    ro.observe(el); return () => ro.disconnect()
  }, [])
  const shown = pts.filter(p => p.d >= from && p.d <= to)
  const extra = (dots ?? []).filter(p => p.d >= from && p.d <= to)
  const vals = [...shown.map(p => p.v), ...extra.map(p => p.v), ...(guide ?? []).filter(p => p.d >= from && p.d <= to).map(p => p.v), ...(goal != null && goalFit ? [goal] : []), ...(zero ? [0] : [])]
  const W = size.w, H = size.h, L = 46, R = 14, T = 12, B = 28
  if (!vals.length) return <div class="fig" ref={box} style="display:grid;place-items:center"><p class="muted small">Nothing logged in this range yet.</p></div>
  const nt = niceTicks(Math.min(...vals), Math.max(...vals), H < 200 ? 3 : 4)
  const x0 = t(from), x1 = Math.max(t(to), x0 + 864e5)
  const X = (d: string) => L + (t(d) - x0) / (x1 - x0) * (W - L - R)
  const Y = (v: number) => T + (1 - (v - nt.lo) / (nt.hi - nt.lo || 1)) * (H - T - B)
  const path = (ps: Pt[]) => ps.map((p, i) => (i ? 'L' : 'M') + X(p.d).toFixed(1) + ' ' + Y(p.v).toFixed(1)).join('')
  const span = (x1 - x0) / 864e5
  const nx = W < 420 ? 3 : 5
  const xt = Array.from({ length: nx }, (_, i) => new Date(x0 + (x1 - x0) * i / (nx - 1)).toISOString().slice(0, 10))
  const last = shown.at(-1)
  const pick = (e: PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect(), px = e.clientX - r.left
    let best: Pt | null = null, bd = Infinity
    for (const p of shown) { const dd = Math.abs(X(p.d) - px); if (dd < bd) { bd = dd; best = p } }
    setHover(bd < 40 ? best : null)
  }
  const show = hover ?? last
  const more = show && detail?.(show)
  const goalOn = goal != null && goal >= nt.lo && goal <= nt.hi
  void invertGood
  return <div>
    {show && <p class="small" style="margin-bottom:2px"><b class="mid">{fmtV(show.v)}</b><span class="unit">{unit}</span> <span class="tiny">{shortDate(show.d)}{hover ? '' : ' · ' + tag}{more ? ' · ' + more : ''}</span></p>}
    <div class="fig" ref={box}>
      <svg role="img" aria-label={label + ': ' + shown.length + ' points from ' + shortDate(from) + ' to ' + shortDate(to) + (last ? ', latest ' + fmtV(last.v) + ' ' + unit : '')} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setHover(null)}>
        {nt.ticks.map(v => <g><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="#2a2925" /><text x={L - 8} y={Y(v) + 4} text-anchor="end">{fmtV(v)}</text></g>)}
        {xt.map((d, i) => <text x={X(d)} y={H - 8} text-anchor={i === 0 ? 'start' : i === nx - 1 ? 'end' : 'middle'}>{span > 150 ? MON[Number(d.slice(5, 7)) - 1] + ' ’' + d.slice(2, 4) : shortDate(d)}</text>)}
        {goal != null && !goalOn && <text x={L + 6} y={goal < nt.lo ? H - B - 6 : T + 12} text-anchor="start" style="fill:#eeb63c">goal {fmtV(goal)} {goal < nt.lo ? '↓' : '↑'}</text>}
        {goal != null && goalOn && <g><line x1={L} x2={W - R} y1={Y(goal)} y2={Y(goal)} stroke="#eeb63c" stroke-dasharray="5 5" opacity=".75" /><text x={W - R} y={Y(goal) - 6} text-anchor="end" style="fill:#eeb63c">goal {fmtV(goal)}</text></g>}
        {guide && guide.length > 1 && <path d={path(guide)} fill="none" stroke="#8f8b80" stroke-width="1.5" stroke-dasharray="3 5" />}
        {extra.map(p => <circle cx={X(p.d)} cy={Y(p.v)} r={2.5} fill="#fac950" opacity=".5" />)}
        {shown.length > 1 && <path d={path(shown)} fill="none" stroke="#fac950" stroke-width="2.5" stroke-linejoin="round" />}
        {shown.map(p => <circle cx={X(p.d)} cy={Y(p.v)} r={shown.length > 60 ? 1.8 : 3.5} fill="#fac950" />)}
        {hover && <line x1={X(hover.d)} x2={X(hover.d)} y1={T} y2={H - B} stroke="#bcb8ad" stroke-width="1" />}
      </svg>
    </div>
  </div>
}
