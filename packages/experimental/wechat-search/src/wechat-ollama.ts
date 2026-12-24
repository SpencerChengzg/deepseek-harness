/** Task-owned Ollama with no external network, ambient credentials, or reusable HTTP connections. */
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { createConnection, createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { z } from 'zod'

const exec = promisify(execFile)
const version = '0.40.25'
const maxResponseBytes = 1024 * 1024

async function freePort(): Promise<number> {
  const listener = createServer()
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const address = listener.address()
  await new Promise<void>((resolve, reject) => {
    listener.close((error) => { if (error) reject(error); else resolve() })
  })
  if (address === null || typeof address === 'string') throw new Error('No loopback port')
  return address.port
}

/**
 * Use one Ollama process and release its private directory after exit.
 * @param model The exact local model tag from the validated plugin configuration.
 * @param requestTimeoutMs The maximum duration of one request to the owned process.
 * @param signal Cancellation from the private task.
 * @param use Work that runs only after the local process and model pass verification.
 * @returns The result of the private task.
 */
export async function withWechatOllama<T>(model: string, requestTimeoutMs: number, signal: AbortSignal,
  use: (model: string, send: (body: string) => Promise<string>) => Promise<T>): Promise<T> {
  signal.throwIfAborted()
  if (!/^[a-z0-9][a-z0-9._-]*:[a-z0-9][a-z0-9._-]*$/iu.test(model) || /cloud/iu.test(model)) {
    throw new Error('Invalid local model name')
  }
  const models = await realpath(join(homedir(), '.ollama', 'models'))
  const port = await freePort()
  signal.throwIfAborted()
  const root = await mkdtemp(join(tmpdir(), 'dsh-wechat-ollama-'))
  const profile = '(version 1) (allow default) (deny network-outbound) (allow network-outbound (remote ip "localhost:*"))'
    + ` (deny file-write* (subpath ${JSON.stringify(models)}))`
  const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, '/Applications/Ollama.app/Contents/Resources/ollama', 'serve'], {
    cwd: root, env: {
      HOME: root, TMPDIR: root, PATH: '/usr/bin:/bin', OLLAMA_HOST: `127.0.0.1:${port}`, OLLAMA_MODELS: models,
      OLLAMA_NO_CLOUD: '1', OLLAMA_KV_CACHE_DISK_SIZE: '0', OLLAMA_NOPRUNE: '1',
    }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  const processLifetime = new AbortController()
  const closed = new Promise<void>(resolve => child.once('close', () => { processLifetime.abort(); resolve() }))
  child.once('error', () => { processLifetime.abort() })
  let startup = ''
  let cloudDisabled = false
  const observe = (chunk: Buffer): void => {
    if (cloudDisabled) return
    startup = (startup + chunk.toString('utf8')).slice(-4096)
    cloudDisabled = startup.includes('Ollama cloud disabled: true')
    if (cloudDisabled) startup = ''
  }
  child.stdout.on('data', observe)
  child.stderr.on('data', observe)
  const active = AbortSignal.any([signal, processLifetime.signal])
  const pid = child.pid

  // Prove the peer of this exact established socket before constructing an HTTP request on it.
  const fetchLocal = async (path: string, body?: string): Promise<unknown> => {
    if (pid === undefined) throw new Error('Ollama process unavailable')
    const requestSignal = AbortSignal.any([active, AbortSignal.timeout(requestTimeoutMs)])
    requestSignal.throwIfAborted()
    const socket = createConnection({ host: '127.0.0.1', port, signal: requestSignal })
    const socketFailure = (): void => { socket.destroy() }
    socket.on('error', socketFailure)
    try {
      await once(socket, 'connect', { signal: requestSignal })
      const peer = `n127.0.0.1:${port}->127.0.0.1:${socket.localPort}`
      let verified = false
      const ownershipDeadline = AbortSignal.any([requestSignal, AbortSignal.timeout(1500)])
      while (!verified && !socket.destroyed) {
        ownershipDeadline.throwIfAborted()
        const { stdout } = await exec('/usr/sbin/lsof', ['-a', '-p', String(pid), '-nP', `-iTCP:${port}`, '-Fn'],
          { signal: ownershipDeadline })
        verified = stdout.split('\n').includes(peer)
        if (!verified) await sleep(45, undefined, { signal: ownershipDeadline })
      }
      if (!verified || socket.destroyed) throw new Error('Ollama connection owner changed')
      requestSignal.throwIfAborted()
      return await new Promise<unknown>((resolve, reject) => {
        const outgoing = request({ hostname: '127.0.0.1', port, path, method: body === undefined ? 'GET' : 'POST',
          createConnection: () => socket, signal: requestSignal,
          headers: body === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
        }, (response) => {
          if (response.statusCode !== 200) {
            response.destroy()
            reject(new Error('Ollama rejected the request'))
            return
          }
          const parts: Buffer[] = []
          let bytes = 0
          response.on('data', (part: Buffer) => {
            bytes += part.length
            if (bytes > maxResponseBytes) response.destroy(new Error('Ollama response exceeds limit'))
            else parts.push(part)
          })
          response.once('error', reject)
          response.once('end', () => {
            try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))) }
            catch (error) { reject(error instanceof Error ? error : new Error('Invalid Ollama response')) }
          })
        })
        outgoing.once('error', reject)
        outgoing.end(body)
      })
    } finally { socket.destroy() }
  }

  try {
    const deadline = AbortSignal.any([active, AbortSignal.timeout(12_000)])
    while (!cloudDisabled) await sleep(100, undefined, { signal: deadline })
    z.object({ version: z.literal(version) }).parse(await fetchLocal('/api/version'))
    const tags = z.object({ models: z.array(z.object({ name: z.string(), digest: z.string().min(1) })) }).parse(await fetchLocal('/api/tags'))
    if (!tags.models.some(entry => entry.name === model)) throw new Error('Local model unavailable')
    const info = z.object({ remote_model: z.string().optional(), remote_host: z.string().optional(), capabilities: z.array(z.string()) })
      .parse(await fetchLocal('/api/show', JSON.stringify({ model })))
    if (info.remote_host || info.remote_model || !info.capabilities.includes('completion')) throw new Error('Local model required')
    return await use(model, async body => z.object({ message: z.object({ content: z.string() }) })
      .parse(await fetchLocal('/api/chat', body)).message.content)
  } finally {
    processLifetime.abort()
    child.kill('SIGTERM')
    const terminate = setTimeout(() => { child.kill('SIGKILL') }, 3000)
    try { await closed } finally { clearTimeout(terminate); await rm(root, { recursive: true, force: true }) }
  }
}
