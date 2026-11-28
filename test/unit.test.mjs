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
  stdin: { contents: "export * from './src/goals'; export { validCode, toProduct } from './src/barcode'; export { findRecords, findPRs } from './src/progression'", resolveDir: process.cwd(), loader: 'ts' },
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
