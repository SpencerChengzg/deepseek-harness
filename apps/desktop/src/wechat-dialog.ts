/** Shell-owned WeChat dialog and sender-checked private IPC. */
import { BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import type { DesktopHostProcess, LocalWechatResult } from './host-process.ts'
import type { WechatProgress, WechatReadReason, WechatReadStep } from '@deepseek-ai/dsh-wechat-search'
import { WECHAT_DIALOG } from './wechat-dialog-ipc.ts'
import { DESKTOP_IPC } from './ipc.ts'

const codes = {
  en: { title: 'Search WeChat', prompt: 'Name a chat and describe what to find. Add a date range if needed.', search: 'Search', resume: 'Continue search', cancel: 'Cancel',
    settings: 'Open privacy settings', busy: 'Computer Use is handling another request. Try again in a moment.',
    starting: 'Starting search…', cancelling: 'Cancelling search…', openWorkspace: 'Go to workspace',
    notReady: 'The search window is still connecting. Reopen it from the application menu if this message persists.',
    login: 'Log in to WeChat, then continue the search.',
    accessibility: 'Grant the macOS Computer Use helper Accessibility permission, then continue the search.', denied: 'WeChat access was not granted.',
    computerUse: 'Open Computer Use and enable it. If you land on the Plugins list, look under Experimental plugins → More.',
    openPlugins: 'Open Computer Use',
    approvalUnavailable: 'Open a workspace conversation so the WeChat access prompt can appear, then try again.',
    approvalCancelled: 'WeChat access was not confirmed. Choose Continue search to request it again.',
    approve: 'Allow for this session', deferApproval: 'Not now',
    approvalTitle: 'Allow WeChat access?',
    approvalDetail: 'Search WeChat will use the macOS Accessibility helper to open WeChat and read the requested chat history.',
    timeout: 'Search timed out. Try again or use a narrower date range.',
    connection: 'The connection to WeChat Search was interrupted. Reopen the dialog and try again.',
    conversation: 'Name a chat visible in the WeChat conversation list.', workspace: 'Open a workspace conversation to handle permission prompts.',
    read: 'WeChat Search ended before reporting the failed step. Reopen the dialog and try again.',
    model: 'The verified local Ollama instance or configured model is unavailable.',
    modelReply: 'The local model returned a summary with invalid references. Try the search again.',
    query: 'Check the chat name, query and date range.', cancelled: 'Search cancelled.', disabled: 'WeChat search is unavailable.',
    scanned: '{chat} · Text observed {from} to {to}',
    counts: 'In scanned text: {planned} planned · {completed} completed · {cancelled} cancelled · {uncertain} uncertain',
    unknownActor: 'Person unverified',
    findingState: { planned: 'Planned', completed: 'Completed', cancelled: 'Cancelled', uncertain: 'Uncertain', fact: '' },
    imagesRead: 'Exported images were searched; expired or unreadable images may be missing.', partial: 'Images were not searched.', incomplete: 'Some text history could not be verified.', noText: 'No verified text matches were available.' },
  zh: { title: '搜索微信', prompt: '请输入会话名称和要查找的内容，可选时间范围。', search: '搜索', resume: '继续搜索', cancel: '取消',
    settings: '打开隐私权限设置', busy: '电脑操作正在处理另一项请求，请稍后重试',
    starting: '正在启动搜索…', cancelling: '正在取消搜索…', openWorkspace: '返回工作区',
    notReady: '搜索窗口正在连接。如果此提示持续显示，请关闭窗口并从应用菜单重新打开',
    login: '请在微信客户端登录后继续搜索',
    accessibility: '请在 macOS 设置中为电脑操作辅助程序开启辅助功能，然后继续搜索', denied: '微信访问未授权',
    computerUse: '请打开并启用 Computer Use。如果打开的是插件列表，请到「实验性插件 → 更多」查找',
    openPlugins: '打开 Computer Use',
    approvalUnavailable: '请先打开一个工作区会话接收微信访问授权提示，再重试',
    approvalCancelled: '这次没有确认微信访问。点击「继续搜索」可再次请求',
    approve: '仅本会话允许', deferApproval: '暂不允许',
    approvalTitle: '允许访问微信？',
    approvalDetail: '微信搜索将使用 macOS 辅助功能打开微信并读取本次查询所需的聊天记录。',
    timeout: '搜索超时，请重试或缩短时间范围',
    connection: '与微信搜索的连接已中断，请重新打开窗口后重试',
    conversation: '请指定微信会话列表中可见的会话。', workspace: '请先打开一个工作区会话，以便处理授权提示。',
    read: '搜索提前结束，插件未能报告失败步骤。请重新打开搜索窗口后重试',
    model: '受控 Ollama 实例或配置的本机模型不可用。',
    modelReply: '本机模型返回的摘要引用无法核对，请重新搜索',
    query: '请检查会话名称、查询内容和时间范围。', cancelled: '搜索已取消。', disabled: '微信搜索不可用。',
    scanned: '{chat} · 已读取 {from} 至 {to} 的文字',
    counts: '已读记录：计划 {planned} 次 · 完成 {completed} 次 · 取消 {cancelled} 次 · 待确认 {uncertain} 次',
    unknownActor: '人员无法核实',
    findingState: { planned: '已安排', completed: '已完成', cancelled: '已取消', uncertain: '待确认', fact: '' },
    imagesRead: '已检索导出的图片，过期或无法辨认的图片可能遗漏。', partial: '图片未检索。', incomplete: '部分文字记录无法核实。', noText: '没有可核实的文字匹配。' },
} as const

interface WechatReadCopy {
  readonly step: Record<WechatReadStep, string>
  readonly reason: Record<WechatReadReason, string>
  readonly format: string
  readonly action: Record<WechatReadStep, string>
  readonly target: string
  readonly diagnosticCode: string
}

const readCopy: Record<keyof typeof codes, WechatReadCopy> = {
  en: {
    step: {
      checkComputerUse: 'Checking the Computer Use helper', openWechat: 'Opening WeChat', mainWindow: 'Finding the main WeChat window',
      selectChat: 'Selecting the chat', historyButton: 'Finding the Chat History button', historyWindow: 'Opening the Chat History window',
      searchField: 'Entering the keyword in Chat History', searchResults: 'Reading dated messages in Chat History',
      imagePreview: 'Opening the dated image',
      imageSave: 'Opening Save As',
      imageFolder: 'Selecting the temporary folder',
      imageFile: 'Saving and decoding the original',
      imageModel: 'Reading the image with the local model',
      closeHistory: 'Closing the Chat History window',
    },
    reason: {
      missing: 'The expected window or control was absent from the latest observation.',
      ambiguous: 'More than one visible chat matched this name; enter the exact spelling.',
      notApplied: 'WeChat did not confirm the action. Leave the target chat open and try again.',
      alreadyOpen: 'This chat already has a history window open. Close that window and retry.',
      timedOut: 'The operation exceeded its time limit.',
      changed: 'The WeChat window or its controls changed during the request. Leave the window open and retry.',
      unavailable: 'The helper, app, or window was unavailable. Unlock your Mac and open WeChat before retrying.',
      invalidReply: 'The Computer Use helper returned unexpected data. Restart Desktop and try again.',
      failed: 'The operation did not finish.',
    },
    action: {
      checkComputerUse: 'Open Computer Use in Plugins and check its reported permission status.',
      openWechat: 'Open WeChat and complete login.', mainWindow: 'Restore the main WeChat window.',
      selectChat: 'The named chat must appear in the current chat title or sidebar. Check the exact name and retry.',
      historyButton: 'Open the target chat and check that Chat History is available.',
      historyWindow: 'Close any existing history window for this chat, then retry.',
      searchField: 'Clear any filter in Chat History, then retry.',
      searchResults: 'Keep the history window open and unchanged while reading.',
      imagePreview: 'Close any open photo preview and check that the original opens from Chat History.',
      imageSave: 'Dismiss any open Save dialog and check that WeChat can save this photo.',
      imageFolder: 'Close the folder picker and retry without switching windows.',
      imageFile: 'Check free disk space and that the original is under 16 MB and 16 megapixels.',
      imageModel: 'Check that the configured local model supports images and is running.',
      closeHistory: 'Close the remaining history window before starting another query.',
    },
    target: 'Target chat: {target}.', diagnosticCode: 'Diagnostic code: {code}.',
    format: '{step} failed. {reason}',
  },
  zh: {
    step: {
      checkComputerUse: '检查电脑操作辅助程序', openWechat: '打开微信', mainWindow: '查找微信主窗口',
      selectChat: '选择目标会话', historyButton: '查找聊天记录按钮', historyWindow: '打开聊天记录窗口',
      searchField: '在聊天记录中输入关键词', searchResults: '读取带日期的聊天记录', imagePreview: '打开对应时间的图片',
      imageSave: '打开图片另存为窗口',
      imageFolder: '选择临时目录',
      imageFile: '保存并解码原图',
      imageModel: '使用本机模型识别图片',
      closeHistory: '关闭聊天记录窗口',
    },
    reason: {
      missing: '本次最新读取中未找到预期的窗口或控件。',
      ambiguous: '当前可见聊天中有多个名称匹配，请输入精确名称。',
      notApplied: '微信没有确认操作。请保持目标会话打开后重试',
      alreadyOpen: '这个会话已有一个聊天记录窗口打开。请关闭该窗口后重试',
      timedOut: '本次操作等待超时。',
      changed: '微信窗口或控件在操作中发生变化。请保持窗口打开后重试',
      unavailable: '辅助程序、微信或窗口暂时不可用。请解锁 Mac 并打开微信后重试',
      invalidReply: '电脑操作辅助程序返回了无法识别的数据。请重启 Desktop 后重试',
      failed: '本次操作未完成。',
    },
    action: {
      checkComputerUse: '打开插件中的 Computer Use，检查其显示的权限状态。',
      openWechat: '打开微信并完成登录。', mainWindow: '恢复微信主窗口后重试。',
      selectChat: '目标名称必须出现在当前聊天标题或左侧聊天列表中，请核对聊天名称后重试。',
      historyButton: '打开目标聊天，确认聊天记录按钮可用。', historyWindow: '关闭该聊天已有的历史窗口后重试。',
      searchField: '清除聊天记录窗口内的筛选后重试。', searchResults: '读取期间请保持聊天记录窗口开启且不切换。',
      imagePreview: '关闭已有图片预览，确认该消息的原图能在聊天记录中打开。',
      imageSave: '关闭已有保存窗口，确认微信允许另存这张图片。',
      imageFolder: '关闭目录选择窗口，重试期间请勿切换窗口。',
      imageFile: '检查磁盘空间，并确认原图不超过 16 MB 和 1600 万像素。',
      imageModel: '确认本机模型正在运行且支持图片输入。',
      closeHistory: '开始下一次查询前，先关闭残留的聊天记录窗口。',
    },
    target: '目标聊天：{target}。', diagnosticCode: '诊断码：{code}。',
    format: '{step}失败。{reason}',
  },
}

const stages: Record<keyof typeof codes, Record<WechatProgress, string>> = {
  en: {
    checkingAccess: 'Checking Computer Use permissions…', preparingModel: 'WeChat access confirmed. Starting local Ollama…',
    planningSearch: 'Preparing your search with the local model…', authorizing: 'Checking the WeChat access grant…',
    awaitingApproval: 'Waiting for you to confirm WeChat access in this window…',
    imagePreview: 'Opening an image from Chat History…', imageSave: 'Opening Save As…',
    imageFolder: 'Selecting a temporary folder…', imageFile: 'Saving and decoding the original…',
    imageModel: 'Reading the image with the local model…',
    readingHistory: 'Reading WeChat history…', summarizing: 'Summarizing matches with local Ollama…',
  },
  zh: {
    checkingAccess: '正在检查电脑操作权限…', preparingModel: '已确认微信访问许可，正在启动本机 Ollama…',
    planningSearch: '本机模型正在解析搜索条件…', authorizing: '正在核对微信访问许可…',
    awaitingApproval: '正在等待你在此窗口确认微信访问…',
    imagePreview: '正在从聊天记录打开图片…', imageSave: '正在打开另存为窗口…',
    imageFolder: '正在选择临时目录…', imageFile: '正在保存并解码原图…', imageModel: '本机模型正在识别图片…',
    readingHistory: '正在读取微信聊天记录…', summarizing: '本机 Ollama 正在总结匹配的记录…',
  },
}

/** Copy chosen using the Desktop application's language. */
export type WechatDialogCopy = { [K in Exclude<keyof typeof codes.en, 'findingState'>]: string } & {
  readonly findingState: Record<keyof typeof codes.en.findingState, string>
  stages: Record<WechatProgress, string>
  elapsed: string
  readIssue: WechatReadCopy
}

/** Isolated dialog controller, with a single request per document. */
export class WechatDialog {
  private window: BrowserWindow | undefined
  private active: AbortController | undefined
  private url: string | undefined
  private locale: keyof typeof codes = 'en'

  constructor(private readonly preload: string, private readonly host: () => Pick<DesktopHostProcess, 'searchWechat'> | undefined) {
    ipcMain.handle(WECHAT_DIALOG.search, (event, input: unknown) => this.search(event, input))
    ipcMain.handle(WECHAT_DIALOG.cancel, (event) => { if (this.owns(event)) this.active?.abort() })
    ipcMain.handle(WECHAT_DIALOG.workspace, (event) => { if (this.owns(event)) this.window?.getParentWindow()?.focus() })
    ipcMain.handle(WECHAT_DIALOG.plugins, (event) => {
      if (!this.owns(event)) return
      const parent = this.window?.getParentWindow()
      if (!parent || parent.isDestroyed()) return
      this.window?.hide()
      parent.show()
      parent.focus()
      parent.webContents.send(DESKTOP_IPC.openPlugins, '@deepseek-ai/dsh-cua-bundle')
    })
    ipcMain.handle(WECHAT_DIALOG.settings, async (event) => {
      if (this.owns(event)) await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility')
    })
  }

  private owns(event: IpcMainInvokeEvent): boolean {
    return this.window !== undefined && !this.window.isDestroyed() && event.sender === this.window.webContents
      && event.senderFrame !== null && event.senderFrame === this.window.webContents.mainFrame && event.senderFrame.url === this.url
  }

  private async search(event: IpcMainInvokeEvent, input: unknown): Promise<LocalWechatResult> {
    if (!this.owns(event)) return { status: 'disabled' }
    if (typeof input !== 'string' || input.length > 2000 || !input.trim()) return { status: 'query' }
    if (this.active !== undefined) return { status: 'busy' }
    const host = this.host()
    if (!host) return { status: 'disabled' }
    const controller = new AbortController()
    let lastStage: WechatProgress | undefined
    this.active = controller
    try {
      const result = await host.searchWechat(input, controller.signal, (stage) => {
        lastStage = stage
        if (!controller.signal.aborted && this.owns(event)) event.senderFrame?.send(WECHAT_DIALOG.progress, stage)
      }, async () => {
        const window = this.window
        if (!window || !this.owns(event) || controller.signal.aborted) return false
        const copy = codes[this.locale]
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)])
        window.show()
        const answer = await dialog.showMessageBox(window, {
          type: 'warning', message: copy.approvalTitle, detail: copy.approvalDetail,
          buttons: [copy.deferApproval, copy.approve], cancelId: 0, defaultId: 0, signal,
        })
        return answer.response === 1 && !signal.aborted && this.owns(event)
      })
      return !controller.signal.aborted && this.owns(event) ? result : { status: 'cancelled' }
    } catch (error) {
      if (controller.signal.aborted) return { status: 'cancelled' }
      if (lastStage === 'imagePreview' || lastStage === 'imageSave' || lastStage === 'imageFolder'
        || lastStage === 'imageFile' || lastStage === 'imageModel') {
        const timedOut = error instanceof DOMException && error.name === 'TimeoutError'
        return { status: 'read', issue: { step: lastStage, reason: timedOut ? 'timedOut' : 'failed',
          code: timedOut ? 'WECHAT_SEARCH_TIMEOUT' : 'WECHAT_CONNECTION_LOST' } }
      }
      return { status: error instanceof DOMException && error.name === 'TimeoutError' ? 'timeout' : 'connection' }
    } finally {
      controller.abort()
      if (this.active === controller) this.active = undefined
    }
  }

  /** Close the owning window and abort any private query. */
  close(): void {
    this.active?.abort()
    this.window?.destroy()
  }

  /**
   * Open the dialog from the macOS application menu.
   * @param parent The Desktop workspace window.
   * @param locale The Desktop shell locale.
   * @returns Once the dialog is loaded and visible or its window has closed.
   */
  async open(parent: BrowserWindow, locale: string): Promise<void> {
    if (this.window && !this.window.isDestroyed()) {
      if (!this.window.webContents.isLoading()) this.window.show()
      return
    }
    const language = locale.startsWith('zh') ? 'zh' : 'en'
    this.locale = language
    const copy = { ...codes[language], stages: stages[language], readIssue: readCopy[language],
      elapsed: language === 'zh' ? '已等待 {seconds} 秒' : 'Waiting for {seconds}s' }
    const window = new BrowserWindow({ parent, modal: false, width: 550, height: 530, show: false, title: copy.title,
      webPreferences: { preload: this.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false } })
    this.window = window
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (event) => { event.preventDefault() })
    window.webContents.on('did-start-navigation', () => { this.active?.abort() })
    window.once('closed', () => { this.active?.abort(); this.window = undefined; this.url = undefined })
    this.url = `data:text/html;charset=utf-8,${encodeURIComponent(dialogHtml(copy, locale))}`
    try {
      await window.loadURL(this.url)
      if (!window.isDestroyed()) window.show()
    } catch (_closedDuringLoad) {
      if (!window.isDestroyed()) window.destroy()
    }
  }
}

function dialogHtml(copy: WechatDialogCopy, locale: string): string {
  const encodedCopy = JSON.stringify(copy).replaceAll('<', '\\u003c')
  return `<!doctype html><html lang="${locale.startsWith('zh') ? 'zh' : 'en'}"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
    <style>:root{color-scheme:light dark;font:14px system-ui}body{margin:24px}textarea{box-sizing:border-box;width:100%;padding:10px;font:inherit}button{font:inherit;margin:12px 8px 0 0}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}li{overflow-wrap:anywhere}</style>
    </head><body><form><label for="wechat-query">${copy.prompt}</label><textarea id="wechat-query" rows="4" maxlength="2000" required></textarea>
    <button type="submit" disabled>${copy.search}</button><button id="cancel" type="button" disabled>${copy.cancel}</button>
    <button id="settings" type="button" hidden>${copy.settings}</button>
    <button id="plugins" type="button" hidden>${copy.openPlugins}</button>
    <button id="workspace" type="button" hidden>${copy.openWorkspace}</button></form>
    <p id="notice" role="status" aria-live="polite">${copy.notReady}</p><p id="elapsed" hidden></p>
    <pre id="summary"></pre><ul id="sources"></ul><script id="copy" type="application/json">${encodedCopy}</script></body></html>`
}
