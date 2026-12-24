/** Local WeChat dialog renderer; query and response never enter the Web workspace renderer. */
import { ipcRenderer } from 'electron'
import type { LocalWechatResult } from './host-process.ts'
import type { WechatDialogCopy } from './wechat-dialog.ts'
import { WECHAT_DIALOG } from './wechat-dialog-ipc.ts'

document.addEventListener('DOMContentLoaded', () => {
  const form = document.querySelector('form')
  const input = document.querySelector<HTMLTextAreaElement>('#wechat-query')
  const submit = document.querySelector<HTMLButtonElement>('button[type=submit]')
  const cancel = document.querySelector<HTMLButtonElement>('#cancel')
  const settings = document.querySelector<HTMLButtonElement>('#settings')
  const plugins = document.querySelector<HTMLButtonElement>('#plugins')
  const workspace = document.querySelector<HTMLButtonElement>('#workspace')
  const notice = document.querySelector('#notice')
  const elapsed = document.querySelector<HTMLParagraphElement>('#elapsed')
  const summary = document.querySelector('#summary')
  const sources = document.querySelector('#sources')
  const json = document.querySelector('#copy')?.textContent
  if (!form || !input || !submit || !cancel || !settings || !plugins || !workspace
    || !notice || !elapsed || !summary || !sources || !json) return
  const copy = JSON.parse(json) as WechatDialogCopy
  let running = false
  let cancelling = false
  notice.textContent = ''
  submit.disabled = false
  input.addEventListener('invalid', () => { notice.textContent = copy.query })
  ipcRenderer.on(WECHAT_DIALOG.progress, (_event, stage: unknown) => {
    if (running && !cancelling && typeof stage === 'string' && Object.hasOwn(copy.stages, stage)) {
      notice.textContent = copy.stages[stage as keyof typeof copy.stages]
    }
  })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    if (running) return
    if (!input.value.trim()) { notice.textContent = copy.query; input.focus(); return }
    running = true
    cancelling = false
    input.readOnly = true
    submit.disabled = true
    submit.textContent = copy.search
    cancel.disabled = false
    settings.hidden = true
    plugins.hidden = true
    workspace.hidden = true
    notice.textContent = copy.starting
    summary.textContent = ''
    sources.replaceChildren()
    const started = performance.now()
    const ticker = setInterval(() => {
      const seconds = Math.floor((performance.now() - started) / 1000)
      elapsed.textContent = copy.elapsed.replace('{seconds}', String(seconds))
      elapsed.hidden = false
    }, 1000)
    void (ipcRenderer.invoke(WECHAT_DIALOG.search, input.value) as Promise<LocalWechatResult>).then((result) => {
      workspace.hidden = true
      const issue = (result.status === 'read' || result.status === 'partial') && result.issue
      const detail = issue ? [copy.readIssue.format.replace('{step}', copy.readIssue.step[issue.step])
        .replace('{reason}', copy.readIssue.reason[issue.reason]),
      issue.target && copy.readIssue.target.replace('{target}', issue.target),
      issue.code && copy.readIssue.diagnosticCode.replace('{code}', issue.code), copy.readIssue.action[issue.step]]
        .filter(Boolean).join(' ') : undefined
      if (result.status === 'partial') {
        const { findings } = result
        notice.textContent = [result.imagesSearched ? copy.imagesRead : copy.partial,
          result.textIncomplete && copy.incomplete, findings.length === 0 && copy.noText, detail]
          .filter(Boolean).join(' ')
        const coverage = result.coverage.map(({ conversation, from, to }) =>
          copy.scanned.replace('{chat}', () => conversation).replace('{from}', from).replace('{to}', to))
        const count = result.count && findings.length
          ? copy.counts.replace(/\{(planned|completed|cancelled|uncertain)\}/gu, (_, state: string) =>
            String(findings.filter(finding => finding.state === state).length))
          : ''
        summary.textContent = [...coverage, count].filter(Boolean).join('\n')
        for (const finding of findings) {
          const item = document.createElement('li')
          const label = [finding.date, copy.findingState[finding.state], finding.description,
            finding.state === 'fact' ? finding.actor : finding.actor ?? copy.unknownActor].filter(Boolean)
          item.textContent = `${label.join(' · ')} (${finding.conversation} · ${finding.times.join(', ')})`
          sources.append(item)
        }
      } else {
        notice.textContent = detail ?? copy[result.status]
        settings.hidden = result.status !== 'accessibility'
        plugins.hidden = result.status !== 'computerUse'
        workspace.hidden = result.status !== 'approvalUnavailable' && result.status !== 'workspace'
        if (result.status === 'login' || result.status === 'accessibility' || result.status === 'computerUse'
          || result.status === 'approvalCancelled') submit.textContent = copy.resume
      }
    }, () => { notice.textContent = copy.connection; workspace.hidden = true }).finally(() => {
      running = false
      clearInterval(ticker)
      elapsed.hidden = true
      input.readOnly = false
      submit.disabled = false
      if (cancelling || cancel.matches(':focus')) submit.focus()
      cancel.disabled = true
    })
  })
  cancel.addEventListener('click', () => {
    if (!running || cancelling) return
    cancelling = true
    cancel.disabled = true
    workspace.hidden = true
    notice.textContent = copy.cancelling
    void ipcRenderer.invoke(WECHAT_DIALOG.cancel).catch(() => {
      if (!running) return
      cancelling = false
      cancel.disabled = false
      notice.textContent = copy.connection
    })
  })
  settings.addEventListener('click', () => { void ipcRenderer.invoke(WECHAT_DIALOG.settings).catch(() => { notice.textContent = copy.accessibility }) })
  plugins.addEventListener('click', () => { void ipcRenderer.invoke(WECHAT_DIALOG.plugins).catch(() => { notice.textContent = copy.computerUse }) })
  workspace.addEventListener('click', () => { void ipcRenderer.invoke(WECHAT_DIALOG.workspace).catch(() => { notice.textContent = copy.connection }) })
})
