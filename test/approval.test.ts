import { expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Approval, ask, native, page, type Show } from '../src/approval.ts'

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
  const answer = ask({ ...request, text: '</script><script>alert(1)</script> $& ' }, page(open), never)

  const html = await (await fetch(await url)).text()
  expect(html).not.toContain('<script>alert(1)')
  expect(html).toContain('\\u003c/script>\\u003cscript>alert(1)\\u003c/script> $& ')
  expect((await fetch((await url).replace(/[^/]+$/, 'guess/approve'), { method: 'POST' })).status).toBe(404)
  expect(closes()).toBe(0)

  await fetch(`${await url}/approve`, { method: 'POST' })
  expect(await answer).toBe(true)
  expect(closes()).toBe(1)
})

test('a deny, a closed window and no answer in time are all a no', async () => {
  const first = window()
  const denied = ask(request, page(first.open), never)
  await fetch(`${await first.url}/deny`, { method: 'POST' })
  expect(await denied).toBe(false)

  expect(await ask(request, page(() => ({ closed: Promise.resolve(), close() {} })), never)).toBe(false)

  const time = new AbortController()
  const last = window()
  const late = ask(request, page(last.open), time.signal)
  await last.url
  time.abort()
  expect(await late).toBe(false)
})

test('a second write waits for the answer to the first', async () => {
  const first = window()
  const second = window()
  const answers = [ask(request, page(first.open), never), ask(request, page(second.open), never)]
  await fetch(`${await first.url}/deny`, { method: 'POST' })
  expect(second.closes()).toBe(0)
  await fetch(`${await second.url}/approve`, { method: 'POST' })
  expect(await Promise.all(answers)).toEqual([false, true])
})

test('the native window gets the request on its stdin, and anything but its approval is a no', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'opentg-window-'))
  const fake = (name: string, script: string) => {
    const path = join(dir, name)
    writeFileSync(path, `#!/bin/sh\n${script}\n`)
    chmodSync(path, 0o755)
    return native(path)
  }
  const reads = fake('reads', `grep -q '"seconds":120' && echo approve || echo deny`)
  expect(await ask(request, reads, never)).toBe(true)
  expect(await ask(request, fake('crashes', 'exit 1'), never)).toBe(false)
  expect(await ask(request, fake('denies', 'echo deny'), never)).toBe(false)
})
