/** Read user-selected chat history through the authorized macOS accessibility provider. */
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import sharp from 'sharp'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CuaApp, CuaElementId, CuaWindow } from '@deepseek-ai/dsh-cua/api'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import type { WechatReadIssue, WechatReadReason, WechatReadStep } from './read-issue.ts'

/** Validate the model's search plan before interpreting it as desktop input. */
export const wechatSearchPlan = z.object({
  conversations: z.array(z.string().trim().min(1).max(128)).max(5),
  from: z.iso.date().nullable(),
  to: z.iso.date().nullable(),
  count: z.boolean(),
}).strict()

/** Inclusive local dates for the named WeChat conversations. */
export type WechatSearchPlan = z.infer<typeof wechatSearchPlan>
/** Dated text exposed by one WeChat history row. */
export interface WechatMessage { readonly conversation: string; readonly time: string; readonly text: string }
/** Bounds of the dated rows observed inside the requested range. */
export interface WechatCoverage { readonly conversation: string; readonly from: string; readonly to: string }
type WechatReading = { status: 'login' }
  | { status: 'read'; issue: WechatReadIssue }
  | { status: 'observed'; messages: WechatMessage[]; coverage: WechatCoverage[]; textIncomplete: boolean; issue?: WechatReadIssue }

type Surface = CuaWindow
interface TimelinePage { rows: WechatMessage[]; incomplete: boolean }
type TimelineRead = TimelinePage & { issue?: WechatReadReason }
interface Node { readonly role: string; readonly indent: number; readonly id?: CuaElementId; readonly attrs: string }

function elements(tree: string): Node[] {
  const pattern = /^( *)- (?:\[(?<index>\d+)\] )?(?<role>AX\w+) ?(?<attrs>.*)$/u
  return tree.split('\n').flatMap((line) => {
    const match = pattern.exec(line)
    const [_, indent] = match ?? []
    const { index, role, attrs } = match?.groups ?? {}
    if (indent === undefined || role === undefined || attrs === undefined) return []
    return [{ role, indent: indent.length, attrs, ...(index === undefined ? {} : { id: brandString<CuaElementId>(index) }) }]
  })
}
const quoted = (value: string): string => JSON.stringify(value)
const hasId = (node: Node, id: string): boolean => ` ${node.attrs}`.includes(` id=${quoted(id)}`)
const label = (node: Node, value: string): boolean => node.attrs.includes(quoted(value))
const needsLogin = (nodes: Node[]): boolean => nodes.some(node => node.role === 'AXButton'
  && ['Open WeChat', 'Switch Account', 'Log In', '登录', '进入微信', '切换账号'].some(s => label(node, s)))
const mainTitles = new Set(['WeChat', '微信', 'Weixin'])
const observe = (window: Surface): Promise<string> => window.getAccessibilityTree({ details: true })
// The panel fields are above the directory contents in the accessibility hierarchy.
const observePanel = (window: Surface): Promise<string> => window.getAccessibilityTree({ details: true, maxDepth: 5 })

function hasWindowTitle(nodes: Node[], matchesTitle: (title: string) => boolean): boolean {
  const root = nodes[0]
  if (root?.role !== 'AXWindow') return false
  const title = /^(?:[\w=]+ )*("(?:[^"\\]|\\.)*")(?= |$)/u.exec(root.attrs)?.[1]
  return title !== undefined && matchesTitle(title)
}

async function locateWindow(app: CuaApp, signal: AbortSignal, matchesTitle: (title: string) => boolean,
  matchesAccessibility: (nodes: Node[]) => boolean, exclude?: string, existing?: ReadonlySet<string>): Promise<Surface | undefined> {
  const windows = (await app.getWindows()).filter(window => window.windowId !== exclude && !existing?.has(window.windowId))
  const named = windows.filter(window => matchesTitle(quoted(window.title)))
  if (named.length === 1 && named[0]) return app.getWindow(named[0].windowId)
  // Quartz may omit window titles. Read the app's accessibility tree before acting on a candidate.
  let matched: Surface | undefined
  for (const candidate of windows) {
    if (!candidate.isOnScreen || candidate.onCurrentSpace === false) continue
    signal.throwIfAborted()
    const window = await app.getWindow(candidate.windowId)
    let nodes: Node[]
    try {
      nodes = elements(await (existing ? observePanel(window) : observe(window)))
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof Error && 'code' in error
        && (error.code === 'AX_OBSERVATION_UNAVAILABLE' || error.code === 'WINDOW_UNAVAILABLE')) continue
      throw error
    }
    if (!matchesAccessibility(nodes)) continue
    if (matched) return undefined
    matched = window
  }
  return matched
}
function unique(nodes: Node[], predicate: (node: Node) => boolean): CuaElementId | undefined {
  const matches = nodes.filter(node => node.id !== undefined && predicate(node))
  return matches.length === 1 ? matches[0]?.id : undefined
}

async function act(window: Surface, id: CuaElementId): Promise<boolean> {
  if ((await window.invoke(id)).dispatched) return true
  return (await window.click(id)).dispatched
}

async function clickObserved(app: CuaApp, window: Surface, node: Node): Promise<boolean> {
  if (node.id) return act(window, node.id)
  const values = / bounds=\[([^\]]+)\]/u.exec(node.attrs)?.[1]?.split(',').map(Number)
  const info = (await app.getWindows()).find(item => item.windowId === window.windowId)
  if (values?.length !== 4 || values.some(value => !Number.isFinite(value)) || !info) return false
  const [x, y, width, height] = values
  if (x === undefined || y === undefined || width === undefined || height === undefined) return false
  const px = Math.round((x + width / 2 - info.bounds.x) / info.bounds.width * 999)
  const py = Math.round((y + height / 2 - info.bounds.y) / info.bounds.height * 999)
  if (px < 0 || px > 999 || py < 0 || py > 999) return false
  return (await window.click([px, py], { relative: true })).dispatched
}

const datedRow = /^(?<body>[\s\S]*?)\s+(?<year>\d{4})-(?<month>\d{1,2})-(?<day>\d{1,2})\s+(?<time>(?:[01]?\d|2[0-3]):[0-5]\d)\s*$/u

function historyText(attrs: string): string | undefined {
  const encoded = /(?:^| )("(?:[^"\\]|\\.)*")(?= |$)/u.exec(attrs)?.[1]
    ?? / description=("(?:[^"\\]|\\.)*")/u.exec(` ${attrs}`)?.[1]
  if (encoded === undefined) return undefined
  try {
    return z.string().parse(JSON.parse(encoded))
  } catch (_invalidRow) {
    return undefined
  }
}

/**
 * Read one visible page of the unfiltered, newest-first Chat History list.
 * @param tree Detailed accessibility output from the history window.
 * @param conversation The verified chat title.
 * @returns Dated rows and any parse or truncation gap, or undefined when the list is missing.
 */
export function parseWechatTimeline(tree: string, conversation: string): TimelinePage | undefined {
  const nodes = elements(tree)
  const list = nodes.findIndex(node => node.role === 'AXList' && hasId(node, 'chat_log_message_list'))
  const parent = nodes[list]
  if (parent === undefined) return undefined
  const rows: WechatMessage[] = []
  let incomplete = /\[(?:Truncated|Child list incomplete|One child could not be read)|Window discovery incomplete/iu.test(tree)
  for (const row of nodes.slice(list + 1)) {
    if (row.indent <= parent.indent) break
    if (row.role !== 'AXStaticText' || !hasId(row, 'chat_bubble_item_view')) continue
    const value = historyText(row.attrs)
    const dated = value?.match(datedRow)
    const { body, year, month, day, time } = dated?.groups ?? {}
    const date = [year, month?.padStart(2, '0'), day?.padStart(2, '0')].join('-')
    if (body === undefined || time === undefined || !z.iso.date().safeParse(date).success) {
      incomplete = true
      continue
    }
    if (/^\s*\[(?:Video|File|视频|文件)\]/iu.test(body)) continue
    const text = body.trim()
    if (text.length > 1800) incomplete = true
    if (text) rows.push({ conversation, time: `${date} ${time.padStart(5, '0')}`, text: text.slice(0, 1800) })
  }
  return { rows, incomplete }
}

function sameRow(left: WechatMessage, right: WechatMessage | undefined): boolean {
  return right !== undefined && left.time === right.time && left.text === right.text
}

function overlap(previous: readonly WechatMessage[], next: readonly WechatMessage[]): number {
  for (let size = Math.min(previous.length, next.length); size > 0; size--) {
    if (previous.slice(-size).every((row, index) => sameRow(row, next[index]))) return size
  }
  return 0
}

async function readTimeline(window: Surface, conversation: string, plan: WechatSearchPlan, today: string,
  maxPages: number, signal: AbortSignal, matchesTitle: (title: string) => boolean,
  inspectPage?: (window: CuaWindow, tree: string, rows: WechatMessage[]) => Promise<WechatMessage[]>): Promise<TimelineRead | undefined> {
  const visual: WechatMessage[] = []
  const inspected = new Set<string>()
  const readPage = async (): Promise<TimelinePage | undefined> => {
    const tree = await observe(window)
    if (!hasWindowTitle(elements(tree), matchesTitle)) return undefined
    const page = parseWechatTimeline(tree, conversation)
    if (page && inspectPage) {
      const images = page.rows.filter((row) => {
        const date = row.time.slice(0, 10)
        return /^\[?(?:Image|Photo|图片|照片)\]?$/iu.test(row.text) && !inspected.has(row.time)
          && date <= (plan.to ?? today) && (plan.from === null || date >= plan.from)
      })
      if (images.length) {
        visual.push(...await inspectPage(window, tree, images))
        for (const image of images) inspected.add(image.time)
      }
    }
    return page
  }
  let current = await readPage()
  for (let attempt = 0; !current && attempt < 4; attempt++) {
    await wait(160, undefined, { signal })
    current = await readPage()
  }
  if (!current) return undefined
  const rows = [...current.rows]
  let incomplete = current.incomplete
  let reachedFrom = false
  let unchanged = 0
  let issue: WechatReadReason | undefined
  for (let count = 0; count < maxPages; count++) {
    const oldest = rows.at(-1)
    if (plan.from !== null && oldest && oldest.time.slice(0, 10) < plan.from) {
      reachedFrom = true
      break
    }
    signal.throwIfAborted()
    let next: TimelinePage | undefined
    try {
      const action = await window.scroll({ x: 500, y: 610, relative: true, deltaLinesX: 0, deltaLinesY: -5 })
      if (!action.dispatched) { issue = 'notApplied'; break }
      await wait(220, undefined, { signal })
      next = await readPage()
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof Error) || !('code' in error)
        || !['STALE_SNAPSHOT', 'WINDOW_CHANGED', 'WINDOW_UNAVAILABLE'].some(code => error.code === code)) throw error
      issue = error.code === 'WINDOW_UNAVAILABLE' ? 'unavailable' : 'changed'
      break
    }
    if (!next) { issue = 'changed'; break }
    if (next.rows[0] && current.rows[0] && next.rows[0].time > current.rows[0].time) { issue = 'changed'; break }
    incomplete ||= next.incomplete
    if (current.rows.length === next.rows.length && current.rows.every((row, index) => sameRow(row, next.rows[index]))) {
      if (++unchanged === 2) break
      continue
    }
    unchanged = 0
    const shared = overlap(current.rows, next.rows)
    if (shared === 0) incomplete = true
    rows.push(...next.rows.slice(shared))
    current = next
  }
  const latest = plan.to ?? today
  return {
    rows: [...rows, ...visual].filter((row) => {
      const date = row.time.slice(0, 10)
      return date <= latest && (plan.from === null || date >= plan.from)
    }).sort((left, right) => left.time.localeCompare(right.time)),
    incomplete: incomplete || !reachedFrom || issue !== undefined,
    ...(issue === undefined ? {} : { issue }),
  }
}

/**
 * Read visible chats from newest to oldest through their verified history windows.
 * @param app The authorized WeChat accessibility client.
 * @param plan The requested conversations, dates, and keyword.
 * @param today The local ISO date when the task started.
 * @param maxPages Maximum number of older pages read per chat.
 * @param signal Cancellation from the owning Desktop dialog.
 * @param reportStep Records the local operation currently in flight.
 * @param inspectPage Reads visual evidence from a verified history page containing dated image rows.
 * @returns The observed evidence and coverage status, or an actionable failure.
 */
export async function readWechatHistory(app: CuaApp, plan: WechatSearchPlan, today: string, maxPages: number, signal: AbortSignal,
  reportStep: (step: WechatReadStep) => void,
  inspectPage?: (window: CuaWindow, tree: string, rows: WechatMessage[]) => Promise<WechatMessage[]>): Promise<WechatReading> {
  reportStep('mainWindow')
  const mainLabels = new Set([...mainTitles].map(quoted))
  const matchesMainTitle = (title: string): boolean => mainLabels.has(title)
  const matchesMain = (nodes: Node[]): boolean => hasWindowTitle(nodes, matchesMainTitle)
    || nodes.some(node => hasId(node, 'current_chat_name_label')) || needsLogin(nodes)
  let main = await locateWindow(app, signal, matchesMainTitle, matchesMain)
  for (let attempt = 0; !main && attempt < 4; attempt++) {
    await wait(200, undefined, { signal })
    main = await locateWindow(app, signal, matchesMainTitle, matchesMain)
  }
  if (!main) return { status: 'read', issue: { step: 'mainWindow', reason: 'missing' } }
  const mainId = main.windowId
  const initial = elements(await observe(main))
  if (needsLogin(initial)) return { status: 'login' }
  const visible = initial.flatMap((node) => {
    const match = /(?:^| )id="session_item_([^"\\]{1,128})"/u.exec(node.attrs)
    return match?.[1] ? [match[1]] : []
  })
  const current = initial.filter(node => hasId(node, 'current_chat_name_label'))
    .flatMap((node) => { const name = historyText(node.attrs); return name ? [name] : [] })
  const available = [...new Set([...visible, ...current])]
  const conversations = plan.conversations.length === 0 ? visible.slice(0, 5) : plan.conversations
  const messages: WechatMessage[] = []
  const coverage: WechatCoverage[] = []
  let textIncomplete = plan.conversations.length === 0
  let resolvedSearch = false
  let issue: WechatReadIssue | undefined
  const note = (step: WechatReadStep, reason: WechatReadReason, target?: string): void => {
    issue ??= { step, reason, ...(target === undefined ? {} : { target }) }
    textIncomplete = true
  }
  for (const requested of new Set(conversations)) {
    const candidates = available.filter(name => name.toLowerCase() === requested.toLowerCase())
    const conversation = available.includes(requested) ? requested : candidates.length === 1 ? candidates[0] : undefined
    if (conversation === undefined) { note('selectChat', candidates.length > 1 ? 'ambiguous' : 'missing', requested); continue }
    signal.throwIfAborted()
    reportStep('selectChat')
    const mainNodes = elements(await observe(main))
    if (needsLogin(mainNodes)) return { status: 'login' }
    const isCurrent = (nodes: Node[]): boolean => nodes.some(node => hasId(node, 'current_chat_name_label') && label(node, conversation))
    if (!isCurrent(mainNodes)) {
      const chats = mainNodes.filter(node => hasId(node, `session_item_${conversation}`))
      const chat = chats.length === 1 ? chats[0] : undefined
      if (!chat) { note('selectChat', 'missing', conversation); continue }
      if (!await clickObserved(app, main, chat)) { note('selectChat', 'notApplied', conversation); continue }
    }
    const historyLabels = new Set([`Chat history with "${conversation}"`, `与“${conversation}”的聊天记录`, `${conversation}的聊天记录`].map(quoted))
    const groupPrefix = quoted(`Chat history of "${conversation}"`).slice(0, -1)
    const matchesHistoryTitle = (title: string): boolean => historyLabels.has(title)
      || (title.startsWith(groupPrefix) && /^\([1-9]\d*\)"$/u.test(title.slice(groupPrefix.length)))
    const locateHistory = (): Promise<Surface | undefined> =>
      locateWindow(app, signal, matchesHistoryTitle, nodes => hasWindowTitle(nodes, matchesHistoryTitle), mainId)
    reportStep('historyWindow')
    if (await locateHistory()) { note('historyWindow', 'alreadyOpen'); continue }
    // Refresh the element snapshot after inspecting window ownership.
    reportStep('selectChat')
    let refreshed = elements(await observe(main))
    for (let attempt = 0; !isCurrent(refreshed) && attempt < 5; attempt++) {
      await wait(120, undefined, { signal })
      refreshed = elements(await observe(main))
    }
    if (!isCurrent(refreshed)) { note('selectChat', 'notApplied'); continue }
    reportStep('historyButton')
    const historyButton = unique(refreshed, node => node.role === 'AXButton' && ['Chat History', '聊天记录', '查找聊天记录'].some(s => label(node, s)))
    if (!historyButton) { note('historyButton', 'missing'); continue }
    if (!await act(main, historyButton)) { note('historyButton', 'notApplied'); continue }
    reportStep('historyWindow')
    let window = await locateHistory()
    for (let attempt = 0; !window && attempt < 6; attempt++) {
      await wait(120, undefined, { signal })
      window = await locateHistory()
    }
    if (!window) { note('historyWindow', 'timedOut'); continue }
    try {
      reportStep('searchResults')
      const timeline = await readTimeline(window, conversation, plan, today, maxPages, signal, matchesHistoryTitle, inspectPage)
      if (!timeline) { note('searchResults', 'missing'); continue }
      resolvedSearch = true
      textIncomplete ||= timeline.incomplete
      if (timeline.issue) note('searchResults', timeline.issue)
      messages.push(...timeline.rows)
      const first = timeline.rows[0]
      const last = timeline.rows.at(-1)
      if (first && last) coverage.push({ conversation, from: first.time.slice(0, 10), to: last.time.slice(0, 10) })
    } finally {
      if (!signal.aborted) {
        try {
          const nodes = elements(await observe(window))
          const close = hasWindowTitle(nodes, matchesHistoryTitle)
            ? unique(nodes, node => node.role === 'AXButton' && node.attrs.includes('subrole=AXCloseButton')) : undefined
          if (close && !(await window.invoke(close)).dispatched) note('closeHistory', 'notApplied')
        } catch (_closeFailed) {
          note('closeHistory', 'failed')
        }
      }
    }
  }
  return resolvedSearch ? { status: 'observed', messages, coverage, textIncomplete, ...(issue ? { issue } : {}) }
    : { status: 'read', issue: issue ?? { step: 'selectChat', reason: 'missing' } }
}

/**
 * Export dated image messages through WeChat's native Save panel for local inspection.
 * @param app The authorized WeChat application.
 * @param history The verified history window containing the dated rows.
 * @param rows Dated messages observed in that window.
 * @param signal Query cancellation and native authorization lifetime.
 * @param inspect Consumes one exported original image and its source date.
 * @param report Identifies the active image operation for the private dialog.
 * @returns Visual facts from successfully exported images; expired images are skipped.
 */
export async function exportWechatPageImages(app: CuaApp, history: CuaWindow, rows: WechatMessage[], signal: AbortSignal,
  inspect: (source: WechatMessage, png: Buffer) => Promise<WechatMessage[]>,
  report: (step: Extract<WechatReadStep, `image${string}`>) => void = () => undefined): Promise<WechatMessage[]> {
  const results: WechatMessage[] = []
  const previews = new Set(['Photos and Videos', '图片和视频'])
  const find = (test: (nodes: Node[]) => boolean): Promise<Surface | undefined> =>
    locateWindow(app, signal, () => false, test)
  const until = async (test: (nodes: Node[]) => boolean, existing?: ReadonlySet<string>): Promise<Surface> => {
    for (let attempt = 0; attempt < 12; attempt++) {
      const found = await locateWindow(app, signal, () => false, test, undefined, existing)
      if (found) return found
      await wait(150, undefined, { signal })
    }
    throw new HarnessError('WeChat image export control unavailable', 'WECHAT_CONTROL_TIMEOUT')
  }
  for (const source of rows.filter(row => /^\[?(?:Image|Photo|图片|照片)\]?$/iu.test(row.text))) {
    signal.throwIfAborted()
    report('imagePreview')
    if (await find(nodes => hasWindowTitle(nodes, title => [...previews].map(quoted).includes(title)))) {
      throw new HarnessError('An image preview is already open', 'WECHAT_PREVIEW_OPEN')
    }
    const nodes = elements(await observe(history))
    const matches = nodes.filter((node) => {
      if (!hasId(node, 'chat_bubble_item_view')) return false
      const parts = historyText(node.attrs)?.match(datedRow)?.groups
      if (!parts) return false
      const date = [parts.year, parts.month?.padStart(2, '0'), parts.day?.padStart(2, '0')].join('-')
      return parts.body?.trim() === source.text && `${date} ${parts.time?.padStart(5, '0')}` === source.time
    })
    if (matches.length !== 1 || !matches[0]) continue
    const selected = matches[0]
    const window = (await app.getWindows()).find(item => item.windowId === history.windowId)
    await observe(history)
    let selectedImage = false
    {
      const values = / bounds=\[([^\]]+)\]/u.exec(selected.attrs)?.[1]?.split(',').map(Number)
      if (values?.length !== 4 || values.some(value => !Number.isFinite(value)) || !window?.bounds) continue
      const [x, y, width, height] = values
      if (x === undefined || y === undefined || width === undefined || height === undefined) continue
      const bounds = window.bounds
      // WeChat exposes the whole row. The thumbnail starts after the avatar gutter.
      const relativeX = Math.round((x + Math.min(width / 2, 110) - bounds.x) / bounds.width * 999)
      const relativeY = Math.round((y + height / 2 - bounds.y) / bounds.height * 999)
      if (relativeX < 0 || relativeX > 999 || relativeY < 0 || relativeY > 999) continue
      selectedImage = (await history.click([relativeX, relativeY], { relative: true })).dispatched
    }
    if (!selectedImage) throw new HarnessError('Image selection was not applied', 'WECHAT_CLICK_FAILED')
    const preview = await until(nodes => hasWindowTitle(nodes, title => [...previews].map(quoted).includes(title)))
    const directory = await mkdtemp(join(tmpdir(), 'dsh-wechat-image-'))
    try {
      const previewTree = await observe(preview)
      if (/ImagesExpired or deleted|已过期|已被删除/iu.test(previewTree)) continue
      report('imageSave')
      const previous = new Set((await app.getWindows()).map(item => item.windowId))
      await app.pressKey('s', ['command'])
      // The preview also exposes its sheets as descendants. Address only the sheet owning the field.
      const ownsField = (id: string) => (nodes: Node[]): boolean =>
        nodes[0]?.role === 'AXSheet' && nodes.some(node => hasId(node, id))
      const save = await until(ownsField('saveAsNameTextField'), previous)
      await wait(450, undefined, { signal })
      previous.add(save.windowId)
      report('imageFolder')
      await app.pressKey('g', ['command', 'shift'])
      const go = await until(ownsField('PathTextField'), previous)
      const field = unique(elements(await observePanel(go)), node => hasId(node, 'PathTextField'))
      if (!field) throw new HarnessError('Save directory field missing', 'WECHAT_PATH_MISSING')
      await wait(300, undefined, { signal })
      await go.setValue(field, directory)
      await wait(450, undefined, { signal })
      await observePanel(go)
      await app.pressKey('Return')
      await wait(450, undefined, { signal })
      report('imageFile')
      const panel = save
      const panelTree = await observePanel(panel)
      if (!panelTree.includes(basename(directory))) {
        throw new HarnessError('Save folder could not be verified', 'WECHAT_FOLDER_UNVERIFIED')
      }
      const name = unique(elements(panelTree), node => hasId(node, 'saveAsNameTextField'))
      if (!name) throw new HarnessError('Save filename field missing', 'WECHAT_NAME_MISSING')
      await panel.setValue(name, 'original.jpg')
      const saveButton = unique(elements(await observePanel(panel)), node => hasId(node, 'OKButton'))
      if (!saveButton || !await act(panel, saveButton)) throw new HarnessError('Image save was not applied', 'WECHAT_SAVE_FAILED')
      const file = join(directory, 'original.jpg')
      let ready = false
      for (let attempt = 0; attempt < 20; attempt++) {
        try { ready = (await stat(file)).size > 0 } catch (error) {
          if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error
        }
        if (ready) break
        await wait(150, undefined, { signal })
      }
      if (!ready || (await stat(file)).size > 16_000_000) throw new HarnessError('Exported image unavailable or too large', 'WECHAT_FILE_UNAVAILABLE')
      const original = await readFile(file)
      const png = await sharp(original, { limitInputPixels: 16_000_000 }).png().toBuffer()
      original.fill(0)
      report('imageModel')
      try { results.push(...await inspect(source, png)) } finally { png.fill(0) }
    } finally {
      await rm(directory, { recursive: true, force: true })
      if (!signal.aborted) {
        const close = unique(elements(await observe(preview)), node => node.role === 'AXButton' && node.attrs.includes('subrole=AXCloseButton'))
        if (close) await preview.invoke(close)
        await observe(history)
      }
    }
  }
  return results
}
