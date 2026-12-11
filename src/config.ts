import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import { CONFIG, HOME } from './paths.ts'

const StoreConfig = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('keychain') }),
  z.object({ kind: z.literal('1password'), account: z.string().optional(), vault: z.string(), item: z.string() }),
  z.object({ kind: z.literal('file') }),
])

const Config = z.object({
  /** Where the Telegram session is kept. */
  store: StoreConfig,
  /**
   * What stands between an agent and a write:
   * `dialog` opentg asks the user in a window, `agent` the agent's own prompt does,
   * `draft` only drafts can be left, `readonly` nothing can be written.
   */
  writes: z.enum(['dialog', 'agent', 'draft', 'readonly']).default('dialog'),
  /** How the approval window of `dialog` lays a write out: `slip` names who gets it and shows the whole text, `chat` shows it in the chat, after what came before, `corner` is a card in the corner of the screen, approved by holding its button. */
  window: z.enum(['slip', 'chat', 'corner']).default('slip'),
  /** Command that takes an audio file as its last argument and prints the text; default: Hex when installed. */
  transcribe: z.string().optional(),
})

export type StoreConfig = z.output<typeof StoreConfig>
export type Config = z.output<typeof Config>
export type WritePolicy = Config['writes']

export function loadConfig(): Config {
  if (!existsSync(CONFIG)) throw new Error('opentg is not set up yet: run `opentg setup` in a terminal.')
  return Config.parse(JSON.parse(readFileSync(CONFIG, 'utf8')))
}

export function saveConfig(config: Config): void {
  mkdirSync(HOME, { recursive: true, mode: 0o700 })
  writeFileSync(CONFIG, `${JSON.stringify(config, null, 2)}\n`)
}
