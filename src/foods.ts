import type { CustomFood, FoodItem, Macros, Per100, Preset } from './types'
import { round } from './util'

type Row = [string, number, number, number, number, number, number?]
let rows: Row[] | null = null
let loading: Promise<Row[]> | null = null

export function loadFoods() {
  if (rows) return Promise.resolve(rows)
  if (!loading) loading = fetch('foods.json').then(r => r.ok ? r.json() : []).then((r: Row[]) => (rows = Array.isArray(r) ? r : [])).catch(() => (rows = []))
  return loading
}

export interface Hit { name: string; per100: Per100; kind: 'reference' | 'mine'; serving?: number }

export function searchFoods(q: string, mine: CustomFood[], limit = 40): Hit[] {
  const words = q.toLowerCase().split(/[\s,]+/).filter(w => w.length > 1)
  if (!words.length) return mine.slice(0, limit).map(f => ({ name: f.name, per100: f.per100, kind: 'mine', serving: f.serving }))
  const score = (name: string) => {
    const n = name.toLowerCase()
    if (!words.every(w => n.includes(w))) return -1
    let s = 100 - Math.min(n.length, 90)
    if (n.startsWith(words[0])) s += 40
    if (/\braw\b/.test(n) && !words.includes('raw')) s -= 8
    if (/\bcooked|roasted|boiled|grilled\b/.test(n)) s += 4
    return s
  }
  const out: (Hit & { s: number })[] = []
  for (const f of mine) { const s = score(f.name); if (s >= 0) out.push({ name: f.name, per100: f.per100, kind: 'mine', serving: f.serving, s: s + 60 }) }
  for (const r of rows || []) {
    const s = score(r[0])
    if (s >= 0) out.push({ name: r[0], per100: { calories: r[1], protein: r[2], carbs: r[3], fat: r[4], fiber: r[5], satFat: r[6] }, kind: 'reference', s })
  }
  return out.sort((a, b) => b.s - a.s).slice(0, limit)
}

export function itemMacros(i: FoodItem): Macros {
  const f = i.grams / 100
  return {
    calories: i.per100.calories * f, protein: i.per100.protein * f, carbs: i.per100.carbs * f, fat: i.per100.fat * f,
    fiber: (i.per100.fiber ?? 0) * f, satFat: i.per100.satFat != null ? i.per100.satFat * f : undefined,
  }
}
export function sumMacros(list: Partial<Macros>[]): Macros {
  const t: Macros = { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, satFat: 0 }
  let sat = false
  for (const m of list) {
    t.calories += m.calories || 0; t.protein += m.protein || 0; t.carbs += m.carbs || 0; t.fat += m.fat || 0; t.fiber! += m.fiber || 0
    if (m.satFat != null) { sat = true; t.satFat! += m.satFat }
  }
  if (!sat) delete t.satFat
  return t
}
export const tidy = (m: Macros): Macros => ({
  calories: Math.round(m.calories), protein: round(m.protein, 1), carbs: round(m.carbs, 1), fat: round(m.fat, 1),
  ...(m.fiber != null ? { fiber: round(m.fiber, 1) } : {}), ...(m.satFat != null ? { satFat: round(m.satFat, 1) } : {}),
})

export function scalePreset(p: Preset, servings: number): Macros & { items?: FoodItem[] } {
  const k = servings
  const per = k / (p.servings && p.servings > 0 ? p.servings : 1)
  return {
    ...tidy({ calories: p.calories * k, protein: p.protein * k, carbs: p.carbs * k, fat: p.fat * k, fiber: p.fiber != null ? p.fiber * k : undefined, satFat: p.satFat != null ? p.satFat * k : undefined }),
    items: p.items?.map(i => ({ ...i, grams: round(i.grams * per, 1) })),
  }
}

export const ATTRIBUTION = { by: 'TempoLife', byUrl: 'https://tempolife.app', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', note: 'A selection of about 300 everyday foods adapted from USDA SR Legacy entries. For anything else, snap the label or describe the meal.' }
