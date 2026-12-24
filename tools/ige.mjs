// Prints an AES-256-IGE test from mtcute's own cipher; appended to src/vectors_tests.blood.
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
const root = resolve(process.argv[2])
const { BunCryptoProvider } = await import(root + '/node_modules/@mtcute/bun/utils/crypto.js')
const c = new BunCryptoProvider(); await c.initialize()
const seq = (n, k) => Uint8Array.from({ length: n }, (_, i) => (i * k + 11) & 255)
const hex = b => Buffer.from(b).toString('hex')
const [key, iv, data] = [seq(32, 7), seq(32, 13), seq(96, 29)]
const enc = c.createAesIge(key, iv).encrypt(data)
console.log(`
test "AES-256-IGE both ways" {
    let data = unhex("${hex(data)}")
    ige_encrypt(unhex("${hex(key)}"), unhex("${hex(iv)}"), mut data)
    assert data == unhex("${hex(enc)}")
    ige_decrypt(unhex("${hex(key)}"), unhex("${hex(iv)}"), mut data)
    assert data == unhex("${hex(data)}")
}`)
