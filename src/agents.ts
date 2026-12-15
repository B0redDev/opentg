import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import ompApproval from '../agent/omp-approval.ts.txt' with { type: 'text' }
import skill from '../agent/SKILL.md' with { type: 'text' }
import { HOME, launcher } from './paths.ts'
import { commandOf, toolList } from './tools.ts'

/** The commands an agent may run only after the user said yes. */
export const GATED = toolList.filter(([, tool]) => tool.write && !tool.unprompted).map(([name]) => commandOf(name))

export interface Agent {
  /** What `--agents` calls it. */
  id: string
  name: string
  /** What a wired agent does, after its name: "… asks you before every write". */
  does: string
  found(): boolean
  /** Makes the agent ask before every gated command, and teaches it the CLI. */
  install(): Promise<void>
  /** What `install` would still have to do; empty when the agent is wired. */
  missing(): Promise<string[]>
}

interface Shipped {
  path: string
  content: string
}

const stale = ({ path, content }: Shipped) => !existsSync(path) || readFileSync(path, 'utf8') !== content

const backup = (path: string) => `${path}.${Date.now()}.bak`

/** Writes a file the user may have edited, keeping what was there beside it. */
function put(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  if (existsSync(path)) copyFileSync(path, backup(path))
  writeFileSync(path, content)
}

function place(files: Shipped[]): void {
  for (const file of files.filter(stale)) put(file.path, file.content)
}

/** `omp config …`, which prints what it was asked and fails with its own message. */
export type OmpConfig = (...args: string[]) => Promise<string>

const ompConfig: OmpConfig = async (...args) => {
  const proc = Bun.spawn(['omp', 'config', ...args], { stdout: 'pipe', stderr: 'pipe' })
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code !== 0) throw new Error(`omp config ${args[0]}: ${err.trim() || out.trim()}`)
  return out
}

// Entries scoped to a folder (`{ path, patterns }`) have no `match`: they are kept as they are.
const OmpPatterns = z.object({
  value: z.array(z.looseObject({ match: z.string().optional(), approval: z.string().optional() })),
})

/** omp's own matching: `*` is the only wildcard, the whole command must match, and runs of spaces count as one. */
function globMatches(glob: string, command: string): boolean {
  const parts = glob.trim().replace(/\s+/g, ' ').split('*')
  return new RegExp(`^${parts.map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(command)
}

function omp(home: string, config: OmpConfig): Agent {
  const files = [
    { path: join(home, '.omp/agent/extensions/opentg-approval.ts'), content: ompApproval },
    { path: join(home, '.agents/skills/opentg/SKILL.md'), content: skill },
  ]
  const wanted = GATED.map(verb => `*opentg ${verb}*`)
  type Rule = { match?: string; approval?: string }
  const ours = (rule: Rule) => rule.approval === 'prompt' && rule.match !== undefined && wanted.includes(rule.match)
  // Any rule that can match an opentg write, not only one written like ours (`opentg send --chat-id 42 *`, `*`).
  const touches = (rule: Rule) =>
    rule.match !== undefined &&
    (rule.match.includes('opentg') || GATED.some(verb => globMatches(rule.match ?? '', `opentg ${verb} --chat-id 1`)))
  const rules = async () => {
    const current = OmpPatterns.parse(JSON.parse(await config('get', 'bash.patterns', '--json'))).value
    const absent = wanted.filter(match => !current.some(rule => rule.match === match && rule.approval !== 'allow'))
    // The first rule that matches a command decides: an allow rule ahead of ours lets the command through unasked.
    const firstOurs = current.findIndex(ours)
    const shadowed = current.filter(
      (rule, index) => rule.approval === 'allow' && touches(rule) && (firstOurs === -1 || index < firstOurs),
    )
    return { absent, shadowed }
  }
  return {
    id: 'omp',
    name: 'omp',
    does: 'asks you before every write, and has the opentg skill',
    found: () => Bun.which('omp') !== null,
    async install() {
      place(files)
      const { absent, shadowed } = await rules()
      if (!absent.length && !shadowed.length) return
      // `get` merges the rules of the folder it runs in: rewrite only the user's own (global) ones.
      const listed = z.record(z.string(), z.unknown()).parse(JSON.parse(await config('list', '--scope', 'global', '--json')))
      const global = listed['bash.patterns'] === undefined ? [] : OmpPatterns.parse(listed['bash.patterns']).value
      // A rule of the user's that denies an opentg write is stricter than ours: it stays in front.
      const denied = global.filter(rule => rule.approval === 'deny' && touches(rule))
      const prompts = wanted.filter(match => !denied.some(rule => rule.match === match)).map(match => ({ match, approval: 'prompt' }))
      const next = [...denied, ...prompts, ...global.filter(rule => !ours(rule) && !denied.includes(rule))]
      const dir = (await config('path')).trim()
      // omp reads config.yml, or config.yaml when there is no .yml.
      const settings = [join(dir, 'config.yml'), join(dir, 'config.yaml')].find(path => existsSync(path))
      if (settings) copyFileSync(settings, backup(settings))
      await config('set', 'bash.patterns', JSON.stringify(next))
    },
    async missing() {
      const { absent, shadowed } = await rules()
      return [
        ...files.filter(stale).map(file => file.path),
        ...(absent.length ? ['approval rules in bash.patterns'] : []),
        ...(shadowed.length ? ['an allow rule in bash.patterns comes before them'] : []),
      ]
    },
  }
}

// Claude Code and Codex rank ask (prompt) over allow whatever the order, so only omp needs a shadowing check.
const ClaudeSettings = z.looseObject({
  permissions: z.looseObject({ ask: z.array(z.string()).default([]) }).default({ ask: [] }),
})

function claude(home: string): Agent {
  const settings = join(home, '.claude/settings.json')
  const files = [{ path: join(home, '.claude/skills/opentg/SKILL.md'), content: skill }]
  const read = () => {
    const current = ClaudeSettings.parse(existsSync(settings) ? JSON.parse(readFileSync(settings, 'utf8')) : {})
    const wanted = GATED.map(verb => `Bash(opentg ${verb} *)`)
    return { current, absent: wanted.filter(rule => !current.permissions.ask.includes(rule)) }
  }
  return {
    id: 'claude',
    name: 'Claude Code',
    does: 'asks you before every write, and has the opentg skill',
    found: () => Bun.which('claude') !== null,
    async install() {
      place(files)
      const { current, absent } = read()
      if (!absent.length) return
      current.permissions.ask.push(...absent)
      put(settings, `${JSON.stringify(current, null, 2)}\n`)
    },
    async missing() {
      const { absent } = read()
      return [...files.filter(stale).map(file => file.path), ...(absent.length ? [`ask rules in ${settings}`] : [])]
    },
  }
}

function codex(home: string): Agent {
  const rules = join(home, '.codex/rules/default.rules')
  const files = [{ path: join(home, '.codex/skills/opentg/SKILL.md'), content: skill }]
  const read = () => {
    const current = existsSync(rules) ? readFileSync(rules, 'utf8') : ''
    const wanted = GATED.map(verb => `prefix_rule(pattern=["opentg", "${verb}"], decision="prompt")`)
    return { current, absent: wanted.filter(rule => !current.includes(rule)) }
  }
  return {
    id: 'codex',
    name: 'Codex',
    does: 'asks you before every write, and has the opentg skill',
    found: () => Bun.which('codex') !== null,
    async install() {
      place(files)
      const { current, absent } = read()
      if (!absent.length) return
      const separator = current && !current.endsWith('\n') ? '\n' : ''
      put(rules, `${current}${separator}${absent.join('\n')}\n`)
    },
    async missing() {
      const { absent } = read()
      return [...files.filter(stale).map(file => file.path), ...(absent.length ? [`prompt rules in ${rules}`] : [])]
    },
  }
}

const McpConfig = z.looseObject({ mcpServers: z.record(z.string(), z.unknown()).default({}) })

// The server is named `telegram`: omp's approval extension matches `mcp__telegram_`.
function mcpClient(id: string, name: string, dir: string): Agent {
  const file = join(dir, id === 'cursor' ? 'mcp.json' : 'claude_desktop_config.json')
  const read = () => McpConfig.parse(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {})
  const [command = '', ...args] = launcher()
  const wanted = { command, args: [...args, 'mcp'] }
  const wired = () => {
    const entry = z
      .looseObject({ command: z.string(), args: z.array(z.string()), env: z.looseObject({ OPENTG_HOME: z.string() }) })
      .safeParse(read().mcpServers.telegram)
    return (
      entry.success &&
      entry.data.command === wanted.command &&
      JSON.stringify(entry.data.args) === JSON.stringify(wanted.args) &&
      entry.data.env.OPENTG_HOME === HOME
    )
  }
  return {
    id,
    name,
    does: "runs opentg's MCP server; opentg shows its writes in its window",
    found: () => existsSync(dir),
    async install() {
      if (wired()) return
      const current = read()
      // A GUI app starts servers with a minimal PATH, where the daemon would not find `op` or `hex`, and without
      // the terminal's environment, so the profile travels in the entry.
      current.mcpServers.telegram = { ...wanted, env: { PATH: process.env.PATH ?? '', OPENTG_HOME: HOME } }
      put(file, `${JSON.stringify(current, null, 2)}\n`)
    },
    async missing() {
      return wired() ? [] : [`a "telegram" server in ${file}`]
    },
  }
}

const claudeDesktop = (home: string) =>
  process.platform === 'darwin'
    ? join(home, 'Library/Application Support/Claude')
    : process.platform === 'win32'
      ? join(home === homedir() && process.env.APPDATA ? process.env.APPDATA : join(home, 'AppData/Roaming'), 'Claude')
      : join(home, '.config/Claude')

export function agents(home = homedir(), config: OmpConfig = ompConfig): Agent[] {
  return [
    omp(home, config),
    claude(home),
    codex(home),
    mcpClient('claude-desktop', 'Claude Desktop', claudeDesktop(home)),
    mcpClient('cursor', 'Cursor', join(home, '.cursor')),
  ]
}

/** The agents a `--agents` list names: exact ids, or `none` alone. */
export function named(list: string, all = agents()): Agent[] {
  const ids = list.split(',').map(id => id.trim().toLowerCase())
  const unknown = ids.filter(id => id !== 'none' && !all.some(agent => agent.id === id))
  if (unknown.length || (ids.includes('none') && ids.length > 1))
    throw new Error(`--agents takes ${all.map(agent => agent.id).join(', ')}, or none alone; not "${list}".`)
  return all.filter(agent => ids.includes(agent.id))
}

/** The agents a later setup wires and doctor checks: the ones picked with `--agents`, else every one; found only. */
export function chosen(ids: string[] | undefined, all = agents()): Agent[] {
  return all.filter(agent => (!ids || ids.includes(agent.id)) && agent.found())
}
