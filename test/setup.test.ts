import { expect, spyOn, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { agents, chosen, GATED, named, type OmpConfig } from '../src/agents.ts'
import { legacyWrites } from '../src/config.ts'
import { CONFIG, HOME, openUrl, WINDOWS } from '../src/paths.ts'
import { choose } from '../src/setup.ts'
import { openStore } from '../src/store.ts'

test.if(process.platform === 'linux')('without xdg-open, WSL opens the address in Windows; with nothing, says so', () => {
  const bin = mkdtempSync(join(tmpdir(), 'opentg-bin-'))
  writeFileSync(join(bin, 'explorer.exe'), '#!/bin/sh\n', { mode: 0o755 })
  const spawn = spyOn(Bun, 'spawn').mockImplementation((() => ({})) as never)
  const path = process.env.PATH
  try {
    process.env.PATH = bin
    expect(openUrl('https://my.telegram.org/apps')).toBe(true)
    expect(spawn.mock.calls[0]?.[0]).toEqual([join(bin, 'explorer.exe'), 'https://my.telegram.org/apps'])
    process.env.PATH = join(bin, 'empty')
    expect(openUrl('https://my.telegram.org/apps')).toBe(false)
    expect(spawn).toHaveBeenCalledTimes(1)
  } finally {
    process.env.PATH = path
    spawn.mockRestore()
  }
})

function agent(home: string, name: string, omp?: OmpConfig) {
  const found = agents(home, omp).find(candidate => candidate.name === name)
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
  expect(GATED).toEqual(['send', 'edit', 'delete', 'unschedule', 'forward', 'react', 'mark-read'])
})

test("Cursor gets opentg's MCP server next to the ones it has, once", async () => {
  const home = mkdtempSync(join(tmpdir(), 'opentg-cursor-'))
  const file = join(home, '.cursor/mcp.json')
  mkdirSync(join(home, '.cursor'))
  writeFileSync(file, JSON.stringify({ mcpServers: { codegraph: { command: 'codegraph' } }, other: 1 }))
  const cursor = agent(home, 'Cursor')
  expect(await cursor.missing()).toEqual([expect.stringContaining(file)])
  await cursor.install()
  await cursor.install()
  const { mcpServers, other } = JSON.parse(readFileSync(file, 'utf8'))
  expect(other).toBe(1)
  expect(mcpServers.codegraph).toEqual({ command: 'codegraph' })
  expect(mcpServers.telegram.args.at(-1)).toBe('mcp')
  expect(isAbsolute(mcpServers.telegram.command)).toBe(true)
  expect(mcpServers.telegram.env).toEqual({ PATH: process.env.PATH ?? '', OPENTG_HOME: HOME })
  expect(backups(join(home, '.cursor'), 'mcp.json')).toHaveLength(1)
  expect(await cursor.missing()).toEqual([])
  const stale = { command: '/nope' }
  const elsewhere = { env: { ...mcpServers.telegram.env, OPENTG_HOME: join(home, 'other-profile') } }
  const joined = { args: [mcpServers.telegram.args.join(' ')] }
  for (const change of [stale, elsewhere, joined]) {
    writeFileSync(file, JSON.stringify({ mcpServers: { telegram: { ...mcpServers.telegram, ...change } } }))
    expect(await cursor.missing()).not.toEqual([])
  }
})

test('Claude Desktop is found by its folder, and gets its config file there', async () => {
  const home = mkdtempSync(join(tmpdir(), 'opentg-desktop-'))
  const dir = join(
    home,
    process.platform === 'darwin' ? 'Library/Application Support/Claude' : WINDOWS ? 'AppData/Roaming/Claude' : '.config/Claude',
  )
  expect(agent(home, 'Claude Desktop').found()).toBe(false)
  mkdirSync(dir, { recursive: true })
  const desktop = agent(home, 'Claude Desktop')
  expect(desktop.found()).toBe(true)
  await desktop.install()
  expect(JSON.parse(readFileSync(join(dir, 'claude_desktop_config.json'), 'utf8')).mcpServers.telegram.args.at(-1)).toBe('mcp')
})

const backups = (dir: string, name: string) =>
  readdirSync(dir)
    .filter(file => file.startsWith(`${name}.`) && file.endsWith('.bak'))
    .map(file => readFileSync(join(dir, file), 'utf8'))

test('files opentg overwrites are kept beside the new ones', async () => {
  const home = mkdtempSync(join(tmpdir(), 'opentg-backup-'))
  const claude = join(home, '.claude')
  const codex = join(home, '.codex')
  mkdirSync(join(claude, 'skills/opentg'), { recursive: true })
  mkdirSync(join(codex, 'rules'), { recursive: true })
  const settings = JSON.stringify({ model: 'opus' })
  writeFileSync(join(claude, 'settings.json'), settings)
  writeFileSync(join(claude, 'skills/opentg/SKILL.md'), 'my own skill')
  writeFileSync(join(codex, 'rules/default.rules'), 'prefix_rule(pattern=["ls"], decision="allow")\n')
  await agent(home, 'Claude Code').install()
  await agent(home, 'Codex').install()
  expect(backups(claude, 'settings.json')).toEqual([settings])
  expect(backups(join(claude, 'skills/opentg'), 'SKILL.md')).toEqual(['my own skill'])
  expect(backups(join(codex, 'rules'), 'default.rules')).toEqual(['prefix_rule(pattern=["ls"], decision="allow")\n'])
  // Nothing changes on a second run, so nothing is copied again.
  await agent(home, 'Claude Code').install()
  expect(backups(claude, 'settings.json')).toHaveLength(1)
})

test('--agents takes exact names, or none alone', () => {
  const all = agents(tmpdir())
  expect(named('omp, Claude', all).map(candidate => candidate.id)).toEqual(['omp', 'claude'])
  expect(named('none', all)).toEqual([])
  for (const list of ['c', 'cod', '', 'omp,', 'none,omp', 'claude code']) {
    expect(() => named(list, all)).toThrow('--agents takes')
  }
})

test('setup and doctor keep to the agents picked and still there, and without a pick take the ones found', () => {
  const home = mkdtempSync(join(tmpdir(), 'opentg-chosen-'))
  mkdirSync(join(home, '.cursor'))
  const all = agents(home)
  expect(chosen(['cursor', 'claude-desktop'], all).map(candidate => candidate.id)).toEqual(['cursor'])
  expect(chosen([], all)).toEqual([])
  expect(chosen(undefined, all).map(candidate => candidate.id)).toContain('cursor')
  expect(chosen(undefined, all).map(candidate => candidate.id)).not.toContain('claude-desktop')
})

test('a choice that is no option is asked again; Enter takes the first', () => {
  const answers = ['x', '0', '3', '1.5', '2', '']
  const asked = spyOn(globalThis, 'prompt').mockImplementation(() => answers.shift() ?? null)
  const shown = spyOn(console, 'log').mockImplementation(() => {})
  try {
    const options = [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ]
    expect(choose('Which?', options)).toBe('b')
    expect(asked).toHaveBeenCalledTimes(5)
    expect(choose('Which?', options)).toBe('a')
  } finally {
    asked.mockRestore()
    shown.mockRestore()
  }
})

function fakeOmp(stored: unknown[], dir = mkdtempSync(join(tmpdir(), 'opentg-omp-')), project: unknown[] = []) {
  const sets: unknown[][] = []
  const config: OmpConfig = async (...args) => {
    if (args[0] === 'get') return JSON.stringify({ key: 'bash.patterns', value: [...project, ...stored] })
    if (args[0] === 'list') return JSON.stringify({ 'bash.patterns': { value: stored } })
    if (args[0] === 'set') {
      stored = JSON.parse(args[2] ?? '[]')
      sets.push(stored)
      return ''
    }
    return `${dir}\n`
  }
  return { config, sets, dir, rules: () => stored }
}

test("omp: the rules of the folder setup runs in are not copied into the user's own", async () => {
  const project = [{ match: 'make *', approval: 'allow' }]
  const omp = fakeOmp([], undefined, project)
  await agent(mkdtempSync(join(tmpdir(), 'opentg-omp-home-')), 'omp', omp.config).install()
  expect(omp.rules()).toEqual(GATED.map(verb => ({ match: `*opentg ${verb}*`, approval: 'prompt' })))
})

test("omp: the user's own rule denying a write stays ahead of opentg's prompt", async () => {
  const deny = { match: '*opentg delete*', approval: 'deny' }
  const omp = fakeOmp([{ match: '*opentg*', approval: 'allow' }, deny])
  await agent(mkdtempSync(join(tmpdir(), 'opentg-omp-home-')), 'omp', omp.config).install()
  expect(omp.rules()[0]).toEqual(deny)
  expect(omp.rules()).not.toContainEqual({ match: '*opentg delete*', approval: 'prompt' })
})

const prompts = GATED.map(verb => ({ match: `*opentg ${verb}*`, approval: 'prompt' }))

test('omp: an allow rule ahead of the approval rules is found, and the rules move in front of it', async () => {
  const allowed = [
    { match: 'git *', approval: 'allow' },
    { match: '*opentg*', approval: 'allow' },
  ]
  const omp = fakeOmp([...allowed, ...prompts])
  writeFileSync(join(omp.dir, 'config.yml'), 'bash: {}\n')
  const wired = agent(mkdtempSync(join(tmpdir(), 'opentg-omp-home-')), 'omp', omp.config)
  expect(await wired.missing()).toContain('an allow rule in bash.patterns comes before them')
  await wired.install()
  expect(omp.rules()).toEqual([...prompts, ...allowed])
  expect(backups(omp.dir, 'config.yml')).toEqual(['bash: {}\n'])
  expect(await wired.missing()).toEqual([])
})

test('omp: rules that allow other commands change nothing, and an allow with the same match is not ours', async () => {
  const home = mkdtempSync(join(tmpdir(), 'opentg-omp-home-'))
  const elsewhere = [
    { match: 'opentg chats*', approval: 'allow' },
    { path: '/work', patterns: [{ match: '*', approval: 'allow' }] },
  ]
  const fine = fakeOmp([...prompts, ...elsewhere])
  await agent(home, 'omp', fine.config).install()
  expect(fine.sets).toEqual([])
  expect(existsSync(join(fine.dir, 'config.yml'))).toBe(false)

  const loose = fakeOmp([{ match: '*opentg send*', approval: 'allow' }])
  await agent(home, 'omp', loose.config).install()
  expect(loose.rules()).toEqual([...prompts, { match: '*opentg send*', approval: 'allow' }])
})
