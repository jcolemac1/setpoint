import { S, history } from './store'

const BASE = ['Strict raw bench', 'Bench press', 'Paused bench', 'Close-grip bench', 'Incline barbell bench press', 'Dumbbell bench press', 'Incline dumbbell press', 'Cable fly', 'Push-up', 'Dip',
  'Back squat', 'Paused squat', 'Front squat', 'Goblet squat', 'Leg press', 'Hack squat', 'Split squat', 'Bulgarian split squat', 'Reverse lunge', 'Walking lunge', 'Step-up',
  'Deadlift', 'Romanian deadlift', 'Dumbbell Romanian deadlift', 'Good morning', 'Hip thrust', 'Barbell hip thrust', 'Glute bridge', 'Cable hip abduction', 'Back extension',
  'Leg curl', 'Seated leg curl', 'Leg extension', 'Standing calf raise', 'Seated calf raise',
  'Standing barbell overhead press', 'Seated dumbbell press', 'Arnold press', 'Lateral raise', 'Cable lateral raise', 'Reverse fly', 'Face pull', 'Rear delt fly', 'Shrug',
  'Chest-supported row', 'Barbell row', 'Single-arm dumbbell row', 'Cable row', 'Lat pulldown', 'Pull-up', 'Chin-up', 'Assisted pull-up', 'Straight-arm pulldown', 'Inverted row',
  'Skull crushers', 'Cable pressdown', 'Overhead cable triceps extension', 'EZ-bar curl', 'Curl', 'Dumbbell curl', 'Hammer curl', 'Incline dumbbell curl', 'Preacher curl', 'Cable curl',
  'Kneeling cable crunch', 'Dead bug', 'Pallof press', 'Hanging knee raise', 'Plank', 'Ab wheel', 'Farmer carry', 'Suitcase carry', 'Sled push']

export function exerciseNames() {
  const set = new Set<string>(BASE)
  for (const d of S.plan?.days ?? []) for (const e of d.exercises) set.add(e.name)
  for (const h of history().slice(0, 300)) for (const g of h.w.groups) set.add(g.name)
  return [...set].sort((a, b) => a.localeCompare(b))
}

export const ACTIVITIES = ['Walk', 'Run', 'Run / walk', 'Treadmill', 'Mile test', 'Bike', 'Elliptical', 'Row', 'Stairs', 'Swim', 'Pilates', 'Yoga', 'Sport', 'Other']
