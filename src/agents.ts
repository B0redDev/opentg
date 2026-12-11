import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import ompApproval from '../agent/omp-approval.ts.txt' with { type: 'text' }
import skill from '../agent/SKILL.md' with { type: 'text' }
import { commandOf, toolList } from './tools.ts'

/** The commands an agent may run only after the user said yes. */
export const GATED = toolList.filter(([, tool]) => tool.write && !tool.unprompted).map(([name]) => commandOf(name))

export interface Agent {
  name: string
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

function place(files: Shipped[]): void {
  for (const file of files.filter(stale)) {
    mkdirSync(dirname(file.path), { recursive: true })
    writeFileSync(file.path, file.content)
  }
}

const OmpPatterns = z.object({ value: z.array(z.looseObject({ match: z.string() })) })

function omp(home: string): Agent {
  const files = [
    { path: join(home, '.omp/agent/extensions/opentg-approval.ts'), content: ompApproval },
    { path: join(home, '.agents/skills/opentg/SKILL.md'), content: skill },
  ]
  const config = async (...args: string[]) => {
    const proc = Bun.spawn(['omp', 'config', ...args], { stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (code !== 0) throw new Error(`omp config ${args[0]}: ${err.trim() || out.trim()}`)
    return out
  }
  const rules = async () => {
    const current = OmpPatterns.parse(JSON.parse(await config('get', 'bash.patterns', '--json'))).value
    const wanted = GATED.map(verb => `*opentg ${verb}*`)
    return { current, absent: wanted.filter(match => !current.some(rule => rule.match === match)) }
  }
  return {
    name: 'omp',
    found: () => Bun.which('omp') !== null,
    async install() {
      place(files)
      const { current, absent } = await rules()
      if (!absent.length) return
      const next = [...absent.map(match => ({ match, approval: 'prompt' })), ...current]
      await config('set', 'bash.patterns', JSON.stringify(next))
    },
    async missing() {
      const { absent } = await rules()
      return [...files.filter(stale).map(file => file.path), ...(absent.length ? ['approval rules in bash.patterns'] : [])]
    },
  }
}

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
    name: 'Claude Code',
    found: () => Bun.which('claude') !== null,
    async install() {
      place(files)
      const { current, absent } = read()
      if (!absent.length) return
      current.permissions.ask.push(...absent)
      mkdirSync(dirname(settings), { recursive: true })
      writeFileSync(settings, `${JSON.stringify(current, null, 2)}\n`)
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
    name: 'Codex',
    found: () => Bun.which('codex') !== null,
    async install() {
      place(files)
      const { current, absent } = read()
      if (!absent.length) return
      mkdirSync(dirname(rules), { recursive: true })
      const separator = current && !current.endsWith('\n') ? '\n' : ''
      writeFileSync(rules, `${current}${separator}${absent.join('\n')}\n`)
    },
    async missing() {
      const { absent } = read()
      return [...files.filter(stale).map(file => file.path), ...(absent.length ? [`prompt rules in ${rules}`] : [])]
    },
  }
}

export function agents(home = homedir()): Agent[] {
  return [omp(home), claude(home), codex(home)]
}
