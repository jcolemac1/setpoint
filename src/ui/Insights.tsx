import { h } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import type { Plan, ReportDoc, TestPlan } from '../types'
import { S, col, history, savePlan, saveProfile, sortedDays, today, toast, unit, write } from '../store'
import { goalStatus, latestWeight, totals, weeklyRate } from '../stats'
import { phaseFor } from '../plan'
import { convert } from '../units'
import { applyFix, planFix, reportText, type PlanFix } from '../coach'
import { blockStats, liftPace, plateaus, scoreHistory, testPlan, volumeTargets, weekScore, weekVolume, weightPace, type BlockStats, type Stall } from '../insights'
import { DEFAULT_VOLUME, MUSCLES, type Muscle } from '../muscles'
import { addDays, clock, dayDiff, fmt, fullDate, mondayOf, num, round, shortDate, uid } from '../util'
import { Bar, Field, Seg, Sheet, Spinner, useAsync } from './kit'
import { IBar, IChart, IDownload, IEdit, INote, ISpark, IStar, ITrash, ITrophy } from '../icons'

/* ---------------- goals with pacing ---------------- */
export function GoalsCard() {
  const plan = S.plan, u = unit()
  if (!plan?.goals.length) return null
  const rate = weeklyRate()
  const lw = latestWeight(u).last
  return <section class="card hero">
    <div class="head"><ITrophy /><h2>Goals</h2><span class="tiny">by {fullDate(plan.end)}</span></div>
    {plan.goals.map(g => {
      const s = goalStatus(g, u)
      const tgt = g.metric === 'weight' || g.metric === 'lift' ? convert(g.target, plan.unit, u) : g.target
      const target = g.metric === 'mile' ? clock(g.target) : g.metric === 'weight' || g.metric === 'lift' ? round(tgt, 1) + ' ' + u : String(g.target)
      const pace = g.metric === 'lift' ? liftPace(g.lift || '', tgt, g.by, u) : g.metric === 'weight' ? weightPace(tgt, g.by, g.start != null ? convert(g.start, plan.unit, u) : undefined, u) : null
      return <div class="goalrow">
        <div class="spread"><b>{g.label}</b><span class="nowrap">{s.currentText} → <b>{target}</b></span></div>
        {s.pct != null && <Bar value={s.pct * 100} max={100} label={g.label + ' progress'} />}
        <div class="tiny">{s.done ? 'Reached. ' : ''}{s.detail}{g.metric === 'weight' && lw && s.detail === '7-day average' ? ' · last weigh-in ' + fmt(lw.v) + ' ' + u + ', ' + shortDate(lw.d) : ''}{g.by ? ' · target ' + shortDate(g.by) : ''}{g.metric === 'weight' && rate != null ? ' · trend ' + (rate > 0 ? '+' : '') + round(rate, 2) + ' ' + u + '/week' : ''}</div>
        {pace && pace.status !== 'done' && <div class={'pace ' + pace.status}>{pace.text}</div>}
      </div>
    })}
  </section>
}

/* ---------------- consistency ---------------- */
export function ConsistencyCard({ compact }: { compact?: boolean }) {
  const mon = mondayOf(today())
  const ws = useMemo(() => weekScore(mon), [S.version])
  const hist = useMemo(() => scoreHistory(8), [S.version])
  let streak = 0
  for (const x of [...hist].reverse().slice(1)) { if ((x.s ?? 0) >= 80) streak++; else break }
  if (ws.score == null) return null
  if (compact) return <div class="spread small"><span class="muted">This week’s consistency</span><b class={ws.score >= 80 ? 'good' : ''}>{ws.score}</b></div>
  return <section class="card">
    <div class="head"><IStar /><h2>Consistency</h2>{streak > 0 && <span class="pill gold">{streak} {streak === 1 ? 'week' : 'weeks'} at 80+</span>}</div>
    <div class="spread"><div><span class="big">{ws.score}</span><span class="unit">this week so far</span></div>
      <div class="spark" role="img" aria-label={'Last 8 weeks: ' + hist.map(x => x.s ?? 'none').join(', ')}>{hist.map(x => <i style={{ height: Math.max(4, (x.s ?? 0) * 0.44) + 'px' }} class={(x.s ?? 0) >= 80 ? 'hi' : ''} />)}</div></div>
    <div class="stack" style="margin-top:12px">{ws.parts.map(p => <div class="macro wide"><span>{p.label}</span><Bar value={p.value * 100} max={100} label={p.label} /><span class="tiny nowrap">{p.detail}</span></div>)}</div>
    <p class="tiny" style="margin-top:10px">Weighted: training 35, cardio 20, food logged 15, protein 15, weigh-ins 10, readiness checks 5. A missed day costs a little; a missed week costs a lot.</p>
  </section>
}

/* ---------------- plateau watch ---------------- */
export function PlateauCard() {
  const u = unit()
  const { watched, stalls } = useMemo(() => plateaus(u), [S.version])
  const [fix, setFix] = useState(false)
  if (!S.plan) return null
  return <section class={'card' + (stalls.length ? ' hero' : '')}>
    <div class="head"><IChart /><h2>Plateau watch</h2>{stalls.length > 0 && <span class="pill warn">{stalls.length} stalled</span>}</div>
    {stalls.length ? stalls.map(s => <div class="goalrow">
      <div class="spread"><b>{s.name}</b><span class="tiny nowrap">best {s.best} vs {s.prevBest} {u}</span></div>
      <p class="tiny">No new estimated max in 3 weeks ({s.sessions} sessions in 6 weeks).</p>
      <ul class="small tight">{s.signals.map(x => <li>{x}</li>)}</ul>
    </div>) : <p class="small muted">No stalls. A lift is flagged when its best estimated max in the last 3 weeks doesn’t beat the 3 weeks before.</p>}
    {!stalls.length && watched.length > 0 && <p class="tiny" style="margin-top:6px">Watching {watched.map(w => w.name + (w.best ? ' (' + w.best + ')' : '')).join(', ')}.</p>}
    {S.rt?.sample && S.profile?.coach !== false && <button class={'btn block' + (stalls.length ? ' primary' : '')} style="margin-top:12px" onClick={() => setFix(true)}><ISpark size={18} />{stalls.length ? 'Ask Claude for a fix' : 'Ask Claude to review my program'}</button>}
    {fix && <FixSheet stalls={stalls} onClose={() => setFix(false)} />}
  </section>
}

function FixSheet({ stalls, onClose }: { stalls: Stall[]; onClose: () => void }) {
  const a = useAsync()
  const [fix, setFix] = useState<PlanFix | null>(null)
  const res = useMemo(() => fix && S.plan ? applyFix(S.plan, fix) : null, [fix])
  useEffect(() => { run() }, [])
  function run() {
    a.run(async () => {
      const t = today(), u = unit()
      const ready = sortedDays().filter(d => d.day >= addDays(t, -14) && d.readiness).map(d => d.readiness!)
      const food = sortedDays().filter(d => d.day >= addDays(t, -14) && d.foodDone).map(d => Math.round(totals(d).calories))
      setFix(await planFix(stalls.map(s => ({ lift: s.name, best_last_3_weeks: s.best, best_3_weeks_before: s.prevBest, signals: s.signals })), {
        weight_change_per_week: weeklyRate(), unit: u, readiness_last_14_days: ready.map(r => ({ score: r.score, sleep: r.sleep })),
        complete_day_calories_last_14: food, calorie_target: phaseFor(S.plan, t)?.targets?.calories ?? null,
        weekly_sets_by_muscle: weekVolume(mondayOf(t), 3).map(v => v.m + ' ' + v.sets + ' (target ' + v.range.join('–') + ')'),
      }))
    })
  }
  const apply = async () => {
    if (!res || !S.plan) return
    const prev: Plan = structuredClone(S.plan)
    await savePlan(res.plan)
    toast('Program updated', 'good', () => savePlan(prev))
    onClose()
  }
  return <Sheet title={stalls.length ? 'Fix the stall' : 'Program review'} onClose={onClose} footer={res && res.lines.length ? <><button class="btn" onClick={onClose}>Keep my plan</button><button class="btn primary" onClick={apply}>Apply changes</button></> : undefined}>
    {a.busy && <p class="muted"><Spinner /> Claude is reading your last six weeks…</p>}
    {a.error && <><p class="over small">{a.error}</p><button class="btn slim" style="margin-top:8px" onClick={run}>Try again</button></>}
    {fix && <>
      <div class="note coach">{fix.diagnosis}</div>
      {fix.summary.length > 0 && <ul class="small tight" style="margin-top:10px">{fix.summary.map(x => <li>{x}</li>)}</ul>}
      <div class="label" style="margin:12px 0 4px">Changes to your plan</div>
      {res && res.lines.length ? <div>{res.lines.map(l => <div class="diff">{l}</div>)}</div> : <p class="empty">No safe changes came back. Your plan stays as it is.</p>}
      {res && res.skipped.length > 0 && <p class="tiny" style="margin-top:8px">Left out: {res.skipped.join('; ')}.</p>}
      <p class="tiny" style="margin-top:10px">Applying changes your program from the next session. Your history doesn’t change, and you can undo right after.</p>
    </>}
  </Sheet>
}

/* ---------------- weekly volume ---------------- */
export function VolumeCard() {
  const [which, setWhich] = useState<'this' | 'last' | 'avg'>('last')
  const [edit, setEdit] = useState(false)
  const mon = mondayOf(today())
  const rows = useMemo(() => which === 'this' ? weekVolume(mon) : which === 'last' ? weekVolume(addDays(mon, -7)) : weekVolume(addDays(mon, -7), 4), [which, S.version])
  const under = rows.filter(r => r.sets < r.range[0])
  return <section class="card">
    <div class="head"><IBar /><h2>Sets per muscle</h2><button class="iconbtn" aria-label="Edit weekly targets" onClick={() => setEdit(true)}><IEdit size={20} /></button></div>
    <Seg label="Week" value={which} onChange={setWhich} options={[['this', 'This week'], ['last', 'Last week'], ['avg', '4-week avg']]} />
    <div class="stack" style="margin-top:12px">{rows.map(r => <div class="vrow">
      <span>{r.m}</span><VBar v={r.sets} lo={r.range[0]} hi={r.range[1]} label={r.m} /><span class="nowrap tiny"><b class={r.sets < r.range[0] ? 'over' : ''}>{r.sets}</b> / {r.range[0]}–{r.range[1]}</span>
    </div>)}</div>
    <p class="tiny" style="margin-top:10px">{which === 'this' ? 'So far this week. ' : under.length ? 'Under target: ' + under.map(r => r.m).join(', ') + '. ' : 'Every muscle is in range. '}Working sets at RPE 6+; main muscles count a full set, helpers half; a heavy single counts half.</p>
    {edit && <VolumeSheet onClose={() => setEdit(false)} />}
  </section>
}

function VBar({ v, lo, hi, label }: { v: number; lo: number; hi: number; label: string }) {
  const top = Math.max(hi * 1.25, v, 1)
  return <div class="vbar" role="meter" aria-label={label + ' sets'} aria-valuenow={v} aria-valuemin={0} aria-valuemax={hi}>
    <b style={{ left: lo / top * 100 + '%', width: (hi - lo) / top * 100 + '%' }} /><i class={v < lo ? 'lo' : v > hi ? 'hi' : ''} style={{ width: Math.min(100, v / top * 100) + '%' }} />
  </div>
}

function VolumeSheet({ onClose }: { onClose: () => void }) {
  const [vals, setVals] = useState<Record<string, [string, string]>>(Object.fromEntries(MUSCLES.map(m => [m, volumeTargets()[m].map(String) as [string, string]])))
  const save = () => {
    const out: Record<string, [number, number]> = {}
    for (const m of MUSCLES) { const lo = num(vals[m][0]), hi = num(vals[m][1]); if (lo != null && hi != null && hi >= lo && hi <= 60) { if (lo !== DEFAULT_VOLUME[m][0] || hi !== DEFAULT_VOLUME[m][1]) out[m] = [lo, hi] } }
    saveProfile({ ...S.profile!, volume: out }); toast('Targets saved', 'good'); onClose()
  }
  return <Sheet title="Weekly set targets" onClose={onClose} footer={<><button class="btn" onClick={() => setVals(Object.fromEntries(MUSCLES.map(m => [m, DEFAULT_VOLUME[m].map(String) as [string, string]])))}>Defaults</button><button class="btn primary" onClick={save}>Save</button></>}>
    <p class="tiny" style="margin-bottom:10px">Hard sets per week. On a cut, the low end is usually enough to keep muscle; raise a muscle you’re specialising.</p>
    {MUSCLES.map((m: Muscle) => <div class="grid3" style="align-items:end"><span class="small" style="padding-bottom:24px">{m}</span>
      <Field id={'vl' + m} label="From" mode="numeric" value={vals[m][0]} onInput={v => setVals({ ...vals, [m]: [v, vals[m][1]] })} />
      <Field id={'vh' + m} label="To" mode="numeric" value={vals[m][1]} onInput={v => setVals({ ...vals, [m]: [vals[m][0], v] })} /></div>)}
  </Sheet>
}

/* ---------------- test day ---------------- */
export function TestCard() {
  const plan = S.plan
  const [edit, setEdit] = useState<TestPlan | null>(null)
  const [view, setView] = useState<TestPlan | null>(null)
  if (!plan) return null
  const tests = (plan.tests ?? []).filter(x => x.date >= addDays(today(), -3)).sort((a, b) => a.date < b.date ? -1 : 1)
  const fresh = (): TestPlan => { const g = plan.goals.find(x => x.metric === 'lift' && !x.milestone && x.by && x.by > today()); return { id: uid(), lift: g?.lift || 'bench', date: g?.by || addDays(today(), 56), goal: g ? round(convert(g.target, plan.unit, unit()), 1) : undefined } }
  return <section class="card">
    <div class="head"><ITrophy /><h2>Test day</h2><button class="btn slim" onClick={() => setEdit(fresh())}>Plan a test</button></div>
    {tests.length ? tests.map(tp => { const o = testPlan(tp); const left = dayDiff(tp.date, today()); return <button class="item" style="padding:12px 0" onClick={() => setView(tp)}>
      <span class="t"><b>{o.label} · {fullDate(tp.date)}</b><small>{left > 0 ? left + ' days out' : left === 0 ? 'Today' : 'Done'} · attempts {o.attempts.join(' / ')} {unit()}</small><small class={'gate ' + o.gate.status}>{o.gate.text}</small></span></button> })
      : <p class="small muted">Pick a lift and a date. Setpoint lays out the last three weeks, picks attempts from your recent numbers, and makes a go/no-go call ten days out.</p>}
    {edit && <TestEditor tp={edit} onClose={() => setEdit(null)} />}
    {view && <TestDetail tp={view} onClose={() => setView(null)} onEdit={() => { setEdit(view); setView(null) }} />}
  </section>
}

function TestEditor({ tp, onClose }: { tp: TestPlan; onClose: () => void }) {
  const [lift, setLift] = useState(tp.lift)
  const [date, setDate] = useState(tp.date)
  const [goal, setGoal] = useState(tp.goal ? String(tp.goal) : '')
  const exists = (S.plan?.tests ?? []).some(x => x.id === tp.id)
  const save = () => { const p = S.plan!; const next = { id: tp.id, lift, date, goal: num(goal) }; savePlan({ ...p, tests: [...(p.tests ?? []).filter(x => x.id !== tp.id), next] }); toast('Test planned', 'good'); onClose() }
  return <Sheet title={exists ? 'Edit test' : 'Plan a test'} onClose={onClose} footer={<>{exists && <button class="btn danger" aria-label="Delete test" onClick={() => { const p = S.plan!; savePlan({ ...p, tests: (p.tests ?? []).filter(x => x.id !== tp.id) }); onClose() }}><ITrash /></button>}<button class="btn primary" disabled={!date} onClick={save}>Save</button></>}>
    <div class="label" style="margin-bottom:6px">Lift</div>
    <Seg label="Lift" value={lift} onChange={setLift} options={[['bench', 'Bench'], ['squat', 'Squat'], ['deadlift', 'Deadlift'], ['ohp', 'Press']]} />
    <div class="grid2" style="margin-top:12px"><Field id="t-date" label="Test date" type="date" value={date} onInput={setDate} /><Field id="t-goal" label="Goal (optional)" mode="decimal" suffix={unit()} value={goal} onInput={setGoal} /></div>
  </Sheet>
}

function TestDetail({ tp, onClose, onEdit }: { tp: TestPlan; onClose: () => void; onEdit: () => void }) {
  const o = testPlan(tp), u = unit(), t = today()
  return <Sheet title={o.label + ' test · ' + shortDate(tp.date)} onClose={onClose} footer={<button class="btn" onClick={onEdit}><IEdit size={18} />Edit</button>}>
    <div class={'ready ' + (o.gate.status === 'go' ? 'green' : o.gate.status === 'nogo' ? 'red' : 'yellow')}><b>{o.gate.status === 'go' ? 'Go' : o.gate.status === 'nogo' ? 'No-go on the goal' : o.gate.status === 'caution' ? 'Close' : 'Not decided yet'}</b><p class="small">{o.gate.text}</p></div>
    <p class="small" style="margin:12px 0">{o.now ? 'Current estimated max about ' + o.now + ' ' + u + '; projected ' + o.projected + ' by test day.' : 'Log a few sessions of this lift to estimate your max.'}{o.goal ? ' Goal ' + o.goal + ' ' + u + '.' : ''}</p>
    <div class="label">Attempts</div>
    <div class="plates" style="margin-bottom:12px">{o.attempts.map((x, i) => <span>{['Opener', 'Second', 'Third'][i]} {x}</span>)}</div>
    <div class="label">The run-in</div>
    {o.windows.map(wd => <div class={'cardiorow' + (t >= wd.from && t <= wd.to ? ' now' : '')}><div class="d">{wd.from === wd.to ? shortDate(wd.from) : shortDate(wd.from) + ' – ' + shortDate(wd.to)}{t >= wd.from && t <= wd.to ? ' · this week' : ''}</div><div class="m"><span>{wd.title}</span></div><p>{wd.text}</p></div>)}
    <div class="label" style="margin-top:12px">Test-day warm-ups</div>
    <p class="small">{o.ladder.map(l => l.load + ' × ' + l.reps).join(' · ')}, then {o.attempts[0]}.</p>
    <p class="tiny" style="margin-top:10px">Attempts: opener about 91% of the projection, second 96%, third your goal if the numbers support it. Projections are capped at 6% above your current estimate.</p>
  </Sheet>
}

/* ---------------- block report ---------------- */
export function ReportCard() {
  const [list, setList] = useState<ReportDoc[] | null>(null)
  const [open, setOpen] = useState<ReportDoc | 'new' | null>(null)
  useEffect(() => { col().where('kind', '==', 'report').get().then((s: { docs: { data: () => ReportDoc }[] }) => setList(s.docs.map(d => d.data()).sort((a, b) => b.at - a.at))).catch(() => setList([])) }, [])
  return <section class="card">
    <div class="head"><INote /><h2>Block reports</h2><button class="btn slim primary" onClick={() => setOpen('new')}>New report</button></div>
    {list === null ? <Spinner /> : list.length ? <div class="list">{list.map(r => <button class="item" onClick={() => setOpen(r)}><span class="t"><b>{shortDate(r.from)} – {fullDate(r.to)}</b><small>{(r.stats as BlockStats).sessions} sessions · {(r.stats as BlockStats).prs} records{r.text ? ' · written by Claude' : ''}</small></span></button>)}</div>
      : <p class="small muted">Every 4–6 weeks: what moved, what held you back, and what changes next block. Saved here so you can compare blocks later.</p>}
    {open && <ReportSheet doc={open === 'new' ? null : open} onClose={() => setOpen(null)} onSaved={d => setList([d, ...(list ?? []).filter(x => x.id !== d.id)])} onDeleted={id => setList((list ?? []).filter(x => x.id !== id))} />}
  </section>
}

function ReportSheet({ doc, onClose, onSaved, onDeleted }: { doc: ReportDoc | null; onClose: () => void; onSaved: (d: ReportDoc) => void; onDeleted: (id: string) => void }) {
  const t = today(), plan = S.plan
  const [range, setRange] = useState<'4' | '6' | 'block'>('4')
  const from = doc ? doc.from : range === 'block' && plan ? plan.start : addDays(t, -7 * Number(range) + 1)
  const to = doc ? doc.to : t
  const stats = useMemo(() => doc ? doc.stats as BlockStats : blockStats(from, to), [from, to])
  const [text, setText] = useState(doc?.text || '')
  const [id] = useState(doc?.id || uid())
  const a = useAsync()
  const persist = async (tx: string) => { const d: ReportDoc = { kind: 'report', id, from, to, stats, text: tx || undefined, at: Date.now() }; await write('r-' + id, d); onSaved(d) }
  const md = () => '# Block report: ' + fullDate(from) + ' – ' + fullDate(to) + '\n\n' + statLines(stats).map(l => '- ' + l).join('\n') + (text ? '\n\n' + text : '') + '\n'
  const download = async () => { try { await S.rt?.downloads?.save({ filename: 'setpoint-report-' + to + '.md', data: md() }) } catch { toast('Downloads aren’t available here', 'bad') } }
  return <Sheet title="Block report" onClose={onClose} footer={<>{doc && <button class="btn danger" aria-label="Delete report" onClick={async () => { await write('r-' + doc.id, null); onDeleted(doc.id); onClose() }}><ITrash /></button>}<button class="btn" onClick={download}><IDownload size={18} />Download</button>{!doc && <button class="btn primary" onClick={async () => { await persist(text); toast('Report saved', 'good'); onClose() }}>Save</button>}</>}>
    {!doc && <div style="margin-bottom:12px"><Seg label="Range" value={range} onChange={setRange} options={[['4', 'Last 4 weeks'], ['6', 'Last 6 weeks'], ...(plan ? [['block', 'This block'] as ['block', string]] : [])]} /></div>}
    <p class="tiny" style="margin-bottom:8px">{fullDate(from)} – {fullDate(to)} · {stats.weeks} weeks</p>
    <ul class="small tight">{statLines(stats).map(l => <li>{l}</li>)}</ul>
    {text ? <div class="note coach report" style="margin-top:12px" dangerouslySetInnerHTML={{ __html: mdLite(text) }} />
      : S.rt?.sample && S.profile?.coach !== false && <button class="btn block primary" style="margin-top:12px" disabled={a.busy} onClick={() => a.run(async () => { const tx = await reportText(stats); setText(tx); await persist(tx) })}>{a.busy ? <Spinner /> : <ISpark />}Write it up with Claude</button>}
    {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
  </Sheet>
}

export function statLines(s: BlockStats) {
  const out = [s.sessions + ' sessions of ' + s.planned + ' planned · ' + s.setsPerWeek + ' working sets a week · ' + s.prs + ' records']
  for (const l of s.lifts) if (l) out.push(l.lift + ': est. max ' + (l.startE && l.endE ? l.startE + ' → ' + l.endE : l.bestE) + (l.bestSingle ? ' · best single ' + l.bestSingle : ''))
  if (s.weight) out.push('Body weight ' + s.weight.start + ' → ' + s.weight.end + ' ' + s.weight.unit)
  if (s.waist) out.push('Waist ' + s.waist.start + ' → ' + s.waist.end)
  out.push(s.food.complete + ' complete food days of ' + s.food.days + (s.food.avgCalories ? ' · avg ' + s.food.avgCalories + ' kcal, ' + s.food.avgProtein + ' g protein · protein target hit ' + s.food.proteinDays + ' days' : ''))
  if (s.cardio.target || s.cardio.minutes) out.push('Cardio ' + s.cardio.minutes + ' min' + (s.cardio.target ? ' · ' + s.cardio.inPlan + ' of ' + s.cardio.target + ' planned min in weeks with a prescription' : ''))
  if (s.readiness) out.push('Readiness averaged ' + s.readiness.avgScore + ' over ' + s.readiness.checks + ' checks')
  if (s.consistency != null) out.push('Consistency averaged ' + s.consistency)
  if (s.under.length) out.push('Under weekly set targets: ' + s.under.join(', '))
  return out
}

/** Bold-only markdown, escaped first. */
const mdLite = (t: string) => t.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n{2,}/g, '<br><br>').replace(/\n/g, '<br>')

void h; void history
