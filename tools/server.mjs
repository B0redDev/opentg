// A Telegram on this machine, made of mtcute's own serializer and cipher, to try the whole opentg binary without an account.
// PRESS=1:approve,99:deny adds the user's bot, and presses these buttons as these users, one every two seconds;
// `early` presses at once, `cut` drops the connection.
// usage: bun tools/server.mjs <folder with node_modules> <OPENTG_HOME to prepare>
// It misbehaves on purpose: a wrong salt first, answers in containers and gzip, a connection cut in the middle.
import { resolve } from 'node:path'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { gzipSync } from 'node:zlib'
const root = resolve(process.argv[2])
const home = resolve(process.argv[3])
const at = `${root}/node_modules/@mtcute/`
const { __tlWriterMap: writers } = await import(at + 'core/tl/binary/writer.js')
const { __tlReaderMap: readers } = await import(at + 'core/tl/binary/reader.js')
const { TlBinaryWriter, TlBinaryReader } = await import(at + 'tl-runtime/index.js')
const { BunCryptoProvider } = await import(at + 'bun/utils/crypto.js')
const { writeStringSession } = await import(at + 'core/highlevel/utils/string-session.js')
const Long = (await import(`${root}/node_modules/long/index.js`)).default
const crypto = new BunCryptoProvider()
await crypto.initialize()
const sha256 = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest()
const key = randomBytes(256)
const keyId = createHash('sha1').update(key).digest().subarray(12, 20)
const aes = (id, x) => {
  const [a, b] = [sha256(id, key.subarray(x, x + 36)), sha256(key.subarray(40 + x, 76 + x), id)]
  return crypto.createAesIge(Buffer.concat([a.subarray(0, 8), b.subarray(8, 24), a.subarray(24)]), Buffer.concat([b.subarray(0, 8), a.subarray(8, 24), b.subarray(24)]))
}
const SALT = randomBytes(8)
const now = () => Math.floor(Date.now() / 1000)
const L = n => Long.fromNumber(n)
const none = { users: [], chats: [] }
const me = { _: 'user', self: true, id: 1, accessHash: L(1), firstName: 'Owner' }
const mario = { _: 'user', id: 42, accessHash: L(294), firstName: 'Mario', lastName: 'Rossi', username: 'mariorossi' }
const peer = { _: 'peerUser', userId: 42 }
const FILE = randomBytes(1_200_000)
const document = { _: 'document', id: L(5), accessHash: L(6), fileReference: Buffer.from([1]), date: 1, mimeType: 'application/pdf', size: FILE.length, dcId: 2, attributes: [{ _: 'documentAttributeFilename', fileName: 'big.pdf' }] }
const history = [
  { _: 'message', id: 2, peerId: peer, date: now() - 60, message: '', media: { _: 'messageMediaDocument', document } },
  { _: 'message', id: 1, peerId: peer, date: now() - 90, message: 'ciao 👋' },
]
let unread = 1
let uploaded = 0
const log = (...what) => console.log(...what)
const dialog = () => ({ _: 'dialog', peer, topMessage: history[0].id, readInboxMaxId: 1, readOutboxMaxId: 0, unreadCount: unread, unreadMentionsCount: 0, unreadReactionsCount: 0, unreadPollVotesCount: 0, notifySettings: { _: 'peerNotifySettings' } })
const page = messages => ({ _: 'messages.messages', messages, topics: [], ...none, users: [mario] })
const push = update => { for (const c of sockets) if (c.updates && c.session) c.send(raw({ _: 'updateShort', update, date: now() })) }
let asked = 0
const press = async (id, markup) => {
  const [deny, approve] = markup.rows[0].buttons
  for (const one of (process.env.PRESS ?? '').split(',').filter(Boolean)) {
    if (one !== 'early') await new Promise(done => setTimeout(done, 2000))
    if (one === 'cut') { for (const c of sockets) if (c.updates) c.socket.destroy(); continue }
    const [user, button] = one === 'early' ? ['1', 'approve'] : one.split(':')
    push({ _: 'updateBotCallbackQuery', queryId: L(++asked), userId: Number(user), peer: { _: 'peerUser', userId: 1 }, msgId: id, chatInstance: L(1), data: (button === 'approve' ? approve : deny).type.data })
  }
}
const answers = {
  'auth.logOut': () => ({ _: 'auth.loggedOut' }),
  'messages.setBotCallbackAnswer': q => (log('ANSWERED', String(q.queryId), q.message), true),
  'messages.editMessage': q => (log('EDITED', q.message.trim().split('\n').at(-1)), { _: 'updates', updates: [], ...none, date: now(), seq: 0 }),
  'users.getUsers': () => [me],
  'contacts.getContacts': () => ({ _: 'contacts.contacts', contacts: [], savedCount: 0, users: [mario] }),
  'messages.getDialogs': q => (q.offsetId ? { _: 'messages.dialogs', dialogs: [], messages: [], ...none } : { _: 'messages.dialogs', dialogs: [dialog()], messages: [history[0]], chats: [], users: [mario] }),
  'messages.getPeerDialogs': () => ({ _: 'messages.peerDialogs', dialogs: [dialog()], messages: [history[0]], chats: [], users: [mario], state: { _: 'updates.state', pts: 1, qts: 1, date: 1, seq: 1, unreadCount: 0 } }),
  'messages.getHistory': q => page(history.filter(m => m.id > q.minId && (!q.offsetId || m.id < q.offsetId)).slice(0, q.limit)),
  'messages.getMessages': q => page(history.filter(m => q.id.some(i => i.id === m.id))),
  'updates.getState': () => ({ _: 'updates.state', pts: 1, qts: 1, date: 1, seq: 1, unreadCount: 0 }),
  'messages.sendMessage': q => {
    const id = history[0].id + 1
    if (q.replyMarkup) {
      log('ASKED', JSON.stringify(q.message), q.entities.map(e => `${e._}@${e.offset}+${e.length}`).join(' '))
      press(id, q.replyMarkup)
    }
    history.unshift({ _: 'message', out: true, id, peerId: peer, date: now(), message: q.message })
    return { _: 'updateShortSentMessage', out: true, id, pts: 1, ptsCount: 1, date: now() }
  },
  'upload.getFile': q => ({ _: 'upload.file', type: { _: 'storage.filePdf' }, mtime: 1, bytes: FILE.subarray(Number(q.offset), Number(q.offset) + q.limit) }),
  'upload.saveFilePart': q => ((uploaded += q.bytes.length), true),
  'messages.sendMedia': () => ({ _: 'updates', updates: [{ _: 'updateNewMessage', message: { ...history[1], id: 77 }, pts: 1, ptsCount: 1 }], ...none, date: now(), seq: 0 }),
}
const raw = value => {
  if (value === true) return Buffer.from('b5757299', 'hex')
  if (Array.isArray(value)) {
    const head = Buffer.alloc(8)
    head.writeUInt32LE(481674261)
    head.writeUInt32LE(value.length, 4)
    return Buffer.concat([head, ...value.map(raw)])
  }
  return Buffer.from(TlBinaryWriter.serializeObject(writers, value))
}
const tlBytes = data => {
  const head = data.length < 254 ? Buffer.from([data.length]) : Buffer.from([254, data.length & 255, (data.length >> 8) & 255, data.length >> 16])
  return Buffer.concat([head, data, Buffer.alloc((4 - ((head.length + data.length) % 4)) % 4)])
}
const u32 = n => (b => (b.writeUInt32LE(n >>> 0), b))(Buffer.alloc(4))
const u64 = n => (b => (b.writeBigUInt64LE(n), b))(Buffer.alloc(8))

const sockets = new Set()
let salted = false
let cut = false
let serial = 0n
const nextId = () => (BigInt(now()) << 32n) + (serial += 4n) + 1n
createServer(socket => {
  const c = { socket, session: null, updates: false }
  sockets.add(c)
  let got = Buffer.alloc(0)
  let greeted = false
  socket.on('error', () => {})
  socket.on('close', () => sockets.delete(c))
  c.write = data => socket.write(data)
  let open = data => data
  c.send = body => {
    const plain = Buffer.concat([SALT, c.session, u64(nextId()), u32(1), u32(body.length), body])
    const padded = Buffer.concat([plain, randomBytes(12 + ((16 - ((plain.length + 12) % 16)) % 16))])
    const id = sha256(key.subarray(96, 128), padded).subarray(8, 24)
    const packet = Buffer.concat([keyId, id, aes(id, 8).encrypt(padded)])
    c.write(Buffer.concat([u32(packet.length), packet]))
  }
  const container = (...bodies) => Buffer.concat([u32(0x73f1f8dc), u32(bodies.length), ...bodies.flatMap(b => [u64(nextId()), u32(1), u32(b.length), b])])
  socket.on('data', data => {
    got = Buffer.concat([got, open(data)])
    if (!greeted && got.length >= 4 && got.readUInt32LE() === 0xeeeeeeee) { greeted = true; got = got.subarray(4) }
    if (!greeted) {
      // mtcute hides its traffic: 64 random bytes hold the keys of both directions.
      if (got.length < 64) return
      const back = Buffer.from(got.subarray(8, 56)).reverse()
      const [from, to] = [createDecipheriv('aes-256-ctr', got.subarray(8, 40), got.subarray(40, 56)), createCipheriv('aes-256-ctr', back.subarray(0, 32), back.subarray(32))]
      from.update(got.subarray(0, 64))
      open = data => from.update(data)
      c.write = data => socket.write(to.update(data))
      got = from.update(got.subarray(64))
      greeted = true
    }
    while (got.length >= 4 && got.length >= got.readUInt32LE() + 4) {
      const whole = got.subarray(4, 4 + got.readUInt32LE())
      got = got.subarray(4 + whole.length)
      // Up to 15 bytes of filler at the end.
      const packet = whole.subarray(0, 24 + Math.floor((whole.length - 24) / 16) * 16)
      const id = packet.subarray(8, 24)
      const plain = Buffer.from(aes(id, 0).decrypt(packet.subarray(24)))
      if (!sha256(key.subarray(88, 120), plain).subarray(8, 24).equals(id)) throw new Error('bad message key')
      c.session = plain.subarray(8, 16)
      const salt = plain.subarray(0, 8)
      const body = plain.subarray(32, 32 + plain.readUInt32LE(28))
      if (body.readUInt32LE() !== 0x73f1f8dc) { handle(plain.readBigUInt64LE(16), salt, body); continue }
      for (let at = 8, n = body.readUInt32LE(4); n > 0; n--) {
        const size = body.readUInt32LE(at + 12)
        handle(body.readBigUInt64LE(at), salt, body.subarray(at + 16, at + 16 + size))
        at += 16 + size
      }
    }
  })
  const handle = (msgId, salt, body) => {
    let q = TlBinaryReader.deserializeObject(readersOf(), body)
    if (q._ === 'mt_ping_delay_disconnect' || q._ === 'mt_ping') return c.send(raw({ _: 'mt_pong', msgId: Long.fromString(String(msgId)), pingId: q.pingId }))
    if (q._.startsWith('mt_')) return
    let quiet = false
    while (q.query) { if (q._ === 'invokeWithoutUpdates') quiet = true; q = q.query }
    if (!quiet) c.updates = true
    if (!salt.equals(SALT)) {
      salted = true
      c.send(raw({ _: 'mt_bad_server_salt', badMsgId: Long.fromString(String(msgId)), badMsgSeqno: 1, errorCode: 48, newServerSalt: Long.fromBytesLE([...SALT]) }))
      return
    }
    if (q._ === 'messages.sendMessage' && !cut) {
      // Gone before the answer: the client must reconnect and send the same request again.
      cut = true
      log('CUT', q._, String(q.randomId))
      socket.destroy()
      return
    }
    log(q._, quiet ? 'quiet' : 'subscribed', q._ === 'messages.sendMessage' ? String(q.randomId) : '')
    const answer = answers[q._]
    const result = answer ? raw(answer(q)) : raw({ _: 'mt_rpc_error', errorCode: 400, errorMessage: 'NOT_HERE' })
    const packed = result.length > 300 && result.length < 100000 ? Buffer.concat([u32(0x3072cfa1), tlBytes(gzipSync(result))]) : result
    c.send(container(raw({ _: 'mt_new_session_created', firstMsgId: L(1), uniqueId: L(1), serverSalt: Long.fromBytesLE([...SALT]) }), Buffer.concat([u32(0xf35c6d01), u64(msgId), packed])))
  }
}).listen(0, '127.0.0.1', function () {
  const main = { id: 2, ipAddress: '127.0.0.1', port: this.address().port }
  mkdirSync(home, { recursive: true, mode: 0o700 })
  writeFileSync(`${home}/config.json`, JSON.stringify({ store: { kind: 'file' }, window: 'slip', agents: [] }))
  const session = isBot => writeStringSession({ version: 3, primaryDcs: { main, media: main }, self: { userId: 1, isBot }, authKey: key })
  const bot = process.env.PRESS === undefined ? undefined : `owner_opentg_bot 5 ${session(true)}`
  writeFileSync(`${home}/secrets.json`, JSON.stringify({ apiId: 1, apiHash: 'x', session: session(false), writes: process.env.WRITES ?? 'agent', bot }), { mode: 0o600 })
  log('READY')
})
function readersOf() { return readersWithMethods }
// mtcute reads objects only: the requests are read here from the schema.
const { readFileSync } = await import('node:fs')
const methods = [...JSON.parse(readFileSync(at + 'core/tl/api-schema.json', 'utf8')).e, ...JSON.parse(readFileSync(at + 'core/tl/mtp-schema.json', 'utf8'))].filter(e => e.kind === 'method')
const camel = s => s.replace(/_(\w)/g, (_, x) => x.toUpperCase())
const readersWithMethods = { ...readers }
for (const m of methods)
  readersWithMethods[m.id] = r => {
    const out = { _: m.name }
    const flags = {}
    for (const a of m.arguments) {
      const mod = a.typeModifiers ?? {}
      if (a.type === '#') { flags[a.name] = r.uint(); continue }
      if (mod.predicate) {
        const [word, bit] = mod.predicate.split('.')
        if (!(flags[word] & (1 << Number(bit)))) continue
      }
      if (a.type === 'true') { out[camel(a.name)] = true; continue }
      const one = () => (['int', 'long', 'int53', 'int128', 'int256', 'double', 'string', 'bytes'].includes(a.type) ? r[a.type]() : r.object())
      out[camel(a.name)] = mod.isVector ? r.vector(one) : one()
    }
    return out
  }
// Something new from Mario, on demand.
process.on('SIGUSR1', () => {
  const m = { _: 'message', id: history[0].id + 1, peerId: peer, date: now(), message: 'eccomi' }
  history.unshift(m)
  unread++
  for (const c of sockets) if (c.updates && c.session) c.send(raw({ _: 'updates', updates: [{ _: 'updateNewMessage', message: m, pts: 1, ptsCount: 1 }], ...none, users: [mario], date: now(), seq: 0 }))
  log('PUSHED to', [...sockets].filter(c => c.updates).length)
})
process.on('SIGUSR2', () => log('UPLOADED', uploaded, 'FILE', createHash('sha256').update(FILE).digest('hex'), 'SALTED', salted))
