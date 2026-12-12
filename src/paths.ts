import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'

// Set by the release build; a checkout has none.
declare const OPENTG_BUILD: string | undefined

export const WINDOWS = process.platform === 'win32'

function home(): string {
  if (process.platform === 'darwin') return join(homedir(), 'Library/Application Support/opentg')
  if (WINDOWS) return join(process.env.APPDATA ?? join(homedir(), 'AppData/Roaming'), 'opentg')
  return join(process.env.XDG_STATE_HOME ?? join(homedir(), '.local/state'), 'opentg')
}

/** Everything opentg keeps: its config, the daemon's socket and logs, and the secrets when they live in a file. */
export const HOME = process.env.OPENTG_HOME ?? home()
export const CONFIG = join(HOME, 'config.json')
export const SOCKET = join(HOME, 'daemon.sock')
export const LOG = join(HOME, 'daemon.log')
export const WRITES = join(HOME, 'writes.log')
export const DOWNLOADS = join(homedir(), 'Downloads/opentg')

/** Makes HOME, for this user alone: mode 700, and on Windows, which has no modes, an access list of that one user. */
export function makeHome(): void {
  mkdirSync(HOME, { recursive: true, mode: 0o700 })
  if (!WINDOWS) return
  const { USERDOMAIN, USERNAME } = process.env
  const user = USERDOMAIN && USERNAME ? `${USERDOMAIN}\\${USERNAME}` : userInfo().username
  // Drops what the folder inherits (outside the profile, every user of the machine) and gives the files in it the
  // same list: the socket and secrets.json. Done each time, as a folder made earlier has the list it was made with.
  // ponytail: a folder another user made first keeps the rights they gave themselves; check its owner if that matters.
  const done = Bun.spawnSync(['icacls', HOME, '/inheritance:r', '/grant:r', `${user}:(OI)(CI)F`], { windowsHide: true })
  if (done.exitCode === 0) return
  const why = (done.stdout.toString() + done.stderr.toString()).trim()
  throw new Error(`Could not keep ${HOME} to ${user} alone, so nothing is stored there: ${why}`)
}

/** The command that opens an address in the user's browser. */
export const OPEN = process.platform === 'darwin' ? ['open'] : WINDOWS ? ['explorer'] : ['xdg-open']

/** How to start this same program again: a release is one binary, a checkout is bun plus the entry file. */
export const SELF = /^(\/\$bunfs\/|B:[\\/]~BUN[\\/])/.test(Bun.main) ? [process.execPath] : [process.execPath, Bun.main]

/** Changes whenever the code or the config does: a daemon started before the change runs a stale one. */
export function build(): string {
  const config = existsSync(CONFIG) ? statSync(CONFIG).mtimeMs : 0
  if (typeof OPENTG_BUILD === 'string') return `${OPENTG_BUILD}:${config}`
  const sources = readdirSync(import.meta.dir).map(file => join(import.meta.dir, file))
  const files = [...sources, join(import.meta.dir, '../bun.lock')]
  return `${Math.max(...files.map(file => statSync(file).mtimeMs))}:${config}`
}
