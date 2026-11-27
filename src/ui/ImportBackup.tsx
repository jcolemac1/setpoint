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

function summary(b: Backup) {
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
  if (b.presets) {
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

export function ImportBackupCard({ welcome }: { welcome?: boolean }) {
  const [b, setB] = useState<Backup | null>(null)
  const [msg, setMsg] = useState('')
  const a = useAsync()
  const pick = (f?: File) => f && a.run(async () => {
    let data: Backup
    try { data = JSON.parse(await f.text()) } catch { throw new Error('That file isn’t a Setpoint export.') }
    if (!data || !String(data.app || '').startsWith('Setpoint') || (!data.days && !data.plan)) throw new Error('That file isn’t a Setpoint export. In the old Setpoint, use You → Export everything.')
    setB(data)
  })
  return <section class={'card' + (welcome ? ' hero' : '')}>
    <div class="head"><IUpload /><h2>{welcome ? 'Coming from Setpoint in Claude?' : 'Restore from an export'}</h2></div>
    <p class="small muted" style="margin-bottom:12px">{welcome ? 'In the old Setpoint, open You → Export everything and save the file. Then pick it here: your plan, meals and full history come across.' : 'Pick a file from Export everything. Days you already have here are merged, not duplicated.'}</p>
    <label class="btn block" style="position:relative;overflow:hidden">{a.busy && !b ? <Spinner /> : <IUpload size={18} />}Choose export file
      <input type="file" accept="application/json,.json" style="position:absolute;inset:0;opacity:0" onChange={e => pick((e.target as HTMLInputElement).files?.[0])} /></label>
    {a.error && !b && <p class="over small" style="margin-top:8px">{a.error}</p>}
    {b && <Dialog title="Bring this data in?" onClose={() => setB(null)} actions={<><button class="btn" disabled={a.busy} onClick={() => setB(null)}>Cancel</button>
      <button class="btn primary" disabled={a.busy} onClick={() => a.run(async () => { await restore(b, setMsg); setB(null); setMsg(''); toast('Your data is here', 'good') })}>{a.busy ? <Spinner /> : null}{a.busy ? msg || 'Saving…' : 'Bring it in'}</button></>}>
      <p>{b.profile?.name ? b.profile.name + '’s Setpoint' : 'Setpoint export'}{b.plan ? ': ' + b.plan.name : ''}.</p>
      <p class="small" style="margin-top:6px">{summary(b)}</p>
      {S.profile && <p class="tiny" style="margin-top:8px">Your profile and plan here are replaced by the ones in the file. Days you already logged here stay and are merged.</p>}
      {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
    </Dialog>}
  </section>
}
void h
