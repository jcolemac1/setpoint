/**
 * The share moment: swipe through cards for this workout, pick Story or Post, and send it
 * through the phone's share sheet (Instagram, Facebook, X, Messages, Save Image…).
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Workout } from '../types'
import { KIND_NAME, cardAlt, cardData, drawCard, fileName, kindsFor, momentAlt, type CardData, type CardFormat, type CardKind, type MomentData } from '../cards'
import { toast } from '../store'
import { ICamera, ICopy, IDownload, IShare } from '../icons'
import { Seg, Spinner } from './kit'

const canShareFiles = () => {
  try { return typeof navigator.share === 'function' && !!navigator.canShare?.({ files: [new File([new Uint8Array(1)], 'x.png', { type: 'image/png' })] }) } catch { return false }
}

export function ShareCards(props: { w: Workout; day: string } | { moment: MomentData }) {
  const moment = 'moment' in props ? props.moment : null
  const d = useMemo<CardData | MomentData>(() => moment ?? cardData((props as { w: Workout }).w, (props as { day: string }).day), [moment, 'w' in props ? props.w : null])
  const kinds = useMemo<CardKind[]>(() => moment ? [moment.kind] : kindsFor(d as CardData), [d])
  const alt = (x: CardKind) => moment ? momentAlt(moment) : cardAlt(x, d as CardData)
  const [f, setF] = useState<CardFormat>('story')
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [photoN, setPhotoN] = useState(0)
  const [cur, setCur] = useState(0)
  const [copied, setCopied] = useState(false)
  const [, bump] = useState(0)
  const cache = useRef(new Map<string, { blob: Blob; url: string }>())
  const row = useRef<HTMLDivElement>(null)
  const files = useMemo(canShareFiles, [])
  const keyOf = (k: CardKind) => k + (k === 'sticker' ? '' : ':' + f) + (k === 'photo' ? ':' + photoN : '')

  // Draw what's missing for this size, one card at a time, current card first.
  useEffect(() => {
    let live = true
    ;(async () => {
      const order = [kinds[cur], ...kinds.filter((_, i) => i !== cur)]
      for (const k of order) {
        const key = keyOf(k)
        if (cache.current.has(key) || (k === 'photo' && !img)) continue
        try {
          const blob = await drawCard(k, f, d, img ?? undefined)
          if (!live) return
          cache.current.set(key, { blob, url: URL.createObjectURL(blob) })
          bump(n => n + 1)
        } catch { /* stays a placeholder */ }
      }
    })()
    return () => { live = false }
  }, [f, photoN, d])
  useEffect(() => () => { for (const v of cache.current.values()) URL.revokeObjectURL(v.url) }, [])

  const onScroll = () => {
    const el = row.current
    if (!el) return
    const mid = el.scrollLeft + el.clientWidth / 2
    let best = 0, dist = Infinity
    Array.from(el.children).forEach((ch, i) => { const c = (ch as HTMLElement).offsetLeft + (ch as HTMLElement).offsetWidth / 2; if (Math.abs(c - mid) < dist) { dist = Math.abs(c - mid); best = i } })
    if (best !== cur) setCur(best)
  }
  const go = (i: number) => { setCur(i); (row.current?.children[i] as HTMLElement | undefined)?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }) }

  const pickPhoto = (e: Event) => {
    const file = (e.target as HTMLInputElement).files?.[0]
    ;(e.target as HTMLInputElement).value = ''
    if (!file) return
    const url = URL.createObjectURL(file)
    const im = new Image()
    im.onload = () => {
      for (const [k, v] of cache.current) if (k.startsWith('photo:')) { URL.revokeObjectURL(v.url); cache.current.delete(k) }
      setImg(im); setPhotoN(n => n + 1); go(kinds.indexOf('photo'))
    }
    im.onerror = () => { URL.revokeObjectURL(url); toast('That photo couldn’t be opened. Try another.', 'bad') }
    im.src = url
  }

  const k = kinds[cur] ?? 'summary'
  const entry = cache.current.get(keyOf(k))
  const canCopy = typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write
  // A sticker has to arrive in Instagram by paste: shared straight to a story, its clear corners turn black.
  function copySticker() {
    if (!entry) return
    try {
      navigator.clipboard.write([new ClipboardItem({ 'image/png': entry.blob })]).then(() => setCopied(true), () => toast('Couldn’t copy it here. Use Share, then Copy.', 'bad'))
    } catch { toast('Couldn’t copy it here. Use Share, then Copy.', 'bad') }
  }
  function share() {
    if (!entry) return
    const file = new File([entry.blob], fileName(d, k, f), { type: entry.blob.type })
    if (files) {
      navigator.share({ files: [file] }).catch((err: Error) => { if (err?.name !== 'AbortError') toast('Sharing didn’t open. Try again.', 'bad') })
      return
    }
    const a = document.createElement('a'); a.href = entry.url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove()
  }

  const photoInput = <input type="file" accept="image/*" style="position:absolute;inset:0;opacity:0" aria-label="Choose a photo" onChange={pickPhoto} />
  return <div class="sharecards">
    {kinds.length > 1 && <div class="chips" role="tablist" aria-label="Card">
      {kinds.map((x, i) => <button role="tab" aria-selected={i === cur} class={'chip' + (i === cur ? ' on' : '')} onClick={() => go(i)}>{KIND_NAME[x]}{x === 'records' ? ' · ' + (d as CardData).records.length : ''}</button>)}
    </div>}
    <div class={'cards ' + f} ref={row} onScroll={onScroll}>
      {kinds.map(x => {
        const e = cache.current.get(keyOf(x))
        return <figure class={x === 'sticker' ? 'sticker' : f}>
          {e ? <img src={e.url} alt={KIND_NAME[x] + ' card. ' + alt(x)} />
            : x === 'photo' && !img ? <label class="ph add"><ICamera size={28} /><span>Add a photo from the gym</span>{photoInput}</label>
              : <div class="ph"><Spinner label="Drawing card" /></div>}
        </figure>
      })}
    </div>
    {k !== 'sticker' && <Seg label="Size" value={f} onChange={v => setF(v)} options={[['story', 'Story'], ['post', 'Post']]} />}
    {k === 'sticker' && canCopy ? <>
      <div class="row" style="margin-top:12px">
        {copied
          ? <a class="btn primary grow" href="instagram://story-camera">Open Instagram</a>
          : <button class="btn primary grow" disabled={!entry} onClick={copySticker}><ICopy />Copy sticker</button>}
        <button class="btn" disabled={!entry} onClick={copied ? copySticker : share} aria-label={copied ? 'Copy sticker again' : 'Share sticker'}>{copied ? <ICopy /> : <IShare />}{copied ? 'Copy again' : 'Share'}</button>
      </div>
      <p class="tiny" style="margin-top:8px">{copied
        ? 'Copied. In Instagram, start a story with your photo, then tap the sticker that pops up, or tap and hold and choose Paste.'
        : 'Pastes onto your own photo with clear edges. Sent straight to a story, the clear part turns black.'}</p>
    </> : <>
      <div class="row" style="margin-top:12px">
        {k === 'photo' && !img
          ? <label class="btn primary grow" style="position:relative;overflow:hidden"><ICamera />Choose a photo{photoInput}</label>
          : <button class="btn primary grow" disabled={!entry} onClick={share}>{files ? <IShare /> : <IDownload />}{files ? 'Share' : 'Download image'}</button>}
        {k === 'photo' && img && <label class="btn" style="position:relative;overflow:hidden">Change photo{photoInput}</label>}
      </div>
      <p class="tiny" style="margin-top:8px">
        {k === 'sticker' ? 'Clear edges: in the share sheet pick Copy, then paste it onto a photo in your Instagram story.'
          : k === 'photo' ? 'Your photo stays on your phone until you share it.'
            : files ? 'Instagram, Facebook, X and Messages are in the share sheet, and Save Image puts it in Photos.' : 'Saves the picture so you can post it anywhere.'}
      </p>
    </>}
  </div>
}
