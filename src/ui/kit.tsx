import { BULL_IMG } from './logo'
import { h, ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { IX } from '../icons'

/** A panel from the bottom. Render a second sheet or dialog next to it, not in its children: iPhones cut off anything that opens inside the scrolling part.
 *  `tall` keeps it full height, so a search box stays put above the keyboard while its results shrink. */
export function Sheet({ title, onClose, children, footer, label, tall }: { title: string; onClose: () => void; children: ComponentChildren; footer?: ComponentChildren; label?: string; tall?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', k)
    const prev = document.activeElement as HTMLElement | null
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', k); document.body.style.overflow = ''; prev?.focus?.() }
  }, [])
  return <div class="scrim" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
    <div class={tall ? 'sheet tall' : 'sheet'} role="dialog" aria-modal="true" aria-label={label || title} ref={ref}>
      <header><h2>{title}</h2><button class="iconbtn" aria-label="Close" onClick={onClose}><IX /></button></header>
      <div class="body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </div>
  </div>
}

export function Dialog({ title, children, onClose, actions }: { title: string; children: ComponentChildren; onClose: () => void; actions: ComponentChildren }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k)
  }, [])
  return <div class="scrim center" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
    <div class="dialog" role="alertdialog" aria-modal="true" aria-label={title}>
      <h2 class="mid" style="margin-bottom:8px">{title}</h2>
      <div class="muted" style="margin-bottom:16px">{children}</div>
      <div class="row" style="justify-content:flex-end">{actions}</div>
    </div>
  </div>
}

type FieldProps = { label: string; id: string; value: string; onInput: (v: string) => void; suffix?: string; type?: string; mode?: 'decimal' | 'numeric' | 'text'; placeholder?: string; autofocus?: boolean; list?: string; autocomplete?: string }
export function Field({ label, id, value, onInput, suffix, type = 'text', mode, placeholder, autofocus, list, autocomplete }: FieldProps) {
  return <label class="field" for={id}><span>{label}</span>
    <div class={suffix ? 'suffix' : ''}>
      <input class="input" id={id} type={type} inputMode={mode} value={value} placeholder={placeholder} list={list} autocomplete={autocomplete}
        data-autofocus={autofocus ? '' : undefined} onInput={e => onInput((e.target as HTMLInputElement).value)} />
      {suffix && <em>{suffix}</em>}
    </div>
  </label>
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label: string }) {
  return <div class="seg" role="radiogroup" aria-label={label}>
    {options.map(([v, l]) => <button type="button" role="radio" aria-checked={v === value} class={v === value ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
  </div>
}

export function Bar({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0
  return <div class={'bar' + (max > 0 && value > max * 1.02 ? ' over' : '')} role="meter" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={Math.round(max)}><i style={{ width: pct + '%' }} /></div>
}

export function useAsync() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async <T,>(f: () => Promise<T>) => {
    setBusy(true); setError('')
    try { return await f() } catch (e) { setError((e as Error)?.message || 'Something went wrong.') } finally { setBusy(false) }
  }
  return { busy, error, run, setError }
}

export function Spinner({ label = 'Working' }: { label?: string }) { return <span class="spin" role="status" aria-label={label} /> }

export const Logo = ({ size = 34 }: { size?: number }) =>
  <img class="logo" src={BULL_IMG} width={size} height={size} alt="" aria-hidden="true" />
void h
