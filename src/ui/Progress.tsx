import { h } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import { S, history, saveWeek, sortedDays, today, unit } from '../store'
import { avgSeries, goalStatus, totals, weekStats, weightSeries, weeklyRate } from '../stats'
import { bestByDay, TRACKED } from '../progression'
import { convert } from '../units'
import { addDays, clock, fmt, fullDate, mondayOf, round, shortDate } from '../util'
import { weeklyReview } from '../coach'
import { LineChart, type Pt } from './Chart'
import { Bar, Seg, Spinner, useAsync } from './kit'
import { CheckinSheet } from './LogSheets'
import { IChart, IScale, ISpark } from '../icons'
import { ConsistencyCard, GoalsCard, PlateauCard, ReportCard, TestCard, VolumeCard } from './Insights'
import { PhotosCard } from './Body'
import { FormCard } from './FormCheck'
import { SnapshotCard } from './Snapshot'
import { liftPace, nutriList } from '../insights'

type Metric = 'weight' | 'avg' | 'waist' | 'bench' | 'squat' | 'ohp' | 'benchS' | 'squatS' | 'mile' | 'pace' | 'ldl' | 'hdl' | 'tg' | 'cal' | 'protein' | 'cardio' | 'tdee' | 'ready' | 'shoulders' | 'chest' | 'arm' | 'thigh' | 'hips' | 'sw'
const METRICS: [Metric, string][] = [['avg', 'Weight (7-day)'], ['weight', 'Weigh-ins'], ['bench', 'Bench est. max'], ['squat', 'Squat est. max'], ['benchS', 'Bench singles'], ['squatS', 'Squat singles'], ['ohp', 'Press est. max'], ['mile', 'Mile'], ['pace', 'Run pace'], ['cardio', 'Cardio min/wk'], ['tdee', 'Calories burned'], ['cal', 'Calories'], ['protein', 'Protein'], ['ready', 'Readiness'], ['ldl', 'LDL'], ['hdl', 'HDL'], ['tg', 'Triglycerides']]
const BODY: [Metric, string][] = [['avg', 'Weight (7-day)'], ['waist', 'Waist'], ['sw', 'Shoulder : waist'], ['shoulders', 'Shoulders'], ['chest', 'Chest'], ['arm', 'Arm'], ['thigh', 'Thigh'], ['hips', 'Hips']]
type Section = 'overview' | 'training' | 'body' | 'reports'

export function Progress() {
  const [sec, setSec] = useState<Section>('overview')
  const [ck, setCk] = useState<string | null>(null)
  const [more, setMore] = useState(10)
  const t = today()
  const checkins = sortedDays().filter(d => d.checkin).reverse()
  const u = unit()
  return <div>
    <div style="margin-bottom:12px"><Seg label="Progress section" value={sec} onChange={setSec} options={[['overview', 'Overview'], ['training', 'Training'], ['body', 'Body'], ['reports', 'Reports']]} /></div>
    {sec === 'overview' && <><GoalsCard /><ConsistencyCard /><SnapshotCard /><Trends metrics={METRICS} initial="avg" /><WeeklyReview /></>}
    {sec === 'training' && <><PlateauCard /><VolumeCard /><TestCard /><FormCard /></>}
    {sec === 'body' && <>
      <SnapshotCard />
      <Trends metrics={BODY} initial="avg" title="Body" />
      <PhotosCard />
      <section class="card">
        <div class="head"><IScale /><h2>Check-ins</h2><button class="btn slim" onClick={() => setCk(t)}>Add</button></div>
        {checkins.length ? <div class="list">{checkins.slice(0, more).map(d => {
          const c = d.checkin!
          const bits = [c.weight != null ? round(convert(c.weight, c.unit, u), 1) + ' ' + u : '', c.waist != null ? 'waist ' + c.waist + ' ' + c.lenUnit : '', c.shoulders != null ? 'shoulders ' + c.shoulders : '', c.arm != null ? 'arm ' + c.arm : '', c.ldl != null ? 'LDL ' + c.ldl : '', c.hdl != null ? 'HDL ' + c.hdl : '', c.tg != null ? 'TG ' + c.tg : ''].filter(Boolean)
          return <button class="item" onClick={() => setCk(d.day)}><span class="t"><b>{fullDate(d.day)}</b><small>{bits.join(' · ') || c.notes}</small></span></button>
        })}</div> : <p class="empty">Weigh-ins, measurements and lipid panels appear here.</p>}
        {checkins.length > more && <button class="link" onClick={() => setMore(more + 20)}>Show more</button>}
      </section>
    </>}
    {sec === 'reports' && <ReportCard />}
    {ck && <CheckinSheet day={ck} onClose={() => setCk(null)} />}
  </div>
}

function Trends({ metrics, initial, title = 'Trends' }: { metrics: [Metric, string][]; initial: Metric; title?: string }) {
  const u = unit()
  const [metric, setMetric] = useState<Metric>(initial)
  const [range, setRange] = useState<'4w' | '12w' | 'block' | 'all'>('4w')
  const plan = S.plan
  const t = today()
  const data = useMemo(() => series(metric, u), [metric, S.version])
  const first = data.pts[0]?.d ?? t
  const from = range === '4w' ? addDays(t, -27) : range === '12w' ? addDays(t, -83) : range === 'block' && plan ? plan.start : first
  const to = range === 'block' && plan ? plan.end : t
  const wg = plan?.goals.find(g => g.metric === 'weight')
  let goal: number | undefined, guide: Pt[] | undefined
  if ((metric === 'avg' || metric === 'weight') && wg) {
    goal = convert(wg.target, plan!.unit, u)
    if (range === 'block' && wg.start && !wg.band) guide = [{ d: plan!.start, v: convert(wg.start, plan!.unit, u) }, { d: wg.by || plan!.end, v: goal }]
  }
  const lg = plan?.goals.find(g => g.metric === 'lift' && !g.milestone && ((metric.startsWith('bench') && g.lift === 'bench') || (metric.startsWith('squat') && g.lift === 'squat')))
  if (lg) goal = convert(lg.target, plan!.unit, u)
  const mg = plan?.goals.find(g => g.metric === 'mile')
  if (metric === 'mile' && mg) goal = mg.target
  const lp = lg && (metric === 'bench' || metric === 'squat') ? liftPace(metric, goal!, lg.by, u) : null
  if (lp?.now != null && lp.projected != null && lg?.by && (range === 'block' || range === 'all')) guide = [{ d: data.pts.at(-1)?.d ?? t, v: lp.now }, { d: lg.by, v: lp.projected }]

  return <section class="card">
    <div class="head"><IChart /><h2>{title}</h2></div>
    <div class="chips" role="tablist" aria-label="Metric">{metrics.map(([m, l]) => <button role="tab" aria-selected={metric === m} class={'chip' + (metric === m ? ' on' : '')} onClick={() => setMetric(m)}>{l}</button>)}</div>
    <div style="margin:12px 0 6px"><Seg label="Range" value={range} onChange={setRange} options={[['4w', '4 weeks'], ['12w', '12 weeks'], ...(plan ? [['block', 'Block'] as ['block', string]] : []), ['all', 'All']]} /></div>
    <LineChart pts={data.pts} from={from} to={to} goal={goal} guide={guide} zero={data.zero} unit={data.unit} label={metrics.find(m => m[0] === metric)![1]} fmtV={data.fmt}
      dots={data.dots} tag={data.tag} detail={data.detail} goalFit={!((metric === 'avg' || metric === 'weight') && (range === '4w' || range === '12w'))} />
    {data.note && <p class="tiny" style="margin-top:6px">{data.note}</p>}
    {lp && guide && <p class="tiny">Dotted line: your current trend projected to {shortDate(lg!.by!)}.</p>}
  </section>
}

function series(m: Metric, u: 'lb' | 'kg'): { pts: Pt[]; unit: string; fmt?: (v: number) => string; note?: string; zero?: boolean; dots?: Pt[]; tag?: string; detail?: (p: Pt) => string | undefined } {
  const days = sortedDays()
  const ck = (k: 'ldl' | 'hdl' | 'tg') => days.filter(d => d.checkin?.[k] != null).map(d => ({ d: d.day, v: d.checkin![k]! }))
  const lift = (id: string, mode: 'e1rm' | 'single') => bestByDay(history(), TRACKED.find(t => t.id === id)!.keys, u, mode)
  switch (m) {
    case 'weight': return { pts: weightSeries(u), unit: u }
    case 'avg': {
      // The average moves slowly by design, so the raw weigh-ins show as faint dots and the headline names the day's own number.
      const raw = weightSeries(u), byDay = new Map(raw.map(p => [p.d, p.v]))
      return {
        pts: avgSeries(u).map(p => ({ d: p.d, v: p.v })), unit: u, dots: raw, tag: '7-day avg',
        detail: p => byDay.has(p.d) ? 'weighed ' + fmt(byDay.get(p.d)!) + ' ' + u : undefined,
        note: 'Line: average of the weigh-ins in the 7 days ending each point. Faint dots: each weigh-in.',
      }
    }
    case 'waist': case 'shoulders': case 'chest': case 'arm': case 'thigh': case 'hips': return { pts: days.filter(d => d.checkin?.[m] != null).map(d => ({ d: d.day, v: d.checkin![m]! })), unit: S.profile?.lenUnit || 'in' }
    case 'sw': return { pts: days.filter(d => d.checkin?.shoulders && d.checkin?.waist).map(d => ({ d: d.day, v: round(d.checkin!.shoulders! / d.checkin!.waist!, 3) })), unit: '', fmt: v => v.toFixed(2), note: 'Shoulder circumference divided by waist. Higher means a stronger V-taper.' }
    case 'tdee': return { pts: nutriList().map(n => ({ d: n.day, v: n.tdee })), unit: 'kcal', note: 'Estimated daily burn from each weekly check-in.' }
    case 'ready': return { pts: days.filter(d => d.readiness).map(d => ({ d: d.day, v: d.readiness!.score })), unit: '', zero: true, note: 'Pre-session readiness, 0–100.' }
    case 'bench': return { pts: lift('bench', 'e1rm'), unit: u, note: 'Best estimated one-rep max per session (working sets of 10 or fewer, Epley).' }
    case 'squat': return { pts: lift('squat', 'e1rm'), unit: u, note: 'Best estimated one-rep max per session (working sets of 10 or fewer, Epley).' }
    case 'ohp': return { pts: lift('ohp', 'e1rm'), unit: u }
    case 'benchS': return { pts: lift('bench', 'single'), unit: u, note: 'Heaviest single per session.' }
    case 'squatS': return { pts: lift('squat', 'single'), unit: u, note: 'Heaviest single per session.' }
    case 'mile': return { pts: days.flatMap(d => d.cardio.filter(c => c.mileTest).map(c => ({ d: d.day, v: c.seconds }))), unit: '', fmt: v => clock(v), note: 'Timed mile tests only.' }
    case 'pace': {
      const dist = S.profile?.distUnit || 'mi'
      return { pts: days.flatMap(d => d.cardio.filter(c => c.miles && c.miles >= 0.25 && /run|jog|mile/i.test(c.activity)).map(c => ({ d: d.day, v: round(c.seconds / (dist === 'km' ? c.miles! * 1.609344 : c.miles!), 0) }))), unit: '/' + dist, fmt: v => clock(v), note: 'Runs with a distance. Lower is faster.' }
    }
    case 'cardio': {
      const weeks = new Map<string, number>()
      for (const d of days) { const k = mondayOf(d.day); weeks.set(k, (weeks.get(k) ?? 0) + d.cardio.reduce((n, c) => n + c.seconds / 60, 0)) }
      return { pts: [...weeks.entries()].sort().map(([d, v]) => ({ d, v: Math.round(v) })), unit: 'min', note: 'Total cardio minutes per week (plotted on Mondays).', zero: true }
    }
    case 'cal': return { pts: days.filter(d => d.foodDone).map(d => ({ d: d.day, v: Math.round(totals(d).calories) })), unit: 'kcal', note: 'Days marked complete only.', zero: true }
    case 'protein': return { pts: days.filter(d => d.foodDone).map(d => ({ d: d.day, v: Math.round(totals(d).protein) })), unit: 'g', note: 'Days marked complete only.', zero: true }
    case 'ldl': case 'hdl': case 'tg': return { pts: ck(m), unit: 'mg/dL' }
  }
}

function WeeklyReview() {
  const t = today()
  const [mon, setMon] = useState(mondayOf(addDays(t, -1)))
  const a = useAsync()
  const doc = S.weeks.get(mon)
  const ws = weekStats(mon)
  if (S.profile?.coach === false && !doc) return null
  return <section class="card">
    <div class="head"><ISpark /><h2>Weekly review</h2>
      <select class="input" style="width:auto;min-height:44px;flex:none" aria-label="Week" value={mon} onChange={e => setMon((e.target as HTMLSelectElement).value)}>
        {Array.from({ length: 8 }, (_, i) => mondayOf(addDays(t, -7 * i))).map(m => <option value={m}>Wk of {shortDate(m)}</option>)}
      </select></div>
    <p class="tiny" style="margin-bottom:10px">{ws.lifts} sessions · {ws.cardioMin} cardio min · {ws.weighIns} weigh-ins · {ws.foodDays} complete food days{ws.avgCalories ? ' · avg ' + ws.avgCalories + ' kcal, ' + ws.avgProtein + ' g protein' : ''}</p>
    {doc && <div class="note coach">{doc.text}</div>}
    {S.rt?.sample && S.profile?.coach !== false && <button class="btn block" style="margin-top:12px" disabled={a.busy} onClick={() => a.run(async () => { const text = await weeklyReview(mon); if (text) await saveWeek({ kind: 'week', week: mon, text, at: Date.now(), by: 'Claude' }) })}>{a.busy ? <Spinner /> : <ISpark size={18} />}{doc ? 'Rewrite review' : 'Write this week’s review'}</button>}
    {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
  </section>
}
