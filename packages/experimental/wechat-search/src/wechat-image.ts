/** In-memory image admission for a WeChat preview with a verified render identity. */
import sharp from 'sharp'
import type { Branded } from '@deepseek-ai/dsh-brand'

const admitted: unique symbol = Symbol('admitted WeChat crop')

/** Opaque identity supplied by the native message source. */
export type WechatMessageId = Branded<'WechatMessageId'>

/** Opaque identity of the native preview window. */
export type WechatPreviewWindowId = Branded<'WechatPreviewWindowId'>

/** PNG of the verified image region, held only by the private task. */
export interface WechatCrop {
  readonly [admitted]: true
  readonly png: Buffer
}

interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Source and geometry observed by a provider that can distinguish successive renders. */
export interface WechatPresentation {
  readonly message: WechatMessageId
  readonly date: string
  readonly window: WechatPreviewWindowId
  readonly generation: number
  readonly windowSize: Readonly<{ width: number; height: number }>
  readonly content: Rect
}

/** A native PNG paired with the presentation that actually produced its pixels. */
export interface WechatFrame {
  readonly presentation?: WechatPresentation
  readonly png: Buffer
}

function samePresentation(expected: WechatPresentation, actual: WechatPresentation | undefined): boolean {
  return actual !== undefined && actual.message === expected.message && actual.date === expected.date && actual.window === expected.window
    && actual.generation === expected.generation
    && actual.windowSize.width === expected.windowSize.width && actual.windowSize.height === expected.windowSize.height
    && actual.content.x === expected.content.x && actual.content.y === expected.content.y
    && actual.content.width === expected.content.width && actual.content.height === expected.content.height
}

function pixelRegion(presentation: WechatPresentation, width: number, height: number) {
  const { content, windowSize } = presentation
  if (![width, height, windowSize.width, windowSize.height, content.x, content.y, content.width, content.height].every(Number.isFinite)
    || Math.min(windowSize.width, windowSize.height, content.width, content.height) <= 0
    || content.x < 0 || content.y < 0
    || content.x + content.width > windowSize.width || content.y + content.height > windowSize.height) return
  const scaleX = width / windowSize.width
  const scaleY = height / windowSize.height
  const left = Math.ceil(content.x * scaleX)
  const top = Math.ceil(content.y * scaleY)
  const right = Math.floor((content.x + content.width) * scaleX)
  const bottom = Math.floor((content.y + content.height) * scaleY)
  if (right <= left || bottom <= top || right > width || bottom > height) return
  return { left, top, width: right - left, height: bottom - top }
}

/**
 * Admit only the crop of a frame bound to the selected message and render generation.
 * @param selected The dated message's verified preview observation.
 * @param observe Read the current source, generation and window geometry through the active native grant.
 * @param capture Return an owned PNG tagged by its actual render. The PNG buffer is consumed.
 * @param signal Task and application authorization lifetime.
 * @returns A caller-owned crop, or undefined if identity, geometry or capture cannot be verified.
 */
export async function cropWechatPreview(selected: WechatPresentation, observe: () => Promise<WechatPresentation | undefined>,
  capture: () => Promise<WechatFrame>, signal: AbortSignal): Promise<WechatCrop | undefined> {
  signal.throwIfAborted()
  if (!selected.message || !selected.date || !selected.window || !Number.isSafeInteger(selected.generation) || selected.generation < 0
    || !samePresentation(selected, await observe())) return undefined
  signal.throwIfAborted()
  const frame = await capture()
  try {
    signal.throwIfAborted()
    if (!samePresentation(selected, frame.presentation)) return undefined
    const image = sharp(frame.png, { limitInputPixels: 16_000_000 })
    const { format, width, height } = await image.metadata()
    if (format !== 'png') return undefined
    const region = pixelRegion(selected, width, height)
    if (!region) return undefined
    const crop = await image.extract(region).png().toBuffer()
    try {
      const stable = samePresentation(selected, await observe())
      signal.throwIfAborted()
      if (stable) return { [admitted]: true, png: crop }
    } catch (error) {
      crop.fill(0)
      throw error
    }
    crop.fill(0)
    return undefined
  } finally {
    frame.png.fill(0)
  }
}
