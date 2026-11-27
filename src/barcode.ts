/**
 * Barcodes: read one from the camera, then look the product up in Open Food Facts
 * (open data, ODbL; https://world.openfoodfacts.org). Results are per 100 g, like the rest of the food log.
 */
import type { Per100 } from './types'
import { round } from './util'

declare const __WEB__: boolean

export interface Product { code: string; name: string; brand?: string; servingGrams?: number; servingLabel?: string; per100: Per100; complete: boolean }

const FIELDS = 'product_name,product_name_en,generic_name,brands,nutriments,serving_quantity,serving_size'
/** Tests point this at a stand-in. */
export const offHook: { fetch?: (url: string) => Promise<Response> } = {}

export const validCode = (c: string) => /^\d{8}$|^\d{12,14}$/.test(c.replace(/\s/g, ''))

export async function lookupBarcode(raw: string): Promise<Product | null> {
  const code = raw.replace(/\s/g, '')
  if (!validCode(code)) throw new Error('Barcodes are 8, 12, 13 or 14 digits.')
  const url = 'https://world.openfoodfacts.org/api/v2/product/' + code + '.json?fields=' + FIELDS
  let r: Response
  try { r = await (offHook.fetch ?? fetch)(url) } catch { throw new Error('You’re offline. Barcode lookup needs a connection.') }
  if (r.status === 404) return null
  if (!r.ok) throw new Error('The food database didn’t answer. Try again in a moment.')
  const j = await r.json().catch(() => null)
  if (!j || j.status === 0 || !j.product) return null
  return toProduct(code, j.product)
}

export function toProduct(code: string, p: Record<string, unknown>): Product | null {
  const n = (p.nutriments ?? {}) as Record<string, unknown>
  const v = (k: string) => { const x = Number(n[k]); return Number.isFinite(x) ? x : undefined }
  const kcal = v('energy-kcal_100g') ?? (v('energy_100g') != null ? v('energy_100g')! / 4.184 : undefined)
  const name = String(p.product_name || p.product_name_en || p.generic_name || '').trim()
  if (!name && kcal == null) return null
  const per100: Per100 = {
    calories: round(kcal ?? 0, 0), protein: round(v('proteins_100g') ?? 0, 1), carbs: round(v('carbohydrates_100g') ?? 0, 1), fat: round(v('fat_100g') ?? 0, 1),
    ...(v('fiber_100g') != null ? { fiber: round(v('fiber_100g')!, 1) } : {}), ...(v('saturated-fat_100g') != null ? { satFat: round(v('saturated-fat_100g')!, 1) } : {}),
  }
  const brand = String(p.brands || '').split(',')[0].trim() || undefined
  const sq = Number(p.serving_quantity)
  return {
    code, name: name || 'Product ' + code, brand, per100,
    servingGrams: Number.isFinite(sq) && sq > 0 && sq < 2000 ? round(sq, 1) : undefined,
    servingLabel: p.serving_size ? String(p.serving_size) : undefined,
    complete: kcal != null && v('proteins_100g') != null && v('carbohydrates_100g') != null && v('fat_100g') != null,
  }
}

/* ---------------- reading the code from the camera ---------------- */

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e']
type Stop = () => void

/** Start the rear camera in `video` and call `found` once with the first barcode seen. Returns a stop function. */
export async function scan(video: HTMLVideoElement, found: (code: string) => void): Promise<Stop> {
  const BD = (globalThis as unknown as { BarcodeDetector?: { new(o: { formats: string[] }): { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> }; getSupportedFormats?: () => Promise<string[]> } }).BarcodeDetector
  if (BD) {
    const supported = (await BD.getSupportedFormats?.().catch(() => [])) ?? []
    if (FORMATS.some(f => supported.includes(f))) {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      video.srcObject = stream; video.setAttribute('playsinline', 'true'); await video.play()
      const det = new BD({ formats: FORMATS.filter(f => supported.includes(f)) })
      let live = true
      const tick = async () => {
        if (!live) return
        try { const hit = (await det.detect(video)).find(b => validCode(b.rawValue)); if (hit) { live = false; found(hit.rawValue); return } } catch { /* next frame */ }
        setTimeout(tick, 180)
      }
      tick()
      return () => { live = false; stream.getTracks().forEach(t => t.stop()); video.srcObject = null }
    }
  }
  // iPhone Safari has no built-in detector: load a decoder only now, so it never slows the app's start.
  if (__WEB__) {
    // After a deploy, an app left open still asks for the old decoder file, which no longer exists.
    const [{ BrowserMultiFormatReader }, { DecodeHintType, BarcodeFormat }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')])
      .catch(() => { throw new Error('Setpoint was updated. Close and reopen it, then scan again.') })
    const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E]]])
    const reader = new BrowserMultiFormatReader(hints as never, { delayBetweenScanAttempts: 150 })
    let done = false
    // The first frame can decode before this call returns, so stop through the handle the decoder passes in.
    const controls = await reader.decodeFromConstraints({ video: { facingMode: 'environment' }, audio: false }, video, (res, _err, ctl) => {
      if (done || !res) return
      const t = res.getText()
      if (validCode(t)) { done = true; ctl.stop(); found(t) }
    })
    return () => { done = true; controls.stop() }
  }
  throw new Error('Scanning isn’t available here. Type the number under the barcode instead.')
}
