/** Test-only IPC child for deterministic responses and synthetic preview images. */
import sharp from 'sharp'
import { z } from 'zod'
import { createWechatModel } from '@deepseek-ai/dsh-wechat-search/src/wechat-model.ts'
import { captureSyntheticCrop } from './wechat-synthetic-preview.ts'
import { hostRequest, type HostRequest, type HostResponse } from './wechat-synthetic-wire.ts'

type Run = Extract<HostRequest, { type: 'start' }>
type Result = Extract<HostResponse, { type: 'result' }>
const modelPayload = z.object({ messages: z.tuple([z.object({ role: z.literal('system') }),
  z.object({ role: z.literal('user'), images: z.tuple([z.string()]) })]) })

/** Send only public outcomes of the synthetic IPC protocol. */
function send(message: HostResponse): void {
  if (process.connected) process.send?.(message)
}

async function execute(run: Run): Promise<Result> {
  let localModelCalls = 0
  const finish = (outcome: Result['outcome']): Result => ({
    type: 'result', requestId: run.requestId, outcome, localModelCalls,
  })
  switch (run.scenario) {
    case 'failure':
      throw new Error(`fixture:private-error:${run.query}`)
    case 'text':
      localModelCalls++
      return finish({ kind: 'text', summary: `fixture:private-summary:${run.query}` })
    default: {
      const crop = await captureSyntheticCrop(run.scenario)
      if (crop === undefined) return finish({ kind: 'partial', reason: 'preview-changed' })
      const model = createWechatModel('fixture-local', async (body) => {
        localModelCalls++
        const request = modelPayload.parse(JSON.parse(body))
        const png = Buffer.from(request.messages[1].images[0], 'base64')
        const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
        const blue = info.width === 12 && info.height === 8 && info.channels === 3
          && data.every((value, index) => value === (index % 3 === 2 ? 255 : 0))
        if (!blue) throw new Error('Unexpected pixels in synthetic model request')
        return 'fixture:private-image-evidence:blue'
      }, new AbortController().signal)
      return finish({ kind: 'image', summary: await model.inspectImage(run.query, crop) })
    }
  }
}

let pending: Run | undefined
let running: Promise<void> | undefined
function receive(message: unknown): void {
  const parsed = hostRequest.safeParse(message)
  if (!parsed.success) return
  const request = parsed.data
  if (request.type === 'shutdown') {
    pending = undefined
    process.off('message', receive)
    void Promise.resolve(running).then(() => { if (process.connected) process.disconnect() })
    return
  }
  if (request.type === 'start') {
    if (pending !== undefined) return
    pending = request
    send({ type: 'started', requestId: request.requestId })
    return
  }
  if (pending?.requestId !== request.requestId) return
  if (request.type === 'cancel') {
    pending = undefined
    send({ type: 'cancelled', requestId: request.requestId })
    return
  }
  const run = pending
  running = execute(run).then(
    (result) => { if (pending === run) send(result) },
    () => {
      if (pending === run) send({ type: 'result', requestId: run.requestId,
        outcome: { kind: 'error', code: 'SYNTHETIC_FAILURE' }, localModelCalls: 0 })
    },
  ).finally(() => { if (pending === run) pending = undefined })
}
process.on('message', receive)
send({ type: 'ready' })
