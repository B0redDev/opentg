import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import approvePage from './approve.html.txt' with { type: 'text' }
import { HOME, openUrl, SELF, WINDOWS } from './paths.ts'
import frameless from './window.js.txt' with { type: 'text' }

export interface Bubble {
  out: boolean
  from: string
  text: string
  at: string
}

/** What the approval window shows; every string in it is drawn as text. */
export interface Approval {
  /** `slip`: who gets it and the whole text. `chat`: a piece of the chat, with what came before. `corner`: a card in the corner of the screen. */
  layout: 'slip' | 'chat' | 'corner'
  title: string
  /** The label of the button that approves. */
  action: string
  danger: boolean
  chat: { name: string; detail: string }
  /** Messages already in the chat that the write answers or replaces, or that came just before it. */
  before: Bubble[]
  /** Messages the write acts on: deleted, forwarded, reacted to. */
  subject: Bubble[]
  text: string
  files: string[]
  notes: { icon: 'mute' | 'clock' | 'trash' | 'info'; text: string }[]
}

interface Shown {
  /** Settles when the user closes the window, when that can be seen. */
  closed: Promise<unknown>
  close(): void
}
export type Show = (url: string, layout: Approval['layout']) => Shown

interface Asked {
  /** The user's answer: false when they close the window. */
  answer: Promise<boolean>
  close(): void
}
/** Puts a request in front of the user, who has `seconds` to answer it. */
export type Window = (request: Approval, seconds: number) => Asked

const SECONDS = 120
/** The answer is one short line. */
const ANSWER = 64
/** What the native window may take to exit after its answer. */
const GRACE = 2000
const NOISE = 1024
const WIDTH = { slip: 480, chat: 420, corner: 340 }
const LOADER = /^(LD_|DYLD_|GTK_(MODULES|PATH|EXE_PREFIX)$|GTK3_MODULES$|GIO_(MODULE_DIR|EXTRA_MODULES)$|GDK_PIXBUF_MODULE)/

/**
 * macOS: a window of the system's own, without a frame. Linux: a window without browser bars from a Chromium
 * browser, on a profile of its own so that the window is ours to size and to close; any other browser, and
 * Windows, get a tab.
 */
const show: Show = (url, layout) => {
  if (process.platform === 'darwin') {
    const script = ['osascript', '-l', 'JavaScript', '-e', frameless, url, layout, String(WIDTH[layout])]
    const window = Bun.spawn(script, { stdin: 'ignore', stdout: 'ignore', stderr: 'inherit' })
    return { closed: window.exited, close: () => window.kill() }
  }
  const chromium = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'brave-browser', 'microsoft-edge']
    .map(name => Bun.which(name))
    .find(path => path !== null)
  const quiet = { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' } as const
  if (!chromium) {
    if (!openUrl(url)) throw new Error('Nothing here opens a browser for the approval window: install xdg-utils.')
    return { closed: new Promise(() => {}), close() {} }
  }
  const flags = ['--no-first-run', '--no-default-browser-check', '--password-store=basic']
  const size = `--window-size=${WIDTH[layout]},400`
  const window = Bun.spawn([chromium, `--app=${url}`, `--user-data-dir=${join(HOME, 'window')}`, size, ...flags], quiet)
  return { closed: window.exited, close: () => window.kill() }
}

/** The deadline of the call being served: a write given up on must not show its window later. */
export const calls = new AsyncLocalStorage<AbortSignal>()

/** The work's result, or undefined when it takes longer than `ms`. */
function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: number | undefined
  const late = new Promise<undefined>(resolve => {
    timer = setTimeout(resolve, ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** Reads a stream to its end and keeps the first `limit` characters: a child that fills a pipe nobody reads stops. */
async function keep(stream: ReadableStream<Uint8Array>, limit: number): Promise<string> {
  const decoder = new TextDecoder()
  let kept = ''
  for await (const chunk of stream) if (kept.length < limit) kept += decoder.decode(chunk, { stream: true })
  return kept.slice(0, limit)
}

/**
 * `opentg-window`, the native window: the request as JSON on its stdin, `approve` or `deny` on its stdout, then
 * exit 0. The first line decides, and an `approve` stands only when the window then exits 0 within `grace` with
 * nothing more said, so a window that answers and hangs is a no, at once. Anything else is a no, a killed or
 * crashed window included: only one the system could not start at all (exit 127, such as Linux without GTK
 * 4.14) leaves the question to `otherwise`.
 */
export const native =
  (path: string, otherwise: Window = page(), grace = GRACE): Window =>
  (request, seconds) => {
    const stdin = Buffer.from(JSON.stringify({ ...request, seconds }))
    // Whoever started the daemon chose its environment: nothing in it may load code into the window.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !LOADER.test(name)))
    const window = Bun.spawn([path], { stdin, stdout: 'pipe', stderr: 'pipe', env })
    const noise = keep(window.stderr, NOISE).catch(() => '')

    let said = ''
    let flood = false
    let ended = false
    const line = Promise.withResolvers<void>()
    const eof = (async () => {
      const decoder = new TextDecoder()
      for await (const chunk of window.stdout) {
        said += decoder.decode(chunk, { stream: true })
        if (said.includes('\n')) line.resolve()
        if (said.length > ANSWER) {
          flood = true
          return
        }
      }
      said += decoder.decode()
      ended = true
    })()
      .catch(() => {})
      .finally(() => line.resolve())

    // true or false is the user's answer; undefined, a window that could not start.
    const decide = async (): Promise<boolean | undefined> => {
      await line.promise
      const first = flood ? '' : (said.split('\n', 1)[0] ?? '').trim()
      if (first === 'deny') return false
      const code = await within(window.exited, grace)
      if (first === 'approve') {
        if (code !== 0) return false
        await within(eof, grace)
        // Only the whole of what it said, read to its end: a broken or open pipe is a no.
        return ended && !flood && said.trim() === 'approve'
      }
      return code === 127 ? undefined : false
    }

    let closed = false
    let instead: Asked | undefined
    const answer = decide().then(async approved => {
      window.kill()
      if (approved === undefined) {
        if (closed) return false
        instead = otherwise(request, seconds)
        return instead.answer
      }
      // What the window said on stderr is for the log, up to a line or two.
      if (!approved) {
        const why = (await within(noise, grace))?.trim()
        if (why) console.error(`opentg-window: ${why}`)
      }
      return approved
    })
    return {
      answer,
      close() {
        closed = true
        window.kill()
        instead?.close()
      },
    }
  }

/** The page, served on loopback to the window `open` shows; only its own address can answer. */
export const page =
  (open: Show = show): Window =>
  (request, seconds) => {
    const token = randomUUID()
    const answer = Promise.withResolvers<boolean>()
    const json = JSON.stringify({ ...request, seconds }).replaceAll('<', '\\u003c')
    const html = approvePage.replace('__REQUEST__', () => json)
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(incoming) {
        const { pathname } = new URL(incoming.url)
        if (incoming.method === 'GET' && pathname === `/${token}`)
          return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
        if (incoming.method !== 'POST' || !pathname.startsWith(`/${token}/`))
          return new Response('Not found', { status: 404 })
        answer.resolve(pathname === `/${token}/approve`)
        return new Response()
      },
    })
    const window = open(`http://127.0.0.1:${server.port}/${token}`, request.layout)
    window.closed.then(() => answer.resolve(false))
    return {
      answer: answer.promise,
      close() {
        window.close()
        void server.stop()
      },
    }
  }

/**
 * The native window when it is installed next to a compiled opentg; the page otherwise. Never from PATH, nor
 * next to bun in a checkout: whoever could put a program there would answer for the user.
 */
function installed(): Window {
  const beside = join(dirname(process.execPath), WINDOWS ? 'opentg-window.exe' : 'opentg-window')
  return SELF.length === 1 && existsSync(beside) ? native(beside) : page()
}

// One window at a time: the user answers one question at a time.
let turn: Promise<unknown> = Promise.resolve()

/**
 * Shows a write to the user and resolves to whether they approved it.
 * Closing the window is a no, and so are two minutes without an answer.
 */
export function ask(request: Approval, window: Window = installed(), expired?: AbortSignal): Promise<boolean> {
  const call = calls.getStore()
  const asked = turn.then(async () => {
    const answer = Promise.withResolvers<boolean>()
    const deny = () => answer.resolve(false)
    const late = expired ?? AbortSignal.any([AbortSignal.timeout(SECONDS * 1000), ...(call ? [call] : [])])
    // Given up on while it waited its turn: the user is not asked.
    if (late.aborted) return false
    late.addEventListener('abort', deny)
    const shown = window(request, SECONDS)
    shown.answer.then(answer.resolve, deny)
    try {
      return await answer.promise
    } finally {
      late.removeEventListener('abort', deny)
      shown.close()
    }
  })
  turn = asked.catch(() => {})
  return asked
}
