export type Unit = 'lb' | 'kg'
export type LenUnit = 'in' | 'cm'
export type SetType = 'warmup' | 'working' | 'single' | 'drop' | 'failure'

export interface Plate { weight: number; pairs: number }
export interface Gym { id: string; name: string; unit: Unit; bar: number; plates: Plate[] }

export interface Macros { calories: number; protein: number; carbs: number; fat: number; fiber?: number; satFat?: number }
export interface Per100 extends Macros {}
export interface FoodItem { name: string; grams: number; per100: Per100 }

export interface Meal extends Macros {
  id: string
  name: string
  at?: number
  items?: FoodItem[]
  source?: 'preset' | 'search' | 'label' | 'barcode' | 'estimate' | 'manual' | 'migrated'
  estimate?: boolean
}

export interface Cardio {
  id: string
  activity: string
  seconds: number
  miles?: number
  speed?: { value: number; unit: 'mph' | 'km/h' }
  incline?: number
  notes?: string
  mileTest?: boolean
}

export interface Checkin {
  unit: Unit
  lenUnit: LenUnit
  weight?: number
  waist?: number
  hips?: number
  thigh?: number
  shoulders?: number
  chest?: number
  arm?: number
  ldl?: number
  hdl?: number
  tg?: number
  notes?: string
  at?: number
}

export interface LiftSet { type: SetType; load: number; reps: number; rpe?: number; done?: boolean }

export interface Target { sets: number; reps: number; repsMax?: number; load: number; type: SetType }

export interface LiftGroup {
  name: string
  planIndex?: number
  target?: Target
  rest: number
  note?: string
  cue?: string
  /** A note the app added during the session (readiness or RPE adjustments). */
  auto?: string
  /** An optional extra set the app offers after a fast top single. */
  offer?: { load: number; reps: number }
  sets: LiftSet[]
}

export interface Workout {
  id: string
  title: string
  planDayId?: string
  unit: Unit
  started: number
  ended?: number
  groups: LiftGroup[]
  notes?: string
  source?: 'setpoint' | 'hevy' | 'migrated'
  ready?: { score: number; level: ReadyLevel }
  warm?: 'heavy' | 'normal' | 'light'
}

export type ReadyLevel = 'green' | 'yellow' | 'red'
export interface Readiness { sleep: number; energy: number; sore: Record<string, 1 | 2>; score: number; level: ReadyLevel; at: number }

export interface CoachNote { text: string; at: number; by?: string }

export interface DayDoc {
  kind: 'day'
  day: string
  meals: Meal[]
  cardio: Cardio[]
  checkin?: Checkin
  workouts: Workout[]
  foodDone?: boolean
  note?: CoachNote
  readiness?: Readiness
  flex?: boolean
  steps?: number
  /** Water drunk, in ml. */
  water?: number
}

export interface PlanExercise {
  name: string
  sets: number
  reps: number
  repsMax?: number
  load: number
  loadMax?: number
  type: SetType
  rest: number
  per?: 'side' | 'leg' | 'm'
  cue?: string
}

export interface PlanDay { id: string; weekday: number; title: string; exercises: PlanExercise[] }

export interface CardioSlot { weekday: number; activity: string; mode: string; brief: string; speed?: { value: number; unit: 'mph' | 'km/h' }; incline?: number }
export interface CardioWeek { start: string; minutes: number[]; focus: string; briefs?: (string | null)[]; repeat?: boolean }

export interface Phase { start: string; title: string; targets: Macros | null; flex?: Macros | null; flexPerWeek?: number; note?: string; flexNote?: string }

export type GoalMetric = 'weight' | 'lift' | 'mile' | 'ldl' | 'waist'
export interface Goal {
  id: string
  label: string
  metric: GoalMetric
  lift?: string
  target: number
  start?: number
  by?: string
  milestone?: boolean
  /** A body weight to hold, not reach: how far either side still counts. */
  band?: number
}

export interface Plan {
  kind: 'plan'
  v: 1
  name: string
  start: string
  end: string
  unit: Unit
  days: PlanDay[]
  cardio: { slots: CardioSlot[]; weeks: CardioWeek[] }
  phases: Phase[]
  goals: Goal[]
  rules: { title: string; text: string }[]
  by?: string
  /** Weekly check-in overrides: from `start` until the phase ends or a newer check-in. */
  adjust?: { start: string; targets: Macros; flex?: Macros; phase?: string }[]
  tests?: TestPlan[]
  steps?: number
  /** Stable id, so finished plans can be kept and compared. */
  id?: string
  /** 'maintain' = holding at a checkpoint between setpoints. */
  mode?: 'goal' | 'maintain'
  /** How this plan came from the person's own words: their goal, the pace they chose and what on-track looks like. */
  studio?: StudioRecord
  /** Maintenance: the weight being held and how far either side still counts as holding. */
  setpoint?: { weight: number; band: number; since: string }
}

export interface StudioRecord {
  words: string
  headline: string
  kind: 'lose' | 'gain' | 'recomp' | 'strength' | 'maintain'
  pace: 'steady' | 'moderate' | 'aggressive'
  verdict: string
  assumptions: string[]
  model?: import('./goals').Model
  /** More lifts followed beside `model`, each with its own path. */
  also?: import('./goals').Model[]
  milestones: import('./goals').Milestone[]
  part?: { n: number; of: number; totalWeeks: number }
  /** The full goal when this plan is one part of it. */
  fullChange?: number
}

/** A plan that has ended, kept as a checkpoint in the plan history. */
export interface PlanRecord {
  kind: 'planRecord'
  id: string
  plan: Plan
  ended: string
  outcome: 'completed' | 'switched' | 'maintenance-ended'
  result: { startW?: number; endW?: number; change?: number; liftStart?: number; liftEnd?: number; lifts?: { name: string; start: number; end: number }[]; sessions: number }
  at: number
}

export interface TestPlan { id: string; lift: string; date: string; goal?: number }

export interface Profile {
  kind: 'profile'
  v: 1
  name: string
  unit: Unit
  lenUnit: LenUnit
  distUnit: 'mi' | 'km'
  tz: string
  gyms: { selected: string; list: Gym[] }
  coach: boolean
  intake?: Intake
  imported?: string
  planUpdate?: string
  created: number
  volume?: Record<string, [number, number]>
  share?: { on: boolean; weight: boolean; food: boolean; wins?: boolean }
  /** Daily water goal in ml. It counts as a daily win from `since`, unless `win` is false. */
  water?: { target: number; since: string; win?: boolean }
  readiness?: boolean
  lastPhoto?: string
  starter?: string
}

export interface Intake {
  goal: string
  sex?: 'male' | 'female'
  age?: number
  heightCm?: number
  weight?: number
  targetWeight?: number
  experience: 'new' | 'regular' | 'experienced'
  equipment: 'full' | 'dumbbells' | 'bodyweight'
  days: number
  minutes: number
  focus: string[]
  start: string
  end: string
  diet?: string
  exclusions?: string
  lifts?: { name: string; load: number; reps: number }[]
}

export interface Preset extends Macros { id: string; name: string; items?: FoodItem[]; detail?: string; servings?: number }
export interface CustomFood { id: string; name: string; per100: Per100; serving?: number }
export interface PresetsDoc { kind: 'presets'; meals: Preset[]; foods: CustomFood[] }

export interface WeekDoc { kind: 'week'; week: string; text: string; at: number; by?: string }
export interface ArchiveDoc { kind: 'archive'; part: number; sessions: (Workout & { day: string })[] }

export interface NutriCheck {
  kind: 'nutri'; day: string; at: number
  tdee: number; observed: number; conf: 'low' | 'medium' | 'high'
  intake: number; days: number; weighIns: number; rate: number; unit: Unit
  trend: [number, number]; goalRate: number
  before: Macros | null; after: Macros; note?: string
}
export interface PhotoDoc { kind: 'photo'; day: string; pose: 'front' | 'side' | 'back'; data: string; thumb: string; at: number }
export interface FormDoc { kind: 'form'; id: string; day: string; lift: string; note?: string; frames: string[]; result: FormResult; at: number }
export interface FormResult { summary: string; good: string[]; fix: string[]; cue: string; limits?: string }
export interface ReportDoc { kind: 'report'; id: string; from: string; to: string; stats: unknown; text?: string; at: number }
