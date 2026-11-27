import type { Gym, Unit } from './types'
import { round } from './util'

export const LB_PER_KG = 2.2046226218487757
export function convert(load: number, from: Unit, to: Unit) {
  if (from === to) return load
  return from === 'kg' ? load * LB_PER_KG : load / LB_PER_KG
}

export function standardGym(unit: Unit): Gym {
  return unit === 'lb'
    ? { id: 'gym-lb', name: 'Pound plates', unit: 'lb', bar: 45, plates: [45, 35, 25, 10, 5, 2.5].map((w, i) => ({ weight: w, pairs: i === 0 ? 4 : 1 })) }
    : { id: 'gym-kg', name: 'Kilo plates', unit: 'kg', bar: 20, plates: [25, 20, 15, 10, 5, 2.5, 1.25].map((w, i) => ({ weight: w, pairs: i < 2 ? 4 : 1 })) }
}

/** Smallest change in total bar weight the gym can make. */
export function gymStep(g: Gym) {
  const smallest = Math.min(...g.plates.map(p => p.weight))
  return Number.isFinite(smallest) ? smallest * 2 : g.unit === 'lb' ? 5 : 2.5
}

export const isBarbell = (name: string) => {
  const n = name.toLowerCase()
  if (/dumbbell|machine|smith|cable|kettlebell|landmine|trap bar|db |ez-bar|ez bar/.test(n)) return false
  return /barbell|bench|squat|deadlift|overhead press|\bpress\b.*barbell|good ?morning|row \(barbell\)|bent over row|hip thrust/.test(n)
}

/** Display a load in the viewer's unit, rounded to something you can put on the bar. */
export function shown(load: number, from: Unit, to: Unit, name = '', gym?: Gym) {
  if (!load) return 0
  const v = convert(load, from, to)
  if (from === to) return round(v, 2)
  if (gym && gym.unit === to && isBarbell(name)) {
    const step = gymStep(gym)
    return round(Math.round(v / step) * step, 2)
  }
  const step = to === 'kg' ? (v >= 20 ? 1.25 : 0.5) : (v >= 20 ? 2.5 : 1)
  return round(Math.round(v / step) * step, 2)
}

export function roundToGym(load: number, gym: Gym, name: string) {
  if (!isBarbell(name)) return round(load, 2)
  const step = gymStep(gym)
  return round(Math.max(gym.bar, Math.round(load / step) * step), 2)
}

/** Fewest plates per side for a total, given the inventory. Returns null if it can't be made exactly. */
export function platePlan(g: Gym, total: number): { side: number[]; made: number } | null {
  const per = (total - g.bar) / 2
  if (per < -1e-9) return null
  const plates = [...g.plates].sort((a, b) => b.weight - a.weight)
  const side: number[] = []
  let left = round(per, 4)
  for (const p of plates) {
    let n = 0
    while (left + 1e-9 >= p.weight && n < p.pairs) { side.push(p.weight); left = round(left - p.weight, 4); n++ }
  }
  return { side, made: round(g.bar + 2 * (per - left), 2) }
}

export const kmh = (s: { value: number; unit: 'mph' | 'km/h' }) => s.unit === 'km/h' ? s.value : s.value * 1.609344
export const mph = (s: { value: number; unit: 'mph' | 'km/h' }) => s.unit === 'mph' ? s.value : s.value / 1.609344
