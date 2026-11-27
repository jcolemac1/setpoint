import { h } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import { S, today } from '../store'
import { checkinDue, testPlan, weekScore } from '../insights'
import { addDays, dayDiff, mondayOf, safeLocal, saveLocal, shortDate } from '../util'
import { NutritionCheckSheet } from './Nutrition'
import { IStar, IX } from '../icons'

/** Today's short list of things worth doing, plus this week's consistency. */
export function DueCard({ go }: { go: (t: string) => void }) {
  const t = today()
  const [check, setCheck] = useState(false)
  const [, bump] = useState(0)
  const ws = useMemo(() => weekScore(mondayOf(t)), [S.version])
  const due = useMemo(() => checkinDue(t), [S.version])
  const tests = (S.plan?.tests ?? []).filter(x => x.date >= t && dayDiff(x.date, t) <= 21)
  const lastPhoto = S.profile?.lastPhoto
  const dismissed = safeLocal<string>('sp.photosLater', '')
  const photos = (!lastPhoto || dayDiff(t, lastPhoto) >= 28) && !(dismissed && dismissed > t)
  const items: h.JSX.Element[] = []
  if (due) items.push(<button class="item" onClick={() => setCheck(true)}><span class="t"><b>Weekly nutrition check-in is ready</b><small>See what you really burn and adjust targets</small></span></button>)
  for (const tp of tests) {
    const o = testPlan(tp), win = o.windows.find(w => t >= w.from && t <= w.to)
    items.push(<button class="item" onClick={() => go('progress')}><span class="t"><b>{o.label} test in {dayDiff(tp.date, t)} days ({shortDate(tp.date)})</b><small>{win ? win.title + ': ' + win.text : o.gate.text}</small></span></button>)
  }
  if (photos) items.push(<div class="item"><span class="t"><b>{lastPhoto ? 'Monthly progress photos are due' : 'Start progress photos'}</b><small>Progress → Body. Takes a minute.</small></span><button class="iconbtn" aria-label="Remind me next week" onClick={() => { saveLocal('sp.photosLater', addDays(t, 7)); bump(n => n + 1) }}><IX size={18} /></button></div>)
  if (!items.length && ws.score == null) return null
  return <section class="card" aria-label="This week">
    <div class="head"><IStar /><h2>This week</h2>{ws.score != null && <button class="link" onClick={() => go('progress')} aria-label={'Consistency ' + ws.score + ' out of 100. Open Progress'}>Consistency {ws.score}</button>}</div>
    {items.length ? <div class="list">{items}</div> : <p class="tiny">{ws.parts.filter(p => p.value < 1).map(p => p.label + ': ' + p.detail).slice(0, 2).join(' · ') || 'Everything is on track so far.'}</p>}
    {check && <NutritionCheckSheet onClose={() => setCheck(false)} />}
  </section>
}
