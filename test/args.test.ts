import { expect, test } from 'bun:test'
import { help, parse } from '../src/args.ts'
import { tools } from '../src/tools.ts'

test('flags become the arguments of the tool, typed as its schema says', () => {
  const argv = ['--chat-id', '-1001234', '--chat-name', 'Gruppo di prova', '--files', '/a.pdf', '--files', '/b.pdf', '--silent']
  expect(parse(tools.telegram_send, argv)).toEqual({
    chat_id: -1001234,
    chat_name: 'Gruppo di prova',
    files: ['/a.pdf', '/b.pdf'],
    silent: true,
  })
  expect(parse(tools.telegram_delete, ['--message-ids', '7', '--message-ids', '8'])).toEqual({ message_ids: [7, 8] })
})

test('a text that starts with a dash or is `-` stays a value', () => {
  expect(parse(tools.telegram_send, ['--text', '-'])).toEqual({ text: '-' })
  expect(parse(tools.telegram_send, ['--text=- primo punto'])).toEqual({ text: '- primo punto' })
})

test('a flag the tool does not have is an error, not a silent drop', () => {
  expect(() => parse(tools.telegram_chats, ['--unred'])).toThrow('--unred')
})

test('help shows how to call the command and what each flag needs', () => {
  expect(help('wait', tools.telegram_wait)).toContain('Usage: opentg wait --chat-id <integer> [flags]')
  expect(help('send', tools.telegram_send)).toContain('--chat-id <integer>  required; Chat id')
  expect(help('send', tools.telegram_send)).toContain('--files <string>  repeatable; Absolute paths')
})
