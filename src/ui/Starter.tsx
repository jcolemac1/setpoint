import { h, ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { S, toast } from '../store'
import { claimStarter, loadStarters, type Starter } from '../starter'
import { WEEKDAYS } from '../util'
import { Dialog, Logo, Spinner, useAsync } from './kit'
import { ISpark } from '../icons'
import { shell } from '../shell'

/** For someone opening Setpoint without a log: offer the plan that was set up for them, else the normal welcome. */
export function StarterGate({ fallback, onDone }: { fallback: ComponentChildren; onDone: () => void }) {
  const [list, setList] = useState<Starter[] | null>(null)
  const [skip, setSkip] = useState(false)
  const a = useAsync()
  useEffect(() => { loadStarters().then(setList) }, [])
  if (list === null) return <div class="center"><Spinner /></div>
  const st = list[0]
  if (!st || skip) return <>{fallback}</>
  return <div class="onb">
    <div class="brand"><Logo />Setpoint</div>
    <h1>{st.from} set this up for you{st.for ? ', ' + st.for : ''}</h1>
    <p class="muted">{st.title}. Everything you log stays private to your {shell.web ? '' : 'Claude '}account.</p>
    <StarterSummary st={st} />
    <button class="btn primary block" style="margin-top:20px" disabled={a.busy} onClick={() => a.run(async () => { await claimStarter(st); toast('You’re set up. Today shows what’s next.', 'good'); onDone() })}>{a.busy ? <Spinner /> : null}Start with this plan</button>
    <button class="btn block" style="margin-top:10px" disabled={a.busy} onClick={() => setSkip(true)}>Set up my own instead</button>
    {a.error && <p class="over small" style="margin-top:10px">{a.error}</p>}
  </div>
}

export function StarterSummary({ st }: { st: Starter }) {
  const ph = st.plan.phases[0]
  return <div class="card" style="margin-top:16px">
    <ul class="small tight">{st.summary.map(x => <li>{x}</li>)}</ul>
    <div class="label" style="margin-top:8px">Week</div>
    {st.plan.days.map(d => <div class="rx"><span class="n">{WEEKDAYS[d.weekday]}</span><span class="s">{d.title}</span><span class="c">{d.exercises.map(e => e.name).join(', ')}</span></div>)}
    {ph?.targets && <p class="tiny" style="margin-top:8px">{ph.title}: {ph.targets.calories} kcal ({ph.targets.protein} g protein){ph.flex ? ', ' + (ph.flexPerWeek ?? 2) + ' flexible days at ' + ph.flex.calories : ''}. {st.presets.meals.length} meals saved for one-tap logging.</p>}
  </div>
}

/** For someone who already has a log: offer to switch to the plan set up for them. */
export function StarterOffer() {
  const [list, setList] = useState<Starter[]>([])
  const [ask, setAsk] = useState(false)
  const a = useAsync()
  useEffect(() => { loadStarters().then(setList) }, [S.profile?.starter])
  const st = list[0]
  if (!st) return null
  return <section class="card hero">
    <div class="head"><ISpark /><h2>{st.from} set up a plan for you</h2></div>
    <p class="small muted">{st.title}</p>
    <StarterSummary st={st} />
    <button class="btn primary block" style="margin-top:12px" onClick={() => setAsk(true)}>Use this plan</button>
    {ask && <Dialog title="Switch to this plan?" onClose={() => setAsk(false)} actions={<><button class="btn" onClick={() => setAsk(false)}>Cancel</button><button class="btn primary" disabled={a.busy} onClick={() => a.run(async () => { await claimStarter(st); setAsk(false); setList([]); toast('Plan switched. Your history is unchanged.', 'good') })}>{a.busy ? <Spinner /> : null}Switch</button></>}>
      Your training days, food targets and activity goals change to this plan. Your logged history and saved meals stay; its meals are added to yours.
    </Dialog>}
  </section>
}
void h
