import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import page from './approve.html.txt' with { type: 'text' }
import { HOME } from './paths.ts'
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

const SECONDS = 120
const WIDTH = { slip: 480, chat: 420, corner: 340 }

/**
 * macOS: a window of the system's own, without a frame. Linux: a window without browser bars from a Chromium
 * browser, on a profile of its own so that the window is ours to size and to close; any other browser gets a tab.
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
    Bun.spawn(['xdg-open', url], quiet)
    return { closed: new Promise(() => {}), close() {} }
  }
  const flags = ['--no-first-run', '--no-default-browser-check', '--password-store=basic']
  const size = `--window-size=${WIDTH[layout]},400`
  const window = Bun.spawn([chromium, `--app=${url}`, `--user-data-dir=${join(HOME, 'window')}`, size, ...flags], quiet)
  return { closed: window.exited, close: () => window.kill() }
}

// One window at a time: the user answers one question at a time.
let turn: Promise<unknown> = Promise.resolve()

/**
 * Shows a write to the user and resolves to whether they approved it.
 * Closing the window is a no, and so are two minutes without an answer.
 */
export function ask(request: Approval, open: Show = show, expired?: AbortSignal): Promise<boolean> {
  const asked = turn.then(async () => {
    const token = randomUUID()
    const answer = Promise.withResolvers<boolean>()
    const json = JSON.stringify({ ...request, seconds: SECONDS }).replaceAll('<', '\\u003c')
    const html = page.replace('__REQUEST__', () => json)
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
    const deny = () => answer.resolve(false)
    const late = expired ?? AbortSignal.timeout(SECONDS * 1000)
    late.addEventListener('abort', deny)
    const window = open(`http://127.0.0.1:${server.port}/${token}`, request.layout)
    window.closed.then(deny)
    try {
      return await answer.promise
    } finally {
      late.removeEventListener('abort', deny)
      window.close()
      void server.stop()
    }
  })
  turn = asked.catch(() => {})
  return asked
}
