import { describe, expect, it } from 'vitest'
import { createCuaApi, type CuaDispatch } from '@deepseek-ai/dsh-cua/api'
import { parseWechatTimeline, readWechatHistory, wechatSearchPlan } from '../src/wechat-reader.ts'

const plan = wechatSearchPlan.parse({ conversations: ['项目组'], count: true, from: '2026-12-01', to: '2026-12-07' })
const today = '2026-12-23'
const row = (text: string): string => `    - AXStaticText description=${JSON.stringify(text)} id="chat_bubble_item_view"`

type Scenario = 'no-window' | 'no-search-field' | 'history-already-open' | 'redacted-titles'
  | 'group-title' | 'redacted-group-title' | 'different-group-title' | 'timeline' | 'timeline-gap' | 'timeline-changed' | 'timeline-image'

function fixture(kind: Scenario, names: string[] = ['项目组'], chatName = '项目组') {
  const bounds = { x: 0, y: 0, width: 800, height: 600 }
  const geometry = { appName: 'WeChat', bounds, isOnScreen: true, onCurrentSpace: true }
  const redacted = kind === 'redacted-titles' || kind === 'redacted-group-title'
  const historyTitle = (kind === 'group-title' || kind === 'redacted-group-title'
    ? 'Chat history of "项目组"(4)'
    : kind === 'different-group-title' ? 'Chat history of "项目组备份"(4)' : 'Chat history with "项目组"').replaceAll('项目组', chatName)
  const main = { ...geometry, windowId: '1', title: redacted ? '' : 'WeChat' }
  const history = { ...geometry, windowId: '2', title: redacted ? '' : historyTitle }
  const windows = kind === 'no-window' ? [] : kind === 'history-already-open' ? [main, history] : [main]
  if (redacted) windows.unshift({ ...geometry, windowId: '3', title: '' })
  const pages = [
    [row('现在下雨了 2026-12-08 10:00'), row('我来接你们吧 2026-12-07 16:30')],
    [row('我来接你们吧 2026-12-07 16:30'), row('明天我送她们上学 2026-12-1 22:05'), row('到学校见 2026-11-30 16:00')],
  ]
  if (kind === 'timeline-image') {
    pages[0]![1] = row('Image 2026-12-07 16:30')
    pages[1]![0] = row('Image 2026-12-07 16:30')
  }
  if (kind === 'timeline-gap') pages[1]?.shift()
  let page = 0
  let opened = false
  const dispatch: CuaDispatch = async (operation): Promise<Awaited<ReturnType<CuaDispatch>>> => {
    switch (operation.method) {
      case 'getCapabilities': return { platform: 'macos', sessionLocked: false,
        permissions: { accessibility: true, screenRecording: false },
        appLevelAccessibility: true, keyboard: ['app'], methods: [], coordinateSpace: 'screenshot-pixels', browser: false }
      case 'getApp': return { appHandle: 'fixture', name: 'WeChat', running: true }
      case 'listWindows': return windows
      case 'getState': return { appHandle: 'fixture', windowId: operation.params.windowId ?? null, snapshotId: 'snapshot', truncated: false,
        windows, tree: operation.params.windowId === '2' ? [`- AXWindow ${JSON.stringify(historyTitle)}`,
          ...(kind === 'timeline' || kind === 'timeline-gap' || kind === 'timeline-changed' || kind === 'timeline-image')
            ? ['  - AXList id="chat_log_message_list"', ...pages[page]!, '  - [2] AXButton subrole=AXCloseButton'] : []].join('\n')
          : operation.params.windowId === '3' ? '- AXWindow "Image preview"'
            : ['- AXWindow\n  - AXStaticText = "项目组" id="current_chat_name_label"\n  - [1] AXButton "Chat History"',
              ...names.map((name, index) => `  - [${index + 3}] AXStaticText id="session_item_${name}"`)].join('\n').replace('= "项目组"', `= ${JSON.stringify(chatName)}`) }
      case 'invoke':
        if (opened) {
          expect(operation.params).toMatchObject({ windowId: '2', elementId: '2' })
          windows.pop()
        } else {
          expect(operation.params.windowId).toBe('1')
          windows.push(history)
          opened = true
        }
        return { dispatched: true }
      case 'scroll':
        expect(operation.params).toMatchObject({ windowId: '2', snapshotId: 'snapshot', relative: true })
        if (kind === 'timeline-changed') throw Object.assign(new Error('Window moved'), { code: 'WINDOW_CHANGED' })
        page = 1
        return { dispatched: true }
      default: throw new Error(`Unexpected fixture operation ${operation.method}`)
    }
  }
  return createCuaApi(dispatch)
}

describe('WeChat search evidence', () => {
  it.each([
    ['no-window', 'mainWindow', 'missing'],
    ['history-already-open', 'historyWindow', 'alreadyOpen'],
    ['no-search-field', 'searchResults', 'missing'],
    ['redacted-titles', 'searchResults', 'missing'],
    ['group-title', 'searchResults', 'missing'],
    ['redacted-group-title', 'searchResults', 'missing'],
    ['different-group-title', 'historyWindow', 'timedOut'],
  ] as const)('diagnoses %s instead of reporting an empty search', async (kind, step, reason) => {
    const app = await fixture(kind).getApp('com.tencent.xinWeChat')
    await expect(readWechatHistory(app, plan, today, 5, new AbortController().signal, () => {}))
      .resolves.toEqual({ status: 'read', issue: { step, reason } })
  })

  it.each([false, true])('reads unfiltered text across pages and detects a gap (%s)', async (gap) => {
    const app = await fixture(gap ? 'timeline-gap' : 'timeline').getApp('com.tencent.xinWeChat')
    await expect(readWechatHistory(app, plan, today, 5, new AbortController().signal, () => {})).resolves.toEqual({
      status: 'observed', textIncomplete: gap,
      coverage: [{ conversation: '项目组', from: '2026-12-01', to: '2026-12-07' }],
      messages: [
        { conversation: '项目组', time: '2026-12-01 22:05', text: '明天我送她们上学' },
        { conversation: '项目组', time: '2026-12-07 16:30', text: '我来接你们吧' },
      ],
    })
  })

  it('retains the observed page and stops scrolling if the history window changes', async () => {
    const app = await fixture('timeline-changed').getApp('com.tencent.xinWeChat')
    await expect(readWechatHistory(app, plan, today, 5, new AbortController().signal, () => {})).resolves.toEqual({
      status: 'observed', textIncomplete: true, issue: { step: 'searchResults', reason: 'changed' },
      coverage: [{ conversation: '项目组', from: '2026-12-07', to: '2026-12-07' }],
      messages: [{ conversation: '项目组', time: '2026-12-07 16:30', text: '我来接你们吧' }],
    })
  })

  it('uses the unique visible chat spelling when the requested capitalization differs', async () => {
    const app = await fixture('timeline', ['Sample'], 'Sample').getApp('com.tencent.xinWeChat')
    const requested = { ...plan, conversations: ['sample'] }
    await expect(readWechatHistory(app, requested, today, 5, new AbortController().signal, () => {}))
      .resolves.toMatchObject({ status: 'observed' })
  })

  it('reads the current chat when its sidebar entry is not exposed', async () => {
    const app = await fixture('timeline', [], 'Sample').getApp('com.tencent.xinWeChat')
    await expect(readWechatHistory(app, { ...plan, conversations: ['sample'] }, today, 5,
      new AbortController().signal, () => {})).resolves.toMatchObject({ status: 'observed',
      coverage: [{ conversation: 'Sample', from: '2026-12-01', to: '2026-12-07' }] })
  })

  it('rejects ambiguous capitalization matches', async () => {
    const app = await fixture('timeline', ['Sample', 'SAMPLE'], 'Sample').getApp('com.tencent.xinWeChat')
    await expect(readWechatHistory(app, { ...plan, conversations: ['sample'] }, today, 5,
      new AbortController().signal, () => {})).resolves.toEqual({
      status: 'read', issue: { step: 'selectChat', reason: 'ambiguous', target: 'sample' },
    })
  })

  it('excludes image rows outside the requested dates before invoking the image inspector', async () => {
    const app = await fixture('timeline-image').getApp('com.tencent.xinWeChat')
    const result = await readWechatHistory(app, { ...plan, to: '2026-12-06' }, today, 5,
      new AbortController().signal, () => {}, async () => { throw new Error('Unexpected image export') })
    expect(result).toMatchObject({
      status: 'observed', messages: [{ conversation: '项目组', time: '2026-12-01 22:05', text: '明天我送她们上学' }],
    })
  })

  it('includes visual facts returned from dated history image pages', async () => {
    const app = await fixture('timeline-image').getApp('com.tencent.xinWeChat')
    let inspected = 0
    const result = await readWechatHistory(app, plan, today, 5, new AbortController().signal, () => {},
      async (_window, tree, rows) => {
        expect(tree).toContain('chat_log_message_list')
        const image = rows.find(row => row.text === 'Image')
        expect(image).toBeDefined()
        inspected++
        return image ? [{ ...image, text: '[Image evidence] D123 示例东站至示例北站' }] : []
      })
    expect(inspected).toBe(1)
    expect(result.status).toBe('observed')
    if (result.status !== 'observed') throw new Error('Image timeline was not read')
    expect(result.messages).toContainEqual({ conversation: '项目组', time: '2026-12-07 16:30',
      text: '[Image evidence] D123 示例东站至示例北站' })
  })

  it('keeps dated image rows available for visual inspection', () => {
    expect(parseWechatTimeline(['- AXWindow', '  - AXList id="chat_log_message_list"',
      row('Image 2026-12-23 13:20'), row('[Image] 2026-12-9 08:12')].join('\n'), 'Sample'))
      .toEqual({ incomplete: false, rows: [
        { conversation: 'Sample', time: '2026-12-23 13:20', text: 'Image' },
        { conversation: 'Sample', time: '2026-12-09 08:12', text: '[Image]' },
      ] })
  })

  it('only reads dated timeline rows and marks unreadable rows', () => {
    const tree = ['- AXWindow', '  - AXList id="chat_log_message_list"',
      row('date unavailable'), row('[File] plan 2026-12-07 09:15'),
      '    - AXStaticText selectionWritable=unknown "Meet at school 2026-12-07 13:27" id="chat_bubble_item_view"',
      '  - AXGroup', row('Different pane 2026-12-07 13:27')].join('\n')
    expect(parseWechatTimeline(tree, '项目组')).toEqual({ incomplete: true, rows: [
      { conversation: '项目组', time: '2026-12-07 13:27', text: 'Meet at school' },
    ] })
    expect(parseWechatTimeline('- AXWindow\n  - AXList id="search_message_list"', '项目组')).toBeUndefined()
  })
})
