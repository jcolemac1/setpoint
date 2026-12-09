import { h } from 'preact'
import { useMemo } from 'preact/hooks'
import { S, today } from '../store'
import { phaseFor } from '../plan'
import { counts, needed, planDayNumber, streakOf, winsFor } from '../wins'
import { WEEKDAYS, weekdayOf } from '../util'
import { Bar } from './kit'
import { ICheck, IFlame } from '../icons'

/** A ring that fills one segment per win. */
function Ring({ done, of }: { done: number; of: number }) {
  const r = 26, c = 2 * Math.PI * r, gap = of > 1 ? 4 : 0, seg = c / of - gap
  const full = done === of
  return <svg class={'ring' + (full ? ' full' : '')} width="72" height="72" viewBox="0 0 72 72" role="img" aria-label={done + ' of ' + of + ' wins'}>
    {Array.from({ length: of }, (_, i) => <circle cx="36" cy="36" r={r} fill="none" stroke-width="7" stroke-linecap="butt"
      class={i < done ? 'on' : 'off'} stroke-dasharray={seg + ' ' + (c - seg)} stroke-dashoffset={-(i * (seg + gap)) + c / 4} />)}
    <text x="36" y="36" text-anchor="middle" dominant-baseline="central">{done}<tspan class="of">/{of}</tspan></text>
  </svg>
}

/** Today's wins, where you are in the plan, and the streak. Past days show just that day's wins. */
export function WinsCard({ day }: { day: string }) {
  const t = today(), isToday = day === t
  const ws = winsFor(day, S.days.get(day), S.plan)
  const st = useMemo(() => streakOf(S.days, S.plan, t), [S.version])
  const pn = planDayNumber(S.plan, day)
  const phase = pn ? phaseFor(S.plan, day)?.title : undefined
  if (day > t) return null
  const done = ws.filter(w => w.done).length, need = needed(ws), left = need - done
  const status = isToday
    ? (done === ws.length ? 'Perfect day.' : st.todayCounts ? 'Today counts. ' + (ws.length - done) + ' more for a perfect day.' : left + ' more ' + (left === 1 ? 'win' : 'wins') + ' and today counts.')
    : counts(ws) ? (done === ws.length ? 'Perfect day.' : 'This day counted.') : 'This day didn’t count. Filling in the log still can.'
  return <section class={'card wins' + (done === ws.length ? ' hero' : '')} aria-label="Daily wins">
    <div class="wins-top">
      <Ring done={done} of={ws.length} />
      <div class="grow">
        {pn && <p class="kicker">Day {pn.n} of {pn.of}{phase ? ' · ' + phase : ''}</p>}
        {pn && <Bar value={pn.n} max={pn.of} label={'Day ' + pn.n + ' of ' + pn.of} />}
        {isToday && <p class="streak"><IFlame size={18} /><b>{st.current}</b>{st.current === 1 ? ' day' : ' days'} in a row{st.best > st.current ? <span class="tiny"> · best {st.best}</span> : null}</p>}
        <p class="small muted">{status}</p>
      </div>
    </div>
    <ul class="win-list">
      {ws.map(w => <li class={w.done ? 'done' : ''}><span class="tick" aria-hidden="true">{w.done ? <ICheck size={14} /> : null}</span><span class="grow">{w.label}</span>{w.detail && <span class="tiny">{w.detail}</span>}<span class="sr">{w.done ? ' done' : ' not yet'}</span></li>)}
    </ul>
    {isToday && <p class="tiny" style="margin-top:10px">{st.graceBack
      ? 'You used this week’s missed day. Your next one is forgiven from ' + WEEKDAYS[weekdayOf(st.graceBack)] + '.'
      : 'Miss one day in a week and your streak holds. Missing a single day doesn’t undo a habit.'}</p>}
  </section>
}
