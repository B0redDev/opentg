import { afterAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { BUSY, listen } from '../src/daemon.ts'
import { HOME } from '../src/paths.ts'
import { BODY } from '../src/rpc.ts'

const socket = join(HOME, 'daemon-test.sock')
const gate = Promise.withResolvers<void>()
const full = Promise.withResolvers<void>()
let entered = 0
let stopped = 0
const server = listen(
  socket,
  Promise.resolve({
    echo: async args => JSON.stringify(args),
    hold: async () => {
      if (++entered === BUSY) full.resolve()
      await gate.promise
      return 'held'
    },
    via: async (_args, via) => String(via),
  }),
  'stamp-1',
  () => stopped++,
)
afterAll(() => server.stop(true))

const post = (tool: string, args: unknown = {}, via?: string) =>
  fetch('http://tg/', { unix: socket, method: 'POST', body: JSON.stringify({ tool, args, via }) })
const say = async (tool: string, args?: unknown, via?: string) => (await post(tool, args, via)).json()

test('a request bigger than the limit is refused before it is read, and the daemon goes on', async () => {
  // Windows resets the connection where the others answer 413: either way the call never runs.
  const big = await post('echo', { text: 'x'.repeat(BODY) }).catch(() => null)
  if (big) expect(big.status).toBe(413)
  expect(await say('echo', { text: 'x'.repeat(1000) })).toEqual({ ok: JSON.stringify({ text: 'x'.repeat(1000) }) })
})

test('calls past the limit are refused, a ping still answers, and the slots free up as calls end', async () => {
  const held = Array.from({ length: BUSY }, () => post('hold'))
  await full.promise

  const busy = await post('echo')
  expect(busy.status).toBe(503)
  expect((await busy.json()).error).toContain('nothing was done')
  expect(await say('ping')).toEqual({ ok: 'stamp-1' })

  gate.resolve()
  for (const call of held) expect(await (await call).json()).toEqual({ ok: 'held' })
  expect((await post('echo')).status).toBe(200)
})

test('a stop that names another build leaves the daemon alone', async () => {
  expect(await say('stop', { build: 'stamp-0' })).toEqual({ ok: 'Already replaced.' })
  expect(stopped).toBe(0)
  expect(await say('stop', { build: 'stamp-1' })).toEqual({ ok: 'Stopped.' })
  expect(await say('stop')).toEqual({ ok: 'Stopped.' })
  expect(stopped).toBe(2)
})

test('a call carries where it came from to the tool, and only MCP is a known source', async () => {
  expect(await say('via', {}, 'mcp')).toEqual({ ok: 'mcp' })
  expect(await say('via')).toEqual({ ok: 'undefined' })
  expect(await say('via', {}, 'other')).toHaveProperty('error')
})
