import type { Plan, PresetsDoc, Profile } from './types'
import { S, savePlan, savePresets, saveProfile } from './store'
import { standardGym } from './units'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

/** A ready-made setup the page owner leaves for someone they share Setpoint with. */
export interface Starter {
  kind: 'starter'; id: string; for: string; from: string; title: string; summary: string[]
  profile: Partial<Profile>; plan: Plan; presets: PresetsDoc; created: number
}

export async function loadStarters(): Promise<Starter[]> {
  const db = S.rt?.db
  if (!db || S.rt?.owner) return []
  try {
    const snap = await db.collection('starters').get()
    return snap.docs.map((d: Any) => d.data() as Starter)
      .filter((x: Starter) => x?.kind === 'starter' && x.plan?.days && x.id !== S.profile?.starter)
      .sort((a: Starter, b: Starter) => b.created - a.created)
  } catch { return [] }
}

/** Copy a starter into this person's own private log. Their history is untouched; saved meals are merged. */
export async function claimStarter(st: Starter) {
  const p0 = S.profile
  const unit = st.profile.unit || p0?.unit || 'lb'
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const gyms = p0?.gyms ?? (() => { const a = standardGym(unit), b = standardGym(unit === 'lb' ? 'kg' : 'lb'); return { selected: a.id, list: [a, b] } })()
  const profile: Profile = p0
    ? { ...p0, starter: st.id, volume: st.profile.volume ?? p0.volume, intake: p0.intake ?? st.profile.intake }
    : { kind: 'profile', v: 1, name: (st.profile.name || S.rt?.me?.name || st.for).slice(0, 40), unit, lenUnit: st.profile.lenUnit || 'cm', distUnit: st.profile.distUnit || 'km', tz, gyms, coach: true, readiness: true, volume: st.profile.volume, intake: st.profile.intake, created: Date.now(), starter: st.id }
  const mine = S.presets ?? { kind: 'presets' as const, meals: [], foods: [] }
  const have = new Set(mine.meals.map(m => m.name.toLowerCase()))
  const presets: PresetsDoc = { kind: 'presets', meals: [...st.presets.meals.filter(m => !have.has(m.name.toLowerCase())), ...mine.meals], foods: [...mine.foods, ...(st.presets.foods ?? []).filter(f => !mine.foods.some(x => x.name.toLowerCase() === f.name.toLowerCase()))] }
  await savePlan({ ...st.plan, by: 'starter' })
  await savePresets(presets)
  await saveProfile(profile)
}
