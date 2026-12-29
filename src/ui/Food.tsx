import { h, Fragment } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { CustomFood, FoodItem, Macros, Meal, Preset } from '../types'
import { S, dayDoc, savePresets, sortedDays, toast, updateDay } from '../store'
import { phaseFor } from '../plan'
import { totals } from '../stats'
import { ATTRIBUTION, itemMacros, loadFoods, scalePreset, searchFoods, sumMacros, tidy, type Hit } from '../foods'
import { estimateMeal, readLabel } from '../coach'
import { lookupBarcode, scan, validCode, type Product } from '../barcode'
import { fmt, int, num, round, uid, shortDate } from '../util'
import { Bar, Dialog, Seg, Sheet, Spinner, useAsync } from './kit'
import { DateBar, MacroRows } from './Today'
import { CheckinCard, CloseMacrosSheet } from './Nutrition'
import { weekBudget } from '../insights'
import { mondayOf } from '../util'
import { IBarcode, ICamera, ICheck, IFork, IPlus, ISearch, ISpark, IStar, ITrash, IEdit } from '../icons'

const presets = () => S.presets ?? { kind: 'presets' as const, meals: [], foods: [] }

export function Food({ day, setDay, openLog }: { day: string; setDay: (d: string) => void; openLog: (k: string) => void }) {
  const d = dayDoc(day)
  const ph = phaseFor(S.plan, day)
  const t = totals(d), tg = ph?.targets ?? null
  const wb = weekBudget(mondayOf(day))
  const [edit, setEdit] = useState<Meal | null>(null)
  const [shop, setShop] = useState(false)
  const [close, setClose] = useState(false)
  const remaining = tg ? tg.calories - t.calories : null
  return <div>
    <DateBar day={day} setDay={setDay} />
    <section class="card hero">
      <div class="spread">
        <div><div class="label">Eaten</div><span class="big">{int(t.calories)}</span><span class="unit">kcal</span></div>
        {tg && <div style="text-align:right"><div class="label">{remaining! >= 0 ? 'Left' : 'Over'}</div><span class={'big ' + (remaining! < -tg.calories * 0.02 ? 'over' : '')}>{int(Math.abs(remaining!))}</span><span class="unit">of {int(tg.calories)}</span></div>}
      </div>
      {tg && <div style="margin-top:12px"><Bar value={t.calories} max={tg.calories} label="Calories" /></div>}
      <MacroRows t={t} tg={tg} />
      <p class="tiny" style="margin-top:10px">Fiber {fmt(t.fiber ?? 0)} g{t.satFat != null ? ' · saturated fat ' + fmt(t.satFat) + ' g' : ''}{tg ? '' : ' · no target this phase'}{phaseFor(S.plan, day)?.adjusted ? ' · targets from your ' + shortDate(phaseFor(S.plan, day)!.adjusted!) + ' check-in' : ''}</p>
      {ph?.flexTargets && <label class="check" style="margin-top:8px"><input type="checkbox" checked={!!d.flex} onChange={e => updateDay(day, x => { x.flex = (e.target as HTMLInputElement).checked || undefined })} />Flexible day ({wb?.flexUsed ?? 0} of {wb?.flexAllowed ?? 2} used this week)</label>}
      {wb && <div style="margin-top:6px"><div class="spread tiny"><span>This week</span><span>{int(wb.eaten)} of {int(wb.budget)} kcal</span></div><Bar value={wb.eaten} max={wb.budget} label="Weekly calories" /></div>}
      {(d.flex ? ph?.flexNote : ph?.note) && <p class="tiny" style="margin-top:8px">{d.flex ? ph!.flexNote : ph!.note}</p>}
      {tg && (remaining! > 120 || tg.protein - t.protein > 15) && <button class="btn slim block" style="margin-top:12px" onClick={() => setClose(true)}>Close my macros</button>}
    </section>
    <CheckinCard />
    <section class="card">
      <div class="head"><IFork /><h2>Meals</h2><button class="btn slim primary" onClick={() => openLog('food')}><IPlus size={18} />Add</button></div>
      {d.meals.length ? <div class="list">{d.meals.map(m => <button class="item" onClick={() => setEdit(m)}>
        <span class="t"><b>{m.name}</b><small>{int(m.protein)} g protein · {int(m.carbs)} C · {int(m.fat)} F{m.estimate ? ' · estimate' : ''}</small></span><span class="v">{int(m.calories)}</span>
      </button>)}</div> : <p class="empty">Nothing logged yet. Add a meal, repeat a saved one, or snap a label.</p>}
      <label class="check" style="margin-top:8px"><input type="checkbox" checked={!!d.foodDone} onChange={e => updateDay(day, x => { x.foodDone = (e.target as HTMLInputElement).checked })} />Food log for this day is complete</label>
      <p class="tiny">Weekly averages and the coach only count complete days.</p>
    </section>
    <section class="card">
      <div class="head"><IStar /><h2>Meal prep</h2></div>
      <p class="muted small">{presets().meals.length} saved meals. Build a shopping list from the ones you plan to cook this week.</p>
      <button class="btn slim" style="margin-top:10px" onClick={() => setShop(true)}>Shopping list</button>
    </section>
    <p class="foot">Food data from <a href={ATTRIBUTION.byUrl} target="_blank" rel="noreferrer">{ATTRIBUTION.by}</a>, <a href={ATTRIBUTION.licenseUrl} target="_blank" rel="noreferrer">{ATTRIBUTION.license}</a>. {ATTRIBUTION.note}</p>
    {edit && <MealSheet day={day} meal={edit} onClose={() => setEdit(null)} />}
    {shop && <ShoppingSheet onClose={() => setShop(false)} />}
    {close && <CloseMacrosSheet day={day} onClose={() => setClose(false)} />}
  </div>
}

/* ---------------- Add food ---------------- */
type Mode = 'recent' | 'saved' | 'search' | 'barcode' | 'photo' | 'describe' | 'manual'

export function AddFoodSheet({ day, onClose }: { day: string; onClose: () => void }) {
  const [mode, setMode] = useState<Mode>('recent')
  const [draft, setDraft] = useState<Meal | null>(null)
  const add = (m: Meal) => { setDraft({ ...m, id: uid(), at: Date.now() }) }
  if (draft) return <MealSheet day={day} meal={draft} isNew onClose={onClose} />
  return <Sheet title="Add food" onClose={onClose}>
    <div class="chips" role="tablist" aria-label="How to add" style="margin-bottom:12px">
      {([['recent', 'Recent'], ['saved', 'Saved'], ['search', 'Search'], ['barcode', 'Barcode'], ['photo', 'Label photo'], ['describe', 'Describe'], ['manual', 'Numbers']] as [Mode, string][]).map(([m, l]) =>
        <button role="tab" aria-selected={mode === m} class={'chip' + (mode === m ? ' on' : '')} onClick={() => setMode(m)}>{l}</button>)}
    </div>
    {mode === 'recent' && <Recent onPick={add} />}
    {mode === 'saved' && <Saved onPick={add} />}
    {mode === 'search' && <Search onPick={add} />}
    {mode === 'barcode' && <Barcode onPick={add} onMode={setMode} />}
    {mode === 'photo' && <Photo onPick={add} />}
    {mode === 'describe' && <Describe onPick={add} />}
    {mode === 'manual' && <Manual onPick={add} />}
  </Sheet>
}

function Recent({ onPick }: { onPick: (m: Meal) => void }) {
  const list = useMemo(() => {
    const seen = new Set<string>(), out: Meal[] = []
    for (const d of sortedDays().reverse()) for (const m of [...d.meals].reverse()) {
      const k = m.name.toLowerCase(); if (seen.has(k)) continue; seen.add(k); out.push(m); if (out.length >= 30) return out
    }
    return out
  }, [])
  if (!list.length) return <p class="empty">Meals you log show up here for one-tap repeats.</p>
  return <div class="list">{list.map(m => <button class="item" onClick={() => onPick({ ...m, source: m.source })}>
    <span class="t"><b>{m.name}</b><small>{int(m.protein)} g protein</small></span><span class="v">{int(m.calories)}</span><IPlus /></button>)}</div>
}

function Saved({ onPick }: { onPick: (m: Meal) => void }) {
  const [manage, setManage] = useState(false)
  const p = presets()
  if (!p.meals.length) return <p class="empty">Save any meal as a preset from its edit screen.</p>
  // Deleting is a separate mode so a tap to log never lands on the trash button.
  const remove = (m: Preset) => {
    const cur = presets(), at = cur.meals.findIndex(x => x.id === m.id)
    savePresets({ ...cur, meals: cur.meals.filter(x => x.id !== m.id) })
    toast(m.name + ' removed', undefined, () => { const now = presets(); const meals = [...now.meals]; meals.splice(Math.min(at, meals.length), 0, m); savePresets({ ...now, meals }) })
  }
  return <>
    <div class="spread" style="margin-bottom:8px"><span class="tiny">{p.meals.length} saved meals</span>
      <button class="btn slim" onClick={() => setManage(!manage)}>{manage ? 'Done' : 'Manage'}</button></div>
    {manage
      ? <div class="list">{p.meals.map(m => <div class="item">
        <span class="t"><b>{m.name}</b><small>{int(m.calories)} kcal · {int(m.protein)} g protein</small></span>
        <button class="iconbtn" aria-label={'Remove ' + m.name} onClick={() => remove(m)}><ITrash size={18} /></button></div>)}</div>
      : <div class="list">{p.meals.map(m => <button class="item" onClick={() => onPick({ id: '', name: m.name, ...scalePreset(m, 1), source: 'preset' })}>
        <span class="t"><b>{m.name}</b><small>{m.detail || int(m.protein) + ' g protein'}</small></span><span class="v">{int(m.calories)}</span><IPlus /></button>)}</div>}
  </>
}

function Search({ onPick, onItem }: { onPick?: (m: Meal) => void; onItem?: (i: FoodItem) => void }) {
  const [q, setQ] = useState('')
  const [ready, setReady] = useState(false)
  const [pick, setPick] = useState<Hit | null>(null)
  const [grams, setGrams] = useState('100')
  useEffect(() => { loadFoods().then(() => setReady(true)) }, [])
  const hits = useMemo(() => ready ? searchFoods(q, presets().foods) : [], [q, ready])
  if (pick) {
    const g = num(grams) ?? 0
    const m = itemMacros({ name: pick.name, grams: g, per100: pick.per100 })
    return <div>
      <p style="font-weight:600;margin-bottom:10px">{pick.name}</p>
      <label class="field" for="f-g"><span>Amount</span><div class="suffix"><input class="input" id="f-g" inputMode="decimal" data-autofocus value={grams} onInput={e => setGrams((e.target as HTMLInputElement).value)} /><em>g</em></div></label>
      {pick.serving && <button class="chip" style="margin-bottom:10px" onClick={() => setGrams(String(pick.serving))}>1 serving · {pick.serving} g</button>}
      <p class="muted">{int(m.calories)} kcal · {fmt(m.protein)} g protein · {fmt(m.carbs)} g carbs · {fmt(m.fat)} g fat</p>
      <div class="row" style="margin-top:14px"><button class="btn" onClick={() => setPick(null)}>Back</button>
        <button class="btn primary grow" disabled={!(g > 0)} onClick={() => {
          const item = { name: pick.name, grams: g, per100: pick.per100 }
          if (onItem) { onItem(item); setPick(null); setQ('') } else onPick!({ id: '', name: pick.name.split(',')[0], ...tidy(itemMacros(item)), items: [item], source: 'search' })
        }}>Add {g ? int(g) + ' g' : ''}</button></div>
    </div>
  }
  return <div>
    <div class="suffix"><input class="input" aria-label="Search foods" placeholder="Chicken breast, rice, oats…" value={q} data-autofocus onInput={e => setQ((e.target as HTMLInputElement).value)} /><em><ISearch size={18} /></em></div>
    {!ready && <p class="tiny" style="margin-top:8px"><Spinner /> Loading food list…</p>}
    <div class="list" style="margin-top:6px">{hits.map(f => <button class="item" onClick={() => { setPick(f); setGrams(String(f.serving || 100)) }}>
      <span class="t"><b>{f.name}</b><small>{f.kind === 'mine' ? 'Your food · ' : ''}{int(f.per100.calories)} kcal, {fmt(f.per100.protein)} g protein per 100 g</small></span></button>)}</div>
    {ready && q.trim().length > 1 && !hits.length && <p class="empty">No match. Try fewer words, or describe the meal for an estimate.</p>}
  </div>
}

function Barcode({ onPick, onMode }: { onPick: (m: Meal) => void; onMode: (m: Mode) => void }) {
  const a = useAsync()
  const video = useRef<HTMLVideoElement>(null)
  const stop = useRef<(() => void) | null>(null)
  const [scanning, setScanning] = useState(false)
  const [typed, setTyped] = useState('')
  const [miss, setMiss] = useState('')
  const [prod, setProd] = useState<Product | null>(null)
  const [unitMode, setUnitMode] = useState<'serving' | 'g'>('serving')
  const [amount, setAmount] = useState('1')
  // Each start gets a number; Cancel or closing the sheet bumps it, so a camera that finishes starting late is shut at once.
  const gen = useRef(0)
  const end = () => { gen.current++; stop.current?.(); stop.current = null; setScanning(false) }
  useEffect(() => end, [])
  const look = (code: string) => a.run(async () => {
    end(); setMiss('')
    const p = await lookupBarcode(code)
    if (!p) { setMiss(code); return }
    setProd(p); setUnitMode(p.servingGrams ? 'serving' : 'g'); setAmount(p.servingGrams ? '1' : '100')
  })
  const start = () => a.run(async () => {
    setMiss(''); setScanning(true)
    const my = ++gen.current
    await new Promise(r => setTimeout(r, 0))
    try {
      const s = await scan(video.current!, code => { if (gen.current !== my) return; try { navigator.vibrate?.(30) } catch { /* no haptics */ } look(code) })
      if (gen.current !== my) s(); else stop.current = s
    } catch (e: unknown) {
      if (gen.current !== my) return
      setScanning(false)
      const name = (e as { name?: string })?.name
      throw new Error(name === 'NotAllowedError' ? 'Camera access is off. Allow it in Settings, or type the number under the barcode.' : (e as Error)?.message || 'The camera didn’t start. Type the number instead.')
    }
  })
  if (prod) {
    const k = num(amount) ?? 0
    const grams = unitMode === 'serving' ? (prod.servingGrams ?? 100) * k : k
    const item: FoodItem = { name: prod.name, grams: round(grams, 1), per100: tidy(prod.per100) }
    const m = itemMacros(item)
    const title = prod.brand && !prod.name.toLowerCase().includes(prod.brand.toLowerCase()) ? prod.brand + ' ' + prod.name : prod.name
    return <div>
      <p style="font-weight:600">{title}</p>
      <p class="muted small" style="margin:4px 0 10px">Per 100 g: {int(prod.per100.calories)} kcal · {fmt(prod.per100.protein)} P · {fmt(prod.per100.carbs)} C · {fmt(prod.per100.fat)} F{prod.servingGrams ? ' · serving ' + (prod.servingLabel || prod.servingGrams + ' g') : ''}</p>
      {!prod.complete && <p class="over small" style="margin-bottom:10px">Some numbers are missing in the database. Check them against the label.</p>}
      {prod.servingGrams && <div style="margin-bottom:10px"><Seg label="Amount in" value={unitMode} onChange={v => { setUnitMode(v as 'serving' | 'g'); setAmount(v === 'serving' ? '1' : String(Math.round(grams))) }} options={[['serving', 'Servings'], ['g', 'Grams']]} /></div>}
      <label class="field" for="bc-a"><span>{unitMode === 'serving' ? 'Servings eaten' : 'Grams eaten'}</span><input class="input" id="bc-a" inputMode="decimal" value={amount} onInput={e => setAmount((e.target as HTMLInputElement).value)} /></label>
      <p class="small" style="margin:-2px 0 12px"><b>{int(m.calories)} kcal</b> · {fmt(m.protein)} g protein · {fmt(m.carbs)} g carbs · {fmt(m.fat)} g fat</p>
      <div class="row"><button class="btn" onClick={() => { setProd(null); setTyped('') }}>Scan another</button>
        <button class="btn primary grow" disabled={!(k > 0)} onClick={() => {
          const p = presets()
          if (!p.foods.some(f => f.name.toLowerCase() === title.toLowerCase())) savePresets({ ...p, foods: [...p.foods, { id: uid(), name: title, per100: tidy(prod.per100), serving: prod.servingGrams }] })
          onPick({ id: '', name: title, ...tidy(m), items: [{ ...item, name: title }], source: 'barcode' })
        }}>Add</button></div>
      <p class="tiny" style="margin-top:10px">From <a class="tap" href={'https://world.openfoodfacts.org/product/' + prod.code} target="_blank" rel="noopener">Open Food Facts</a> (open data). Saved to your foods so Search finds it next time.</p>
    </div>
  }
  return <div>
    <div class={'scan' + (scanning ? ' on' : '')} aria-live="polite">
      <video ref={video} muted playsInline aria-label="Camera view" />
      {scanning ? <><i class="aim" /><p class="cap">Point at the barcode</p></> : null}
    </div>
    {scanning ? <button class="btn block" style="margin-top:10px" onClick={end}>Cancel</button>
      : <button class="btn primary block" disabled={a.busy} onClick={start}>{a.busy ? <Spinner label="Looking up" /> : <IBarcode />}{a.busy ? 'Looking it up…' : 'Scan a barcode'}</button>}
    <form class="row" style="margin-top:12px" onSubmit={e => { e.preventDefault(); if (validCode(typed)) look(typed) }}>
      <input class="input grow" inputMode="numeric" aria-label="Barcode number" placeholder="Or type the number" value={typed} onInput={e => setTyped((e.target as HTMLInputElement).value.replace(/[^\d ]/g, ''))} />
      <button class="btn" type="submit" disabled={a.busy || !validCode(typed)}>Look up</button>
    </form>
    {miss && <div class="card" style="margin-top:12px"><p class="small"><b>{miss}</b> isn’t in the food database yet.</p>
      <div class="row" style="margin-top:10px"><button class="btn grow" onClick={() => onMode('photo')}><ICamera size={18} />Label photo</button><button class="btn grow" onClick={() => onMode('manual')}>Enter numbers</button></div></div>}
    {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
  </div>
}

function Photo({ onPick }: { onPick: (m: Meal) => void }) {
  const a = useAsync()
  const [read, setRead] = useState<Awaited<ReturnType<typeof readLabel>> | null>(null)
  const [servings, setServings] = useState('1')
  const [can, setCan] = useState<boolean | null>(null)
  useEffect(() => { (async () => { try { const l = await S.rt?.sample?.limits?.(); setCan(!!S.rt?.sample && (l ? !!l.images : true)) } catch { setCan(!!S.rt?.sample) } })() }, [])
  if (can === false) return <p class="empty">Reading labels needs Claude, which isn’t available in this view. Use Search or Numbers.</p>
  if (read) {
    const k = num(servings) ?? 0, ps = read.perServing
    const per100: Macros = { calories: (ps.calories || 0) / read.servingGrams * 100, protein: (ps.protein || 0) / read.servingGrams * 100, carbs: (ps.carbs || 0) / read.servingGrams * 100, fat: (ps.fat || 0) / read.servingGrams * 100, fiber: ps.fiber != null ? ps.fiber / read.servingGrams * 100 : undefined, satFat: ps.satFat != null ? ps.satFat / read.servingGrams * 100 : undefined }
    const item: FoodItem = { name: read.name, grams: round(read.servingGrams * k, 1), per100: tidy(per100) }
    return <div>
      <p style="font-weight:600">{read.name}</p>
      <p class="muted small" style="margin:4px 0 10px">Per serving ({read.servingGrams} g): {ps.calories} kcal · {ps.protein} P · {ps.carbs} C · {ps.fat} F. Check against the label.</p>
      <label class="field" for="ph-s"><span>Servings eaten</span><input class="input" id="ph-s" inputMode="decimal" value={servings} onInput={e => setServings((e.target as HTMLInputElement).value)} /></label>
      <div class="row"><button class="btn" onClick={() => setRead(null)}>Retake</button>
        <button class="btn primary grow" disabled={!(k > 0)} onClick={() => {
          const p = presets()
          if (!p.foods.some(f => f.name.toLowerCase() === read.name.toLowerCase())) savePresets({ ...p, foods: [...p.foods, { id: uid(), name: read.name, per100: tidy(per100), serving: read.servingGrams }] })
          onPick({ id: '', name: read.name, ...tidy(itemMacros(item)), items: [item], source: 'label' })
        }}>Add</button></div>
      <p class="tiny" style="margin-top:10px">Saved to your foods so Search finds it next time.</p>
    </div>
  }
  return <div>
    <p class="muted small" style="margin-bottom:12px">Take or pick a photo of the nutrition facts. Claude reads the numbers; you confirm them.</p>
    <label class="btn primary block" style="position:relative;overflow:hidden">{a.busy ? <Spinner label="Reading label" /> : <ICamera />}{a.busy ? 'Reading…' : 'Photo of nutrition label'}
      <input type="file" accept="image/*" capture="environment" style="position:absolute;inset:0;opacity:0" disabled={a.busy}
        onChange={e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) a.run(async () => setRead(await readLabel(f))) }} /></label>
    {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
  </div>
}

function Describe({ onPick }: { onPick: (m: Meal) => void }) {
  const a = useAsync()
  const [text, setText] = useState('')
  if (!S.rt?.sample) return <p class="empty">Estimates need Claude, which isn’t available in this view.</p>
  return <div>
    <label class="field" for="ds"><span>What did you eat?</span><textarea class="input" id="ds" data-autofocus value={text} onInput={e => setText((e.target as HTMLTextAreaElement).value)} placeholder="3 tacos al pastor with pineapple, a Coke Zero" /></label>
    <button class="btn primary block" disabled={a.busy || text.trim().length < 3} onClick={() => a.run(async () => {
      const g = await estimateMeal(text.trim())
      const items: FoodItem[] = g.items.filter(i => i.grams > 0).map(i => ({ name: i.name, grams: round(i.grams, 0), per100: tidy({ calories: i.calories / i.grams * 100, protein: i.protein / i.grams * 100, carbs: i.carbs / i.grams * 100, fat: i.fat / i.grams * 100 }) }))
      onPick({ id: '', name: g.name || text.trim().slice(0, 40), ...tidy(sumMacros(items.map(itemMacros))), items, source: 'estimate', estimate: true })
    })}>{a.busy ? <Spinner /> : <ISpark size={18} />}Estimate with Claude</button>
    {a.error && <p class="over small" style="margin-top:8px">{a.error}</p>}
    <p class="tiny" style="margin-top:10px">Estimates are marked as such. Adjust portions on the next screen.</p>
  </div>
}

function Manual({ onPick }: { onPick: (m: Meal) => void }) {
  return <MacroForm initial={{ id: '', name: '', calories: 0, protein: 0, carbs: 0, fat: 0 }} submit="Next" onSubmit={m => onPick({ ...m, source: 'manual' })} />
}

function MacroForm({ initial, onSubmit, submit }: { initial: Meal; onSubmit: (m: Meal) => void; submit: string }) {
  const [v, setV] = useState({ name: initial.name, calories: initial.calories ? String(initial.calories) : '', protein: initial.protein ? String(initial.protein) : '', carbs: initial.carbs ? String(initial.carbs) : '', fat: initial.fat ? String(initial.fat) : '', fiber: initial.fiber != null ? String(initial.fiber) : '' })
  const f = (k: keyof typeof v, label: string, suffix?: string) => <label class="field" for={'mf-' + k}><span>{label}</span><div class={suffix ? 'suffix' : ''}><input class="input" id={'mf-' + k} inputMode={k === 'name' ? 'text' : 'decimal'} value={v[k]} onInput={e => setV({ ...v, [k]: (e.target as HTMLInputElement).value })} />{suffix && <em>{suffix}</em>}</div></label>
  const ok = v.name.trim() && num(v.calories) != null
  return <form onSubmit={e => { e.preventDefault(); if (ok) onSubmit({ ...initial, name: v.name.trim(), calories: num(v.calories)!, protein: num(v.protein) ?? 0, carbs: num(v.carbs) ?? 0, fat: num(v.fat) ?? 0, fiber: num(v.fiber), items: undefined }) }}>
    {f('name', 'Name')}
    <div class="grid2">{f('calories', 'Calories', 'kcal')}{f('protein', 'Protein', 'g')}{f('carbs', 'Carbs', 'g')}{f('fat', 'Fat', 'g')}</div>
    {f('fiber', 'Fiber (optional)', 'g')}
    <button class="btn primary block" type="submit" disabled={!ok}>{submit}</button>
  </form>
}

/* ---------------- Meal editor ---------------- */
export function MealSheet({ day, meal, isNew, onClose }: { day: string; meal: Meal; isNew?: boolean; onClose: () => void }) {
  const [m, setM] = useState<Meal>(structuredClone(meal))
  const [scale, setScale] = useState('1')
  const [adding, setAdding] = useState(false)
  const [numbers, setNumbers] = useState(false)
  const [del, setDel] = useState(false)
  const k = num(scale) ?? 1
  const shownMeal: Meal = m.items?.length ? { ...m, ...tidy(sumMacros(m.items.map(i => itemMacros({ ...i, grams: i.grams * k })))), items: m.items.map(i => ({ ...i, grams: round(i.grams * k, 1) })) } : { ...m, ...tidy({ calories: m.calories * k, protein: m.protein * k, carbs: m.carbs * k, fat: m.fat * k, fiber: m.fiber != null ? m.fiber * k : undefined, satFat: m.satFat != null ? m.satFat * k : undefined }) }
  const save = () => {
    const final = { ...shownMeal, name: m.name.trim() || 'Meal' }
    updateDay(day, d => { const i = d.meals.findIndex(x => x.id === final.id); if (i >= 0) d.meals[i] = final; else d.meals.push(final) })
    toast((isNew ? 'Added ' : 'Saved ') + final.name, 'good'); onClose()
  }
  const p = presets()
  const isPreset = p.meals.some(x => x.name.toLowerCase() === m.name.trim().toLowerCase())
  if (numbers) return <Sheet title="Edit numbers" onClose={() => setNumbers(false)}><MacroForm initial={shownMeal} submit="Use these numbers" onSubmit={x => { setM({ ...x, id: m.id, at: m.at, source: m.source, estimate: false }); setScale('1'); setNumbers(false) }} /></Sheet>
  return <><Sheet title={isNew ? 'Add meal' : 'Meal'} onClose={onClose} footer={<>{!isNew && <button class="btn danger" aria-label="Delete meal" onClick={() => setDel(true)}><ITrash /></button>}<button class="btn primary" onClick={save}>{isNew ? 'Add to ' + shortDate(day) : 'Save'}</button></>}>
    <label class="field" for="m-name"><span>Name</span><input class="input" id="m-name" value={m.name} onInput={e => setM({ ...m, name: (e.target as HTMLInputElement).value })} /></label>
    <div class="card" style="background:var(--raise);margin-bottom:12px">
      <div class="spread"><span><span class="mid">{int(shownMeal.calories)}</span><span class="unit">kcal</span></span><span class="muted">{fmt(shownMeal.protein)} P · {fmt(shownMeal.carbs)} C · {fmt(shownMeal.fat)} F</span></div>
      {m.estimate && <p class="tiny" style="margin-top:6px">Claude’s estimate. Edit the portions if you know them.</p>}
    </div>
    <label class="field" for="m-scale"><span>Portion</span>
      <div class="row">{['0.5', '1', '1.5', '2'].map(x => <button type="button" class={'chip' + (scale === x ? ' on' : '')} onClick={() => setScale(x)}>{x}×</button>)}
        <input class="input" id="m-scale" style="width:90px" inputMode="decimal" aria-label="Custom portion multiplier" value={scale} onInput={e => setScale((e.target as HTMLInputElement).value)} /></div></label>
    {m.items?.length ? <div class="list" style="margin-bottom:8px">{m.items.map((it, i) => <div class="item">
      <span class="t"><b>{it.name}</b><small>{int(itemMacros(it).calories)} kcal · {fmt(itemMacros(it).protein)} g protein</small></span>
      <div class="suffix" style="width:104px"><input class="input" inputMode="decimal" aria-label={'Grams of ' + it.name} value={String(it.grams)} onInput={e => { const g = num((e.target as HTMLInputElement).value); if (g != null) { const items = [...m.items!]; items[i] = { ...it, grams: g }; setM({ ...m, items, estimate: m.estimate }) } }} /><em>g</em></div>
      <button class="iconbtn" aria-label={'Remove ' + it.name} onClick={() => setM({ ...m, items: m.items!.filter((_, j) => j !== i) })}><ITrash size={18} /></button>
    </div>)}</div> : null}
    {adding ? <div class="card"><Search onItem={it => { setM({ ...m, items: [...(m.items ?? (m.calories ? [{ name: m.name, grams: 100, per100: { calories: m.calories, protein: m.protein, carbs: m.carbs, fat: m.fat, fiber: m.fiber } }] : [])), it] }); setAdding(false) }} /></div>
      : <div class="row wrap"><button class="btn slim" onClick={() => setAdding(true)}><IPlus size={18} />Add ingredient</button><button class="btn slim" onClick={() => setNumbers(true)}><IEdit size={18} />Edit numbers</button>
        <button class="btn slim" disabled={isPreset || !m.name.trim()} onClick={() => { savePresets({ ...p, meals: [...p.meals, { id: uid(), name: m.name.trim(), ...tidy(shownMeal), items: shownMeal.items }] }); toast('Saved to your meals', 'good') }}>{isPreset ? <><ICheck size={18} />Saved meal</> : <><IStar size={18} />Save as meal</>}</button></div>}
  </Sheet>
    {del && <Dialog title={'Delete ' + m.name + '?'} onClose={() => setDel(false)} actions={<><button class="btn" onClick={() => setDel(false)}>Keep</button><button class="btn danger" onClick={() => { const removed = meal; updateDay(day, d => { d.meals = d.meals.filter(x => x.id !== meal.id) }); onClose(); toast('Meal deleted', undefined, () => updateDay(day, d => { d.meals.push(removed) })) }}>Delete</button></>}>It comes off this day’s totals.</Dialog>}
  </>
}

/* ---------------- Shopping list from saved meals ---------------- */
function ShoppingSheet({ onClose }: { onClose: () => void }) {
  const p = presets()
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [copied, setCopied] = useState(false)
  const list = useMemo(() => {
    const m = new Map<string, number>()
    for (const pr of p.meals) { const n = counts[pr.id] || 0; if (!n) continue; for (const it of pr.items ?? []) m.set(it.name, (m.get(it.name) ?? 0) + it.grams * n / (pr.servings || 1)) }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [counts])
  const text = list.map(([n, g]) => '• ' + n + ' — ' + (g >= 1000 ? round(g / 1000, 2) + ' kg' : Math.round(g) + ' g')).join('\n')
  const withItems = p.meals.filter(x => x.items?.length)
  return <Sheet title="Shopping list" onClose={onClose}>
    {!withItems.length ? <p class="empty">Shopping lists come from saved meals that have ingredients. Build a meal from Search, then Save as meal.</p> : <>
      <p class="muted small" style="margin-bottom:8px">How many times will you eat each this week?</p>
      <div class="list">{withItems.map(pr => <div class="item"><span class="t"><b>{pr.name}</b><small>{pr.items!.length} ingredients</small></span>
        <div class="row"><button class="iconbtn" aria-label={'Fewer ' + pr.name} onClick={() => setCounts({ ...counts, [pr.id]: Math.max(0, (counts[pr.id] || 0) - 1) })}>−</button><b class="mid" style="min-width:24px;text-align:center">{counts[pr.id] || 0}</b><button class="iconbtn" aria-label={'More ' + pr.name} onClick={() => setCounts({ ...counts, [pr.id]: (counts[pr.id] || 0) + 1 })}>+</button></div></div>)}</div>
      {list.length > 0 && <div class="card" style="margin-top:12px;background:var(--raise)"><div class="note" style="background:none;padding:0">{text}</div>
        <button class="btn slim" style="margin-top:10px" onClick={async () => { try { await navigator.clipboard.writeText(text); setCopied(true) } catch { setCopied(false) } }}>{copied ? 'Copied' : 'Copy list'}</button></div>}
    </>}
  </Sheet>
}

export type { Preset, CustomFood }
void Fragment; void Seg
