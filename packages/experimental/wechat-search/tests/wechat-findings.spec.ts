import { expect, it } from 'vitest'
import { analyzeWechatTimeline, parseWechatFindings, reviewWechatFindings } from '../src/wechat-findings.ts'

const evidence = [
  { id: 7, conversation: '测试群', time: '2026-12-01 21:00', text: '@小李 明天我送孩子上学' },
  { id: 8, conversation: '测试群', time: '2026-12-01 21:05', text: '明早小王负责接送' },
]
const modelFinding = {
  date: '2026-12-02', state: 'planned', description: '送孩子上学',
  actor: { name: '小李', source: 7 }, sources: ['7'],
}

it('keeps evidence for a planned event without assigning it to a tagged person', () => {
  expect(parseWechatFindings(JSON.stringify({ findings: [modelFinding] }), evidence)).toEqual([{
    conversation: '测试群', date: '2026-12-02', state: 'planned',
    description: '送孩子上学', actor: null, sources: [7],
  }])
  const named = { ...modelFinding, actor: { name: '小王', source: 8 }, sources: [8] }
  expect(parseWechatFindings(JSON.stringify({ findings: [named] }), evidence)[0]?.actor).toBe('小王')
  expect(() => parseWechatFindings(JSON.stringify({ findings: [{ ...named, sources: [9] }] }), evidence)).toThrow()
})

it('reviews duplicate candidates, rejects invalid groups, and requires direct quoted completion evidence', () => {
  const candidates = parseWechatFindings(JSON.stringify({ findings: [
    modelFinding, { ...modelFinding, actor: null, sources: [8] },
  ] }), evidence)
  const review = (members: number[], finding: object = modelFinding, dropped: number[] = []) =>
    JSON.stringify({ groups: [{ members, finding }], dropped })
  const completed = { ...modelFinding, state: 'completed', completion: { source: 8, quote: '已接到' } }
  expect(reviewWechatFindings(review([0, 1], { ...completed, sources: [7, 8] }), candidates, evidence))
    .toEqual([{ ...candidates[0], state: 'uncertain', sources: [7, 8] }])
  expect(reviewWechatFindings(review([0], modelFinding, [1]), candidates, evidence)).toEqual([candidates[0]])
  expect(() => reviewWechatFindings(review([0, 0]), candidates, evidence)).toThrow()
  expect(() => reviewWechatFindings(review([0]), candidates, evidence)).toThrow()
  expect(() => reviewWechatFindings(review([0, 1]), [candidates[0]!, { ...candidates[1]!, date: '2026-12-03' }], evidence)).toThrow()
})


it('resolves a cited weekday against the date of the source message', () => {
  const action = { ...modelFinding, date: '2026-12-01', actor: null, dateReference: { source: 7, quote: '周三' } }
  expect(parseWechatFindings(JSON.stringify({ findings: [action] }), [
    { ...evidence[0]!, time: '2026-11-29 23:44', text: '那我周三送她们' },
  ])[0]?.date).toBe('2026-12-02')
})

it('keeps overlapping context, reviews related findings and rejects an unsupported completed action', async () => {
  const messages = [
    { conversation: '测试群', time: '2026-12-08 07:00', text: '下雨了' },
    { conversation: '测试群', time: '2026-12-08 07:01', text: '那我去学校接她们' },
    { conversation: '测试群', time: '2026-12-08 07:09', text: '我现在出门了' },
  ]
  const planned = { date: '2026-12-08', state: 'planned', description: '到学校接人', actor: null, sources: [0, 1] }
  const claimed = { ...planned, state: 'completed', sources: [0, 1, 2], completion: { source: 2, quote: '我现在出门了' } }
  const result = await analyzeWechatTimeline('什么时候有接送，完成了吗？', messages, 2, async (system, content) => {
    const request: unknown = JSON.parse(content)
    if (system.startsWith('Review these')) {
      expect(request).toMatchObject({ messages: [{ id: 0 }, { id: 1 }, { id: 2 }] })
      return JSON.stringify({ groups: [{ members: [0, 1], finding: claimed }], dropped: [] })
    }
    if (system.startsWith('Independently check')) {
      expect(request).toEqual([{ id: 0, action: '到学校接人', quote: '我现在出门了' }])
      return '{"direct":[]}'
    }
    if (typeof request === 'object' && request !== null && 'firstNewId' in request && request.firstNewId === 2) {
      expect(request).toMatchObject({ messages: [{ id: 0 }, { id: 1 }, { id: 2 }] })
      return JSON.stringify({ findings: [claimed] })
    }
    expect(request).toMatchObject({ firstNewId: 0, messages: [{ id: 0 }, { id: 1 }] })
    return JSON.stringify({ findings: [planned] })
  })
  expect(result).toEqual({ findings: [{
    conversation: '测试群', date: '2026-12-08', state: 'uncertain', description: '到学校接人',
    actor: null, times: ['2026-12-08 07:00', '2026-12-08 07:01', '2026-12-08 07:09'],
  }], incomplete: false })
})
