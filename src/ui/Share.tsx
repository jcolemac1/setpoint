import { h } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { S, saveProfile, toast } from '../store'
import { allComments, loadShares, markSeen, postComment, publishShare, stopSharing, unseen, type Comment, type ShareDoc } from '../share'
import { fullDate, shortDate, todayIn } from '../util'
import { history } from '../store'
import { LineChart } from './Chart'
import { Bar, Sheet, Spinner, useAsync } from './kit'
import { ICheck, IFlame, ISend, IUser } from '../icons'
import { today } from '../store'

const local = (at: number) => todayIn(S.profile?.tz || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', at)

export function ShareSettingsSheet({ onClose }: { onClose: () => void }) {
  const p = S.profile!
  const [opt, setOpt] = useState(p.share ?? { on: false, weight: false, food: false, wins: true })
  const a = useAsync()
  const save = () => a.run(async () => {
    await saveProfile({ ...p, share: opt })
    if (opt.on) { await publishShare(true); toast('Shared summary updated', 'good') } else { await stopSharing(); toast('Sharing turned off') }
    onClose()
  })
  return <Sheet title="Share with a partner or coach" onClose={onClose} footer={<button class="btn primary" disabled={a.busy} onClick={save}>{a.busy ? <Spinner /> : null}Save</button>}>
    <p class="small muted" style="margin-bottom:12px">Setpoint keeps a read-only summary for the people you give access to this page in Claude: goals and pace, weekly consistency, and your last six weeks of sessions. They open this page and see it under “Shared with you”.</p>
    <label class="check"><input type="checkbox" checked={opt.on} onChange={e => setOpt({ ...opt, on: (e.target as HTMLInputElement).checked })} />Share my training summary</label>
    <label class="check"><input type="checkbox" disabled={!opt.on} checked={opt.weight} onChange={e => setOpt({ ...opt, weight: (e.target as HTMLInputElement).checked })} />Include body weight trend and goal</label>
    <label class="check"><input type="checkbox" disabled={!opt.on} checked={!!opt.wins} onChange={e => setOpt({ ...opt, wins: (e.target as HTMLInputElement).checked })} />Include daily wins and streak (done or not, no numbers)</label>
    <label class="check"><input type="checkbox" disabled={!opt.on} checked={opt.food} onChange={e => setOpt({ ...opt, food: (e.target as HTMLInputElement).checked })} />Include daily calorie and protein totals</label>
    <p class="tiny" style="margin-top:10px">Never shared: photos, form checks, meals, notes from the coach, lipids. Everyone with access to this page can read the summary. To let someone comment on sessions, give them Contributor access when you share the page in Claude. It updates on its own as you log.</p>
    {a.error && <p class="over small">{a.error}</p>}
  </Sheet>
}

export function SharedWithYou({ onOpen }: { onOpen: (s: ShareDoc) => void }) {
  const [list, setList] = useState<ShareDoc[] | null>(null)
  useEffect(() => { loadShares().then(setList) }, [])
  if (!list?.length) return null
  return <section class="card">
    <div class="head"><IUser /><h2>Shared with you</h2></div>
    <div class="list">{list.map(s => <button class="item" onClick={() => onOpen(s)}><span class="t"><b>{s.name}’s training</b><small>{s.plan ? s.plan + ' · ' : ''}updated {shortDate(local(s.updated))}</small></span></button>)}</div>
  </section>
}

export function SharedView({ share, onClose }: { share: ShareDoc; onClose: () => void }) {
  const [comments, setComments] = useState<Comment[]>([])
  const [open, setOpen] = useState<string | null>(share.sessions[0]?.id ?? null)
  const [text, setText] = useState('')
  const a = useAsync()
  const reload = () => allComments().then(c => setComments(c.filter(x => x.to === share.uid)))
  useEffect(() => { reload() }, [])
  const last = share.scores.filter(x => x.s != null).at(-1)
  return <Sheet title={share.name + '’s training'} onClose={onClose}>
    <p class="tiny" style="margin-bottom:10px">{share.plan ? share.plan + ' · ' : ''}Updated {new Date(share.updated).toLocaleString()}. Read-only.</p>
    {share.goals.length > 0 && <><div class="label">Goals</div>{share.goals.map(g => <div class="goalrow"><div class="spread"><b>{g.label}</b><span class="nowrap">{g.current} → <b>{g.target}</b></span></div>{g.pct != null && <Bar value={g.pct * 100} max={100} label={g.label} />}{g.pace && <div class="tiny">{g.pace}</div>}</div>)}</>}
    {share.wins && <WinsSummary w={share.wins} />}
    {last && <div class="spread" style="margin:12px 0"><span class="label">Consistency this week</span><span class="spark" role="img" aria-label={'Last 8 weeks: ' + share.scores.map(x => x.s ?? 'none').join(', ')}>{share.scores.map(x => <i style={{ height: Math.max(4, (x.s ?? 0) * 0.44) + 'px' }} class={(x.s ?? 0) >= 80 ? 'hi' : ''} />)}</span><b class="mid">{last.s}</b></div>}
    {share.weight && share.weight.length > 1 && <><div class="label">Body weight (7-day average)</div><LineChart pts={share.weight} from={share.weight[0].d} to={share.weight.at(-1)!.d} unit={share.unit} label="Body weight" /></>}
    {share.food && share.food.length > 0 && <><div class="label" style="margin-top:12px">Complete food days</div>{share.food.slice(-7).reverse().map(f => <div class="rx"><span class="n">{shortDate(f.day)}</span><span class="s">{f.calories} kcal · {f.protein} g protein</span></div>)}</>}
    <div class="label" style="margin-top:12px">Sessions</div>
    {share.sessions.map(s => { const cs = comments.filter(c => c.sid === s.id).reverse(); return <div class="cardiorow">
      <button class="spread" style="width:100%;min-height:44px;text-align:left" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}><b>{s.title}</b><span class="tiny">{shortDate(s.day)}{cs.length ? ' · ' + cs.length + ' comment' + (cs.length > 1 ? 's' : '') : ''}</span></button>
      {open === s.id && <div>
        {s.lines.map(l => <p class="small">{l}</p>)}
        {s.notes && <p class="tiny" style="margin-top:4px">Notes: {s.notes}</p>}
        {cs.map(c => <div class="note" style="margin-top:8px"><b>{c.by}</b> <span class="tiny">{shortDate(local(c.at))}</span><br />{c.text}</div>)}
        <form class="row" style="margin-top:8px" onSubmit={e => { e.preventDefault(); if (text.trim()) a.run(async () => { await postComment(share.uid, s.id, s.day, text); setText(''); await reload() }) }}>
          <input class="input grow" aria-label={'Comment on ' + s.title} placeholder="Comment on this session" value={text} onInput={e => setText((e.target as HTMLInputElement).value)} />
          <button class="iconbtn" type="submit" aria-label="Post comment" disabled={a.busy || !text.trim()}>{a.busy ? <Spinner /> : <ISend />}</button>
        </form>
        {a.error && <p class="over small" style="margin-top:6px">{a.error}</p>}
      </div>}
    </div> })}
  </Sheet>
}

/** A partner's day as dots and checks: which wins are done, the streak, and the last two weeks. */
function WinsSummary({ w }: { w: NonNullable<ShareDoc['wins']> }) {
  const isToday = w.day === today()
  return <div style="margin:12px 0">
    <div class="spread"><span class="label">{isToday ? 'Today' : 'Last logged ' + shortDate(w.day)}</span><span class="streak" style="margin:0"><IFlame size={16} /><b>{w.streak}</b> in a row</span></div>
    <ul class="win-list" style="margin-top:6px">{w.items.map(x => <li class={x.done ? 'done' : ''}><span class="tick" aria-hidden="true">{x.done ? <ICheck size={14} /> : null}</span><span class="grow">{x.label}</span><span class="sr">{x.done ? ' done' : ' not yet'}</span></li>)}</ul>
    <Dots days={w.days} />
  </div>
}

/** The last two weeks: a gold dot for each day that counted. */
export function Dots({ days }: { days: { d: string; c: boolean }[] }) {
  return <div class="dots" role="img" aria-label={days.filter(x => x.c).length + ' of the last ' + days.length + ' days counted'}>{days.map(x => <i class={x.c ? 'on' : ''} title={shortDate(x.d)} />)}</div>
}

/** People who share their wins with you, on Today: how their day is going. */
let partnerCache: { at: number; list: ShareDoc[] } | null = null
export function PartnersCard() {
  const [list, setList] = useState<ShareDoc[]>(partnerCache?.list ?? [])
  const [open, setOpen] = useState<ShareDoc | null>(null)
  useEffect(() => {
    if (partnerCache && Date.now() - partnerCache.at < 60000) return
    loadShares().then(l => { partnerCache = { at: Date.now(), list: l }; setList(l) })
  }, [])
  const ps = list.filter(s => s.wins)
  if (!ps.length) return null
  const t = today()
  return <section class="card" aria-label="Partners">
    <div class="head"><IUser /><h2>{ps.length === 1 ? ps[0].name + '’s day' : 'Your people today'}</h2></div>
    {ps.map(s => { const w = s.wins!, now = w.day === t
      return <button class="partner" onClick={() => setOpen(s)} aria-label={s.name + ': ' + (now ? w.done + ' of ' + w.of + ' wins today' : 'not logged today yet') + ', ' + w.streak + ' days in a row'}>
        <span class={'pring' + (now && w.done === w.of ? ' full' : '')}><span><b>{now ? w.done : 0}</b>/{w.of}</span></span>
        <span class="t"><b>{s.name}</b><small>{now ? (w.done === w.of ? 'Perfect day so far' : w.counts ? 'Today counts' : (Math.ceil(w.of * 0.6) - w.done) + ' more and today counts') : 'Not logged today yet'}</small></span>
        <span class="streak" style="margin:0"><IFlame size={16} /><b>{w.streak}</b></span>
      </button> })}
    {open && <SharedView share={open} onClose={() => setOpen(null)} />}
  </section>
}

export function CommentsCard() {
  const n = unseen()
  if (!S.comments.length || !n) return null
  return <section class="card hero" aria-label="New comments">
    <div class="head"><IUser /><h2>{n} new {n === 1 ? 'comment' : 'comments'}</h2><button class="link" onClick={markSeen}>Mark read</button></div>
    {S.comments.slice(0, n).slice(0, 4).map(c => <div class="rx"><span class="n">{c.by} on {history().find(h => h.w.id === c.sid)?.w.title ?? 'a session'}, {shortDate(c.day)}</span><span class="c" style="color:var(--ink);font-size:15px">{c.text}</span></div>)}
  </section>
}

export function SessionComments({ sid }: { sid: string }) {
  const cs = S.comments.filter(c => c.sid === sid).reverse()
  if (!cs.length) return null
  return <div style="margin-top:12px">{cs.map(c => <div class="note" style="margin-top:8px"><b>{c.by}</b> <span class="tiny">{shortDate(local(c.at))}</span><br />{c.text}</div>)}</div>
}
void h
