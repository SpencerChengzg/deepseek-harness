/** Provision a reusable local signing identity before launching source-built Desktop. */
import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import yaml from 'js-yaml'
import { z } from 'zod'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'

class Expression {
  constructor(readonly source: string) {}
}
const expression = new yaml.Type('tag:yaml.org,2002:js', {
  kind: 'scalar', instanceOf: Expression,
  construct: value => new Expression(String(value)), represent: (value: object) => {
    if (!(value instanceof Expression)) throw new Error('desktop development: invalid Cordis expression')
    return value.source
  },
})
const schema = yaml.DEFAULT_SCHEMA.extend([expression])
const entries = z.array(z.record(z.string(), z.unknown()))
const identityReply = z.object({ identity: z.string().regex(/^[A-F\d]{40}$/iu), keychain: z.string().startsWith('/') }).strict()

async function readPatch(path: string): Promise<Array<Record<string, unknown>>> {
  let text: string
  try { text = await readFile(path, 'utf8') } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }
  return entries.parse(yaml.load(text, { schema }) ?? [])
}

/**
 * Set up and unlock the personal identity when macOS Desktop selects Computer Use with default signing.
 * Explicit helper paths, ad-hoc signing, custom identities, and dynamic configs are preserved.
 * A managed identity is unlocked on every launch; damaged identity state aborts startup.
 * @param repositoryRoot Source checkout containing the developer signing utility.
 * @param home Harness home selected by the developer launcher.
 * @param platform Host platform; other platforms perform no signing operations.
 * @returns Whether the launch selected the automatically managed identity.
 */
export async function prepareDevelopmentSigning(repositoryRoot: string, home: string, platform: NodeJS.Platform): Promise<boolean> {
  if (platform !== 'darwin') return false
  await mkdir(home, { recursive: true, mode: 0o700 })
  const manifestPath = join(home, 'profiles', 'desktop', 'package.json')
  let manifest: string
  try { manifest = await readFile(manifestPath, 'utf8') } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
    throw error
  }
  const selected = z.object({ dsh: z.object({ profile: z.object({ bundles: z.array(z.string()) }) }) })
    .parse(JSON.parse(manifest)).dsh.profile.bundles
  if (!selected.includes('@deepseek-ai/dsh-cua-bundle')) return false
  const path = join(home, 'cordis.patch.yml')
  return withFileLock(path, async () => {
    const homePatch = await readPatch(path)
    const profilePatch = await readPatch(join(home, 'profiles', 'desktop', 'cordis.patch.yml'))
    const providers = [...profilePatch, ...homePatch].filter(entry => entry.id === 'cua-macos' && entry.config !== undefined)
    const provider = providers.at(-1)
    if (provider?.config instanceof Expression) return false
    const config = provider ? z.record(z.string(), z.unknown()).parse(provider.config) : { agentPreset: 'ptc' }
    if (config.helperPath !== undefined) return false
    const managedKeychain = join(homedir(), '.cua-macos-keys', 'dev', 'signing.keychain-db')
    if (config.sourceSigning !== undefined) {
      const signing = identityReply.safeParse(config.sourceSigning)
      if (!signing.success || signing.data.keychain !== managedKeychain) return false
    }
    // The utility serializes keychain setup across checkouts and prints no secret fields.
    const output = execFileSync('/usr/bin/xcrun', ['python3', join(repositoryRoot,
      '.agents/skills/dsh-cua-macos-signing/scripts/signing_identity.py'), 'setup'],
    { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] })
    const identity = identityReply.parse(JSON.parse(output))
    if (config.sourceSigning !== undefined) {
      const existing = identityReply.parse(config.sourceSigning)
      if (existing.identity.toUpperCase() !== identity.identity.toUpperCase()) {
        throw new Error('desktop development: configured signing identity differs from the managed certificate; restore the original identity')
      }
      return true
    }
    const own = homePatch.find(entry => entry.id === 'cua-macos')
    if (own) own.config = { ...config, sourceSigning: identity }
    else homePatch.push({ id: 'cua-macos', config: { ...config, sourceSigning: identity } })
    await writeFileAtomic(path, yaml.dump(homePatch, { schema, lineWidth: -1 }), { mode: 0o600, dirMode: 0o700 })
    return true
  })
}
