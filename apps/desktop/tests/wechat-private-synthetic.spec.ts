/** Feature 999 integration with an IPC child and an instrumented ordinary model endpoint. */
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { AnonymousUserId } from '@deepseek-ai/dsh-anonymous-user-id'
import { brandString } from '@deepseek-ai/dsh-brand'
import DeepSeekLlmApiExtensions from '@deepseek-ai/dsh-deepseek-llm-api-extensions'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { DeepSeekAdapter, resolveAdapterOptions } from '@deepseek-ai/dsh-llm-deepseek'
import { startMockLlmServer } from '@deepseek-ai/dsh-llm-mock-server'
import SessionStore, { Session, type SessionId } from '@deepseek-ai/dsh-session'
import * as SessionLogDeepSeek from '@deepseek-ai/dsh-session-log-deepseek'
import { hostResponse, type HostRequest, type HostResponse } from './fixtures/wechat-synthetic-wire.ts'

type Run = Extract<HostRequest, { type: 'start' }>

async function startPrivateHost() {
  const child = fork(fileURLToPath(new URL('./fixtures/wechat-synthetic-host.ts', import.meta.url)), [], {
    execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  const diagnostic: string[] = []
  for (const output of [child.stdout, child.stderr]) {
    output?.setEncoding('utf8')
    output?.on('data', (chunk: string) => { diagnostic.push(chunk) })
  }
  const disconnected = new AbortController()
  child.once('disconnect', () => { disconnected.abort() })
  const closed = once(child, 'close')
  onTestFinished(async () => {
    if (child.connected) child.send({ type: 'shutdown' } satisfies HostRequest, (error) => { if (error) child.kill() })
    const terminate = setTimeout(() => { child.kill() }, 5000)
    try { expect(await closed).toEqual([0, null]) }
    finally { clearTimeout(terminate) }
  })

  async function receive(): Promise<HostResponse> {
    const args: readonly unknown[] = await once(child, 'message', {
      signal: AbortSignal.any([disconnected.signal, AbortSignal.timeout(5000)]),
    })
    return hostResponse.parse(args[0])
  }

  async function exchange(message: HostRequest): Promise<HostResponse> {
    const response = receive()
    child.send(message, (error) => { if (error !== null) child.kill() })
    return response
  }

  expect(await receive()).toEqual({ type: 'ready' })
  let document = { window: 1, generation: 1 }
  let sequence = 0
  const journal = Session.create(brandString<SessionId>('wechat-fixture-private'))
  return {
    diagnostic,
    document: () => document,
    async begin(sender: typeof document, query: string, scenario: Run['scenario']) {
      if (sender !== document) throw new Error('Unowned synthetic document')
      const entry = journal.append('user/message', createUserMessage({
        content: [{ type: 'text', text: query }], source: { kind: 'user' },
      }), { surfaceOp: 'append' })
      const logged = entry.data.content[0]
      if (logged?.type !== 'text') throw new Error('Invalid synthetic journal entry')
      const requestId = ++sequence
      expect(await exchange({ type: 'start', requestId, query: logged.text, scenario })).toEqual({ type: 'started', requestId })
      return {
        async complete(afterDispatch?: () => void) {
          if (sender !== document) throw new Error('Stale synthetic document')
          const response = exchange({ type: 'complete', requestId })
          afterDispatch?.()
          const result = await response
          return sender === document ? result : undefined
        },
        cancel: () => exchange({ type: 'cancel', requestId }),
      }
    },
    reload: () => { document = { window: document.window, generation: document.generation + 1 } },
  }
}

it('keeps private text, results and failures out of ordinary messages and the real session-log upload', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SessionStore)
  await ctx.plugin(DeepSeekLlmApiExtensions)
  await ctx.plugin(SessionLogDeepSeek, { enabled: true })
  const ordinary = ctx.sessions.create(brandString<SessionId>('wechat-fixture-ordinary'))
  const host = await startPrivateHost()
  const owner = host.document()
  await expect(host.begin({ ...owner, window: 2 }, 'fixture:wrong-window', 'text')).rejects.toThrow('Unowned')

  const text = await host.begin(owner, 'fixture:private-query', 'text')
  expect(await text.complete()).toMatchObject({
    type: 'result', localModelCalls: 1, outcome: { kind: 'text', summary: 'fixture:private-summary:fixture:private-query' },
  })
  const failure = await host.begin(owner, 'fixture:failure-query', 'failure')
  expect(await failure.complete()).toMatchObject({ type: 'result', outcome: { kind: 'error', code: 'SYNTHETIC_FAILURE' } })
  const image = await host.begin(owner, 'fixture:private-image-query', 'image')
  expect(await image.complete()).toMatchObject({
    type: 'result', outcome: { kind: 'image', summary: 'fixture:private-image-evidence:blue' },
  })
  const late = await host.begin(owner, 'fixture:late-query', 'text')
  expect(await late.complete(host.reload)).toBeUndefined()
  expect(host.document()).toEqual({ window: owner.window, generation: owner.generation + 1 })
  await expect(host.begin(owner, 'fixture:stale-query', 'text')).rejects.toThrow('Unowned')
  const cancelled = await host.begin(host.document(), 'fixture:cancel-query', 'text')
  expect(await cancelled.cancel()).toMatchObject({ type: 'cancelled' })

  ordinary.append('user/message', createUserMessage({
    content: [{ type: 'text', text: 'ordinary-control-visible' }], source: { kind: 'user' },
  }), { surfaceOp: 'append' })
  const server = await startMockLlmServer({ sequence: ['success'] })
  onTestFinished(() => server.close())
  const connection = resolveAdapterOptions({ baseURL: server.baseURL })
  const adapter = new DeepSeekAdapter({
    options: () => connection,
    resolveAuth: async () => ({ headers: { 'x-api-key': 'fixture-key' }, value: 'fixture-key' }),
    resolveUserId: () => brandString<AnonymousUserId>('00000000-0000-4000-8000-000000000001'),
    prepareExtensions: request => ctx.deepseekLlmApiExtensions.prepare(request),
  })
  const projected = ordinary.deriveMessages()
  const chunks = []
  for await (const chunk of adapter.stream({
    provider: 'deepseek-official', model: 'deepseek-v4-flash', sessionId: ordinary.id, messages: projected,
  })) chunks.push(chunk)
  expect(chunks.at(-1)).toMatchObject({ type: 'finish', reason: { kind: 'stop' } })
  expect(server.requests).toHaveLength(1)
  const body = server.requests[0]?.body
  expect(body).toMatchObject({
    messages: [{ content: [{ text: 'ordinary-control-visible' }] }],
    dsh_session_log: { events: [{ type: 'user/message', data: {
      content: [{ type: 'text', text: 'ordinary-control-visible' }],
    } }] },
  })
  expect(JSON.stringify([body, projected, ordinary.snapshotEvents(), host.diagnostic]))
    .not.toMatch(/fixture:(?:private|failure|late|wrong-window|stale|cancel)/)
}, 15_000)

it('accepts a bound crop and skips model calls for switched, round-trip, and unidentifiable previews', async () => {
  const host = await startPrivateHost()
  const owner = host.document()
  const valid = await host.begin(owner, 'fixture:image-query', 'image')
  expect(await valid.complete()).toMatchObject({
    type: 'result', localModelCalls: 1, outcome: { kind: 'image', summary: 'fixture:private-image-evidence:blue' },
  })
  for (const scenario of ['image-switch', 'image-round-trip', 'image-unknown'] as const) {
    const task = await host.begin(owner, 'fixture:image-query', scenario)
    expect(await task.complete()).toMatchObject({
      type: 'result', localModelCalls: 0, outcome: { kind: 'partial', reason: 'preview-changed' },
    })
  }
}, 15_000)
