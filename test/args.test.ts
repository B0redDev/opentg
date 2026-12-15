import { expect, test } from 'bun:test'
import { help, parse, wantsHelp } from '../src/args.ts'
import { tools } from '../src/tools.ts'

test('flags become the arguments of the tool, typed as its schema says', () => {
  const argv = ['--chat-id', '-1001234', '--chat-name', 'Test group', '--files', '/a.pdf', '--files', '/b.pdf', '--silent']
  expect(parse(tools.telegram_send, argv)).toEqual({
    chat_id: -1001234,
    chat_name: 'Test group',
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
  expect(help('scheduled', tools.telegram_scheduled)).toContain('Usage: opentg scheduled --chat-id <integer> [flags]')
  expect(help('send', tools.telegram_send)).toContain('--chat-id <integer>  required; Chat id')
  expect(help('send', tools.telegram_send)).toContain('--files <string>  repeatable;')
})

test('an integer flag takes whole numbers only, and says which flag when it gets anything else', () => {
  for (const bad of ['abc', '1.5', '1e3', '0x10', '', '12abc', '9007199254740993']) {
    expect(() => parse(tools.telegram_send, ['--chat-id', bad])).toThrow('--chat-id takes a whole number')
  }
  expect(() => parse(tools.telegram_delete, ['--message-ids', '7', '--message-ids', 'x'])).toThrow('--message-ids')
  expect(parse(tools.telegram_messages, ['--chat-id=-1001234567890', '--limit', '5'])).toEqual({
    chat_id: -1001234567890,
    limit: 5,
  })
})

test('`--help` is help on its own, and text when it is the value of a flag', () => {
  expect(wantsHelp(tools.telegram_send, ['--help'])).toBe(true)
  expect(wantsHelp(tools.telegram_send, ['--silent', '-h'])).toBe(true)
  expect(wantsHelp(tools.telegram_send, ['--text', '--help'])).toBe(false)
  expect(wantsHelp(tools.telegram_send, ['--chat-id', '--help'])).toBe(true)
  expect(parse(tools.telegram_send, ['--text', '--help', '--silent'])).toEqual({ text: '--help', silent: true })
  expect(parse(tools.telegram_send, ['--text', '-h'])).toEqual({ text: '-h' })
})
