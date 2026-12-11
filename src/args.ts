import { parseArgs } from 'node:util'
import { z } from 'zod'
import type { Tool } from './tools.ts'

interface Flag {
  key: string
  name: string
  type: string
  repeatable: boolean
  required: boolean
  description: string
}

function flagsOf(tool: Tool): Flag[] {
  const schema = z.toJSONSchema(tool.input)
  return Object.entries(schema.properties ?? {}).map(([key, property]) => {
    const spec = typeof property === 'object' ? property : {}
    const items = typeof spec.items === 'object' && !Array.isArray(spec.items) ? spec.items : undefined
    return {
      key,
      name: key.replaceAll('_', '-'),
      type: String(items?.type ?? spec.type),
      repeatable: spec.type === 'array',
      required: schema.required?.includes(key) ?? false,
      description: spec.description ?? '',
    }
  })
}

export function help(command: string, tool: Tool): string {
  const flags = flagsOf(tool)
  const rows = flags.map(flag => {
    const value = flag.type === 'boolean' ? '' : ` <${flag.type}>`
    const notes = [flag.required && 'required', flag.repeatable && 'repeatable', flag.description].filter(Boolean)
    return `  --${flag.name}${value}  ${notes.join('; ')}`
  })
  const required = flags.filter(flag => flag.required).map(flag => ` --${flag.name} <${flag.type}>`)
  const usage = `Usage: opentg ${command}${required.join('')} [flags]`
  return `opentg ${command}: ${tool.description}\n\n${usage}\n\n${rows.join('\n')}`
}

/** Turns `--chat-id -100 --files a --files b` into the tool's arguments; the daemon validates them. */
export function parse(tool: Tool, argv: string[]): Record<string, unknown> {
  const flags = flagsOf(tool)
  // Group and channel ids are negative, and parseArgs takes `--chat-id -100…` for a flag with no value.
  const args: string[] = []
  for (const arg of argv) {
    const flag = args.at(-1)
    if (/^-\d+$/.test(arg) && flag?.startsWith('--') && !flag.includes('=')) args[args.length - 1] = `${flag}=${arg}`
    else args.push(arg)
  }
  const options = Object.fromEntries(
    flags.map(flag => [
      flag.name,
      { type: flag.type === 'boolean' ? ('boolean' as const) : ('string' as const), multiple: flag.repeatable },
    ]),
  )
  const { values } = parseArgs({ args, options })
  const entries = flags.flatMap(flag => {
    const value = values[flag.name]
    if (value === undefined) return []
    const cast = (raw: string | boolean) => (flag.type === 'integer' ? Number(raw) : raw)
    return [[flag.key, Array.isArray(value) ? value.map(cast) : cast(value)]]
  })
  return Object.fromEntries(entries)
}
