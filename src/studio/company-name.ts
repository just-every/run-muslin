import { company, type Bindings } from '../auth.server'
import { agentAdmission } from './agent/native.ts'
import { field, Refusal, type Input, type Store } from './store.ts'

const kind = 'company-name'

/** The name a connected Business sends, if there is one. */
export const businessName = async (env: Bindings) => (await company(env).publicBrand()).displayName

/** Every name a person saved here for the company, newest first. A page published under an earlier one stays open. */
export async function savedNames(db: D1Database) {
  const { results } = await db.prepare(`SELECT json_extract(body,'$.name') AS name FROM studio_records WHERE kind=? ORDER BY created_at DESC, rowid DESC`)
    .bind(kind).all<{ name: string }>()
  return [...new Set(results.map(row => row.name))]
}

/** The company as its customers read it: the name its Business sends, or the one a person saved in the studio. */
export const companyName = async (env: Bindings) => await businessName(env) ?? (await savedNames(env.DB))[0]

/** Who asks, on a request and in its mail. An account that nobody named is called Owner, which tells a customer
 *  nothing, so the address of the page they are about to open stands in for it. */
export async function requester(store: Store, env: Bindings) {
  const company = await companyName(env)
  if (company) return company
  const person = await store.db.prepare('SELECT display_name AS name FROM oa_operators WHERE id=?').bind(store.actor).first<{ name: string }>()
  const name = person?.name.trim() ?? ''
  return name && !/^owner$/i.test(name) ? name : new URL(env.AUTH_ORIGIN).host
}

/** What the studio shows beside its requests: the name customers read, and whether a person here can change it. */
export async function readName(store: Store, env: Bindings) {
  const business = await businessName(env), saved = business ? undefined : (await savedNames(env.DB))[0]
  return { name: business ?? saved ?? await requester(store, env), company: !!(business ?? saved), change: !business }
}

export async function saveCompanyName(store: Store, env: Bindings, input: Input) {
  if (agentAdmission(input)) throw new Refusal('Only a person signed in to the studio can say what the company is called', 403)
  if (await businessName(env)) throw new Refusal('Your Business sends this name. Change it there')
  const name = field(input, 'name', 100).replace(/\s+/g, ' ')
  // It opens mails and pages, so it holds nothing that a mail program turns into a link or that hides itself.
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}/\\@:<>]/u.test(name)) throw new Refusal('Write the name alone, without an address or special characters')
  if ((await savedNames(env.DB))[0] !== name) await store.save(kind, { name })
  return readName(store, env)
}
