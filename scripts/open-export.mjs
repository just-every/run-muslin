// node scripts/open-export.mjs FILE.sql
// Opens a hosted database export (wrangler d1 export) in this checkout, right after `rer setup`.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const stop = message => { console.error(message); process.exit(1) }
const file = process.argv[2]
if (!file || !existsSync(file)) stop('Usage: node scripts/open-export.mjs FILE.sql')
const folder = '.wrangler/state/v3/d1/miniflare-D1DatabaseObject'
const stores = existsSync(folder) ? readdirSync(folder).filter(name => /^[0-9a-f]{64}\.sqlite$/.test(name)) : []
if (stores.length !== 1) stop('Run rer setup in this checkout first, then this command, then rer dev.')
const target = join(folder, stores[0]), quoted = name => '"' + name.replaceAll('"', '""') + '"'
const count = (db, table) => db.prepare(`SELECT count(*) AS n FROM ${quoted(table)}`).get().n

const text = readFileSync(file, 'utf8')
// An export only makes tables and fills them. These two words reach other files, so look for them outside quoted text.
// A variable can hold a quote mark in its name, which would hide what follows. No export has one.
if (/\b(attach|vacuum)\b|[$@#:?]/i.test(text.replace(/'[^']*'|"[^"]*"|`[^`]*`|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')))
  stop('This file does more than an export of a Muslin database. Nothing was changed.')

const fresh = new DatabaseSync(target)
if (count(fresh, 'studio_records') || count(fresh, 'studio_library_assets') || count(fresh, 'proof_requests'))
  stop('This installation already holds work. Nothing was changed. Use a new checkout.')
const known = fresh.prepare('SELECT name FROM d1_migrations ORDER BY id').all().map(row => row.name)
fresh.exec('PRAGMA wal_checkpoint(TRUNCATE)')
fresh.close()

const saved = new DatabaseSync(':memory:')
saved.exec('PRAGMA foreign_keys=OFF')
saved.exec(text)
const tables = saved.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(row => row.name)
if (!tables.includes('studio_records')) stop('This file is not an export of a Muslin database. Nothing was changed.')
const broken = saved.prepare('PRAGMA foreign_key_check').all()
if (broken.length) stop(`The export is incomplete: ${broken.length} rows point to rows that are missing. Nothing was changed.`)

// Hosted and local installations name their list of migrations differently. The local one is needed here.
if (!tables.includes('d1_migrations')) {
  const ledger = ['_rer_deploy_migrations', 'rer_migrations'].find(name => tables.includes(name))
  if (!ledger) stop('This export does not say which migrations it has. Nothing was changed.')
  const applied = new Set(saved.prepare('SELECT name FROM ' + ledger).all().map(row => row.name.split('/').pop()))
  saved.exec('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT UNIQUE,applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)')
  const add = saved.prepare('INSERT INTO d1_migrations(name) VALUES(?)')
  for (const name of known) if (applied.has(name)) add.run(name)
}
for (const end of ['', '-wal', '-shm']) rmSync(target + end, { force: true })
saved.prepare('VACUUM INTO ?').run(target)
const opened = new DatabaseSync(target)
for (const name of tables) if (count(opened, name) !== count(saved, name)) stop(`Table ${name} was not copied whole. Run rer reset, rer setup and this command again.`)
console.log(`Opened: ${tables.length} tables, ${tables.reduce((n, name) => n + count(opened, name), 0)} rows. Check ${opened.prepare('PRAGMA integrity_check').get().integrity_check}. Next: rer dev.`)
