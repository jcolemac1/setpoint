import type { Workout } from './types'
import { isWork } from './progression'

export type Muscle = 'chest' | 'front delts' | 'side delts' | 'rear delts' | 'triceps' | 'biceps' | 'upper back' | 'lats' | 'lower back' | 'abs' | 'quads' | 'hamstrings' | 'glutes' | 'calves'
export const MUSCLES: Muscle[] = ['chest', 'front delts', 'side delts', 'rear delts', 'triceps', 'biceps', 'upper back', 'lats', 'lower back', 'abs', 'quads', 'hamstrings', 'glutes', 'calves']

/** Weekly hard-set ranges. Primary muscles count a full set, secondary half. */
export const DEFAULT_VOLUME: Record<Muscle, [number, number]> = {
  chest: [10, 20], 'front delts': [4, 12], 'side delts': [12, 20], 'rear delts': [8, 16], triceps: [8, 16], biceps: [8, 14],
  'upper back': [10, 20], lats: [8, 16], 'lower back': [2, 8], abs: [6, 12], quads: [10, 18], hamstrings: [8, 14], glutes: [6, 14], calves: [6, 12],
}

/** Body areas offered in the readiness check, and the muscles or joints each covers. */
export const AREAS: [string, string, (Muscle | 'knee' | 'elbow' | 'shoulder')[]][] = [
  ['chest', 'Chest', ['chest']], ['shoulders', 'Shoulders', ['front delts', 'side delts', 'rear delts', 'shoulder']], ['triceps', 'Triceps', ['triceps']],
  ['biceps', 'Biceps', ['biceps']], ['elbows', 'Elbows', ['elbow']], ['upper back', 'Upper back', ['upper back', 'rear delts']], ['lats', 'Lats', ['lats']],
  ['lower back', 'Lower back', ['lower back']], ['abs', 'Abs', ['abs']], ['hips', 'Hips / glutes', ['glutes']], ['quads', 'Quads', ['quads']],
  ['hamstrings', 'Hamstrings', ['hamstrings']], ['knees', 'Knees', ['knee']], ['calves', 'Calves', ['calves']],
]

export interface ExInfo { m: [Muscle[], Muscle[]]; joints?: ('knee' | 'elbow' | 'shoulder')[]; setup: string; cues: string[]; faults: string[]; why: string }

/* The library: matched in order, first hit wins. Written for a strength athlete on a cut chasing a bigger bench and squat. */
const L: [RegExp, ExInfo][] = [
  [/pin press|pin bench/i, { m: [['chest', 'triceps'], ['front delts']], joints: ['shoulder', 'elbow'], setup: 'Set the pins 2–4 inches off your chest, where your bench slows down. Same grip and arch as your competition bench.', cues: ['Press from a dead stop, no bounce', 'Drive your back into the bench as you press'], faults: ['Pins too low, so it becomes a normal bench', 'Losing the arch at the start'], why: 'Overloads the part of your bench that slows down near lockout, with weight you can’t yet handle from the chest.' }],
  [/close[- ]grip/i, { m: [['triceps', 'chest'], ['front delts']], joints: ['elbow', 'shoulder'], setup: 'Hands a thumb’s length inside your bench grip, not narrower. Touch slightly lower on the chest.', cues: ['Elbows tucked about 45°', 'Lock out hard at the top'], faults: ['Grip so narrow it strains the wrists', 'Flaring elbows to finish'], why: 'Builds triceps for the top half of your bench while keeping the bench groove.' }],
  [/paus(e|ed) bench/i, { m: [['chest', 'triceps'], ['front delts']], joints: ['shoulder', 'elbow'], setup: 'Competition grip and arch. Lower under control and hold a still pause on the chest.', cues: ['Stay tight through the pause, don’t sink', 'Press up and slightly back toward your face'], faults: ['Relaxing on the chest', 'Shortening the pause as sets get hard'], why: 'Takes away the stretch reflex, so you get stronger off the chest, which is where heavy singles are won.' }],
  [/leg curl/i, { m: [['hamstrings'], []], joints: ['knee'], setup: 'Knee joint lined up with the machine’s pivot.', cues: ['Curl fully, squeeze', 'Two seconds back'], faults: ['Hips lifting off the pad'], why: 'Direct hamstring work that also protects your knees.' }],
  [/hammer curl/i, { m: [['biceps'], []], joints: ['elbow'], setup: 'Neutral grip, elbows at your sides.', cues: ['Curl without swinging', 'Lower slowly'], faults: ['Elbows drifting forward'], why: 'Brachialis and forearm size, and elbow resilience for heavy pressing.' }],
  [/curl/i, { m: [['biceps'], []], joints: ['elbow'], setup: 'Stand tall, elbows at your sides.', cues: ['Full stretch at the bottom', 'Squeeze at the top without swinging'], faults: ['Swinging the hips', 'Cutting the bottom of the rep'], why: 'Arm size, and healthier elbows when benching heavy.' }],
  [/incline.*(dumbbell|db)|(dumbbell|db).*incline/i, { m: [['chest', 'front delts'], ['triceps']], joints: ['shoulder'], setup: 'Bench at 30°. Shoulder blades back and down; dumbbells over the upper chest.', cues: ['Lower to a deep stretch at chest level', 'Press up and slightly in'], faults: ['Bench too steep, turning it into a shoulder press', 'Bouncing out of the bottom'], why: 'Upper-chest and pressing volume without more barbell stress on your shoulders.' }],
  [/incline/i, { m: [['chest', 'front delts'], ['triceps']], joints: ['shoulder'], setup: 'Bench at 30–45°. Touch just below the collarbones.', cues: ['Keep the shoulder blades pinned', 'Bar path straight up'], faults: ['Touching too low on the chest'], why: 'Upper chest and front delt strength that carries over to pressing.' }],
  [/(dumbbell|db).*(shoulder|seated|overhead)|arnold/i, { m: [['front delts', 'triceps'], ['side delts']], joints: ['shoulder', 'elbow'], setup: 'Sit tall, back on the pad, dumbbells at shoulder height.', cues: ['Press up and slightly in', 'Control the descent to ear height'], faults: ['Arching the lower back'], why: 'Shoulder strength with less spinal load than a standing press.' }],
  [/(dumbbell|db).*press|press.*(dumbbell|db)/i, { m: [['chest', 'front delts'], ['triceps']], joints: ['shoulder'], setup: 'Shoulder blades back, dumbbells over the chest.', cues: ['Deep stretch, then press'], faults: ['Bouncing at the bottom'], why: 'Pressing volume with less joint stress.' }],
  [/bench|^bench press/i, { m: [['chest', 'triceps'], ['front delts']], joints: ['shoulder', 'elbow'], setup: 'Eyes under the bar, shoulder blades pinned, feet planted. Grip so forearms are vertical at the bottom.', cues: ['Pull the bar apart to stay tight', 'Touch the same spot every rep', 'Leg drive into the floor as you press'], faults: ['Elbows flaring early', 'Butt or shoulders lifting off the bench', 'Bar drifting toward the stomach'], why: 'Your main strength goal. Every other pressing exercise in the plan exists to make this lift go up.' }],
  [/overhead press|ohp|military/i, { m: [['front delts', 'triceps'], ['side delts', 'upper back']], joints: ['shoulder', 'elbow'], setup: 'Bar on the front of the shoulders, grip just outside them. Squeeze glutes and brace.', cues: ['Move your head back, then through once the bar passes', 'Finish with biceps by your ears'], faults: ['Leaning back into a standing incline press', 'Pressing forward instead of straight up'], why: 'Shoulder and triceps strength that supports bench, plus overhead stability.' }],
  [/lateral raise/i, { m: [['side delts'], []], joints: ['shoulder'], setup: 'Slight forward lean. Lead with the elbows; hands no higher than the elbows.', cues: ['Raise out, not up', 'Two seconds down'], faults: ['Swinging the weight with the hips', 'Shrugging the traps'], why: 'Builds the width of your shoulders. Bench doesn’t train side delts much, so they need direct work.' }],
  [/reverse (pec deck|fly)|rear delt|reverse fly/i, { m: [['rear delts'], ['upper back']], joints: ['shoulder'], setup: 'Chest against the pad, arms slightly bent, handles at shoulder height.', cues: ['Sweep wide, think “hands to the walls”', 'Pause at the back'], faults: ['Squeezing shoulder blades instead of moving the arms', 'Going too heavy and losing range'], why: 'Rear delts balance all the pressing and keep your shoulders healthy and full-looking.' }],
  [/face pull/i, { m: [['rear delts', 'upper back'], []], joints: ['shoulder'], setup: 'Rope at face height. Thumbs back.', cues: ['Pull to the eyes and rotate the hands back', 'Hold one second'], faults: ['Pulling to the chin', 'Leaning back'], why: 'Rear-delt and rotator-cuff work for shoulder health under heavy benching.' }],
  [/pull-?apart/i, { m: [['rear delts', 'upper back'], []], joints: ['shoulder'], setup: 'Straight arms at shoulder height, band shoulder-width.', cues: ['Pull until the band touches the chest', 'Slow on the way back'], faults: ['Bending the elbows'], why: 'Cheap, frequent upper-back volume that helps you hold a tight bench setup.' }],
  [/seal row|chest[- ]supported/i, { m: [['upper back', 'lats'], ['rear delts', 'biceps']], setup: 'Chest on the pad, arms long. Neutral neck.', cues: ['Row elbows toward the hips', 'Full stretch at the bottom'], faults: ['Lifting the chest off the pad', 'Shrugging the weight up'], why: 'Upper back size and strength with no lower-back fatigue, which keeps squat days fresh.' }],
  [/row/i, { m: [['upper back', 'lats'], ['rear delts', 'biceps']], setup: 'Sit tall, slight forward lean at the start.', cues: ['Lead with the elbows', 'Squeeze for a beat at the body'], faults: ['Rocking the torso to move the weight'], why: 'Upper back thickness, and a stronger base to bench from.' }],
  [/pull-?up|chin-?up/i, { m: [['lats'], ['biceps', 'upper back']], joints: ['elbow', 'shoulder'], setup: 'Dead hang, hands just outside the shoulders.', cues: ['Drive elbows down to your ribs', 'Chin over the bar without craning'], faults: ['Half reps', 'Kipping'], why: 'Lat strength relative to body weight, which climbs as your weight comes down.' }],
  [/pulldown/i, { m: [['lats'], ['biceps', 'upper back']], joints: ['elbow'], setup: 'Thighs locked under the pad; slight lean back.', cues: ['Pull elbows down and in', 'Control the stretch at the top'], faults: ['Leaning way back into a row', 'Shortening the stretch'], why: 'Lat size and strength. Strong lats stabilise the bar on bench.' }],
  [/pressdown|pushdown/i, { m: [['triceps'], []], joints: ['elbow'], setup: 'Elbows pinned to your sides, slight forward lean.', cues: ['Full lockout, squeeze', 'Only the forearms move'], faults: ['Elbows drifting forward', 'Using body weight to push'], why: 'Triceps volume for lockout strength, without more stress on the shoulders.' }],
  [/overhead.*(triceps|extension)|triceps extension|skull/i, { m: [['triceps'], []], joints: ['elbow'], setup: 'Elbows pointed forward, upper arms still.', cues: ['Deep stretch behind the head', 'Lock out fully'], faults: ['Flaring the elbows wide'], why: 'Trains the long head of the triceps, which pressdowns miss.' }],
  [/lunge|split squat/i, { m: [['quads', 'glutes'], ['hamstrings']], joints: ['knee'], setup: 'Long enough stride that the front heel stays down.', cues: ['Drop the back knee straight down', 'Drive through the front foot'], faults: ['Front knee caving in'], why: 'Single-leg strength and balance between sides.' }],
  [/paus(e|ed) squat/i, { m: [['quads', 'glutes'], ['lower back', 'abs']], joints: ['knee'], setup: 'Same stance and bar position as your back squat.', cues: ['Stay braced through a 2-second pause in the hole', 'Drive up without losing your chest'], faults: ['Relaxing at the bottom', 'Pause getting shorter on hard reps'], why: 'Builds strength out of the bottom and makes you consistent with depth and position.' }],
  [/leg press/i, { m: [['quads'], ['glutes']], joints: ['knee'], setup: 'Feet mid-platform, shoulder-width. Lower back stays on the pad.', cues: ['Go as deep as you can with your lower back flat', 'Push through the whole foot'], faults: ['Hips rolling up at the bottom', 'Locking out the knees hard'], why: 'Quad volume without loading your back, so you can train legs hard on a cut.' }],
  [/squat/i, { m: [['quads', 'glutes'], ['lower back', 'abs']], joints: ['knee'], setup: 'Bar set on the upper back, big breath into the belt, feet shoulder-width.', cues: ['Knees track over the toes', 'Hips and chest rise together', 'Hit the same depth every rep'], faults: ['Hips shooting up first out of the hole', 'Losing the brace at the bottom'], why: 'Your other main strength goal. Everything on the leg days supports it.' }],
  [/romanian|rdl|stiff/i, { m: [['hamstrings', 'glutes'], ['lower back']], setup: 'Soft knees, bar close to your legs.', cues: ['Push the hips back until you feel the hamstrings stretch', 'Keep the bar touching your legs'], faults: ['Rounding the back to get lower', 'Turning it into a squat'], why: 'Hamstring and glute strength that helps you hold position in the squat.' }],
  [/deadlift/i, { m: [['glutes', 'hamstrings'], ['lower back', 'upper back', 'quads']], joints: ['knee'], setup: 'Bar over mid-foot, shins close, lats tight.', cues: ['Push the floor away', 'Lock hips and knees together'], faults: ['Hips rising first', 'Bar drifting away from the body'], why: 'Whole posterior chain strength.' }],
  [/calf/i, { m: [['calves'], []], setup: 'Balls of the feet on the edge.', cues: ['Full stretch at the bottom, pause', 'Rise as high as you can'], faults: ['Bouncing short reps'], why: 'Lower-leg size and ankle resilience for the running work.' }],
  [/crunch/i, { m: [['abs'], []], setup: 'Kneel facing the cable, rope by your head.', cues: ['Curl your ribs toward your pelvis', 'Hips stay still'], faults: ['Pulling with the arms', 'Sitting back onto the heels'], why: 'Trunk strength for bracing under heavy squats and benches.' }],
  [/leg raise/i, { m: [['abs'], []], setup: 'Dead hang, legs together.', cues: ['Tilt the pelvis up at the top', 'Lower without swinging'], faults: ['Swinging for momentum'], why: 'Lower-ab strength and grip.' }],
  [/ab wheel|rollout/i, { m: [['abs'], ['lats']], setup: 'Kneel, wheel under the shoulders.', cues: ['Ribs down, roll out only as far as you stay flat', 'Pull back with the abs'], faults: ['Lower back sagging'], why: 'Anti-extension strength: holding your brace when the load tries to bend you.' }],
  [/pallof/i, { m: [['abs'], []], setup: 'Stand side-on to the cable at chest height.', cues: ['Press straight out and hold two seconds', 'Don’t let the cable turn you'], faults: ['Rotating toward the cable'], why: 'Anti-rotation strength for a stable trunk.' }],
  [/dead bug|plank/i, { m: [['abs'], []], setup: 'Lower back flat on the floor.', cues: ['Exhale fully as you reach', 'Move slowly'], faults: ['Arching the lower back'], why: 'Bracing control that transfers to heavy lifts.' }],
  [/farmer|carry/i, { m: [['upper back', 'abs'], []], setup: 'Heavy handles at your sides, tall posture.', cues: ['Short, quick steps', 'Shoulders down'], faults: ['Leaning to one side'], why: 'Grip, trunk and upper-back strength.' }],
  [/fly|pec deck/i, { m: [['chest'], ['front delts']], joints: ['shoulder'], setup: 'Slight bend in the elbows, chest up.', cues: ['Stretch wide, hug together'], faults: ['Turning it into a press'], why: 'Chest volume without triceps fatigue.' }],
  [/dip/i, { m: [['triceps', 'chest'], ['front delts']], joints: ['shoulder', 'elbow'], setup: 'Shoulders down, slight forward lean.', cues: ['Lower until upper arms are parallel', 'Lock out'], faults: ['Sinking into the shoulders'], why: 'Triceps and chest strength.' }],
  [/shrug/i, { m: [['upper back'], []], setup: 'Stand tall, arms long.', cues: ['Shrug straight up, pause'], faults: ['Rolling the shoulders'], why: 'Trap size.' }],
  [/abduct/i, { m: [['glutes'], []], setup: 'Sit tall or lean forward over the pads; feet flat.', cues: ['Push the knees out and pause fully open', 'Lean forward to bias the upper glute'], faults: ['Letting the weight snap back', 'Using a range too short to feel it'], why: 'Builds the upper and side glutes, which give the hips their rounded, wider shape.' }],
  [/glute kickback|cable kickback|donkey kick/i, { m: [['glutes'], ['hamstrings']], setup: 'Ankle strap on, hold the frame, slight forward lean.', cues: ['Kick back and slightly out', 'Squeeze the glute at the top without arching'], faults: ['Swinging from the lower back'], why: 'Focused glute work that’s easy to recover from, so the glutes can be trained more often.' }],
  [/back extension|hyperextension/i, { m: [['glutes'], ['hamstrings', 'lower back']], setup: 'Pad just below the hip bones, toes turned out.', cues: ['Round the upper back slightly', 'Lift with the glutes and stop at a straight line'], faults: ['Over-arching at the top'], why: 'Glute-biased hip extension that adds volume without heavy loading.' }],
  [/hip thrust|glute bridge/i, { m: [['glutes'], ['hamstrings']], setup: 'Upper back on the bench, bar over the hips.', cues: ['Chin tucked, ribs down', 'Pause at the top'], faults: ['Arching the lower back to finish'], why: 'Direct glute strength.' }],
]

export function exInfo(name: string): ExInfo | undefined {
  for (const [re, info] of L) if (re.test(name)) return info
  return undefined
}

/** Primary and secondary muscles for any exercise name. */
export function musclesFor(name: string): [Muscle[], Muscle[]] { return exInfo(name)?.m ?? [[], []] }

/** Areas (from AREAS) that an exercise loads. */
export function areasFor(name: string): string[] {
  const i = exInfo(name)
  if (!i) return []
  const hit = new Set<string>([...i.m[0], ...i.m[1], ...(i.joints ?? [])])
  return AREAS.filter(([, , covers]) => covers.some(c => hit.has(c as never))).map(a => a[0])
}

/** Hard sets per muscle for a list of workouts. A heavy single counts as half a set. */
export function volumeOf(list: { w: Workout }[]) {
  const out = new Map<Muscle, number>()
  for (const { w } of list) for (const g of w.groups) {
    const [p, s] = musclesFor(g.name)
    if (!p.length) continue
    let n = 0
    for (const x of g.sets) if (x.done !== false && isWork(x) && x.reps > 0 && (x.rpe == null || x.rpe >= 6)) n += x.type === 'single' || x.reps === 1 ? 0.5 : 1
    for (const m of p) out.set(m, (out.get(m) ?? 0) + n)
    for (const m of s) out.set(m, (out.get(m) ?? 0) + n / 2)
  }
  return out
}
