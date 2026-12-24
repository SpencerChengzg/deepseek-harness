/** Developer launches provision one local identity without touching real user keychains in tests. */
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { prepareDevelopmentSigning } from '../scripts/development-signing.ts'

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }))
const identity = { identity: 'A'.repeat(40), keychain: join(homedir(), '.cua-macos-keys/dev/signing.keychain-db') }
beforeEach(() => { vi.mocked(execFileSync).mockReset().mockReturnValue(JSON.stringify(identity)) })

async function home(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-dev-signing-'))
  onTestFinished(async () => { await rm(root, { recursive: true, force: true }) })
  await mkdir(join(root, 'profiles/desktop'), { recursive: true })
  await writeFile(join(root, 'profiles/desktop/package.json'),
    JSON.stringify({ dsh: { profile: { bundles: ['@deepseek-ai/dsh-cua-bundle'] } } }))
  return root
}

it('provisions default signing and unlocks the same identity on later launches', async () => {
  const root = await home()
  await expect(prepareDevelopmentSigning('/checkout', root, 'darwin')).resolves.toBe(true)
  const first = await readFile(join(root, 'cordis.patch.yml'), 'utf8')
  expect(first).toContain(identity.identity)
  expect(first).toContain('agentPreset: ptc')
  await expect(prepareDevelopmentSigning('/another-checkout', root, 'darwin')).resolves.toBe(true)
  expect(await readFile(join(root, 'cordis.patch.yml'), 'utf8')).toBe(first)
  expect(execFileSync).toHaveBeenCalledTimes(2)
})

it('preserves provider settings and unevaluated Cordis expressions', async () => {
  const root = await home()
  await mkdir(join(root, 'profiles/desktop'), { recursive: true })
  await writeFile(join(root, 'profiles/desktop/cordis.patch.yml'), '- id: cua-macos\n  config:\n    maxDepth: 75\n')
  await writeFile(join(root, 'cordis.patch.yml'), '- id: custom\n  disabled: !!js process.platform !== "darwin"\n')
  await prepareDevelopmentSigning('/checkout', root, 'darwin')
  const text = await readFile(join(root, 'cordis.patch.yml'), 'utf8')
  expect(text).toContain('maxDepth: 75')
  expect(text).toMatch(/!!js|!<tag:yaml.org,2002:js>/u)
  expect(text).toContain('process.platform')
})

it.each(['sourceSigning: ad-hoc', 'helperPath: /custom/helper', 'sourceSigning: { identity: custom, keychain: /custom/keychain }'])
('preserves an explicit provider choice (%s)', async (field) => {
  const root = await home()
  const text = `- id: cua-macos\n  config:\n    ${field}\n`
  await writeFile(join(root, 'cordis.patch.yml'), text)
  await expect(prepareDevelopmentSigning('/checkout', root, 'darwin')).resolves.toBe(false)
  expect(execFileSync).not.toHaveBeenCalled()
  expect(await readFile(join(root, 'cordis.patch.yml'), 'utf8')).toBe(text)
})

it('fails startup without replacing a damaged identity or changing configuration', async () => {
  const root = await home()
  const text = '- id: custom\n  config: {}\n'
  await writeFile(join(root, 'cordis.patch.yml'), text)
  vi.mocked(execFileSync).mockImplementation(() => { throw new Error('managed keychain missing') })
  await expect(prepareDevelopmentSigning('/checkout', root, 'darwin')).rejects.toThrow('managed keychain missing')
  expect(await readFile(join(root, 'cordis.patch.yml'), 'utf8')).toBe(text)
})

it('does not provision signing on other platforms', async () => {
  await expect(prepareDevelopmentSigning('/checkout', '/not-created', 'linux')).resolves.toBe(false)
  expect(execFileSync).not.toHaveBeenCalled()
})

it('leaves keychains and config untouched when Computer Use is not selected', async () => {
  const root = await home()
  await writeFile(join(root, 'profiles/desktop/package.json'), JSON.stringify({ dsh: { profile: { bundles: [] } } }))
  await expect(prepareDevelopmentSigning('/checkout', root, 'darwin')).resolves.toBe(false)
  expect(execFileSync).not.toHaveBeenCalled()
  await expect(readFile(join(root, 'cordis.patch.yml'))).rejects.toMatchObject({ code: 'ENOENT' })
})
