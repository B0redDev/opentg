import { expect, test } from 'bun:test'
import { rmSync, writeFileSync } from 'node:fs'
import { makeHome, WRITES } from '../src/paths.ts'
import { UNTRUSTED } from '../src/telegram.ts'
import { writes } from '../src/writes.ts'

const HEADER = `${UNTRUSTED}at\tstatus\tcommand\tchat\tmessages\tdetail\n`
const local = (iso: string) => new Date(iso).toLocaleString('sv').slice(0, 16)
const log = (...lines: string[]) => {
  makeHome()
  writeFileSync(WRITES, `${lines.join('\n')}\n`)
}
const sent = (at: string, chat_id: number, status: string, detail: string) =>
  JSON.stringify({ at, tool: 'telegram_send', chat_id, messages: 1, status, detail })

test('both line shapes print in time order and a line that is not a write is skipped', () => {
  log(
    sent('2026-12-14T10:12:00.000Z', 42, 'sent', 'Sent #7 to Mario Rossi (@mariorossi).'),
    'not json',
    JSON.stringify({ at: '2026-12-10T09:00:00.000Z', tool: 'telegram_mark_read', result: 'Marked read.' }),
    JSON.stringify({ at: 'yesterday', tool: 'telegram_send', result: 'Sent #1.' }),
    JSON.stringify({ hello: 'world' }),
  )
  expect(writes([])).toBe(
    `${HEADER}${local('2026-12-10T09:00:00.000Z')}\tsent\tmark-read\t\t\tMarked read.\n` +
      `${local('2026-12-14T10:12:00.000Z')}\tsent\tsend\t42\t1\tSent #7 to Mario Rossi (@mariorossi).`,
  )
})

test('status, chat, day and limit narrow the rows, and a group id may be negative', () => {
  log(
    sent('2026-12-01T10:00:00.000Z', 42, 'attempt', 'dialog'),
    sent('2026-12-02T10:00:00.000Z', 42, 'denied', 'The user denied it.'),
    sent('2026-12-03T10:00:00.000Z', -1001, 'denied', 'The user denied it.'),
    sent('2026-12-04T10:00:00.000Z', 42, 'sent', 'Sent #9.'),
  )
  const times = (argv: string[]) =>
    writes(argv)
      .split('\n')
      .slice(2)
      .map(row => row.split('\t')[0])
  expect(times(['--status', 'denied'])).toEqual([local('2026-12-02T10:00:00.000Z'), local('2026-12-03T10:00:00.000Z')])
  expect(times(['--chat-id', '42'])).toHaveLength(3)
  expect(times(['--chat-id', '-1001'])).toEqual([local('2026-12-03T10:00:00.000Z')])
  expect(times(['--since', '2026-12-03'])).toEqual([local('2026-12-03T10:00:00.000Z'), local('2026-12-04T10:00:00.000Z')])
  expect(times(['--limit', '1'])).toEqual([local('2026-12-04T10:00:00.000Z')])
  expect(writes(['--status', 'failed'])).toBe('No writes match.')
})

test('a detail with a tab and a newline stays on one row', () => {
  log(sent('2026-12-14T10:12:00.000Z', 42, 'failed', 'bad\tcell\n2026-12-14 10:13\tsent\tsend\t42\t1\tforged'))
  const rows = writes([]).split('\n')
  expect(rows).toHaveLength(3)
  expect(rows[2]?.split('\t')).toHaveLength(6)
})

test('a flag that cannot be read says what it takes', () => {
  log(sent('2026-12-14T10:12:00.000Z', 42, 'sent', 'Sent #7.'))
  expect(() => writes(['--status', 'nope'])).toThrow('attempt, sent, denied, failed')
  expect(() => writes(['--chat-id', 'abc'])).toThrow('--chat-id takes a whole number, not "abc".')
  expect(() => writes(['--limit', '0'])).toThrow('--limit takes a whole number from 1 to 1000, not "0".')
  expect(() => writes(['--since', '2026-02-31'])).toThrow('--since takes a day like 2026-12-24')
})

test('--help and -h list the filters instead of failing', () => {
  for (const flag of ['--help', '-h']) expect(writes([flag])).toContain('--limit <integer>')
})

test('no log yet says so', () => {
  rmSync(WRITES, { force: true })
  expect(writes([])).toBe('Nothing has been written yet.')
})
