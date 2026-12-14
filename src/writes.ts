import { existsSync, readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { WRITES } from './paths.ts'
import { day, plain, UNTRUSTED } from './telegram.ts'
import { commandOf } from './tools.ts'

const STATUSES = ['attempt', 'sent', 'denied', 'failed'] as const
const current = z.object({
  at: z.string(),
  tool: z.string(),
  chat_id: z.number(),
  messages: z.number(),
  status: z.enum(STATUSES),
  detail: z.string(),
})
// Before v0.3.2 a line held only what the write returned.
const legacy = z.object({ at: z.string(), tool: z.string(), result: z.string() })

type Entry = { at: Date; tool: string; chat?: number; messages?: number; status: (typeof STATUSES)[number]; detail: string }

function entry(line: string): Entry | undefined {
  let json: unknown
  try {
    json = JSON.parse(line)
  } catch {
    return undefined
  }
  const now = current.safeParse(json)
  const old = legacy.safeParse(json)
  const found = now.success
    ? { ...now.data, chat: now.data.chat_id }
    : old.success
      ? { ...old.data, status: 'sent' as const, detail: old.data.result }
      : undefined
  const at = new Date(found?.at ?? NaN)
  return found && !Number.isNaN(at.getTime()) ? { ...found, at } : undefined
}

const HELP = `opentg writes: what was written as you, newest last.

Usage: opentg writes [flags]

  --since <YYYY-MM-DD>  only from that local day on
  --status <status>  only ${STATUSES.join(', ')}
  --chat-id <integer>  only that chat
  --limit <integer>  the newest N writes, 1 to 1000; default 50`

/** The log of what was written as the user, oldest first: what was tried, sent, denied or failed. */
export function writes(argv: string[]): string {
  // parseArgs takes a negative id (a group's) after --chat-id for another flag.
  const joined = argv.reduce<string[]>(
    (all, arg) => (all.at(-1) === '--chat-id' && /^-\d+$/.test(arg) ? [...all.slice(0, -1), `--chat-id=${arg}`] : [...all, arg]),
    [],
  )
  const { values } = parseArgs({
    args: joined,
    options: {
      since: { type: 'string' },
      status: { type: 'string' },
      'chat-id': { type: 'string' },
      limit: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) return HELP
  const since = values.since
  if (since !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(since) || day(since).toLocaleString('sv').slice(0, 10) !== since))
    throw new Error('--since takes a day like 2026-12-24')
  const status = values.status
  if (status !== undefined && !(STATUSES as readonly string[]).includes(status))
    throw new Error(`--status takes ${STATUSES.join(', ')}, not "${status}".`)
  const rawChat = values['chat-id']
  if (rawChat !== undefined && (!/^-?\d+$/.test(rawChat) || !Number.isSafeInteger(Number(rawChat))))
    throw new Error(`--chat-id takes a whole number, not "${rawChat}".`)
  const rawLimit = values.limit ?? '50'
  const limit = Number(rawLimit)
  if (!/^\d+$/.test(rawLimit) || limit < 1 || limit > 1000)
    throw new Error(`--limit takes a whole number from 1 to 1000, not "${rawLimit}".`)

  if (!existsSync(WRITES)) return 'Nothing has been written yet.'
  const from = since === undefined ? 0 : day(since).getTime()
  const rows = readFileSync(WRITES, 'utf8')
    .split('\n')
    .flatMap(line => entry(line) ?? [])
    .filter(
      e =>
        e.at.getTime() >= from &&
        (status === undefined || e.status === status) &&
        (rawChat === undefined || e.chat === Number(rawChat)),
    )
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(-limit)
    .map(e =>
      [
        e.at.toLocaleString('sv').slice(0, 16),
        e.status,
        commandOf(e.tool),
        e.chat ?? '',
        e.messages ?? '',
        e.detail,
      ]
        .map(cell => plain(String(cell)))
        .join('\t'),
    )
  return rows.length ? `${UNTRUSTED}at\tstatus\tcommand\tchat\tmessages\tdetail\n${rows.join('\n')}` : 'No writes match.'
}
