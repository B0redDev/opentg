import { expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveConfig } from '../src/config.ts'
import { build, CONFIG, HOME, makeHome, WINDOWS, writePrivate } from '../src/paths.ts'
import { forget, openStore, type Secrets, type Store } from '../src/store.ts'

const config = { store: { kind: 'file' as const }, window: 'slip' as const }
const mode = (path: string) => statSync(path).mode & 0o777
const leftovers = (dir: string) => readdirSync(dir).filter(name => name.endsWith('.tmp'))

test.skipIf(WINDOWS)('a file is replaced whole, in a file only the user can read, and a failed write leaves nothing behind', () => {
  writeFileSync(CONFIG, '{"old":true}', { mode: 0o644 })
  chmodSync(CONFIG, 0o644)
  saveConfig(config)
  expect(mode(CONFIG)).toBe(0o600)
  expect(JSON.parse(readFileSync(CONFIG, 'utf8'))).toEqual(config)
  expect(leftovers(HOME)).toEqual([])

  const taken = join(HOME, 'taken')
  mkdirSync(taken)
  writeFileSync(join(taken, 'inside'), 'kept')
  expect(() => writePrivate(taken, 'new')).toThrow()
  expect(readFileSync(join(taken, 'inside'), 'utf8')).toBe('kept')
  expect(leftovers(HOME)).toEqual([])
})

test.skipIf(WINDOWS)('a folder that was already there loses the access it had', () => {
  chmodSync(HOME, 0o755)
  makeHome()
  expect(mode(HOME)).toBe(0o700)
})

test('the build stamp follows what the config says, not when it was written', () => {
  saveConfig(config)
  const before = build()
  const { mtime } = statSync(CONFIG)
  saveConfig({ ...config, window: 'chat' })
  utimesSync(CONFIG, mtime, mtime)
  expect(build()).not.toBe(before)
})

test('forgetting a store takes the session and the policy out and leaves it unable to bring them back', async () => {
  let kept: Partial<Secrets> = { apiId: 7, apiHash: 'abc', session: 'secret', writes: 'agent' }
  let saves = 0
  const store: Store = {
    where: 'memory',
    read: async () => kept,
    save: async secrets => {
      saves++
      kept = { ...secrets, session: secrets.session || undefined }
    },
  }
  await forget(store)
  expect(kept).toEqual({ apiId: 7, apiHash: 'abc', session: undefined })

  kept = {}
  await forget(store)
  expect([kept, saves]).toEqual([{}, 1])
})

// The fake `op` is a shell script.
test.skipIf(WINDOWS)('the 1Password item hides the api_id too, and drops a policy that is no longer set', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'opentg-op-'))
  const op = join(dir, 'op')
  writeFileSync(
    op,
    `#!/bin/sh
case "$1 $2" in
  "item get") [ -f "${dir}/item.json" ] && cat "${dir}/item.json" || { echo "isn't an item" >&2; exit 1; } ;;
  "item create") cat > "${dir}/sent.json" ;;
  "item edit") cat > "${dir}/sent.json" ;;
esac
`,
    { mode: 0o755 },
  )
  // Not the real op: it would ask for Touch ID. The PATH goes back when the test is done.
  const path = process.env.PATH
  process.env.PATH = `${dir}:/usr/bin:/bin`
  expect(Bun.which('op', { PATH: process.env.PATH })).toBe(op)
  try {
    const store = openStore({ kind: '1password', vault: 'Private', item: 'opentg' })
    const sent = () => JSON.parse(readFileSync(join(dir, 'sent.json'), 'utf8'))
    const field = (label: string) => sent().fields.find((f: { label: string }) => f.label === label)

    await store.save({ apiId: 7, apiHash: 'abc', session: 's', writes: 'dialog' })
    expect(field('api_id').type).toBe('CONCEALED')

    writeFileSync(
      join(dir, 'item.json'),
      JSON.stringify({
        id: 'x1',
        fields: [
          { id: 'api_id', label: 'api_id', type: 'STRING', value: '7' },
          { id: 'writes', label: 'writes', type: 'STRING', value: 'agent' },
        ],
      }),
    )
    await store.save({ apiId: 7, apiHash: 'abc', session: '' })
    expect(field('api_id').type).toBe('CONCEALED')
    expect(field('writes')).toBeUndefined()
  } finally {
    process.env.PATH = path
  }
})
