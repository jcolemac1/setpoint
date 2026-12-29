// Unit tests for the pure logic: the realism engine and barcode parsing.
// Run with `npm test`. No browser, no network, no personal data.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const r = await build({
  stdin: { contents: "export * from './src/goals'; export { validCode, toProduct } from './src/barcode'; export { findRecords, findPRs, review, nextTarget } from './src/progression'; export { readUpdate, mergeUpdate } from './src/update'; export { planState, holdOf, pathOf, goalPace, resultOf } from './src/lifecycle'; export { S } from './src/store'", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', write: false, define: { __WEB__: 'false' },
})
const file = join(mkdtempSync(join(tmpdir(), 'sp-')), 'logic.mjs')
writeFileSync(file, r.outputFiles[0].text)
const G = await import(pathToFileURL(file).href)

const START = '2026-01-05'
const base = { unit: 'lb', weight: 200, heightCm: 180, age: 32, sex: 'male', days: 4, experience: 'regular', start: START }
const loseRead = (lb, wishWeeks) => ({ kind: 'lose', headline: 'Lose ' + lb + ' lb', weightChange: -lb, wishWeeks, focus: [], assumptions: [] })

test('"lose 20 pounds in a month" is read and called unrealistic, with an honest timeline', () => {
  const read = G.readGoalLocally('I want to lose 20 pounds in a month', 'lb', 200)
  assert.equal(read.kind, 'lose')
  assert.equal(read.weightChange, -20)
  assert.equal(read.wishWeeks, 4)
  const rc = G.realityCheck({ ...base, read })
  assert.equal(rc.verdict, 'unrealistic')
  assert.match(rc.verdictText, /realistic timeline is \d+–\d+ weeks/)
  assert.equal(rc.recommended, 'moderate')
  // 20 lb at 0.5–1 % of ~190 lb a week: about 11–21 weeks
  const weeks = rc.options.map(o => o.weeks)
  assert.ok(weeks[0] > weeks[1] && weeks[1] > weeks[2], 'faster paces take fewer weeks')
  assert.ok(weeks[2] >= 10 && weeks[0] <= 22, 'timeline in a sane range: ' + weeks)
})

test('losing 4 lb in the first month of a 20 lb plan counts as on track', () => {
  const rc = G.realityCheck({ ...base, read: loseRead(20) })
  const m = rc.options.find(o => o.pace === 'moderate').model
  const t = G.trackOf(m, '2026-02-02', 196)
  assert.equal(t.track, 'on', t.text)
})

test('pace rates follow body weight, and loss rates never exceed 1 % a week', () => {
  const rc = G.realityCheck({ ...base, read: loseRead(20) })
  for (const o of rc.options) assert.ok(Math.abs(o.perWeek) <= 0.01 * 200 + 1e-9, o.pace + ' ' + o.perWeek)
  assert.ok(rc.options.every(o => o.perWeek < 0))
})

test('calories never drop below the floor', () => {
  const small = { ...base, weight: 120, heightCm: 155, age: 45, sex: 'female', days: 2 }
  const rc = G.realityCheck({ ...small, read: loseRead(15) })
  for (const o of rc.options) assert.ok(o.calories >= 1200, o.pace + ' ' + o.calories)
  assert.ok(rc.options.some(o => o.floored))
  assert.ok(rc.notes.some(n => /never go below 1200/.test(n)))
})

test('big goals split into plans of at most 16 weeks with maintenance between', () => {
  const rc = G.realityCheck({ ...base, weight: 280, read: loseRead(80) })
  const steady = rc.options[0]
  assert.ok(steady.part && steady.part.of > 1)
  assert.equal(steady.weeks, G.MAX_CUT_WEEKS)
  assert.ok(rc.notes.some(n => /checkpoint, a few weeks holding there, then the next setpoint/.test(n)))
})

test('trackOf: early, behind, ahead, wrong way, done', () => {
  const m = { kind: 'weight', start: START, startW: 200, perWeek: -1.5, target: 180, unit: 'lb' }
  assert.equal(G.trackOf(m, '2026-01-08', 199).track, 'early')
  assert.equal(G.trackOf(m, '2026-02-16', 199).track, 'behind')
  assert.equal(G.trackOf(m, '2026-02-16', 186).track, 'ahead')
  assert.equal(G.trackOf(m, '2026-02-16', 203).track, 'wrong-way')
  assert.equal(G.trackOf(m, '2026-02-16', 179.5).track, 'done')
  assert.equal(G.trackOf(m, '2026-02-16', undefined).track, 'early')
})

test('milestones every four weeks, ending on the plan end, with readable labels', () => {
  const m = { kind: 'weight', start: START, startW: 200, perWeek: -1.5, target: 180, unit: 'lb' }
  const ms = G.milestonesFor(m, '2026-04-06') // 13 weeks
  assert.deepEqual(ms.map(x => x.week), [4, 8, 12, 13])
  assert.equal(ms.at(-1).day, '2026-04-06')
  for (const x of ms) assert.match(x.label, /^(−\d+ to −\d+|up to −\d+) lb$/)
  for (let i = 1; i < ms.length; i++) assert.ok(ms[i].mid >= ms[i - 1].mid)
})

test('vague goals get a sensible local read', () => {
  const lean = G.readGoalLocally('i want to look more lean', 'lb', 180)
  assert.equal(lean.kind, 'lose'); assert.equal(lean.weightChange, -11)
  assert.equal(G.readGoalLocally('bigger glutes', 'lb', 140).kind, 'recomp')
  const big = G.readGoalLocally('I want to get bigger', 'kg', 80)
  assert.equal(big.kind, 'gain'); assert.equal(big.weightChange, 3)
  const bench = G.readGoalLocally('bench 225 by summer', 'lb')
  assert.equal(bench.kind, 'strength'); assert.equal(bench.lift.target, 225)
  assert.equal(G.readGoalLocally('lose 5 kg', 'lb').weightChange, -11)
})

test('wishWeeksOf reads common timeframes', () => {
  assert.equal(G.wishWeeksOf('in a month'), 4)
  assert.equal(G.wishWeeksOf('within 3 months'), 13)
  assert.equal(G.wishWeeksOf('in six weeks'), 6)
  assert.equal(G.wishWeeksOf('by summer'), undefined)
})

test('recomposition plans are open-ended blocks near maintenance', () => {
  const rc = G.realityCheck({ ...base, read: { kind: 'recomp', headline: 'Glutes', focus: [], assumptions: [] } })
  assert.equal(rc.verdict, 'open')
  assert.equal(rc.options.length, 1)
  assert.ok(rc.options[0].calories < rc.tdee)
})

test('barcode numbers: 8, 12, 13 or 14 digits', () => {
  for (const ok of ['12345670', '012345678905', '3017624010701', '10012345678902', '3017 6240 10701']) assert.ok(G.validCode(ok), ok)
  for (const bad of ['1234567', '1234567890', 'abc12345', '']) assert.ok(!G.validCode(bad), bad)
})

test('Open Food Facts products become per-100 g foods', () => {
  const p = G.toProduct('3017624010701', {
    product_name: 'Nutella', brands: 'Ferrero,Nutella', serving_quantity: '15', serving_size: '15 g',
    nutriments: { 'energy-kcal_100g': 539, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9, 'saturated-fat_100g': 10.6 },
  })
  assert.equal(p.name, 'Nutella'); assert.equal(p.brand, 'Ferrero')
  assert.deepEqual(p.per100, { calories: 539, protein: 6.3, carbs: 57.5, fat: 30.9, satFat: 10.6 })
  assert.equal(p.servingGrams, 15); assert.equal(p.complete, true)
  // kJ only, missing macros: converted, and flagged as incomplete
  const q = G.toProduct('12345670', { product_name: 'Bar', nutriments: { energy_100g: 2092 } })
  assert.equal(q.per100.calories, 500); assert.equal(q.complete, false)
  assert.equal(G.toProduct('12345670', { nutriments: {} }), null)
})

test('records: best estimated max, else heaviest weight, else a rep record', () => {
  const W = (id, groups) => ({ id, title: 'T', unit: 'lb', started: 0, groups: groups.map(([name, sets]) => ({ name, rest: 90, sets: sets.map(([load, reps]) => ({ type: 'working', load, reps, done: true })) })) })
  const past = [{ day: '2026-11-01', w: W('a', [['Bench press', [[200, 5], [180, 10]]], ['Squat', [[300, 5]]], ['Row', [[150, 8], [170, 3], [145, 6]]], ['Curl', [[60, 10]]]]) }]
  const today = W('b', [['Bench press', [[210, 5]]], ['Squat', [[310, 1]]], ['Row', [[150, 6]]], ['Curl', [[40, 12]]], ['New lift', [[100, 5]]]])
  const r = G.findRecords(today, '2026-11-27', past, 'lb')
  assert.deepEqual(r.map(x => [x.name, x.kind]), [['Bench press', 'max'], ['Squat', 'heaviest'], ['Row', 'reps']])
  assert.equal(r[0].prev, 240); assert.equal(r[0].e1rm, 245)
  assert.equal(r[1].prev, 300)
  // the text form is unchanged for the coach and the workout summary
  assert.deepEqual(G.findPRs(today, '2026-11-27', past, 'lb'), ['Bench press: best estimated max, 245 lb (210 lb × 5)', 'Squat: heaviest weight, 310 lb × 1', 'Row: rep record, 150 lb × 6'])
})

// ---------------- daily wins and the forgiving streak ----------------
const rw = await build({ stdin: { contents: "export * from './src/wins'", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', write: false, define: { __WEB__: 'false' } })
const wfile = join(mkdtempSync(join(tmpdir(), 'sp-')), 'wins.mjs')
writeFileSync(wfile, rw.outputFiles[0].text)
const W = await import(pathToFileURL(wfile).href)

// Mon 2026-11-23 to Sun 2027-03-21. Lifting Mon/Tue/Thu/Fri/Sat, cardio Wed 30 min, 1,750 kcal / 225 g protein.
const wplan = {
  start: '2026-11-23', end: '2027-03-21', unit: 'lb',
  days: [0, 1, 3, 4, 5].map(weekday => ({ weekday, title: 'Day ' + weekday, exercises: [] })),
  cardio: { slots: [{ weekday: 2, activity: 'Run', mode: 'Run', brief: '' }], weeks: [{ start: '2026-11-23', minutes: [30], focus: '', repeat: true }] },
  phases: [{ start: '2026-11-23', title: 'Cut', targets: { calories: 1750, protein: 225, carbs: 100, fat: 50 } }],
}
const meal = (cal, p) => ({ id: 'm', name: 'x', items: [{ calories: cal, protein: p, carbs: 0, fat: 0 }], calories: cal, protein: p, carbs: 0, fat: 0 })
const wday = (day, o = {}) => ({ kind: 'day', day, meals: o.cal ? [meal(o.cal, o.p ?? 0)] : [], cardio: o.mins ? [{ activity: 'Run', seconds: o.mins * 60 }] : [], workouts: o.lift ? [{ id: 'w' }] : [], checkin: o.w ? { weight: o.w, unit: 'lb' } : undefined })
const good = day => wday(day, { lift: true, cal: 1700, p: 230, w: 250, mins: 30 })

test('a lifting day asks for training, calories, protein and a weigh-in; a cardio day asks for cardio instead of lifting', () => {
  const mon = W.winsFor('2026-11-30', wday('2026-11-30', { lift: true, cal: 1700, p: 200, w: 248 }), wplan)
  assert.deepEqual(mon.map(w => w.key), ['train', 'calories', 'protein', 'weigh'])
  assert.deepEqual(mon.map(w => w.done), [true, true, false, true])
  assert.ok(W.counts(mon), '3 of 4 counts')
  const wed = W.winsFor('2026-12-02', wday('2026-12-02', { mins: 20 }), wplan)
  assert.deepEqual(wed.map(w => w.key), ['cardio', 'calories', 'protein', 'weigh'])
  assert.equal(wed[0].done, false, '20 of 30 min is not done')
  assert.equal(wed[0].detail, '20 of 30 min')
})

test('eating far under or over the target is not a calorie win', () => {
  const day = '2026-12-03'
  const cal = c => W.winsFor(day, wday(day, { cal: c }), wplan).find(w => w.key === 'calories').done
  assert.equal(cal(800), false)
  assert.equal(cal(1500), true)
  assert.equal(cal(1830), true)
  assert.equal(cal(1900), false)
})

test('outside the plan only logging and weighing in count, plus any training done', () => {
  const ws = W.winsFor('2026-11-10', wday('2026-11-10', { lift: true }), wplan)
  assert.deepEqual(ws.map(w => w.key), ['train', 'food', 'weigh'])
})

test('one missed day in a week keeps the streak; a second one ends it; today never breaks it', () => {
  const days = new Map()
  const add = d => days.set(d.day, d)
  // Nov 23 – Dec 7 all good except Dec 1 (one miss).
  for (let i = 0; i < 15; i++) { const d = new Date(Date.UTC(2026, 10, 23 + i)).toISOString().slice(0, 10); if (d !== '2026-12-01') add(good(d)) }
  let s = W.streakOf(days, wplan, '2026-12-07')
  assert.equal(s.current, 14, 'the miss is forgiven and not counted; today counts')
  assert.equal(s.graceBack, '2026-12-08', 'grace returns a week after the miss')
  s = W.streakOf(days, wplan, '2026-12-08')
  assert.equal(s.current, 14, 'an unfinished today adds nothing and breaks nothing')
  assert.equal(s.todayCounts, false)
  add(good('2026-12-08'))
  s = W.streakOf(days, wplan, '2026-12-08')
  assert.equal(s.current, 15)
  assert.equal(s.graceBack, undefined, 'a week has passed since the miss')
  // A second miss within 7 days of Dec 1 ends the run there.
  days.delete('2026-12-05')
  s = W.streakOf(days, wplan, '2026-12-09')
  assert.equal(s.current, 3, 'Dec 6, 7, 8 only')
  assert.equal(s.best, 11, 'Nov 23 – Dec 4 without Dec 1')
})

test('day counter runs from 1 on the start day to the last day', () => {
  assert.deepEqual(W.planDayNumber(wplan, '2026-11-23'), { n: 1, of: 119 })
  assert.deepEqual(W.planDayNumber(wplan, '2026-12-08'), { n: 16, of: 119 })
  assert.equal(W.planDayNumber(wplan, '2026-11-22'), null)
})

test('water becomes a win only from the day it was set up, and history keeps its old count', () => {
  const water = { target: 2500, since: '2026-12-09' }
  const before = W.winsFor('2026-12-08', wday('2026-12-08', { cal: 1700, p: 230, w: 250 }), wplan, { water })
  assert.ok(!before.some(w => w.key === 'water'))
  const d = { ...wday('2026-12-09', { cal: 1700 }), water: 2400 }
  const on = W.winsFor('2026-12-09', d, wplan, { water })
  const w = on.find(x => x.key === 'water')
  assert.equal(w.done, true, '2.4 of 2.5 L is within 5%')
  assert.equal(w.detail, '2.4 of 2.5 L')
  assert.ok(!W.winsFor('2026-12-09', d, wplan, { water: { ...water, win: false } }).some(x => x.key === 'water'))
})

test('milestones: round streaks once today counts, and landmark plan days', () => {
  assert.deepEqual(W.milestoneOf({ current: 30, best: 30, todayCounts: true }, { n: 12, of: 119 }), { what: 'streak', n: 30 })
  assert.equal(W.milestoneOf({ current: 30, best: 30, todayCounts: false }, { n: 12, of: 119 }), null)
  assert.deepEqual(W.milestoneOf({ current: 3, best: 9, todayCounts: true }, { n: 66, of: 119 }), { what: 'day', n: 66, of: 119 })
  assert.deepEqual(W.milestoneOf({ current: 3, best: 9, todayCounts: false }, { n: 119, of: 119 }), { what: 'day', n: 119, of: 119 })
  assert.equal(W.waterGoal(52.8), 2500)
  assert.equal(W.waterGoal(112), 4000)
})

test('a heavy single at RPE 9 earns the next step, and work sets still stop at 8.5', () => {
  const group = (sets, reps, load, rpe) => {
    const type = sets * reps === 1 ? 'single' : 'working'
    return { name: 'Bench press', rest: 0, target: { sets, reps, load, type }, sets: Array.from({ length: sets }, () => ({ type, load, reps, rpe, done: true })) }
  }
  const next = (...a) => G.review(group(...a), 'lb', undefined, 300).next.load
  assert.equal(next(1, 1, 200, 9), 205, 'a single at RPE 9 moves up')
  assert.equal(next(1, 1, 200, 9.5), 200, 'a single at RPE 9.5 repeats')
  assert.equal(next(1, 1, 200, 7.5), 210, 'an easy single below the best jumps 10')
  assert.equal(next(3, 3, 200, 8.5), 205, 'work sets at RPE 8.5 move up')
  assert.equal(next(3, 3, 200, 9), 200, 'work sets at RPE 9 repeat')
  const r = G.review(group(1, 1, 200, 9.5), 'lb', undefined)
  assert.equal(r.reason, 'Single made, but at RPE 9.5. Repeat until it’s 9 or easier.')
  const cue = G.nextTarget({ name: 'Bench press', sets: 1, reps: 1, load: 200, type: 'single', rest: 0 }, 'lb', 'lb', [], undefined).cue
  assert.match(cue, /after a single at RPE 9 or easier/)
})

const UPDATE = {
  app: 'Setpoint update', title: 'Bench and squat', words: 'Stronger at the same weight', from: '2026-03-02', end: '2026-05-25', unit: 'lb',
  lifts: [{ lift: 'bench', start: 200, target: 224 }, { lift: 'squat', start: 250, target: 286 }],
  goals: [{ label: 'Bench 224', metric: 'lift', lift: 'bench', target: 224, by: '2026-05-25', milestone: true }, { label: 'Hold 180', metric: 'weight', target: 180, band: 3, by: '2026-05-25' }],
  targets: { calories: 2600, protein: 180, carbs: 300, fat: 75 }, next: [{ day: '2026-04-06', label: 'bench single 215' }],
}
const DAYS = [{ id: 'd1', weekday: 0, title: 'Bench', exercises: [{ name: 'Bench press', sets: 3, reps: 5, load: 185, type: 'working', rest: 180 }] }]
const OLD = () => ({
  kind: 'plan', v: 1, id: 'old', name: 'The cut', start: '2026-01-05', end: '2026-05-04', unit: 'lb', days: structuredClone(DAYS), cardio: { slots: [], weeks: [{ start: '2026-01-05', minutes: [], focus: '' }] }, rules: [], steps: 8000,
  phases: [{ start: '2026-01-05', title: 'Cut', targets: { calories: 1900, protein: 180, carbs: 150, fat: 60 } }, { start: '2026-03-30', title: 'Cut harder', targets: { calories: 1700, protein: 180, carbs: 110, fat: 55 } }],
  adjust: [{ start: '2026-02-02', targets: { calories: 1850, protein: 180, carbs: 140, fat: 60 } }, { start: '2026-03-09', targets: { calories: 1800, protein: 180, carbs: 130, fat: 60 } }],
  goals: [{ id: 'g1', label: 'Weight', metric: 'weight', target: 165, start: 190, by: '2026-05-04' }, { id: 'g2', label: 'Bench', metric: 'lift', lift: 'bench', target: 225, by: '2026-05-04' }, { id: 'g3', label: 'Mile', metric: 'mile', target: 480, by: '2026-05-04' }],
})

test('a pasted update changes the goal, dates and calories, and leaves everything else alone', () => {
  const old = OLD(), x = G.readUpdate('Here you go:\n' + JSON.stringify(UPDATE, null, 1) + '\nDone'), p = G.mergeUpdate(old, x)
  assert.deepEqual(old, OLD(), 'the plan it started from is not touched')
  assert.deepEqual(p.days, DAYS); assert.deepEqual(p.cardio, old.cardio); assert.equal(p.steps, 8000)
  assert.equal(p.start, '2026-01-05', 'the day count and streak carry on')
  assert.equal(p.name, 'Bench and squat'); assert.equal(p.end, '2026-05-25')
  assert.deepEqual(p.phases.map(f => [f.start, f.targets.calories]), [['2026-01-05', 1900], ['2026-03-02', 2600]], 'past days keep their targets; the later cut is gone')
  assert.deepEqual(p.adjust.map(a => a.start), ['2026-02-02'])
  assert.deepEqual(p.goals.map(g => g.label), ['Bench 224', 'Hold 180', 'Mile'])
  assert.equal(p.goals[1].start, 190, 'the starting weight stays on record')
  assert.equal(p.studio.model.perWeek, 2); assert.equal(p.studio.also[0].name, 'Squat')
  assert.equal(new Set(p.goals.map(g => g.id)).size, 3)
})

test('an update in another unit is converted, and bad ones are refused with a reason', () => {
  const p = G.mergeUpdate({ ...OLD(), unit: 'kg' }, G.readUpdate(JSON.stringify(UPDATE)))
  assert.equal(p.studio.model.startV, 90.7); assert.equal(p.studio.model.unit, 'kg')
  assert.throws(() => G.readUpdate('hello'), /isn’t a Setpoint update/)
  assert.throws(() => G.readUpdate('{"app":"Setpoint update","title":"x"}'), /missing/)
  assert.throws(() => G.readUpdate(JSON.stringify({ ...UPDATE, targets: { calories: 300, protein: 180, carbs: 0, fat: 20 } })), /calories/)
  assert.throws(() => G.readUpdate(JSON.stringify({ ...UPDATE, lifts: [{ lift: 'toString', start: 100, target: 200 }], goals: [], targets: undefined })), /doesn’t change anything/)
  assert.equal(G.readUpdate(JSON.stringify(UPDATE).replaceAll('"', '\u201C')).title, 'Bench and squat', 'curly quotes are fine')
})

test('a plan that follows two lifts tracks each one and is done when both are', () => {
  const S = G.S, single = (day, name, load, type = 'single') => ({ kind: 'day', day, meals: [], cardio: [], workouts: [{ id: day + name, title: '', unit: 'lb', groups: [{ name, rest: 0, sets: [{ type, load, reps: 1, done: true }] }] }] })
  S.plan = G.mergeUpdate(OLD(), G.readUpdate(JSON.stringify(UPDATE)))
  S.days = new Map([['2026-02-23', single('2026-02-23', 'Bench press', 230)], ['2026-03-16', single('2026-03-16', 'Bench press', 210)], ['2026-03-23', single('2026-03-23', 'Bench press', 190)], ['2026-03-24', single('2026-03-24', 'Back squat', 300, 'warmup')]]); S.version++
  let st = G.planState('2026-03-30')
  assert.equal(st.kind, 'active')
  assert.deepEqual(st.tracks.map(t => [t.m.name, t.track.change, t.track.track]), [['Bench', 10, 'on'], ['Squat', 0, 'behind']], 'singles from before the start, warm-ups and easy weeks do not count')
  assert.equal(G.pathOf(st.tracks[0].m).at(-1).v, 210)
  assert.deepEqual(G.resultOf(S.plan).lifts, [{ name: 'Bench', start: 200, end: 210 }, { name: 'Squat', start: 250, end: 250 }])
  S.days.set('2026-04-06', single('2026-04-06', 'Bench press', 225)); S.version++
  assert.equal(G.planState('2026-04-07').kind, 'active', 'one lift reached: the plan goes on')
  S.days.set('2026-04-07', single('2026-04-07', 'Back squat', 290)); S.version++
  st = G.planState('2026-04-08')
  assert.equal(st.kind, 'complete'); assert.equal(st.reached, true)
  S.plan = null; S.days = new Map(); S.version++
})

test('a weight to hold is in range or not, never "reached", and the cut before it keeps its result', () => {
  const S = G.S, weigh = (day, weight) => [day, { kind: 'day', day, meals: [], cardio: [], workouts: [], checkin: { weight, unit: 'lb' } }]
  S.days = new Map([weigh('2026-01-08', 187), weigh('2026-02-28', 181), weigh('2026-03-01', 182), weigh('2026-03-02', 183)]); S.version++
  S.plan = OLD()
  assert.equal(G.resultOf(S.plan).change, -8, 'counted from the starting weight in the goal, like the plan card')
  S.plan = G.mergeUpdate(OLD(), G.readUpdate(JSON.stringify(UPDATE)))
  assert.deepEqual(G.holdOf(S.plan), { weight: 180, band: 3, current: 182, inRange: true })
  const g = S.plan.goals.find(x => x.metric === 'weight')
  assert.match(G.goalPace(g, S.plan, 'lb').text, /^Holding: your 7-day average is inside 177–183 lb/)
  S.days.set(...weigh('2026-03-03', 200)); S.version++
  assert.equal(G.holdOf(S.plan).inRange, false)
  assert.match(G.goalPace(g, S.plan, 'lb').text, /^Above the 177–183 lb range/)
  S.plan = null; S.days = new Map(); S.version++
})
