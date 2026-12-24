/** Check the source checkout's Desktop selections and default local model without opening WeChat. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { createWechatModel } from '../src/wechat-model.ts'
import { withWechatOllama } from '../src/wechat-ollama.ts'

const home = process.env.DSH_HOME ?? resolve(import.meta.dirname, '../../../../apps/desktop/.desktop-dev/home')
const manifest = resolve(home, 'profiles/desktop/package.json')
const profile = JSON.parse(await readFile(manifest, 'utf8'))
for (const name of ['@deepseek-ai/dsh-wechat-search', '@deepseek-ai/dsh-cua-bundle']) {
  const bundles = profile.dsh?.profile?.bundles
  assert(Array.isArray(bundles) && bundles.includes(name), `Enable ${name} in DSH Plugins (${manifest})`)
}
console.log('OK: Both plugins selected in', manifest)

const { Config } = await import('@deepseek-ai/dsh-wechat-search')
const { model, requestTimeoutMs } = Config({})
console.log('Checking the built plugin defaults with local Ollama:', model)
const signal = AbortSignal.timeout(180_000)
await withWechatOllama(model, requestTimeoutMs, signal, async (tag, send) => {
  const local = createWechatModel(tag, send, signal)
  const answer = await local.ask('Return JSON with the field code containing the supplied code.', 'Code: 4831')
  assert.equal(String(JSON.parse(answer).code), '4831', 'Unexpected text response')
  console.log('OK: text')
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="240">'
    + '<rect width="100%" height="100%" fill="white"/><text x="80" y="170" font-family="Helvetica" font-weight="bold" font-size="115">MANGO</text></svg>'
  const png = await sharp(Buffer.from(svg)).png().toBuffer()
  const result = await local.inspectExportedImage('What word is shown? Message time: 2026-01-01 12:00', png)
  assert(JSON.parse(result).messages.some(item => String(item.text).toUpperCase().includes('MANGO')), `Unexpected image response: ${result}`)
  console.log('OK: image')
})
