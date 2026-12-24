/** Safe diagnostics for a failed WeChat accessibility operation. */

/** Last operation attempted against the native helper or WeChat. */
export type WechatReadStep = 'checkComputerUse' | 'openWechat' | 'mainWindow' | 'selectChat'
  | 'historyButton' | 'historyWindow' | 'searchField' | 'searchResults' | 'imagePreview' | 'imageSave' | 'imageFolder' | 'imageFile' | 'imageModel' | 'closeHistory'

/** Known causes that can be shown without returning native error text. */
export type WechatReadReason = 'missing' | 'ambiguous' | 'notApplied' | 'alreadyOpen' | 'timedOut' | 'changed'
  | 'unavailable' | 'invalidReply' | 'failed'

/** Diagnostic for the private dialog. */
export interface WechatReadIssue {
  readonly step: WechatReadStep
  readonly reason: WechatReadReason
  readonly target?: string
  readonly code?: string
}
