import { h } from 'preact'
import { expected, type Milestone, type Model } from '../goals'
import { addDays, dayDiff, round, shortDate } from '../util'

/** The expected path and the band that counts as on track, start to finish, with the person's own trend on top. */
export function BandChart({ model, end, milestones, actual, height = 190, you = '7-day average', legend = true }: { model: Model; end: string; milestones: Milestone[]; actual?: { d: string; v: number }[]; height?: number; you?: string; legend?: boolean }) {
  const W = 340, H = height, L = 40, R = 12, T = 14, B = 26
  const total = Math.max(1, dayDiff(end, model.start))
  const startV = model.kind === 'weight' ? model.startW : model.startV
  const dir = Math.sign(model.target - startV) || -1
  const steps = 24
  const pts = Array.from({ length: steps + 1 }, (_, i) => {
    const d = addDays(model.start, Math.round(total * i / steps)), e = expected(model, d)
    return { d, mid: startV + dir * e.mid, a: startV + dir * e.low, b: startV + dir * e.high }
  })
  const shown = (actual ?? []).filter(p => p.d >= model.start && p.d <= end)
  const vals = [...pts.flatMap(p => [p.a, p.b]), model.target, startV, ...shown.map(p => p.v)]
  const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.08 || 1
  const y0 = lo - pad, y1 = hi + pad
  const X = (d: string) => L + dayDiff(d, model.start) / total * (W - L - R)
  const Y = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B)
  const band = 'M' + pts.map(p => X(p.d).toFixed(1) + ' ' + Y(p.a).toFixed(1)).join('L') + 'L' + [...pts].reverse().map(p => X(p.d).toFixed(1) + ' ' + Y(p.b).toFixed(1)).join('L') + 'Z'
  const mid = 'M' + pts.map(p => X(p.d).toFixed(1) + ' ' + Y(p.mid).toFixed(1)).join('L')
  const line = shown.length > 1 ? 'M' + shown.map(p => X(p.d).toFixed(1) + ' ' + Y(p.v).toFixed(1)).join('L') : ''
  const ticks = [startV, model.target].map(v => round(v, model.unit === 'kg' ? 1 : 0))
  const label = (model.kind === 'weight' ? 'Expected body weight' : 'Expected ' + model.name.toLowerCase() + (model.measure === 'single' ? ' single' : ' max')) + ', ' + round(startV, 0) + ' to ' + round(model.target, 0) + ' ' + model.unit + ' by ' + shortDate(end)
  return <figure class="band" aria-label={label} role="img">
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" aria-hidden="true">
      {ticks.map(v => <g><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} class="grid" /><text x={L - 6} y={Y(v) + 4} class="ax" text-anchor="end">{v}</text></g>)}
      <path d={band} class="zone" />
      <path d={mid} class="mid" />
      {milestones.map(m => <g><line x1={X(m.day)} x2={X(m.day)} y1={T} y2={H - B} class="tick" /><text x={X(m.day)} y={H - 8} class="ax" text-anchor="middle">{'W' + m.week}</text></g>)}
      {line && <path d={line} class="you" />}
      {shown.length > 0 && <circle cx={X(shown.at(-1)!.d)} cy={Y(shown.at(-1)!.v)} r="4.5" class="dot" />}
      <text x={L} y={H - 8} class="ax">{actual ? 'Start' : 'Now'}</text>
      {!milestones.length && <text x={W - R} y={H - 8} class="ax" text-anchor="end">{shortDate(end)}</text>}
    </svg>
    {legend && <figcaption class="tiny"><span class="key zone" /> on track <span class="key mid" /> expected{shown.length > 1 && <><span class="key you" /> you ({you})</>}</figcaption>}
  </figure>
}
void h
