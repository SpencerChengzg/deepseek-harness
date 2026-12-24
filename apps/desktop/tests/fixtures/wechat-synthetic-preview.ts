/** In-memory preview fixture with a distinct render generation for each presentation. */
import sharp from 'sharp'
import { brandString } from '@deepseek-ai/dsh-brand'
import { cropWechatPreview, type WechatCrop, type WechatPresentation } from '@deepseek-ai/dsh-wechat-search/src/wechat-image.ts'

type Page = 'target' | 'other'
type Render = Readonly<{ generation: number; page: Page }>

class Preview {
  #current: Render = { generation: 0, page: 'target' }

  observe(): Render { return this.#current }

  show(page: Page): void {
    this.#current = { generation: this.#current.generation + 1, page }
  }

  async capture(): Promise<{ painted: Render; bytes: Buffer }> {
    const painted = this.#current
    const color = painted.page === 'target' ? 'blue' : 'green'
    const content = Buffer.from(`<svg width="12" height="8"><rect width="12" height="8" fill="${color}"/></svg>`)
    const bytes = await sharp({ create: { width: 32, height: 24, channels: 3, background: 'red' } })
      .composite([{ input: content, left: 6, top: 4 }]).png().toBuffer()
    return { painted, bytes }
  }
}

/** Test a crop guarded by the presentation that produced its pixels and by the current generation. */
export async function captureSyntheticCrop(
  scenario: 'image' | 'image-switch' | 'image-round-trip' | 'image-unknown',
): Promise<WechatCrop | undefined> {
  const preview = new Preview()
  const observation = (render: Render): WechatPresentation => ({
    message: brandString<WechatPresentation['message']>(render.page), date: '2026-12-23', generation: render.generation,
    window: brandString<WechatPresentation['window']>('fixture'),
    windowSize: { width: 16, height: 12 }, content: { x: 3, y: 2, width: 6, height: 4 },
  })
  return cropWechatPreview(observation(preview.observe()), async () => observation(preview.observe()), async () => {
    if (scenario === 'image-switch') preview.show('other')
    const frame = await preview.capture()
    if (scenario === 'image-round-trip') {
      preview.show('other')
      preview.show('target')
    }
    return scenario === 'image-unknown' ? { png: frame.bytes } : { png: frame.bytes, presentation: observation(frame.painted) }
  }, new AbortController().signal)
}
