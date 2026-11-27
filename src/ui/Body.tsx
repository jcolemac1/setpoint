import { h } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { PhotoDoc } from '../types'
import { S, col, saveProfile, sortedDays, today, toast, unit, write } from '../store'
import { shrink } from '../media'
import { convert } from '../units'
import { dayDiff, fullDate, round, shortDate } from '../util'
import { Seg, Sheet, Spinner, useAsync } from './kit'
import { ICamera, ITrash } from '../icons'

type Pose = PhotoDoc['pose']
const POSES: [Pose, string][] = [['front', 'Front'], ['side', 'Side'], ['back', 'Back']]

/** Weight and waist logged closest to a day (within 4 days). */
function near(day: string) {
  const u = unit()
  let best: { d: number; w?: number; waist?: number; lu?: string } | undefined
  for (const d of sortedDays()) {
    if (!d.checkin) continue
    const dd = Math.abs(dayDiff(d.day, day))
    if (dd > 4 || (best && dd >= best.d)) continue
    best = { d: dd, w: d.checkin.weight != null ? round(convert(d.checkin.weight, d.checkin.unit, u), 1) : undefined, waist: d.checkin.waist, lu: d.checkin.lenUnit }
  }
  return best
}

export function PhotosCard() {
  const [list, setList] = useState<PhotoDoc[] | null>(null)
  const [add, setAdd] = useState(false)
  const [cmp, setCmp] = useState(false)
  const [day, setDay] = useState<string | null>(null)
  const load = () => col().where('kind', '==', 'photo').get().then((s: { docs: { data: () => PhotoDoc }[] }) => setList(s.docs.map(d => d.data()).sort((a, b) => a.day < b.day ? 1 : -1))).catch(() => setList([]))
  useEffect(() => { load() }, [])
  const days = [...new Set((list ?? []).map(p => p.day))]
  const last = days[0]
  const due = !last || dayDiff(today(), last) >= 28
  return <section class="card">
    <div class="head"><ICamera /><h2>Progress photos</h2>{due && list && <span class="pill gold">Due</span>}</div>
    {list === null ? <Spinner /> : <>
      {days.length ? <div class="photostrip">{days.slice(0, 6).map(d => { const f = list.find(p => p.day === d && p.pose === 'front') ?? list.find(p => p.day === d)!; return <button onClick={() => setDay(d)} aria-label={'Photos from ' + fullDate(d)}><img src={f.thumb} alt="" /><span>{shortDate(d)}</span></button> })}</div>
        : <p class="small muted">Monthly front, side and back photos show changes the scale and tape miss. They stay in your private log; Claude never sees them.</p>}
      <div class="row" style="margin-top:12px"><button class="btn slim primary grow" onClick={() => setAdd(true)}><ICamera size={18} />{last === today() ? 'Add more' : 'Take today’s photos'}</button>{days.length > 1 && <button class="btn slim" onClick={() => setCmp(true)}>Compare</button>}</div>
    </>}
    {add && <AddPhotos onClose={() => setAdd(false)} onSaved={load} />}
    {cmp && list && <Compare list={list} days={days} onClose={() => setCmp(false)} />}
    {day && list && <Sheet title={fullDate(day)} onClose={() => setDay(null)} footer={<button class="btn danger" onClick={async () => { for (const p of list.filter(x => x.day === day)) await write('ph-' + p.day + '-' + p.pose, null); setDay(null); load(); toast('Photos deleted') }}><ITrash />Delete these photos</button>}>
      <div class="cmp">{list.filter(p => p.day === day).map(p => <figure><img src={p.data} alt={p.pose + ' photo'} /><figcaption>{p.pose}</figcaption></figure>)}</div>
      {near(day) && <p class="small" style="margin-top:8px">{[near(day)!.w ? near(day)!.w + ' ' + unit() : '', near(day)!.waist ? 'waist ' + near(day)!.waist + ' ' + near(day)!.lu : ''].filter(Boolean).join(' · ')}</p>}
    </Sheet>}
  </section>
}

function AddPhotos({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [shots, setShots] = useState<Partial<Record<Pose, { data: string; thumb: string }>>>({})
  const a = useAsync()
  const t = today()
  const pick = (pose: Pose, f?: File) => f && a.run(async () => { const [data, thumb] = await Promise.all([shrink(f, 900, 0.72), shrink(f, 220, 0.7)]); setShots(s => ({ ...s, [pose]: { data, thumb } })) })
  const save = () => a.run(async () => {
    for (const [pose, v] of Object.entries(shots) as [Pose, { data: string; thumb: string }][]) {
      const doc: PhotoDoc = { kind: 'photo', day: t, pose, data: v.data, thumb: v.thumb, at: Date.now() }
      await write('ph-' + t + '-' + pose, doc)
    }
    await saveProfile({ ...S.profile!, lastPhoto: t })
    toast('Photos saved', 'good'); onSaved(); onClose()
  })
  return <Sheet title="Progress photos" onClose={onClose} footer={<button class="btn primary" disabled={a.busy || !Object.keys(shots).length} onClick={save}>{a.busy ? <Spinner /> : null}Save {Object.keys(shots).length || ''} photos</button>}>
    <p class="small muted" style="margin-bottom:12px">Same spot, same light, same time of day (morning, before eating). Phone at chest height, about 2 m away. Relaxed, arms slightly out.</p>
    <div class="poses">{POSES.map(([k, l]) => <label class="pose">
      {shots[k] ? <img src={shots[k]!.thumb} alt={l + ' photo'} /> : <ICamera />}<span>{l}</span>
      <input type="file" accept="image/*" style="position:absolute;inset:0;opacity:0" aria-label={'Add ' + l.toLowerCase() + ' photo'} onChange={e => pick(k, (e.target as HTMLInputElement).files?.[0])} />
    </label>)}</div>
    {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
  </Sheet>
}

function Compare({ list, days, onClose }: { list: PhotoDoc[]; days: string[]; onClose: () => void }) {
  const [pose, setPose] = useState<Pose>('front')
  const [a, setA] = useState(days[days.length - 1])
  const [b, setB] = useState(days[0])
  const img = (d: string) => list.find(p => p.day === d && p.pose === pose)
  const cap = (d: string) => { const n = near(d); return [shortDate(d), n?.w ? n.w + ' ' + unit() : '', n?.waist ? 'waist ' + n.waist : ''].filter(Boolean).join(' · ') }
  return <Sheet title="Compare" onClose={onClose}>
    <Seg label="Pose" value={pose} onChange={setPose} options={POSES} />
    <div class="grid2" style="margin-top:12px">
      <label class="field" for="cmp-a"><span>Before</span><select class="input" id="cmp-a" value={a} onChange={e => setA((e.target as HTMLSelectElement).value)}>{days.map(d => <option value={d}>{fullDate(d)}</option>)}</select></label>
      <label class="field" for="cmp-b"><span>After</span><select class="input" id="cmp-b" value={b} onChange={e => setB((e.target as HTMLSelectElement).value)}>{days.map(d => <option value={d}>{fullDate(d)}</option>)}</select></label>
    </div>
    <div class="cmp">{[a, b].map(d => <figure>{img(d) ? <img src={img(d)!.data} alt={pose + ' ' + d} /> : <div class="nophoto">No {pose} photo</div>}<figcaption>{cap(d)}</figcaption></figure>)}</div>
    <p class="tiny" style="margin-top:8px">{dayDiff(b, a) > 0 ? dayDiff(b, a) + ' days apart.' : ''}</p>
  </Sheet>
}
void h
