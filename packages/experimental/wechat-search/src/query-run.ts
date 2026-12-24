/** Private Desktop orchestration for one local WeChat query. */
import type { Context } from '@deepseek-ai/cordis'
import { createCuaApi } from '@deepseek-ai/dsh-cua/api'
import type {} from '@deepseek-ai/dsh-cua'
import { z } from 'zod'
import { readWechatHistory, exportWechatPageImages, wechatSearchPlan, type WechatCoverage } from './wechat-reader.ts'
import { withWechatOllama } from './wechat-ollama.ts'
import { createWechatModel } from './wechat-model.ts'
import { analyzeWechatTimeline, type WechatFinding } from './wechat-findings.ts'
import type { Config } from './index.ts'
import type { WechatReadIssue, WechatReadReason, WechatReadStep } from './read-issue.ts'

type Status = 'disabled' | 'workspace' | 'cancelled' | 'busy' | 'login' | 'accessibility' | 'computerUse'
  | 'denied' | 'approvalUnavailable' | 'approvalCancelled' | 'conversation' | 'read' | 'model' | 'modelReply' | 'query'
/** Query progress values sent over the private Desktop bridge. */
export type WechatProgress = 'checkingAccess' | 'preparingModel' | 'planningSearch' | 'authorizing'
  | 'awaitingApproval' | 'readingHistory' | 'imagePreview' | 'imageSave' | 'imageFolder' | 'imageFile' | 'imageModel' | 'summarizing'
/** Sanitized status or source-linked evidence returned to the owning dialog. */
export type WechatResult = { status: Exclude<Status, 'read'> } | { status: 'read'; issue: WechatReadIssue } | {
  status: 'partial'
  coverage: WechatCoverage[]
  findings: Array<Omit<WechatFinding, 'sources' | 'completionQuote'> & { times: string[] }>
  count: boolean
  textIncomplete: boolean
  imagesSearched?: boolean
  issue?: WechatReadIssue
}

function readFailure(error: unknown): WechatReadReason {
  if (error instanceof z.ZodError) return 'invalidReply'
  if (!(error instanceof Error)) return 'failed'
  if (error.name === 'TimeoutError') return 'timedOut'
  if (!('code' in error)) return 'failed'
  switch (error.code) {
    case 'WECHAT_CONTROL_TIMEOUT': return 'timedOut'
    case 'WECHAT_PATH_MISSING':
    case 'WECHAT_NAME_MISSING': return 'missing'
    case 'STALE_APP':
    case 'STALE_SNAPSHOT':
    case 'WINDOW_CHANGED': return 'changed'
    case 'NATIVE_TIMEOUT': return 'timedOut'
    case 'APP_UNAVAILABLE':
    case 'WINDOW_UNAVAILABLE':
    case 'NATIVE_CLOSED':
    case 'SESSION_LOCKED': return 'unavailable'
    case 'NATIVE_PROTOCOL': return 'invalidReply'
    default: return 'failed'
  }
}

/** Render the current local date without changing its calendar day through UTC. */
function localDate(): string {
  const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts()
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)?.value).join('-')
}

/**
 * Run a local query outside the ordinary workspace session.
 * @param ctx The Desktop Host context that owns the native provider.
 * @param config The mounted plugin's validated configuration.
 * @param query The text from the isolated Desktop dialog.
 * @param signal Cancellation for this private request.
 * @param progress Publishes stages to the owning dialog.
 * @param approveSession Confirms a session-scoped grant in the owning dialog.
 * @returns A private summary or a status safe for the dialog.
 */
export async function searchWechat(ctx: Context, config: Config, query: string, signal: AbortSignal,
  progress: (stage: WechatProgress) => void, approveSession: (signal: AbortSignal) => Promise<boolean>): Promise<WechatResult> {
  const agent = ctx.agents.list()[0]
  const provider = ctx.get('cuaWechat')
  if (!provider) return { status: 'computerUse' }
  if (!agent) return { status: 'workspace' }
  if (!query.trim() || query.length > 2000) return { status: 'query' }
  const today = localDate()
  let stage: Status = 'read'
  let readStep: WechatReadStep = 'checkComputerUse'
  let target: string | undefined
  const reportReadStep = (step: WechatReadStep): void => { readStep = step }
  try {
    const confirmAccess = (signal: AbortSignal): Promise<boolean> => {
      progress('awaitingApproval')
      return approveSession(signal)
    }
    progress('checkingAccess')
    const accessible = await provider.run(agent, signal, async (dispatch) => {
      const api = createCuaApi(dispatch)
      const permissions = (await api.getCapabilities()).permissions
      if (!permissions.accessibility) return 'accessibility'
      reportReadStep('openWechat')
      progress('authorizing')
      await api.getApp('com.tencent.xinWeChat')
      return true
    }, confirmAccess)
    if (accessible !== true) return { status: accessible }
    signal.throwIfAborted()
    stage = 'model'
    progress('preparingModel')
    return await withWechatOllama(config.model, config.requestTimeoutMs, signal, async (model, send) => {
      const { ask, inspectExportedImage } = createWechatModel(model, send, signal)
      progress('planningSearch')
      const raw = await ask('Extract a WeChat search plan as JSON with keys conversations (only exact chat names explicitly named by the user, array of strings), from and to (inclusive YYYY-MM-DD message dates; resolve relative ranges against today, including the past month from the same day last month through today; leave bounds null when the query has none), and count (boolean, true when the user asks how many events). If no chat is named use an empty array. Keep date limits inclusive. Do not invent a chat name.',
        JSON.stringify({ today, query }))
      stage = 'query'
      const parsed = wechatSearchPlan.safeParse(JSON.parse(raw))
      if (!parsed.success) return { status: 'query' }
      const plan = parsed.data
      if (plan.from !== null && plan.to !== null && plan.from > plan.to) return { status: 'query' }
      stage = 'read'
      let imagesSearched = false
      const reading = await provider.run(agent, signal, async (dispatch) => {
        const api = createCuaApi(dispatch)
        reportReadStep('openWechat')
        progress('authorizing')
        const app = await api.getApp('com.tencent.xinWeChat')
        signal.throwIfAborted()
        progress('readingHistory')
        return readWechatHistory(app, plan, today, config.maxHistoryPages, signal, reportReadStep, async (window, _tree, rows) => {
          target = rows[0]?.conversation
          const images = await exportWechatPageImages(app, window, rows, signal, async (source, png) => {
            const extracted = z.object({ messages: z.array(z.object({ time: z.string(), text: z.string().max(1800) })) })
              .parse(JSON.parse(await inspectExportedImage(JSON.stringify({ query, time: source.time }), png)))
            imagesSearched = true
            return extracted.messages.filter(item => item.time === source.time)
              .map(item => ({ ...source, text: `[Image evidence] ${item.text}` }))
          }, (step) => {
            reportReadStep(step)
            progress(step)
          })
          progress('readingHistory')
          reportReadStep('searchResults')
          target = undefined
          return images
        })
      }, confirmAccess)
      if (reading.status !== 'observed') return reading
      const issue = reading.issue ? { issue: reading.issue } : {}
      progress('summarizing')
      const analysis = await analyzeWechatTimeline(query, reading.messages, config.maxMessages, async (system, content) => {
        stage = 'model'
        const reply = await ask(system, content)
        stage = 'modelReply'
        return reply
      })
      signal.throwIfAborted()
      return { status: 'partial', imagesSearched, textIncomplete: reading.textIncomplete || analysis.incomplete,
        coverage: reading.coverage, findings: analysis.findings, count: plan.count, ...issue }
    })
  } catch (error) {
    if (signal.aborted) return { status: 'cancelled' }
    if (error instanceof Error && 'code' in error) {
      switch (error.code) {
        case 'APP_ACCESS_DENIED':
        case 'APP_ACCESS_REVOKED': return { status: 'denied' }
        case 'APP_APPROVAL_UNAVAILABLE':
        case 'NO_PROVIDER': return { status: 'approvalUnavailable' }
        case 'APP_APPROVAL_CANCELLED': return { status: 'approvalCancelled' }
        case 'CUA_WECHAT_BUSY': return { status: 'busy' }
        case 'PERMISSION_DENIED': return { status: 'accessibility' }
      }
    }
    if (stage === 'read') {
      const code = error instanceof Error && 'code' in error && typeof error.code === 'string'
        && /^[A-Z_]{1,64}$/u.test(error.code) ? error.code : undefined
      return { status: 'read', issue: { step: readStep, reason: readFailure(error), ...(target ? { target } : {}), ...(code ? { code } : {}) } }
    }
    return { status: stage }
  }
}
