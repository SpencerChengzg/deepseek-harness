/** Private IPC messages used only by the Feature 999 integration fixture. */
import { z } from 'zod'

const requestId = z.number().int().positive()
const scenario = z.enum(['text', 'failure', 'image', 'image-switch', 'image-round-trip', 'image-unknown'])

export const hostRequest = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), requestId, query: z.string().startsWith('fixture:'), scenario }).strict(),
  z.object({ type: z.literal('complete'), requestId }).strict(),
  z.object({ type: z.literal('cancel'), requestId }).strict(),
  z.object({ type: z.literal('shutdown') }).strict(),
])

const outcome = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('text'), summary: z.string() }).strict(),
  z.object({ kind: z.literal('image'), summary: z.string() }).strict(),
  z.object({ kind: z.literal('partial'), reason: z.literal('preview-changed') }).strict(),
  z.object({ kind: z.literal('error'), code: z.literal('SYNTHETIC_FAILURE') }).strict(),
])

export const hostResponse = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }).strict(),
  z.object({ type: z.literal('started'), requestId }).strict(),
  z.object({ type: z.literal('cancelled'), requestId }).strict(),
  z.object({ type: z.literal('result'), requestId, outcome, localModelCalls: z.number().int().nonnegative() }).strict(),
])

export type HostRequest = z.infer<typeof hostRequest>
export type HostResponse = z.infer<typeof hostResponse>
