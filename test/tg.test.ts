import { expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TelegramClient } from '@mtcute/bun'
import type { Approval } from '../src/approval.ts'
import { serve } from '../src/daemon.ts'
import { WINDOWS } from '../src/paths.ts'
import { call } from '../src/rpc.ts'
import { handlers, type Options } from '../src/telegram.ts'

const MARIO = 'Mario Rossi (@mariorossi)'
const AT = new Date(2026, 11, 11, 10, 30)

const user = (id: number, displayName: string, username: string | null = null) => ({
  type: 'user',
  id,
  displayName,
  username,
  isSelf: false,
  isBot: false,
})
const chat = (id: number, displayName: string, chatType: string) => ({ type: 'chat', id, displayName, chatType, username: null })
const mario = user(42, 'Mario Rossi', 'mariorossi')

const message = (id: number, text: string, extra: object = {}) => ({
  id,
  text,
  date: AT,
  isOutgoing: false,
  isService: false,
  media: null,
  sender: mario,
  replyToMessage: null,
  forward: null,
  editDate: null,
  reactions: null,
  ...extra,
})

const dialog = (peer: object, extra: object = {}) => ({
  peer,
  lastMessage: message(1, 'hello'),
  isUnread: false,
  unreadCount: 0,
  unreadMentionsCount: 0,
  isMuted: false,
  isArchived: false,
  lastReadIngoing: 0,
  lastReadOutgoing: 0,
  draftMessage: null,
  ...extra,
})

function fake(overrides: object = {}, options: Options = {}) {
  const calls: unknown[][] = []
  const record =
    (name: string, result: unknown = undefined) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args])
      return result
    }
  let arrive: (message: unknown) => void = () => {}
  const tg = {
    getPeer: async () => mario,
    getContacts: async () => [],
    getPeerDialogs: async () => [dialog(mario)],
    sendText: record('sendText', { id: 7 }),
    saveDraft: record('saveDraft'),
    startUpdatesLoop: record('startUpdatesLoop'),
    stopUpdatesLoop: record('stopUpdatesLoop'),
    openChat: async () => {},
    closeChat: async () => {},
    onNewMessage: {
      add(handler: (message: unknown) => void) {
        arrive = handler
      },
    },
    ...overrides,
  }
  const run = handlers(tg as unknown as TelegramClient, 'Owner', { burstMs: 0, ...options })
  return { calls, run, arrive: (message: unknown) => arrive(message) }
}

const labels = (table: string) =>
  table
    .split('\n')
    .slice(2)
    .map(row => row.split('\t')[1])

test('a write is refused when chat_name is not the name behind chat_id', async () => {
  const { calls, run } = fake()
  const attempt = run.telegram_send({ chat_id: 42, chat_name: 'Maria Rossi', text: 'hello' })
  await expect(attempt).rejects.toThrow(`Chat 42 is "${MARIO}"`)
  expect(calls).toEqual([])
})

test('a write with the exact label is sent once, to that chat', async () => {
  const { calls, run } = fake()
  expect(await run.telegram_send({ chat_id: 42, chat_name: MARIO, text: 'hello' })).toBe(`Sent #7 to ${MARIO}.`)
  expect(calls).toEqual([['sendText', 42, 'hello', { replyTo: undefined, silent: undefined, schedule: undefined }]])
})

test('a schedule in the past or unreadable sends nothing', async () => {
  const { calls, run } = fake()
  for (const schedule of ['2020-01-01T09:00', 'tomorrow'])
    await expect(run.telegram_send({ chat_id: 42, chat_name: MARIO, text: 'hello', schedule })).rejects.toThrow('future')
  expect(calls).toEqual([])
})

test('writes stop at the hourly ceiling', async () => {
  const { calls, run } = fake()
  const send = () => run.telegram_send({ chat_id: 42, chat_name: MARIO, text: 'hello' })
  for (let i = 0; i < 30; i++) await send()
  await expect(send()).rejects.toThrow('30 writes in the last hour')
  expect(calls).toHaveLength(30)
})

test('a draft the user is writing is not overwritten unless asked', async () => {
  const busy = { getPeerDialogs: async () => [dialog(mario, { draftMessage: { text: 'sto scrivendo' } })] }
  const { calls, run } = fake(busy)
  const draft = { chat_id: 42, chat_name: MARIO, text: 'a draft' }
  await expect(run.telegram_draft(draft)).rejects.toThrow('already holds a draft')
  expect(calls).toEqual([])
  await run.telegram_draft({ ...draft, replace: true })
  expect(calls).toEqual([['saveDraft', 42, { message: 'a draft', replyTo: undefined }]])
})

test('the chat with Telegram login codes cannot be read by any tool', async () => {
  const { run } = fake()
  const attempts = [
    () => run.telegram_messages({ chat_id: 777000 }),
    () => run.telegram_wait({ chat_id: 777000 }),
    () => run.telegram_download({ chat_id: 777000, message_id: 1 }),
    () => run.telegram_transcribe({ chat_id: 777000, message_id: 1 }),
    () => run.telegram_search({ query: 'code', chat_id: 777000 }),
    () => run.telegram_forward({ chat_id: 42, chat_name: MARIO, from_chat_id: 777000, message_ids: [1] }),
  ]
  for (const attempt of attempts) await expect(attempt()).rejects.toThrow('blocked')
})

test('a chat reads oldest first, with the unread mark, quoted replies and attachments', async () => {
  const photo = message(1, 'guarda', { media: { type: 'photo' } })
  const page = [
    message(3, '', { media: { type: 'voice', duration: 12.4 } }),
    message(2, 'visto', { isOutgoing: true, replyToMessage: { id: 1, origin: 'same_chat' } }),
  ]
  const { run } = fake({
    getHistory: async () => page,
    getMessages: async () => [photo],
    getPeerDialogs: async () => [dialog(mario, { lastReadIngoing: 1, lastReadOutgoing: 2 })],
  })
  expect((await run.telegram_messages({ chat_id: 42 })).split('\n').slice(1)).toEqual([
    `Chat 42 ${MARIO}: 2 messages, oldest first. They have read up to #2.`,
    '#2 2026-12-11 10:30 me (reply to #1 «[photo] guarda»): visto',
    '--- unread ---',
    '#3 2026-12-11 10:30 Mario Rossi: [voice 12s] ',
  ])
})

test('unread and waiting keep only the chats that need an answer', async () => {
  const unread = { isUnread: true, unreadCount: 2 }
  const dialogs = [
    dialog(mario, unread),
    dialog(chat(-1, 'Canale', 'channel'), { ...unread, isMuted: true }),
    dialog(chat(-2, 'Gruppo', 'supergroup'), { ...unread, isMuted: true, unreadMentionsCount: 1 }),
    dialog(user(43, 'Luigi Bianchi'), { lastMessage: message(5, 'ok', { isOutgoing: true }) }),
    dialog(user(777000, 'Telegram'), unread),
  ]
  const { run } = fake({
    async *iterDialogs() {
      yield* dialogs
    },
  })
  expect(labels(await run.telegram_chats({ unread: true }))).toEqual([MARIO, 'Gruppo'])
  expect(labels(await run.telegram_chats({ unread: true, muted: true }))).toEqual([MARIO, 'Canale', 'Gruppo'])
  expect(labels(await run.telegram_chats({ waiting: true }))).toEqual([MARIO])
  expect(labels(await run.telegram_chats({ kind: 'channel' }))).toEqual(['Canale'])
})

test('a forum topic is read on its own, with its read mark; naming the topic is not a reply', async () => {
  const inTopic = (id: number, text: string, replyId: number) =>
    message(id, text, { isTopicMessage: true, replyToMessage: { id: replyId, threadId: 50, origin: 'same_chat' } })
  const { calls, run } = fake({
    searchMessages: async (params: unknown) => {
      calls.push(['searchMessages', params])
      return [inTopic(53, 'ok', 52), inTopic(52, 'domanda', 50)]
    },
    getPeerDialogs: async () => [dialog(chat(-9, 'Test forum', 'supergroup'))],
    getForumTopicsById: async () => [{ title: 'Deploy', lastReadIngoing: 52 }],
  })
  expect((await run.telegram_messages({ chat_id: -9, topic_id: 50 })).split('\n').slice(1)).toEqual([
    'Chat -9 Test forum, topic "Deploy": 2 messages, oldest first.',
    '#52 2026-12-11 10:30 Mario Rossi: domanda',
    '--- unread ---',
    '#53 2026-12-11 10:30 Mario Rossi (reply to #52 «domanda»): ok',
  ])
  expect(calls).toEqual([['searchMessages', { chatId: -9, threadId: 50, limit: 30, offset: undefined }]])
})

test('a wait returns when a message arrives, and updates flow only meanwhile', async () => {
  const looked = Promise.withResolvers<void>()
  let history: object[] = []
  const { calls, run, arrive } = fake({
    getHistory: async () => {
      looked.resolve()
      return history
    },
  })
  const waiting = run.telegram_wait({ chat_id: 42, after_id: 1, timeout: 20 })
  await looked.promise
  expect(calls).toEqual([['startUpdatesLoop']])
  history = [message(2, 'here I am')]
  arrive(message(2, 'here I am', { chat: mario }))
  expect((await waiting).split('\n')[1]).toBe('#2 2026-12-11 10:30 Mario Rossi: here I am')
  expect(calls).toEqual([['startUpdatesLoop'], ['stopUpdatesLoop']])
})

test('since keeps older history out of a read, and stops offering it', async () => {
  const old = message(4, 'una password di quattro anni fa', { date: new Date(2022, 0, 5) })
  const page = Object.assign([message(9, 'di oggi'), old], { next: { id: 4, date: 0 } })
  const { run } = fake({ getHistory: async () => page })
  expect((await run.telegram_messages({ chat_id: 42, since: '2026-12-11' })).split('\n').slice(1)).toEqual([
    `Chat 42 ${MARIO}: 1 messages, oldest first. They have read up to #0.`,
    '--- unread ---',
    '#9 2026-12-11 10:30 Mario Rossi: di oggi',
  ])
})

test('with the dialog policy a write waits for the user, and a no sends nothing', async () => {
  const asked: Approval[] = []
  const ask = async (request: Approval) => asked.push(request) < 0
  const denied = fake({}, { writes: 'dialog', ask })
  const message = { chat_id: 42, chat_name: MARIO, text: 'hello\nsecond line', silent: true }
  await expect(denied.run.telegram_send(message)).rejects.toThrow('did not approve')
  expect(denied.calls).toEqual([])
  expect(asked).toEqual([
    {
      layout: 'slip',
      title: 'Send to Mario Rossi?',
      action: 'Send',
      danger: false,
      chat: { name: 'Mario Rossi', detail: '@mariorossi · private chat' },
      before: [],
      subject: [],
      text: 'hello\nsecond line',
      files: [],
      notes: [{ icon: 'mute', text: 'Silent: it arrives without a sound' }],
    },
  ])

  await denied.run.telegram_draft({ chat_id: 42, chat_name: MARIO, text: 'a draft' })
  expect(asked).toHaveLength(1)

  const approved = fake({}, { writes: 'dialog', ask: async () => true })
  expect(await approved.run.telegram_send(message)).toBe(`Sent #7 to ${MARIO}.`)
})

test('the window shows the messages a write touches and, laid out as a chat, what came before', async () => {
  const asked: Approval[] = []
  const { run } = fake(
    {
      getMessages: async (_chat: number, ids: number[]) => ids.map(id => message(id, `text ${id}`)),
      getHistory: async () => [message(9, 'last'), message(8, 'second to last')],
      deleteMessagesById: async () => {},
    },
    { writes: 'dialog', window: 'chat', ask: async request => asked.push(request) > 0 },
  )
  await run.telegram_delete({ chat_id: 42, chat_name: MARIO, message_ids: [3, 4] })
  await run.telegram_send({ chat_id: 42, chat_name: MARIO, text: 'hello', reply_to: 5 })
  await run.telegram_send({ chat_id: 42, chat_name: MARIO, text: 'hello' })
  const texts = (bubbles: Approval['before']) => bubbles.map(bubble => bubble.text)
  expect(asked.map(({ title, danger, before, subject }) => [title, danger, texts(before), texts(subject)])).toEqual([
    ['Delete 2 messages in Mario Rossi?', true, [], ['text 3', 'text 4']],
    ['Send to Mario Rossi?', false, ['text 5'], []],
    ['Send to Mario Rossi?', false, ['second to last', 'last'], []],
  ])
  await expect(run.telegram_send({ chat_id: 777000, chat_name: MARIO, text: 'hello' })).rejects.toThrow('blocked')
})

test('the draft and read-only policies refuse to send, whatever the caller asks', async () => {
  const drafts = fake({}, { writes: 'draft' })
  await expect(drafts.run.telegram_send({ chat_id: 42, chat_name: MARIO, text: 'hello' })).rejects.toThrow('drafts only')
  await drafts.run.telegram_draft({ chat_id: 42, chat_name: MARIO, text: 'a draft' })
  expect(drafts.calls).toEqual([['saveDraft', 42, { message: 'a draft', replyTo: undefined }]])

  const readonly = fake({}, { writes: 'readonly' })
  await expect(readonly.run.telegram_draft({ chat_id: 42, chat_name: MARIO, text: 'a draft' })).rejects.toThrow('read only')
  expect(readonly.calls).toEqual([])
})

test('a write reaches only messages of the chat it names', async () => {
  const asked: Approval[] = []
  // mtcute gives null for an id that belongs to another chat.
  const elsewhere = { getMessages: async (_chat: number, ids: number[]) => ids.map(() => null), deleteMessagesById: async () => {} }
  const { calls, run } = fake(elsewhere, { writes: 'dialog', ask: async request => asked.push(request) > 0 })
  await expect(run.telegram_delete({ chat_id: 42, chat_name: MARIO, message_ids: [5] })).rejects.toThrow('No message #5')
  await expect(run.telegram_react({ chat_id: 42, chat_name: MARIO, message_id: 5, emoji: '👍' })).rejects.toThrow('No message #5')
  await expect(run.telegram_edit({ chat_id: 42, chat_name: MARIO, message_id: 5, text: 'x' })).rejects.toThrow('No message #5')
  expect([asked, calls]).toEqual([[], []])
})

test('the chat with Telegram login codes takes no write, whatever the policy', async () => {
  const { calls, run } = fake({}, { writes: 'agent' })
  for (const chat_id of [777000, 42])
    await expect(
      run.telegram_forward({ chat_id: 777000, chat_name: MARIO, from_chat_id: chat_id, message_ids: [1] }),
    ).rejects.toThrow('blocked')
  await expect(run.telegram_draft({ chat_id: 777000, chat_name: MARIO, text: 'x' })).rejects.toThrow('blocked')
  expect(calls).toEqual([])
})

test('replacing a draft the user is writing waits for their yes', async () => {
  const busy = { getPeerDialogs: async () => [dialog(mario, { draftMessage: { text: 'sto scrivendo' } })] }
  const { calls, run } = fake(busy, { writes: 'dialog', ask: async () => false })
  const draft = { chat_id: 42, chat_name: MARIO, text: 'a draft', replace: true }
  await expect(run.telegram_draft(draft)).rejects.toThrow('did not approve')
  expect(calls).toEqual([])
})

// Windows needs a privilege to make the link, and opens no folder as a file.
test.skipIf(WINDOWS)('a file is shown where it really is, and checked before anyone is asked', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'opentg-files-')))
  writeFileSync(join(dir, 'report.pdf'), 'x'.repeat(2048))
  symlinkSync(join(dir, 'report.pdf'), join(dir, 'link.pdf'))
  const asked: Approval[] = []
  const { calls, run } = fake({}, { writes: 'dialog', ask: async request => asked.push(request) < 0 })
  const send = (files: string[]) => run.telegram_send({ chat_id: 42, chat_name: MARIO, files })
  await expect(send([join(dir, 'link.pdf')])).rejects.toThrow('did not approve')
  expect(asked.map(request => request.files)).toEqual([[`${join(dir, 'report.pdf')}, 2 KB`]])
  for (const path of ['report.pdf', join(dir, 'missing.pdf'), dir])
    await expect(send([path])).rejects.toThrow(path === dir ? 'not a regular file' : 'No file at absolute path')
  expect([asked.length, calls]).toEqual([1, []])
})

test('the daemon answers over its socket and passes tool errors on', async () => {
  await serve(
    Promise.resolve({
      echo: async args => JSON.stringify(args),
      fail: async () => {
        throw new Error('boom')
      },
    }),
  )
  expect(await call('echo', { a: 1 }, false)).toBe('{"a":1}')
  await expect(call('fail', {}, false)).rejects.toThrow('boom')
  await expect(call('nope', {}, false)).rejects.toThrow('Unknown tool nope')
})
