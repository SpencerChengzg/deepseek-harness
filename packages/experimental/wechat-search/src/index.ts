/** Private macOS Desktop Host plugin for WeChat history search. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import schema from '@deepseek-ai/schemastery'
import { searchWechat, type WechatProgress, type WechatResult } from './query-run.ts'
export type { WechatProgress } from './query-run.ts'
export type { WechatReadIssue, WechatReadStep, WechatReadReason } from './read-issue.ts'

/** WeChat search configuration for one local Desktop Host. */
export interface Config {
  /** Exact tag of an installed local Ollama model. */
  model: string
  /** Maximum number of new messages submitted per local analysis request. */
  maxMessages: number
  /** Maximum number of older pages to read in each chat. */
  maxHistoryPages: number
  /** Deadline for an individual local model request, in milliseconds. */
  requestTimeoutMs: number
}

export const Config: schema<Config> = schema.object({
  model: schema.string().pattern(/^(?!.*cloud)[a-z0-9][a-z0-9._-]*:[a-z0-9][a-z0-9._-]*$/iu).default('qwen3.8:27b-mlx'),
  maxMessages: schema.natural().min(1).max(100).default(30),
  maxHistoryPages: schema.natural().min(1).max(80).default(32),
  requestTimeoutMs: schema.natural().min(1000).max(120_000).default(120_000),
})

export const name = 'wechat-search'
export const inject = ['agents']

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Local Desktop IPC consumer for the configured WeChat search provider. */
    wechatSearch: {
      /**
       * Execute a query for the private Desktop dialog through the local model.
       * @param query The dialog's query.
       * @param signal The lifetime of the calling dialog.
       * @param progress Sends only the current task stage to the dialog.
       * @param approveSession Obtains explicit WeChat access confirmation in the originating window.
       * @returns The private query outcome.
       */
      search(query: string, signal: AbortSignal, progress: (stage: WechatProgress) => void,
        approveSession: (signal: AbortSignal) => Promise<boolean>): Promise<WechatResult>
    }
  }
}

/** Register the service on macOS and cancel its queries when the plugin unloads. */
export function apply(ctx: Context, config: Config): void {
  if (process.platform !== 'darwin') return
  ctx.effect(function* () {
    const lifetime = new AbortController()
    const tasks = new Set<Promise<WechatResult>>()
    ctx.provide('wechatSearch', {
      search(query, signal, progress, approveSession) {
        const task = searchWechat(ctx, config, query, AbortSignal.any([signal, lifetime.signal]), progress, approveSession)
        tasks.add(task)
        const remove = () => { tasks.delete(task) }
        void task.then(remove, remove)
        return task
      },
    })
    yield async () => { lifetime.abort(); await Promise.allSettled(tasks) }
  }, 'wechat-search.desktop')
}
