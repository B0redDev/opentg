import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { type StoreConfig, WritePolicy } from './config.ts'
import { HOME, makeHome } from './paths.ts'

/** What a Telegram login needs, and the write policy, which travels with the session it guards. */
export interface Secrets {
  apiId: number
  apiHash: string
  session: string
  writes?: WritePolicy
}

export interface Store {
  /** Where the secrets are, in words a person recognises. */
  where: string
  read(): Promise<Partial<Secrets>>
  save(secrets: Secrets): Promise<void>
}

const Saved = z.object({
  apiId: z.number().optional(),
  apiHash: z.string().optional(),
  session: z.string().optional(),
  writes: WritePolicy.optional().catch(undefined),
})

function parse(json: string | null): Partial<Secrets> {
  const saved = json ? Saved.parse(JSON.parse(json)) : {}
  return { apiId: saved.apiId, apiHash: saved.apiHash, session: saved.session || undefined, writes: saved.writes }
}

function keychain(): Store {
  const entry = { service: 'opentg', name: 'telegram' }
  return {
    where: 'the system keychain (service "opentg")',
    read: async () => parse(await Bun.secrets.get(entry)),
    save: secrets => Bun.secrets.set({ ...entry, value: JSON.stringify(secrets) }),
  }
}

function file(): Store {
  const path = join(HOME, 'secrets.json')
  return {
    where: `the file ${path}`,
    read: async () => parse(existsSync(path) ? readFileSync(path, 'utf8') : null),
    save: async secrets => {
      makeHome()
      writeFileSync(path, JSON.stringify(secrets), { mode: 0o600 })
    },
  }
}

const Item = z.looseObject({
  id: z.string(),
  fields: z.array(z.looseObject({ id: z.string(), label: z.string(), type: z.string(), value: z.string().optional() })),
})

function onePassword(config: Extract<StoreConfig, { kind: '1password' }>): Store {
  const scope = [...(config.account ? ['--account', config.account] : []), '--vault', config.vault]

  const op = async (args: string[], stdin?: string): Promise<string> => {
    // op reads a template only from a real pipe, and Bun hands a child a socket: `cat |` makes one.
    const shell = stdin === undefined ? [] : ['sh', '-c', 'cat | "$@"', 'sh']
    const proc = Bun.spawn([...shell, 'op', ...args, ...scope], {
      stdin: stdin === undefined ? 'ignore' : new Blob([stdin]),
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    if (code !== 0) throw new Error(`op ${args.slice(0, 2).join(' ')}: ${err.trim()}`)
    return out
  }

  const getItem = async () => {
    try {
      return Item.parse(JSON.parse(await op(['item', 'get', config.item, '--format', 'json', '--reveal'])))
    } catch (error) {
      if (/isn't an item/.test(String(error))) return null
      throw error
    }
  }

  return {
    where: `1Password, item "${config.item}" in the vault ${config.vault}`,

    async read() {
      const item = await getItem()
      const value = (label: string) => item?.fields.find(f => f.label === label)?.value || undefined
      return {
        apiId: Number(value('api_id')) || undefined,
        apiHash: value('api_hash'),
        session: value('session'),
        writes: WritePolicy.optional().catch(undefined).parse(value('writes')),
      }
    },

    async save(secrets) {
      const fields = [
        { id: 'api_id', label: 'api_id', type: 'STRING', value: String(secrets.apiId) },
        { id: 'api_hash', label: 'api_hash', type: 'CONCEALED', value: secrets.apiHash },
        { id: 'session', label: 'session', type: 'CONCEALED', value: secrets.session },
        ...(secrets.writes ? [{ id: 'writes', label: 'writes', type: 'STRING', value: secrets.writes }] : []),
      ]
      const item = await getItem()
      if (!item) {
        const notes = {
          id: 'notesPlain',
          label: 'notesPlain',
          type: 'STRING',
          purpose: 'NOTES',
          value: 'Telegram user session of opentg. Revoke it in Telegram, Settings, Devices.',
        }
        const template = { title: config.item, category: 'SECURE_NOTE', fields: [notes, ...fields] }
        await op(['item', 'create', '-'], JSON.stringify(template))
        return
      }
      for (const field of fields) {
        const existing = item.fields.find(f => f.label === field.label)
        if (existing) existing.value = field.value
        else item.fields.push(field)
      }
      await op(['item', 'edit', item.id], JSON.stringify(item))
    },
  }
}

export function openStore(config: StoreConfig): Store {
  if (config.kind === '1password') return onePassword(config)
  return config.kind === 'file' ? file() : keychain()
}
