import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Tests must never reach the real daemon socket.
process.env.OPENTG_HOME = mkdtempSync(join(tmpdir(), 'opentg-test-'))
