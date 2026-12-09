import { h } from 'preact'
import { useState } from 'preact/hooks'
import { S, dayDoc, saveProfile, today, toast, unit, updateDay } from '../store'
import { addDays } from '../util'
import { latestWeight } from '../stats'
import { convert } from '../units'
import { liters, waterGoal } from '../wins'
import { Bar, Sheet } from './kit'
import { IDrop, IEdit } from '../icons'

const startingGoal = () => { const w = latestWeight(unit()).avg?.v ?? latestWeight(unit()).last?.v; return waterGoal(w != null ? convert(w, unit(), 'kg') : undefined) }

/** Water for the day: tap to add a glass or a bottle. Counts as a daily win from the first day it's used. */
export function WaterCard({ day }: { day: string }) {
  const d = dayDoc(day), p = S.profile, wt = p?.water
  const [edit, setEdit] = useState(false)
  if (!p) return null
  const target = wt?.target ?? startingGoal()
  const ml = d.water ?? 0
  const add = async (n: number) => {
    // It starts counting tomorrow, so turning it on never raises the bar for a day already under way.
    if (!wt && n > 0) await saveProfile({ ...p, water: { target, since: addDays(today(), 1), win: true } })
    await updateDay(day, x => { x.water = Math.max(0, (x.water ?? 0) + n) })
  }
  return <section class="card" aria-label="Water">
    <div class="head"><IDrop /><h2>Water</h2><span class="mid">{liters(ml)}<span class="unit">/ {liters(target)} L</span></span>
      <button class="iconbtn" aria-label="Water goal" onClick={() => setEdit(true)}><IEdit size={20} /></button></div>
    <Bar value={ml} max={target} label="Water" />
    <div class="row" style="margin-top:12px">
      <button class="btn slim grow" onClick={() => add(250)}>+ 250 ml</button>
      <button class="btn slim grow" onClick={() => add(500)}>+ 500 ml</button>
      <button class="btn slim" aria-label="Take away 250 ml" disabled={!ml} onClick={() => add(-250)}>−</button>
    </div>
    {!wt && <p class="tiny" style="margin-top:8px">Your goal of {liters(target)} L comes from your weight: about 35 ml per kg, plus 600 ml for training. Coffee, tea and sparkling water count. Once you start, water is one of your daily wins from the next day.</p>}
    {edit && <WaterSheet target={target} onClose={() => setEdit(false)} />}
  </section>
}

function WaterSheet({ target, onClose }: { target: number; onClose: () => void }) {
  const p = S.profile!
  const [v, setV] = useState(liters(target))
  const [win, setWin] = useState(p.water?.win !== false)
  const save = async () => {
    const n = Math.round(Number(v.replace(',', '.')) * 1000)
    if (!Number.isFinite(n) || n < 500 || n > 8000) { toast('Enter a goal between 0.5 and 8 L', 'bad'); return }
    await saveProfile({ ...p, water: { target: n, since: p.water?.since ?? addDays(today(), 1), win } })
    toast('Water goal saved', 'good'); onClose()
  }
  return <Sheet title="Water goal" onClose={onClose} footer={<button class="btn primary" onClick={save}>Save</button>}>
    <label class="field" for="water-goal"><span>Liters a day</span>
      <div class="suffix"><input class="input" id="water-goal" inputMode="decimal" value={v} onInput={e => setV((e.target as HTMLInputElement).value)} /><em>L</em></div></label>
    <label class="check" style="margin-top:12px"><input type="checkbox" checked={win} onChange={e => setWin((e.target as HTMLInputElement).checked)} />Count water as a daily win</label>
    <p class="tiny" style="margin-top:10px">About 35 ml per kg of body weight is a good base. Add 500 ml for each hour of training, and a little more in dry air or at altitude. Pale yellow urine through the day means you’re drinking enough.</p>
  </Sheet>
}
void h
