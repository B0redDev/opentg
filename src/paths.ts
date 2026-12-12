import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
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

// Replaces the folder's whole access list with one entry, the user's, which the files in it inherit (the socket,
// secrets.json): nothing inherited from above, nothing left of a list it was made with.
const OWNER_ONLY = `
$ErrorActionPreference = 'Stop'
$list = New-Object System.Security.AccessControl.DirectorySecurity
$list.SetAccessRuleProtection($true, $false)
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule($me, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')
$list.AddAccessRule($rule)
(Get-Item -LiteralPath $env:OPENTG_KEEP -Force).SetAccessControl($list)`

/** Makes HOME, for this user alone: mode 700, and on Windows, which has no modes, an access list of that one user. */
export function makeHome(): void {
  mkdirSync(HOME, { recursive: true, mode: 0o700 })
  if (!WINDOWS) return
  // Checked each time, as a folder made earlier has the list it was made with: icacls answers in milliseconds, and
  // PowerShell, which takes a second, runs only until the list is one entry of the folder's own.
  const list = Bun.spawnSync(['icacls', HOME], { windowsHide: true }).stdout.toString()
  if (list.match(/:\(/g)?.length === 1 && list.includes(':(OI)(CI)(F)')) return
  // The path goes by the environment, not in the script.
  // ponytail: a folder another user owns can be given back its old list by them; check the owner if that matters.
  const done = Bun.spawnSync(['powershell', '-NoProfile', '-NonInteractive', '-Command', OWNER_ONLY], {
    env: { ...process.env, OPENTG_KEEP: HOME },
    windowsHide: true,
  })
  if (done.exitCode === 0) return
  const why = (done.stdout.toString() + done.stderr.toString()).trim()
  throw new Error(`Could not keep ${HOME} to you alone, so nothing is stored there: ${why}`)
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
