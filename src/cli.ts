#!/usr/bin/env bun
import pkg from '../package.json'
import { help, parse, wantsHelp } from './args.ts'
import { serve } from './daemon.ts'
import { mcp } from './mcp.ts'
import { call } from './rpc.ts'
import { doctor, login, logout, setup } from './setup.ts'
import { connect } from './telegram.ts'
import { commandOf, type Tool, toolList } from './tools.ts'
import { writes } from './writes.ts'

const summary = ([name, tool]: [string, Tool]) =>
  `  opentg ${commandOf(name).padEnd(11)}${tool.description.split(/[:.]/)[0]}`

const USAGE = `opentg ${pkg.version}: your own Telegram account from the command line, for you and your agents

Setup
  opentg setup         first run: where to keep the session, login, your agents, checks.
                       Run it again with a flag to change one thing:
                         --store keychain|1password|file (the session moves along)
                         --writes dialog|agent|draft|readonly
                         --window slip|chat|corner (how the approval window looks)
                         --agents omp,claude,codex,claude-desktop,cursor|none    --phone (log in without a QR code)
  opentg doctor        check that everything is in place, and say how to fix what is not
  opentg writes        what was written as you, newest last (--since, --status, --chat-id, --limit)
  opentg auth login    log in by QR code (--phone: by phone number and code)
  opentg auth status   who the daemon is connected as
  opentg auth logout   end the Telegram session and forget it
  opentg daemon stop   stop the daemon; the next command starts it again

Reading
${toolList.filter(([, tool]) => !tool.write).map(summary).join('\n')}

Writing
${toolList.filter(([, tool]) => tool.write).map(summary).join('\n')}

Every command takes its arguments as flags: \`opentg send --help\`. \`--text -\` reads the text from stdin.
\`opentg mcp\` serves the same tools to MCP clients.`

async function run(name: string, tool: Tool): Promise<void> {
  const argv = process.argv.slice(3)
  if (wantsHelp(tool, argv)) {
    console.log(help(commandOf(name), tool))
    return
  }
  const args = parse(tool, argv)
  if (args.text === '-') args.text = await Bun.stdin.text()
  console.log(await call(name, args))
}

const [command = '', sub = ''] = process.argv.slice(2)
const phone = process.argv.includes('--phone')
const commands: Record<string, (() => Promise<void>) | undefined> = {
  mcp,
  doctor,
  setup: () => setup(process.argv.slice(3)),
  'auth login': () => login(phone),
  'auth logout': logout,
  'auth status': async () => console.log(await call('status', {}, false)),
  'daemon stop': async () => console.log(await call('stop', {}, false)),
  daemon: () => serve(connect),
  writes: async () => console.log(writes(process.argv.slice(3))),
  '--version': async () => console.log(pkg.version),
  ...Object.fromEntries(toolList.map(([name, tool]) => [commandOf(name), () => run(name, tool)])),
}

const action = commands[`${command} ${sub}`] ?? commands[command]
if (!action) {
  console.log(USAGE)
  process.exit(command ? 1 : 0)
}
try {
  await action()
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
