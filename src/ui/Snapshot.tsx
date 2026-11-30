/**
 * The weight snapshot on Progress: the change over a window as the headline, and a chart
 * zoomed to that change alone, so a real drop looks like one. Shares as a card that prints
 * the change, never the weight.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { S, emit, unit } from '../store'
import { weightSeries } from '../stats'
import { defaultPeriod, rangeText, signed, snapPeriods, snapshot, spanText, SNAP_NAME, type SnapPeriod, type Snapshot } from '../snapshot'
import { snapshotData } from '../cards'
import { dayDiff, fmt, niceTicks, shortDate, smoothPath } from '../util'
import { Seg } from './kit'
import { IShare, ITrophy } from '../icons'

export function SnapshotCard() {
  const u = unit()
  const periods = useMemo(() => snapPeriods(u), [S.version, u])
  const [pick, setPick] = useState<SnapPeriod | null>(null)
  const period = pick && periods.includes(pick) ? pick : defaultPeriod(u, periods)
  const s = useMemo(() => snapshot(period, u), [period, S.version, u])
  if (!weightSeries(u).length) return null
  return <section class="card hero snap">
    <div class="head"><ITrophy /><h2>Snapshot</h2></div>
    <Seg label="Snapshot period" value={period} onChange={setPick} options={periods.map(p => [p, SNAP_NAME[p]] as [SnapPeriod, string])} />
    {'empty' in s ? <p class="muted small" style="margin-top:14px">{s.empty}</p> : <Body s={s} periods={periods} />}
  </section>
}

function Body({ s, periods }: { s: Snapshot; periods: SnapPeriod[] }) {
  const u = s.unit, flat = Math.abs(s.change) < 0.1
  const longer = periods.slice(periods.indexOf(s.period) + 1).find(p => { const x = snapshot(p, u); return !('empty' in x) && x.days > s.days })
  const left = s.target != null ? (s.to.v - s.target) * s.dir * -1 : undefined
  const tiles: [string, string][] = [
    ...(s.perWeek != null ? [[signed(s.perWeek) + ' ' + u, 'per week'] as [string, string]] : [[String(s.count), s.count === 1 ? 'weigh-in' : 'weigh-ins'] as [string, string]]),
    [signed(s.pct) + '%', 'body weight'],
    ...(left != null ? [left > 0 ? [fmt(left) + ' ' + u, 'to ' + fmt(s.target) + ' ' + u] as [string, string] : ['Reached', 'goal ' + fmt(s.target) + ' ' + u] as [string, string]] : []),
  ]
  return <>
    <div class="snaphero" aria-label={(flat ? 'No change' : signed(s.change) + ' ' + u) + ' ' + spanText(s.days)}>
      <span class={'n' + (s.good ? ' good' : '')}>{flat ? '±0' : signed(s.change)}</span><span class="u">{u}</span><span class="tail">{spanText(s.days)}</span>
    </div>
    <p class="tiny">{fmt(s.from.v)} → {fmt(s.to.v)} {u} · {rangeText(s.from.d, s.to.d)}{s.from.declared ? ' · from your plan’s starting weight' : ''}</p>
    <SnapChart s={s} />
    <div class="snapstats">{tiles.map(([v, l]) => <div><b>{v}</b><span>{l}</span></div>)}</div>
    {s.good
      ? <><button class="btn primary block" onClick={() => { S.moment = snapshotData(s); emit() }}><IShare />Share snapshot</button>
        <p class="tiny" style="margin-top:8px">The card shows the change and the dates. Your weight stays off it.</p></>
      : <p class="tiny">{flat ? 'Holding steady.' : (s.dir < 0 ? 'Up' : 'Down') + ' a little here.'} The scale swings 1–3 {u} day to day with water, salt and food in transit, so a short window can hide real progress. {longer ? SNAP_NAME[longer] + ' shows more of the trend.' : 'Keep weighing in and the trend shows through.'}</p>}
  </>
}

function SnapChart({ s }: { s: Snapshot }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 340, h: 150 })
  useEffect(() => {
    const el = box.current; if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth || 340, h: el.clientHeight || 150 }))
    ro.observe(el); return () => ro.disconnect()
  }, [])
  const W = size.w, H = size.h, L = 34, R = 12, T = 10, B = 24
  const rel = s.pts.map(p => ({ x: dayDiff(p.d, s.from.d), v: p.v - s.from.v }))
  const vs = rel.map(p => p.v)
  const nt = niceTicks(Math.min(0, ...vs), Math.max(0, ...vs), 3)
  const X = (d: number) => L + d / Math.max(1, s.days) * (W - L - R)
  const Y = (v: number) => T + (1 - (v - nt.lo) / (nt.hi - nt.lo || 1)) * (H - T - B)
  const pts = rel.map(p => [X(p.x), Y(p.v)] as [number, number])
  const line = smoothPath(pts), first = pts[0], last = pts[pts.length - 1]
  const area = line + 'L' + last[0].toFixed(1) + ' ' + (H - B) + 'L' + first[0].toFixed(1) + ' ' + (H - B) + 'Z'
  const tick = (v: number) => v === 0 ? '0' : signed(v)
  return <div class="snapfig" ref={box}>
    <svg role="img" aria-label={'Change from ' + shortDate(s.from.d) + ': ' + rel.map(p => tick(p.v)).join(', ') + ' ' + s.unit}>
      <defs><linearGradient id="snapfill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#eeb63c" stop-opacity=".38" /><stop offset="1" stop-color="#eeb63c" stop-opacity="0" /></linearGradient></defs>
      {nt.ticks.map(v => <g><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke={v === 0 ? '#5a5750' : '#2a2925'} stroke-dasharray={v === 0 ? '4 5' : undefined} /><text x={L - 6} y={Y(v) + 4} text-anchor="end">{tick(v)}</text></g>)}
      <path d={area} fill="url(#snapfill)" />
      <path d={line} fill="none" stroke="#fac950" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />
      {pts.slice(1, -1).map(p => <circle cx={p[0]} cy={p[1]} r="2.6" fill="#fac950" />)}
      <circle cx={first[0]} cy={first[1]} r="4.5" fill="#181816" stroke="#fac950" stroke-width="2" />
      <circle cx={last[0]} cy={last[1]} r="6" fill="#eeb63c" stroke="#181816" stroke-width="2.5" />
      <text x={L} y={H - 6} text-anchor="start">{shortDate(s.from.d)}</text>
      <text x={W - R} y={H - 6} text-anchor="end">{shortDate(s.to.d)}</text>
    </svg>
  </div>
}
