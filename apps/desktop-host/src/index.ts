/** Launch the Desktop profile through the Web application and report its URL to Electron. */

import { delimiter, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { PluginOperationRunId } from '@deepseek-ai/dsh-plugin-manager/diagnostic'
import { formatFatalDiagnostic } from './fatal-diagnostic.ts'
import { loadLayeredEnv, loadProfileDirectory, reportSkippedBundles } from '@deepseek-ai/dsh-app-boot'
import { runProfile } from '@deepseek-ai/dsh/profile-boot'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-deepseek-account'
import { localDragResource } from './file-drag.ts'

import { installDesktopUpdateTaskControl } from './update-tasks.ts'
import { installDesktopQuitInspection } from './quit-inspection.ts'
import { installPlatformSessionPublisher } from './platform-session.ts'
import { installOperationDiagnostics } from './operation-diagnostics.ts'
import { DesktopAuthenticationEnd, receiveDesktopSecret } from './authentication.ts'
import * as DesktopAuthentication from '@deepseek-ai/dsh-host-authentication-desktop'
import type {} from '@deepseek-ai/dsh-wechat-search'

async function main(): Promise<void> {
  const runId = randomUUID() as PluginOperationRunId
  const authentication = receiveDesktopSecret(process)
  if (process.connected) process.send?.({ type: 'starting', runId }, (error) => {
    if (error !== null) authentication.dispose()
  })
  const send = (message: object): Promise<void> => new Promise((resolve, reject) => {
    if (!process.connected || process.send === undefined) { resolve(); return }
    process.send(message, (error) => { if (error === null) resolve(); else reject(error) })
  })
  let secret: string
  try {
    secret = await authentication.secret
    authentication.signal.throwIfAborted()
  } catch (error) {
    if (!(error instanceof DesktopAuthenticationEnd)) throw error
    if (error.kind === 'shutdown') await send({ type: 'shutdown-complete' })
    if (process.connected) process.disconnect()
    return
  }
  const runtimeDir = process.argv[2] as string
  const projectDir = process.argv[3] as string
  // Set before the launch-environment snapshot and profile evaluation; empty means the payload sits beside the runtime directory.
  process.env.DSH_PRIMARY_RUNTIME = process.argv[4] || join(runtimeDir, '..', 'runtime', 'primary-runtime')
  const installAnchor = join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
  const profile = loadProfileDirectory('dsh', projectDir, installAnchor)
  reportSkippedBundles('dsh', profile)
  const application = runProfile({
    environment: loadLayeredEnv('dsh'),
    profile: 'desktop',
    resolvedProfile: { profile, installAnchor },
    patchFiles: [],
    args: ['--no-open', '--host', '127.0.0.1', '--port', '0'],
    ...(process.argv[5] === undefined ? {} : {
      packageManager: {
        command: process.execPath,
        args: ['--expose-internals', process.argv[5]],
        env: {
          ELECTRON_RUN_AS_NODE: '1',
          DSH_DESKTOP_NODE_EXECUTABLE: process.execPath,
          PATH: `${process.argv[6] ?? ''}${delimiter}${process.env.PATH ?? ''}`,
        },
      },
    }),
  })
  let stopping: Promise<void> | undefined
  const dragReads = new Map<number, AbortController>()
  const dragTasks = new Set<Promise<void>>()
  let wechat: {
    requestId: number
    controller: AbortController
    task: Promise<void>
    approval: { id: number; resolve: (allowed: boolean) => void } | undefined
  } | undefined
  const control: {
    updateTasks?: ReturnType<typeof installDesktopUpdateTaskControl>
    quitInspection?: ReturnType<typeof installDesktopQuitInspection>
  } = {}
  const stop = (): Promise<void> => stopping ??= (async () => {
    for (const abort of dragReads.values()) abort.abort()
    wechat?.controller.abort()
    await Promise.allSettled(dragTasks)
    await wechat?.task
    // Startup failure is reported by main; shutdown only owns a tree that booted.
    const running = await application.catch(() => undefined)
    await running?.shutdown.shutdown(0)
    await send({ type: 'shutdown-complete' })
    if (process.connected) process.disconnect()
    // A handle a disposed plugin left open would otherwise keep the Host alive past the shell's graceful
    // deadline; a startup failure keeps its own diagnostic exit.
    if (running !== undefined) process.exit()
  })()
  process.on('message', (message: unknown) => {
    if (typeof message !== 'object' || message === null || !('type' in message)) return
    if (message.type === 'shutdown') { void stop(); return }
    if (message.type === 'wechat-cancel') {
      if (wechat !== undefined && 'requestId' in message && wechat.requestId === message.requestId) wechat.controller.abort()
      return
    }
    if (message.type === 'wechat-approval-answer') {
      const approval = wechat?.approval
      if (approval && 'requestId' in message && wechat?.requestId === message.requestId
        && 'approvalId' in message && approval.id === message.approvalId && 'allowed' in message && typeof message.allowed === 'boolean') {
        approval.resolve(message.allowed)
      }
      return
    }
    if (message.type === 'wechat-search') {
      if (!('requestId' in message) || typeof message.requestId !== 'number' || !Number.isSafeInteger(message.requestId)
        || !('query' in message) || typeof message.query !== 'string') return
      const { requestId, query } = message
      if (wechat !== undefined || stopping !== undefined) {
        void send({ type: 'wechat-search', requestId, result: { status: 'busy' } }).catch(() => { /* The private peer disconnected. */ })
        return
      }
      const controller = new AbortController()
      let nextApprovalId = 0
      const requestApproval = async (signal: AbortSignal): Promise<boolean> => {
        if (wechat?.requestId !== requestId || signal.aborted) return false
        const requestState = wechat
        const id = ++nextApprovalId
        const decision = Promise.withResolvers<boolean>()
        const lifetime = AbortSignal.any([signal, AbortSignal.timeout(60_000)])
        const cancel = () => { decision.resolve(false) }
        requestState.approval = { id, resolve: decision.resolve }
        lifetime.addEventListener('abort', cancel, { once: true })
        try {
          await send({ type: 'wechat-approval', requestId, approvalId: id })
          return await decision.promise
        } catch (_hostDisconnected) {
          return false
        } finally {
          lifetime.removeEventListener('abort', cancel)
          requestState.approval = undefined
        }
      }
      const reportProgress = (stage: import('@deepseek-ai/dsh-wechat-search').WechatProgress): void => {
        if (!controller.signal.aborted) {
          void send({ type: 'wechat-progress', requestId, stage }).catch(() => { /* The private peer disconnected. */ })
        }
      }
      const task = application.then(({ ctx }) => {
        const plugin = ctx.get('wechatSearch')
        return plugin?.search(query, controller.signal, reportProgress, requestApproval) ?? { status: 'disabled' }
      }, () => ({ status: 'disabled' }))
        .catch(() => ({ status: controller.signal.aborted ? 'cancelled' : 'read' }))
        .then(result => send({ type: 'wechat-search', requestId, result }))
        .catch(() => { /* The private peer disconnected. */ })
        .finally(() => { wechat = undefined })
      wechat = { requestId, controller, task, approval: undefined }
      return
    }
    if (message.type === 'file-drag-cancel') {
      if ('requestId' in message && typeof message.requestId === 'number') dragReads.get(message.requestId)?.abort()
      return
    }
    if (message.type === 'file-drag-resource') {
      if (!('requestId' in message) || typeof message.requestId !== 'number' || !Number.isSafeInteger(message.requestId)
        || !('address' in message) || typeof message.address !== 'string') return
      const { requestId, address } = message
      const abort = new AbortController()
      dragReads.set(requestId, abort)
      const task = (async () => {
        try {
          if (stopping !== undefined) throw new Error('Host stopping')
          const { ctx } = await application
          const resource = await localDragResource(ctx, address, abort.signal)
          await send({ type: 'file-drag-resource', requestId, resource })
        } catch (error) {
          if (!abort.signal.aborted) console.error(error)
          await send({ type: 'file-drag-resource', requestId, resource: null, error: 'File drag resource unavailable' })
        } finally { dragReads.delete(requestId) }
      })().catch((error: unknown) => { console.error(error) })
      dragTasks.add(task)
      void task.finally(() => { dragTasks.delete(task) })
      return
    }
    if (message.type === 'quit-inspection') {
      if (!('requestId' in message) || !Number.isSafeInteger(message.requestId)) return
      const requestId = message.requestId
      void (async () => {
        try {
          if (stopping !== undefined || control.quitInspection === undefined) throw new Error('desktop quit: Host is unavailable')
          const inspection = await control.quitInspection()
          await send({ type: 'quit-inspection', requestId, ...inspection })
        } catch (error) {
          // The shell treats an unknown state as interruptible work and asks before quitting.
          await send({ type: 'quit-inspection', requestId, activeTasks: true, scheduledTasks: false,
            error: error instanceof Error ? error.message : String(error) })
        }
      })().catch((error: unknown) => { console.error(error) })
      return
    }
    if (message.type !== 'update-tasks' || !('requestId' in message) || !Number.isSafeInteger(message.requestId)
      || !('action' in message) || !['inspect', 'lock', 'unlock'].includes(String(message.action))) return
    void (async () => {
      try {
        if (stopping !== undefined || control.updateTasks === undefined) throw new Error('desktop update: Host is unavailable')
        const active = await control.updateTasks(message.action as 'inspect' | 'lock' | 'unlock')
        await send({ type: 'update-tasks', requestId: message.requestId, active })
      } catch (error) {
        await send({ type: 'update-tasks', requestId: message.requestId, active: true,
          error: error instanceof Error ? error.message : String(error) })
      }
    })().catch((error: unknown) => { console.error(error) })
  })
  const onAuthenticationEnd = (): void => { void stop() }
  authentication.signal.addEventListener('abort', onAuthenticationEnd, { once: true })
  if (authentication.signal.aborted) onAuthenticationEnd()
  process.once('disconnect', () => { void stop() })
  const { ctx } = await application
  const canPublish = (): boolean => stopping === undefined && process.connected && !authentication.signal.aborted
  if (!canPublish()) return
  ctx.effect(() => () => {
    authentication.signal.removeEventListener('abort', onAuthenticationEnd)
    authentication.dispose()
  }, 'desktop-host: authentication channel')
  installOperationDiagnostics(ctx, record => send({ type: 'plugin-operation', record }), 32, runId)
  control.updateTasks = installDesktopUpdateTaskControl(ctx)
  control.quitInspection = installDesktopQuitInspection(ctx)
  installPlatformSessionPublisher(ctx, (session) => {
    if (process.connected) process.send?.({ type: 'platform-session', session })
  })
  await ctx.plugin(DesktopAuthentication, { readSecret: () => secret }).await()
  if (!canPublish()) return
  const admission = ctx.connection.authentication.authenticate({
    headers: { cookie: `dsh-desktop-session=${secret}` },
  })
  if ('rejection' in admission) throw new Error('Desktop authentication provider did not accept its startup credential')
  const url = `${ctx.webServer.protocol}//127.0.0.1:${String(ctx.webServer.port)}/`
  const injections = ctx.webServer.collectIndexInjections(admission.peer)
  if (!canPublish()) return
  ctx.inject(['wechatSearch'], (scope) => {
    scope.effect(() => {
      void send({ type: 'wechat-capability', available: true }).catch(() => { /* The private peer disconnected. */ })
      return () => {
        wechat?.controller.abort()
        void send({ type: 'wechat-capability', available: false }).catch(() => { /* The private peer disconnected. */ })
      }
    })
  })
  process.send?.({ type: 'ready', url, injections }, (error) => { if (error !== null) console.error(error) })
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    // The shell receives the complete inspected error here, not through stderr:
    // stderr bytes and this IPC message race, and the shell reports the first
    // failure it sees.
    const diagnostic = formatFatalDiagnostic(error)
    if (process.connected) process.send?.({ type: 'fatal', message, diagnostic }, (error) => { if (error !== null) console.error(error) })
    console.error(error)
    process.exitCode = 1
    if (process.connected) process.disconnect()
  })
}
