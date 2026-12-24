/** Synthetic crop-order probe. Runs without WeChat, a model, or file-backed attachments. */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { admitEncodedImages } from '../../../../packages/attachment/attachment/src/admission.ts'

const require = createRequire(new URL('../../../../packages/attachment/attachment-local/package.json', import.meta.url))
const sharp = require('sharp')
const rect = '<svg width="12" height="8"><rect width="12" height="8" fill="blue"/></svg>'
const frame = await sharp({ create: { width: 32, height: 24, channels: 3, background: 'red' } })
  .composite([{ input: Buffer.from(rect), left: 6, top: 4 }]).png().toBuffer()
const observed = { window: 3, message: 'fixture-a', width: 32, height: 24 }
const crop = { left: 6, top: 4, width: 12, height: 8 }
const cancelled = AbortSignal.abort()

function assertCurrent(expected, actual) {
  assert.deepEqual(actual, expected, 'preview changed')
}

async function recordCrop({ snapshot, reobserve, region, signal, record }) {
  signal.throwIfAborted()
  const actual = await sharp(snapshot.bytes).metadata()
  assert.equal(actual.width, snapshot.state.width)
  assert.equal(actual.height, snapshot.state.height)
  assert.ok(Object.values(region).every(Number.isSafeInteger))
  assert.ok(region.left >= 0 && region.top >= 0 && region.width > 0 && region.height > 0)
  assert.ok(region.left + region.width <= actual.width && region.top + region.height <= actual.height)
  const pixels = await sharp(snapshot.bytes).extract(region).png().toBuffer()
  assertCurrent(snapshot.state, await reobserve())
  signal.throwIfAborted()
  await record(pixels)
}

const calls = []
const sink = {
  async saveImages(images) {
    calls.push(...images)
    return []
  },
}
const record = (pixels) => admitEncodedImages(sink, [{ data: pixels.toString('base64'), mediaType: 'image/png' }])
const options = {
  snapshot: { state: observed, bytes: frame },
  reobserve: async () => observed,
  region: crop,
  signal: new AbortController().signal,
  record,
}

await assert.rejects(recordCrop({ ...options, region: { ...crop, left: 31 } }))
await assert.rejects(recordCrop({ ...options, reobserve: async () => ({ ...observed, window: 4 }) }), /preview changed/)
await assert.rejects(recordCrop({ ...options, reobserve: async () => ({ ...observed, message: 'fixture-b' }) }), /preview changed/)
await assert.rejects(recordCrop({ ...options, snapshot: { ...options.snapshot, bytes: Buffer.from('not a PNG') } }))
await assert.rejects(recordCrop({ ...options, signal: cancelled }), { name: 'AbortError' })
const duringCrop = new AbortController()
await assert.rejects(recordCrop({
  ...options,
  signal: duringCrop.signal,
  reobserve: async () => { duringCrop.abort(); return observed },
}), { name: 'AbortError' })
assert.equal(calls.length, 0)

await recordCrop(options)
assert.equal(calls.length, 1)
const { data, info } = await sharp(calls[0].data).removeAlpha().raw().toBuffer({ resolveWithObject: true })
assert.equal(info.width, 12)
assert.equal(info.height, 8)
assert.equal(info.channels, 3)
for (let index = 0; index < data.length; index += 3) {
  assert.deepEqual([...data.subarray(index, index + 3)], [0, 0, 255])
}
console.log('Pre-admission crop verified: only 12×8 blue pixels; six rejected cases made zero sink calls.')
