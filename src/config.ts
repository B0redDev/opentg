import { existsSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { CONFIG, writePrivate } from './paths.ts'

const StoreConfig = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('keychain') }),
  z.object({ kind: z.literal('1password'), account: z.string().optional(), vault: z.string(), item: z.string() }),
  z.object({ kind: z.literal('file') }),
])

/**
 * What stands between an agent and a write:
 * `dialog` opentg asks the user in a window, `agent` the agent's own prompt does,
 * `draft` only drafts can be left, `readonly` nothing can be written.
 * It is kept with the session, not here: a file the agent can edit must not loosen it.
 */
export const WritePolicy = z.enum(['dialog', 'agent', 'draft', 'readonly'])

const Config = z.object({
  /** Where the Telegram session is kept. */
  store: StoreConfig,
  /** How the approval window of `dialog` lays a write out: `slip` names who gets it and shows the whole text, `chat` shows it in the chat, after what came before, `corner` is a card in the corner of the screen, approved by holding its button. */
  window: z.enum(['slip', 'chat', 'corner']).default('slip'),
  /** Command that takes an audio file as its last argument and prints the text; default: Hex when installed. */
  transcribe: z.string().optional(),
  /** The agents picked with `--agents`; when absent, every agent found. */
  agents: z.array(z.string()).optional(),
})

export type StoreConfig = z.output<typeof StoreConfig>
export type Config = z.output<typeof Config>
export type WritePolicy = z.output<typeof WritePolicy>

export function loadConfig(): Config {
  if (!existsSync(CONFIG)) throw new Error('opentg is not set up yet: run `opentg setup` in a terminal.')
  return Config.parse(JSON.parse(readFileSync(CONFIG, 'utf8')))
}

/**
 * The policy a config from before 0.3.1 set, when it is stricter than `dialog`: a store that has no policy yet
 * keeps it. A looser one is ignored, since anyone could have written it there.
 */
export function legacyWrites(): 'draft' | 'readonly' | undefined {
  if (!existsSync(CONFIG)) return undefined
  const legacy = z.object({ writes: z.enum(['draft', 'readonly']).optional().catch(undefined) })
  return legacy.parse(JSON.parse(readFileSync(CONFIG, 'utf8'))).writes
}

export function saveConfig(config: Config): void {
  writePrivate(CONFIG, `${JSON.stringify(config, null, 2)}\n`)
}
