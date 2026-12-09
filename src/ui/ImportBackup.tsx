import { h } from 'preact'
import { useState } from 'preact/hooks'
import type { DayDoc, Plan, PresetsDoc, Profile, Workout } from '../types'
import { S, loadArchive, savePlan, savePresets, saveProfile, toast, write } from '../store'
import { packArchive } from '../importers'
import { Dialog, Spinner, useAsync } from './kit'
import { IUpload } from '../icons'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

interface Backup {
  app?: string; profile?: Profile; plan?: Plan; presets?: PresetsDoc; days?: DayDoc[]; weeks?: Any[]; checkins?: Any[]
  archive?: (Workout & { day: string })[]; photos?: Any[]; forms?: Any[]; reports?: Any[]
}

/** A file that only carries saved meals, like the ones Claude makes for a new recipe. Nothing else in the log is touched. */
export const mealsOnly = (b: Backup) => !!b.presets?.meals.length && !b.profile && !b.plan
  && ![b.days, b.weeks, b.checkins, b.archive, b.photos, b.forms, b.reports].some(x => x?.length)

const sameName = (b: Backup) => {
  const have = new Set((S.presets?.meals ?? []).map(m => m.name.toLowerCase()))
  return (b.presets?.meals ?? []).filter(m => have.has(m.name.toLowerCase())).length
}

function summary(b: Backup) {
  if (mealsOnly(b)) {
    const n = b.presets!.meals.length, upd = sameName(b)
    return n + (n === 1 ? ' saved meal' : ' saved meals') + (upd ? ' · ' + upd + ' already in your list and will be updated' : '')
  }
  const lifts = (b.days ?? []).reduce((n, d) => n + (d.workouts?.length ?? 0), 0) + (b.archive?.length ?? 0)
  return [
    (b.days?.length ?? 0) + ' days', lifts + ' workouts', (b.presets?.meals.length ?? 0) + ' saved meals',
    ...(b.photos?.length ? [b.photos.length + ' photos'] : []), ...(b.reports?.length ? [b.reports.length + ' reports'] : []),
  ].join(' · ')
}

/** Write a Setpoint export into this log. Days already here are merged, so running it twice doesn't duplicate anything. */
async function restore(b: Backup, onProgress: (t: string) => void) {
  if (b.profile) await saveProfile({ ...(S.profile ?? {}), ...b.profile, tz: b.profile.tz || S.profile?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone } as Profile)
  if (b.plan) await savePlan(b.plan)
  if (b.presets && mealsOnly(b)) {
    // A meals-only file is a newer version of those meals: same name replaces in place, new names are added.
    const mine = S.presets ?? { kind: 'presets' as const, meals: [], foods: [] }
    const incoming = new Map(b.presets.meals.map(m => [m.name.toLowerCase(), m]))
    const meals = mine.meals.map(m => { const n = incoming.get(m.name.toLowerCase()); if (!n) return m; incoming.delete(m.name.toLowerCase()); return { ...n, id: m.id } })
    await savePresets({ ...mine, meals: [...meals, ...incoming.values()] })
  } else if (b.presets) {
    const mine = S.presets ?? { kind: 'presets' as const, meals: [], foods: [] }
    const names = new Set(mine.meals.map(m => m.name.toLowerCase())), foods = new Set(mine.foods.map(f => f.name.toLowerCase()))
    await savePresets({ kind: 'presets', meals: [...mine.meals, ...b.presets.meals.filter(m => !names.has(m.name.toLowerCase()))], foods: [...mine.foods, ...(b.presets.foods ?? []).filter(f => !foods.has(f.name.toLowerCase()))] })
  }
  const jobs: [string, Any][] = []
  for (const d of b.days ?? []) {
    const cur = S.days.get(d.day)
    if (!cur) { jobs.push(['d-' + d.day, d]); continue }
    const ids = new Set([...cur.meals.map(m => m.id), ...cur.workouts.map(w => w.id), ...cur.cardio.map(c => c.id)])
    jobs.push(['d-' + d.day, { ...d, ...cur, meals: [...cur.meals, ...d.meals.filter(m => !ids.has(m.id))], workouts: [...cur.workouts, ...d.workouts.filter(w => !ids.has(w.id))], cardio: [...cur.cardio, ...d.cardio.filter(c => !ids.has(c.id))] }])
  }
  for (const w of b.weeks ?? []) if (w?.week) jobs.push(['w-' + w.week, w])
  for (const n of b.checkins ?? []) if (n?.day) jobs.push(['n-' + n.day, n])
  for (const r of b.reports ?? []) if (r?.id) jobs.push(['r-' + r.id, r])
  for (const f of b.forms ?? []) if (f?.id) jobs.push(['fc-' + f.id, f])
  for (const p of b.photos ?? []) if (p?.day && p.pose) jobs.push(['ph-' + p.day + '-' + p.pose, p])
  if (b.archive?.length) {
    const have = new Set(S.archive.map(a => a.id))
    const fresh = b.archive.filter(a => !have.has(a.id))
    const start = S.archive.length ? 900 : 1
    for (const a of packArchive(fresh, start)) jobs.push([a.id, a.data])
  }
  for (let i = 0; i < jobs.length; i += 12) {
    onProgress('Saving ' + Math.min(i + 12, jobs.length) + ' of ' + jobs.length)
    await Promise.all(jobs.slice(i, i + 12).map(([id, v]) => write(id, v)))
  }
  await loadArchive()
}

const json = (t: string): Any => { try { return JSON.parse(t) } catch { return undefined } }
const unb64 = (t: string) => { try { return new TextDecoder().decode(Uint8Array.from(atob(t.replace(/\s/g, '')), c => c.charCodeAt(0))) } catch { return '' } }

/** Read an export however the phone saved it: plain, with a byte-order mark, base64 or as a data URL. Errors say what the file actually is. */
export function readBackup(raw: string, name = 'That file'): Backup {
  let data = json(raw)
  if (data === undefined && /^data:[^,]*;base64,/.test(raw)) data = json(unb64(raw.slice(raw.indexOf(',') + 1)))
  if (data === undefined && /^[A-Za-z0-9+/=\s]+$/.test(raw.slice(0, 400))) data = json(unb64(raw))
  if (data && typeof data === 'object' && !Array.isArray(data) && !data.app && data.data && typeof data.data === 'object') data = data.data
  if (data === undefined) {
    if (/exercise_title|exercise name/i.test(raw.slice(0, 600))) throw new Error(name + ' is a Hevy or Strong workout file. Set up first, then bring it in from You → Import Hevy or Strong history.')
    throw new Error('Couldn’t read ' + name + '. Pick the .json file that Export everything saved.')
  }
  if (data?.tables && data?.defaults) throw new Error(name + ' is the snapshot from the older ChatGPT Setpoint, not an export from Setpoint in Claude. There, use You → Export everything.')
  const looks = data && typeof data === 'object' && !Array.isArray(data) && (String(data.app || '').startsWith('Setpoint') || data.plan || data.days || data.profile || data.presets)
  if (!looks || (!data.days && !data.plan && !data.presets?.meals?.length)) throw new Error(name + ' isn’t a Setpoint export. In Setpoint in Claude, use You → Export everything, then pick the file it saves.')
  return data as Backup
}

export function ImportBackupCard({ welcome }: { welcome?: boolean }) {
  const [b, setB] = useState<Backup | null>(null)
  const [msg, setMsg] = useState('')
  const a = useAsync()
  const pick = (f?: File) => f && a.run(async () => {
    const data = readBackup((await f.text()).replace(/^﻿/, '').trim(), f.name)
    setB(data)
  })
  return <section class={'card' + (welcome ? ' hero' : '')}>
    <div class="head"><IUpload /><h2>{welcome ? 'Coming from Setpoint in Claude?' : 'Restore from an export'}</h2></div>
    <p class="small muted" style="margin-bottom:12px">{welcome ? 'In the old Setpoint, open You → Export everything and save the file. Then pick it here: your plan, meals and full history come across.' : 'Pick a file from Export everything. Days you already have here are merged, not duplicated.'}</p>
    <label class="btn block" style="position:relative;overflow:hidden">{a.busy && !b ? <Spinner /> : <IUpload size={18} />}Choose export file
      <input type="file" accept="application/json,.json" style="position:absolute;inset:0;opacity:0" onChange={e => pick((e.target as HTMLInputElement).files?.[0])} /></label>
    {a.error && !b && <p class="over small" style="margin-top:8px">{a.error}</p>}
    {b && <Dialog title={mealsOnly(b) ? 'Add these saved meals?' : 'Bring this data in?'} onClose={() => setB(null)} actions={<><button class="btn" disabled={a.busy} onClick={() => setB(null)}>Cancel</button>
      <button class="btn primary" disabled={a.busy} onClick={() => a.run(async () => { const only = mealsOnly(b), upd = only && sameName(b) > 0; await restore(b, setMsg); setB(null); setMsg(''); toast(only ? (upd ? 'Saved meals updated' : 'Saved meals added') : 'Your data is here', 'good') })}>{a.busy ? <Spinner /> : null}{a.busy ? msg || 'Saving…' : mealsOnly(b) ? 'Add meals' : 'Bring it in'}</button></>}>
      {mealsOnly(b)
        ? <><p>{b.presets!.meals.map(m => m.name).join(', ')}.</p>
          <p class="small" style="margin-top:6px">{summary(b)}</p>
          <p class="tiny" style="margin-top:8px">Only your saved meals change. Your plan, profile and logged days stay as they are.</p></>
        : <><p>{b.profile?.name ? b.profile.name + '’s Setpoint' : 'Setpoint export'}{b.plan ? ': ' + b.plan.name : ''}.</p>
          <p class="small" style="margin-top:6px">{summary(b)}</p>
          {S.profile && (b.profile || b.plan) && <p class="tiny" style="margin-top:8px">Your {b.profile && b.plan ? 'profile and plan' : b.plan ? 'plan' : 'profile'} here {b.profile && b.plan ? 'are' : 'is'} replaced by the one{b.profile && b.plan ? 's' : ''} in the file. Days you already logged here stay and are merged.</p>}</>}
      {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
    </Dialog>}
  </section>
}
void h
