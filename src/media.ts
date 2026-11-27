/** Image helpers that avoid blob: URLs where possible, since a sandboxed page may block them. */

async function bitmap(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions) } catch { /* older Safari */ }
  const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(file) })
  return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('That image couldn’t be read.')); i.src = url })
}

function draw(src: CanvasImageSource, w: number, h: number, max: number) {
  const k = Math.min(1, max / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.round(w * k); c.height = Math.round(h * k)
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
  return c
}

const size = (s: ImageBitmap | HTMLImageElement | HTMLVideoElement) => 'videoWidth' in s ? [s.videoWidth, s.videoHeight] : 'naturalWidth' in s ? [s.naturalWidth, s.naturalHeight] : [s.width, s.height]

/** A JPEG data URL no larger than `max` pixels on its long side. */
export async function shrink(file: Blob, max: number, quality = 0.75): Promise<string> {
  const b = await bitmap(file)
  const [w, h] = size(b)
  return draw(b, w, h, max).toDataURL('image/jpeg', quality)
}

export function dataUrlToBlob(u: string): Blob {
  const [head, body] = u.split(',')
  const bin = atob(body), arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: head.match(/:(.*?);/)?.[1] || 'image/jpeg' })
}

/** Evenly spaced frames from a video file, as JPEG data URLs. Rejects if the browser can't decode it here. */
export function videoFrames(file: Blob, count = 4, max = 640): Promise<string[]> {
  return new Promise((resolve, reject) => {
    let url = ''
    try { url = URL.createObjectURL(file) } catch { reject(new Error('Video can’t be opened here.')); return }
    const v = document.createElement('video')
    v.muted = true; v.playsInline = true; v.preload = 'auto'
    const done = (e?: Error, frames?: string[]) => { clearTimeout(timer); try { URL.revokeObjectURL(url) } catch { /* ignore */ } e ? reject(e) : resolve(frames!) }
    const timer = setTimeout(() => done(new Error('Video took too long to load here.')), 12000)
    v.onerror = () => done(new Error('This browser can’t read that video inside Claude.'))
    v.onloadedmetadata = async () => {
      try {
        const dur = v.duration
        if (!Number.isFinite(dur) || dur <= 0) throw new Error('Couldn’t read the video length.')
        const out: string[] = []
        for (let i = 0; i < count; i++) {
          const at = dur * (0.12 + 0.76 * (count === 1 ? 0.5 : i / (count - 1)))
          await new Promise<void>((res, rej) => { const t = setTimeout(() => rej(new Error('Seeking timed out.')), 5000); v.onseeked = () => { clearTimeout(t); res() }; v.currentTime = at })
          const [w, h] = size(v)
          if (!w) throw new Error('The video has no picture.')
          out.push(draw(v, w, h, max).toDataURL('image/jpeg', 0.78))
        }
        done(undefined, out)
      } catch (e) { done(e as Error) }
    }
    v.src = url
  })
}
