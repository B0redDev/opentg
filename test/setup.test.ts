import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agents, GATED } from '../src/agents.ts'
import { legacyWrites } from '../src/config.ts'
import { CONFIG, HOME, WINDOWS } from '../src/paths.ts'
import { openStore } from '../src/store.ts'

function agent(home: string, name: string) {
  const found = agents(home).find(candidate => candidate.name === name)
  if (!found) throw new Error(`No agent called ${name}`)
  return found
}

test('the file store gives back what it saved, in a file only the user can read', async () => {
  const store = openStore({ kind: 'file' })
  expect(await store.read()).toEqual({ apiId: undefined, apiHash: undefined, session: undefined })
  await store.save({ apiId: 7, apiHash: 'abc', session: 'secret' })
  expect(await store.read()).toEqual({ apiId: 7, apiHash: 'abc', session: 'secret' })
  if (WINDOWS) {
    // No mode bits there: the access lists have one entry, the user's, where the profile's folders have three.
    const entries = (path: string) => {
      const lines = Bun.spawnSync(['icacls', path]).stdout.toString().replace(path, '').split('\n')
      return lines.filter(line => line.includes(':(')).map(line => line.trim().replace(/^.*\\/, ''))
    }
    const user = process.env.USERNAME
    expect({ folder: entries(HOME), file: entries(join(HOME, 'secrets.json')) }).toEqual({
      folder: [`${user}:(OI)(CI)(F)`],
      file: [`${user}:(I)(F)`],
    })
  } else expect(statSync(join(HOME, 'secrets.json')).mode & 0o777).toBe(0o600)
  await store.save({ apiId: 7, apiHash: 'abc', session: '', writes: 'readonly' })
  expect(await store.read()).toEqual({ apiId: 7, apiHash: 'abc', session: undefined, writes: 'readonly' })
})

test('a config from before 0.3.1 can only keep a policy stricter than the window', () => {
  const legacy = (writes: string) => {
    writeFileSync(CONFIG, JSON.stringify({ store: { kind: 'file' }, writes }))
    return legacyWrites()
  }
  expect(['agent', 'dialog', 'draft', 'readonly', 'nonsense'].map(legacy)).toEqual([
    undefined,
    undefined,
    'draft',
    'readonly',
    undefined,
  ])
})

test('Claude Code gets its ask rules next to the settings it already has, once', async () => {
  const home = mkdtempSync(join(tmpdir(), 'opentg-claude-'))
  const settings = join(home, '.claude/settings.json')
  mkdirSync(join(home, '.claude'))
  writeFileSync(settings, JSON.stringify({ model: 'opus', permissions: { allow: ['Bash(ls *)'], ask: ['Bash(rm *)'] } }))
  const claude = agent(home, 'Claude Code')
  expect(await claude.missing()).toHaveLength(2)
  await claude.install()
  await claude.install()
  expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual({
    model: 'opus',
    permissions: { allow: ['Bash(ls *)'], ask: ['Bash(rm *)', ...GATED.map(verb => `Bash(opentg ${verb} *)`)] },
  })
  expect(readFileSync(join(home, '.claude/skills/opentg/SKILL.md'), 'utf8')).toContain('name: opentg')
  expect(await claude.missing()).toEqual([])
})

test('Codex gets one prompt rule per write command after its own rules, once', async () => {
  const home = mkdtempSync(join(tmpdir(), 'opentg-codex-'))
  const rules = join(home, '.codex/rules/default.rules')
  mkdirSync(join(home, '.codex/rules'), { recursive: true })
  writeFileSync(rules, 'prefix_rule(pattern=["git", "add"], decision="allow")')
  const codex = agent(home, 'Codex')
  await codex.install()
  await codex.install()
  expect(readFileSync(rules, 'utf8').trimEnd().split('\n')).toEqual([
    'prefix_rule(pattern=["git", "add"], decision="allow")',
    ...GATED.map(verb => `prefix_rule(pattern=["opentg", "${verb}"], decision="prompt")`),
  ])
  expect(await codex.missing()).toEqual([])
})

test('every command that sends or changes something is gated, and a draft is not', () => {
  expect(GATED).toEqual(['send', 'edit', 'delete', 'forward', 'react', 'mark-read'])
})
