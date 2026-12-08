// 一次性迁移脚本：SQLite（生产数据）→ PostgreSQL
// 用法：
//   PGHOST=127.0.0.1 PGPORT=15432 PGUSER=postgres PGPASSWORD=*** PGDATABASE=classfire \
//   node --experimental-strip-types scripts/migrate-sqlite-to-pg.mjs [源数据目录]
import fs from 'node:fs'
import path from 'node:path'
import { createClient } from '@libsql/client'
import pg from 'pg'
import { MAIN_DDL, SCHOOL_DDL } from '../server/database/ddl.ts'

const SRC = process.argv[2] || 'D:/Users/QKboss/Download/data/data'
const PG = {
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || '',
  database: process.env.PGDATABASE || 'classfire',
}

pg.types.setTypeParser(20, (v) => Number(v))

const q = (n) => `"${String(n).replace(/"/g, '""')}"`

/** 依赖顺序：父表在前 */
const ORDER = [
  'schools', 'grades', 'admins', 'classes', 'users',
  'applications', 'announcements',
  'score_logs', 'score_templates', 'seat_layout_config', 'seat_data',
  'mail_services', 'mail_templates', 'api_tokens', 'api_audit_logs',
  'admin_impersonation_logs', 'api_idempotency',
  'third_party_apis', 'system_settings',
]
const rank = (t) => (ORDER.indexOf(t) === -1 ? 999 : ORDER.indexOf(t))

async function adminDb(name) {
  const c = new pg.Client({ ...PG, database: 'postgres' })
  await c.connect()
  try {
    const r = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])
    if (!r.rowCount) {
      await c.query(`CREATE DATABASE ${q(name)}`)
      console.log(`  + 创建数据库 ${name}`)
    }
  } finally {
    await c.end()
  }
}

async function sqliteTables(client) {
  const r = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
  return r.rows.map((x) => x.name)
}

async function sqliteColumns(client, table) {
  const r = await client.execute(`PRAGMA table_info(${q(table)})`)
  return r.rows.map((x) => x.name)
}

async function pgColumns(pool, table) {
  const r = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`,
    [table],
  )
  return r.rows.map((x) => x.column_name)
}

async function migrateDatabase({ label, sqlitePath, dbName, ddl }) {
  console.log(`\n=== ${label} (${dbName}) ===`)
  await adminDb(dbName)

  const pool = new pg.Pool({ ...PG, database: dbName, max: 1 })
  try {
    for (const sql of ddl) await pool.query(sql)

    const client = createClient({ url: `file:${sqlitePath}` })
    const tables = (await sqliteTables(client)).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))

    // 清空目标库（保留结构），保证可重复执行
    const existing = (await pool.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'`,
    )).rows.map((r) => r.table_name)
    const toTruncate = existing.filter((t) => tables.includes(t))
    if (toTruncate.length) {
      await pool.query(`TRUNCATE TABLE ${toTruncate.map(q).join(', ')} RESTART IDENTITY CASCADE`)
    }

    let totalRows = 0
    for (const table of tables) {
      if (!existing.includes(table)) {
        console.log(`  ! 跳过 ${table}（目标库无此表）`)
        continue
      }
      const sCols = await sqliteColumns(client, table)
      const pCols = await pgColumns(pool, table)
      const cols = sCols.filter((c) => pCols.includes(c))
      if (!cols.length) {
        console.log(`  ! 跳过 ${table}（无公共列）`)
        continue
      }
      const dropped = sCols.filter((c) => !pCols.includes(c))

      const rows = await client.execute(`SELECT * FROM ${q(table)}`)
      if (!rows.rows.length) {
        console.log(`  - ${table}: 0 行${dropped.length ? `（忽略列 ${dropped.join(',')}）` : ''}`)
        continue
      }

      const sql = `INSERT INTO ${q(table)} (${cols.map(q).join(',')}) VALUES (${cols.map(() => '?').join(',')})`
      let idx = 0
      const pgSql = sql.replace(/\?/g, () => `$${++idx}`)
      for (const row of rows.rows) {
        await pool.query(pgSql, cols.map((c) => (row[c] === undefined ? null : row[c])))
      }

      // 重置自增序列
      await pool.query(
        `SELECT setval(pg_get_serial_sequence('${table}', 'id'),
          COALESCE((SELECT MAX(id) FROM ${q(table)}), 1),
          (SELECT MAX(id) FROM ${q(table)}) IS NOT NULL)`,
      ).catch(() => {})

      totalRows += rows.rows.length
      console.log(`  + ${table}: ${rows.rows.length} 行${dropped.length ? `（忽略列 ${dropped.join(',')}）` : ''}`)
    }

    await client.close()

    // 校验
    let ok = true
    for (const table of tables) {
      if (!existing.includes(table)) continue
      const srcCount = (await (async () => {
        const c = createClient({ url: `file:${sqlitePath}` })
        const r = await c.execute(`SELECT COUNT(*) AS n FROM ${q(table)}`)
        await c.close()
        return Number(r.rows[0].n)
      })())
      const dst = await pool.query(`SELECT COUNT(*)::int AS n FROM ${q(table)}`)
      if (srcCount !== dst.rows[0].n) {
        ok = false
        console.log(`  ✗ ${table}: 源 ${srcCount} ≠ 目标 ${dst.rows[0].n}`)
      }
    }
    console.log(`  迁移完成：${totalRows} 行，行数校验 ${ok ? '全部一致' : '存在差异'}`)
  } finally {
    await pool.end()
  }
}

;(async () => {
  if (!fs.existsSync(SRC)) {
    console.error('源数据目录不存在:', SRC)
    process.exit(1)
  }

  await migrateDatabase({
    label: '主库',
    sqlitePath: path.join(SRC, 'classfire.db'),
    dbName: PG.database,
    ddl: MAIN_DDL,
  })

  const schoolDir = path.join(SRC, 'schools')
  const files = fs.readdirSync(schoolDir).filter((f) => /^\d+\.db$/.test(f))
  for (const f of files) {
    const id = Number(f.replace(/\.db$/, ''))
    await migrateDatabase({
      label: `学校 ${id}`,
      sqlitePath: path.join(schoolDir, f),
      dbName: `${PG.database}_school_${id}`,
      ddl: SCHOOL_DDL,
    })
  }

  console.log('\n全部迁移完成')
})().catch((e) => {
  console.error('迁移失败:', e)
  process.exit(1)
})
