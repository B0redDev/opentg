import { expect, test } from 'bun:test'
import { type Approval, ask, type Show } from '../src/approval.ts'

const request: Approval = {
  layout: 'slip',
  title: 'Send to Mario Rossi?',
  action: 'Send',
  danger: false,
  chat: { name: 'Mario Rossi', detail: '@mariorossi · private chat' },
  before: [],
  subject: [],
  text: 'hello',
  files: [],
  notes: [],
}
const never = new AbortController().signal

/** A window that stays open; `url` settles to its address once it is shown. */
function window() {
  const shown = Promise.withResolvers<string>()
  let closes = 0
  const open: Show = address => {
    shown.resolve(address)
    return { closed: new Promise(() => {}), close: () => closes++ }
  }
  return { open, url: shown.promise, closes: () => closes }
}

test('the window approves only through its own address, and a message cannot break out of its page', async () => {
  const { open, url, closes } = window()
  const answer = ask({ ...request, text: '</script><script>alert(1)</script> $& ' }, open, never)

  const page = await (await fetch(await url)).text()
  expect(page).not.toContain('<script>alert(1)')
  expect(page).toContain('\\u003c/script>\\u003cscript>alert(1)\\u003c/script> $& ')
  expect((await fetch((await url).replace(/[^/]+$/, 'guess/approve'), { method: 'POST' })).status).toBe(404)
  expect(closes()).toBe(0)

  await fetch(`${await url}/approve`, { method: 'POST' })
  expect(await answer).toBe(true)
  expect(closes()).toBe(1)
})

test('a deny, a closed window and no answer in time are all a no', async () => {
  const first = window()
  const denied = ask(request, first.open, never)
  await fetch(`${await first.url}/deny`, { method: 'POST' })
  expect(await denied).toBe(false)

  expect(await ask(request, () => ({ closed: Promise.resolve(), close() {} }), never)).toBe(false)

  const time = new AbortController()
  const last = window()
  const late = ask(request, last.open, time.signal)
  await last.url
  time.abort()
  expect(await late).toBe(false)
})

test('a second write waits for the answer to the first', async () => {
  const first = window()
  const second = window()
  const answers = [ask(request, first.open, never), ask(request, second.open, never)]
  await fetch(`${await first.url}/deny`, { method: 'POST' })
  expect(second.closes()).toBe(0)
  await fetch(`${await second.url}/approve`, { method: 'POST' })
  expect(await Promise.all(answers)).toEqual([false, true])
})
