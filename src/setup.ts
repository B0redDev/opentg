import { existsSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { renderUnicodeCompact } from 'uqr'
import { z } from 'zod'
import { chosen, named } from './agents.ts'
import { type Approval, ask as askUser } from './approval.ts'
import { type Config, legacyWrites, loadConfig, type StoreConfig, saveConfig, WritePolicy } from './config.ts'
import { CONFIG, HOME, openUrl, WINDOWS } from './paths.ts'
import { call } from './rpc.ts'
import { forget, openStore, type Secrets, type Store } from './store.ts'
import { client } from './telegram.ts'

const StoreKind = z.enum(['keychain', '1password', 'file'])
const Window = z.enum(['slip', 'chat', 'corner'])

const POLICIES: Record<WritePolicy, string> = {
  dialog: 'opentg asks you in a window before a write',
  agent: "only the agent's own prompt stands before a write",
  draft: 'agents can only leave drafts',
  readonly: 'agents can write nothing',
}
// From the strictest to the loosest: a step to the right needs the user's own yes, in the window.
const LOOSENESS: WritePolicy[] = ['readonly', 'draft', 'dialog', 'agent']

function ask(question: string, hidden = false): string {
  // Run by an agent there is no terminal: a dialog keeps the answer out of the agent's sight.
  if (!process.stdin.isTTY) {
    if (process.platform !== 'darwin') throw new Error('Run this in a terminal: it has questions for you.')
    const dialog = `display dialog (item 1 of argv) default answer "" with title "opentg" giving up after 300${hidden ? ' with hidden answer' : ''}`
    const script = ['on run argv', `text returned of (${dialog})`, 'end run'].flatMap(row => ['-e', row])
    const answer = Bun.spawnSync(['osascript', ...script, question]).stdout.toString().trim()
    if (!answer) throw new Error(`No answer to "${question}"`)
    return answer
  }
  if (hidden && WINDOWS) {
    // No stty on Windows: PowerShell reads it without echoing it.
    process.stdout.write(`${question} `)
    const read = "(New-Object PSCredential 'opentg', (Read-Host -AsSecureString)).GetNetworkCredential().Password"
    const typed = Bun.spawnSync(['powershell', '-NoProfile', '-Command', read], { stdin: 'inherit', stderr: 'inherit' })
    return typed.stdout.toString().trim()
  }
  if (hidden) Bun.spawnSync(['stty', '-echo'], { stdin: 'inherit' })
  try {
    return (prompt(question) ?? '').trim()
  } finally {
    if (hidden) {
      Bun.spawnSync(['stty', 'echo'], { stdin: 'inherit' })
      console.log()
    }
  }
}

/** Lets the user pick one of a few options; the first is the recommended one and what Enter takes. */
export function choose<T>(question: string, options: { value: T; label: string }[]): T {
  console.log(`\n${question}`)
  options.forEach((option, index) => console.log(`  ${index + 1}. ${option.label}`))
  for (;;) {
    // Bun's prompt answers null for an empty line as well as for the end of input.
    const answer = (prompt('Choice [1]:') ?? '').trim()
    const picked = options[answer === '' ? 0 : /^\d+$/.test(answer) ? Number(answer) - 1 : -1]
    if (picked) return picked.value
    console.log(`Type a number from 1 to ${options.length}, or press Enter for 1.`)
  }
}

async function keychainWorks(): Promise<boolean> {
  return Bun.secrets.get({ service: 'opentg', name: 'probe' }).then(
    () => true,
    () => false,
  )
}

async function pickStore(kind: string | undefined, flags: { vault?: string; item?: string; account?: string }) {
  const offered = [
    ...((await keychainWorks()) ? [{ value: 'keychain' as const, label: 'The system keychain' }] : []),
    ...(Bun.which('op') ? [{ value: '1password' as const, label: '1Password, through its `op` command' }] : []),
    { value: 'file' as const, label: `A file only you can read, in ${HOME}` },
  ]
  const picked = kind
    ? StoreKind.parse(kind)
    : process.stdin.isTTY
      ? choose('Where should the Telegram session be kept? Whoever has it can act as you.', offered)
      : (offered[0]?.value ?? 'file')
  if (picked !== '1password') return { kind: picked }
  const vault = flags.vault ?? (process.stdin.isTTY ? ask('1Password vault [Private]:') || 'Private' : 'Private')
  return { kind: picked, account: flags.account, vault, item: flags.item ?? 'opentg' }
}

function pickWrites(): WritePolicy {
  return choose('What should stand between an agent and a message sent as you?', [
    { value: 'dialog', label: 'A window of opentg that shows the message and waits for your Approve' },
    { value: 'agent', label: "The agent's own prompt (opentg wires it below), and nothing more" },
    { value: 'draft', label: 'Nothing is ever sent: agents can only leave drafts for you to send' },
    { value: 'readonly', label: 'Agents can read, and write nothing' },
  ])
}

function pickWindow(): Config['window'] {
  return choose('How should that window show a write?', [
    { value: 'slip', label: 'Slip: who gets it in the title, and the whole text under it' },
    { value: 'chat', label: 'Chat: the message in its chat, after the last ones there (one more read for each approval)' },
    { value: 'corner', label: 'Corner: a small card at the top right of the screen; you hold its button down to approve' },
  ])
}

async function credentials(store: Store, writes?: WritePolicy): Promise<Pick<Secrets, 'apiId' | 'apiHash'>> {
  const page = 'https://my.telegram.org/apps'
  const opening = openUrl(page) ? 'Opening' : 'Open in your browser'
  console.log(
    `\nTelegram wants every client to bring its own app. ${opening} ${page}:\ncreate one (any title, platform Desktop) and copy its api_id and api_hash here.`,
  )
  const apiId = Number(ask('api_id:'))
  const apiHash = ask('api_hash:', true)
  if (!Number.isInteger(apiId) || !/^[0-9a-f]{32}$/.test(apiHash))
    throw new Error('api_id is a number and api_hash is 32 hex characters: copy them again from the page.')
  // Saved before the login, with the policy, so a login that fails asks for neither again.
  await store.save({ apiId, apiHash, session: '', writes })
  return { apiId, apiHash }
}

export async function login(
  phone: boolean,
  store = openStore(loadConfig().store),
  writes?: WritePolicy,
): Promise<void> {
  const saved = await store.read()
  if (saved.session) throw new Error('Already logged in: run `opentg auth logout` first.')
  const policy = writes ?? saved.writes
  const known = saved.apiId && saved.apiHash ? { apiId: saved.apiId, apiHash: saved.apiHash } : undefined
  const { apiId, apiHash } = known ?? (await credentials(store, policy))
  if (known && policy !== saved.writes) await store.save({ ...known, session: '', writes: policy })
  const tg = client(apiId, apiHash)
  const twoStep = {
    password: () => ask('Two-step verification password:', true),
    invalidCodeCallback: (type: string) => console.log(`Wrong ${type}, try again.`),
  }
  // A QR code needs a terminal to be drawn in; an agent running this gets dialogs instead.
  const me = await tg.start(
    phone || !process.stdin.isTTY
      ? {
          ...twoStep,
          phone: () => ask('Phone number with country code, like +39 333 1234567:'),
          code: () => ask('Code Telegram just sent you:', true),
        }
      : {
          ...twoStep,
          qrCodeHandler: url => {
            console.clear()
            console.log(`In Telegram on your phone: Settings, Devices, Link Desktop Device. Then scan:\n`)
            console.log(renderUnicodeCompact(url))
          },
        },
  )
  await store.save({ apiId, apiHash, session: await tg.exportSession(), writes: policy })
  await tg.destroy()
  console.log(`Logged in as ${me.displayName}. The session is in ${store.where}.`)
}

export async function logout(): Promise<void> {
  const store = openStore(loadConfig().store)
  const { apiId, apiHash, writes } = await store.read()
  // A session Telegram already ended (Settings, Devices) keeps the daemon from starting: forgetting it must not need it.
  const done = await call('logout').catch(error => {
    if (!/Telegram API error 401/.test(String(error))) throw error
    return 'Telegram had already ended the session.'
  })
  console.log(done)
  // Before the daemon stops, which may be gone already: whatever happens next, `login` finds no session.
  if (apiId && apiHash) await store.save({ apiId, apiHash, session: '', writes })
  await call('stop', {}, false).catch(() => {})
}

async function loosen(from: WritePolicy, to: WritePolicy, layout: Config['window']): Promise<void> {
  const request: Approval = {
    layout,
    title: `Let agents write with "${to}"?`,
    action: 'Change',
    danger: true,
    chat: { name: 'opentg', detail: 'write policy' },
    before: [],
    subject: [],
    text: `From now on ${POLICIES[to]}.\nUntil now ${POLICIES[from]}.`,
    files: [],
    notes: [],
  }
  if (!(await askUser(request))) throw new Error('You did not approve the change: the write policy stays as it was.')
}

export async function doctor(): Promise<void> {
  if (!existsSync(CONFIG)) throw new Error('opentg is not set up yet: run `opentg setup` in a terminal.')
  const config = loadConfig()
  const checks: { ok: boolean; what: string; fix: string }[] = []
  const check = (ok: boolean, what: string, fix: string) => checks.push({ ok, what, fix })

  check(true, `Session kept in ${openStore(config.store).where}`, '')
  const status = await call('status', {}, false).catch(() => null)
  check(status !== null, status ?? 'Daemon running and logged in', '`opentg setup` logs in; any command starts the daemon')

  const writes = status === null ? null : await call('policy', {}, false).catch(() => null)
  const policy = WritePolicy.safeParse(writes).data
  const shown = policy === 'dialog' ? `${POLICIES.dialog} (${config.window})` : policy && POLICIES[policy]
  check(true, `Writes: ${shown ?? 'shown once the daemon runs'}`, '')
  const transcriber = config.transcribe ?? (Bun.which('hex') ? 'hex transcribe' : null)
  const heard = transcriber ? `Transcription with \`${transcriber}\`` : 'No speech-to-text command for voice messages'
  check(transcriber !== null, heard, `set "transcribe" in ${CONFIG} to a speech-to-text command`)

  for (const agent of chosen(config.agents)) {
    const missing = await agent.missing()
    check(!missing.length, `${agent.name} ${agent.does}`, `\`opentg setup\` wires it (${missing.join(', ')})`)
  }

  for (const { ok, what, fix } of checks) console.log(ok ? `✓ ${what}` : `✗ ${what}\n    ${fix}`)
  if (checks.some(c => !c.ok)) process.exitCode = 1
}

export async function setup(argv: string[]): Promise<void> {
  const { values: flags } = parseArgs({
    args: argv,
    options: {
      store: { type: 'string' },
      vault: { type: 'string' },
      item: { type: 'string' },
      account: { type: 'string' },
      writes: { type: 'string' },
      window: { type: 'string' },
      agents: { type: 'string' },
      phone: { type: 'boolean', default: false },
    },
  })
  // Before anything is done: a typo here must not leave a setup half made.
  const wiring = flags.agents === undefined ? undefined : named(flags.agents)
  const existing = existsSync(CONFIG) ? loadConfig() : undefined
  const picked = wiring?.map(agent => agent.id) ?? existing?.agents
  const store: StoreConfig = flags.store || !existing ? await pickStore(flags.store, flags) : existing.store
  const secrets = openStore(store)
  let saved = await secrets.read()
  // A new store takes the session along, so the login is not asked again; the old one forgets it once the new holds it.
  const previous = existing && openStore(existing.store)
  let from: Store | undefined
  if (previous && previous.where !== secrets.where && !saved.session) {
    const old = await previous.read().catch((error): Partial<Secrets> => {
      console.log(`Could not read ${previous.where} (${error instanceof Error ? error.message : error}): logging in again.`)
      return {}
    })
    if (old.apiId && old.apiHash && old.session) {
      saved = old
      from = previous
    }
  }
  // A store without a policy keeps a stricter one of a config from before 0.3.1; one with a session, else dialog.
  const current = saved.writes ?? legacyWrites() ?? (saved.session ? 'dialog' : undefined)
  const writes = flags.writes
    ? WritePolicy.parse(flags.writes)
    : (current ?? (process.stdin.isTTY ? pickWrites() : 'dialog'))
  const window = flags.window
    ? Window.parse(flags.window)
    : (existing?.window ?? (writes === 'dialog' && process.stdin.isTTY ? pickWindow() : 'slip'))
  if (current && LOOSENESS.indexOf(writes) > LOOSENESS.indexOf(current)) await loosen(current, writes, window)

  const { apiId, apiHash, session } = saved
  if (!session) {
    saveConfig({ ...existing, store, window, agents: picked })
    await login(flags.phone, secrets, writes)
  } else {
    if (from || writes !== saved.writes) {
      if (!apiId || !apiHash) throw new Error('The saved session has no api_id: run `opentg auth logout`, then `opentg setup`.')
      await secrets.save({ apiId, apiHash, session, writes })
      // The daemon reads the policy and the store when it starts: the one running has the old ones.
      await call('stop', {}, false).catch(() => {})
    }
    if (from) {
      if ((await secrets.read()).session !== session) throw new Error(`The session did not reach ${secrets.where}: it stays where it was.`)
      console.log(`The session moved to ${secrets.where}.`)
    }
    saveConfig({ ...existing, store, window, agents: picked })
    if (from)
      await forget(from).catch(error =>
        console.log(`The session is still in ${from.where} too (${error instanceof Error ? error.message : error}): remove it there by hand.`),
      )
  }

  for (const agent of wiring ?? chosen(picked)) {
    await agent.install()
    console.log(`${agent.name} now ${agent.does}.`)
  }

  // The first call starts the daemon, which reads the session from where it is kept.
  await call('status')
  await doctor()
}
