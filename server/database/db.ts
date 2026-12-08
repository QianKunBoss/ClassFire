import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { createError } from 'h3'
import * as mainSchema from './schema.main'
import * as schoolSchema from './schema.school'
import { MAIN_DDL, SCHOOL_DDL, runDdl } from './ddl'

// ===== 连接配置（全部走环境变量，禁止硬编码口令）=====
function baseConfig() {
  return {
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'postgres',
    password: process.env.PGPASSWORD || '',
    ssl: process.env.PGSSL === '1' ? { rejectUnauthorized: false } : undefined,
    max: Number(process.env.PG_POOL_MAX || 8),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  }
}

/** 主库名（默认 classfire） */
export function mainDatabaseName(): string {
  return process.env.PG_DATABASE || 'classfire'
}

/** 学校库名：一租户一库 */
export function schoolDatabaseName(schoolId: number): string {
  return `${mainDatabaseName()}_school_${schoolId}`
}

// bigint(20) / numeric(1700) 默认返回字符串，业务代码按数字处理（count(*) 等）
pg.types.setTypeParser(20, (v: string) => Number(v))
pg.types.setTypeParser(1700, (v: string) => Number(v))

// ===== 连接池缓存 =====
const pools = new Map<string, pg.Pool>()
const ensuredDatabases = new Set<string>()
const ensuredSchemas = new Set<string>()

export function getPool(database: string): pg.Pool {
  const cached = pools.get(database)
  if (cached) return cached
  const pool = new pg.Pool({ ...baseConfig(), database })
  pool.on('error', (err) => {
    console.error(`[ClassFire][pg:${database}] idle client error:`, err.message)
  })
  pools.set(database, pool)
  return pool
}

export async function closeAllPools() {
  for (const [name, pool] of pools) {
    try { await pool.end() } catch { /* ignore */ }
    pools.delete(name)
  }
}

// ===== 原生 SQL 兼容层 =====
// 现有业务代码大量使用 libsql 风格的 client.execute({ sql, args }) 与 `?` 占位符。
// 这里做一层薄适配：`?` → `$n`，并保持 { rows, rowsAffected } 返回结构。

/** 把 SQLite 的 `?` 占位符转成 PG 的 `$n`（跳过字符串/标识符/注释内部） */
export function toPgSql(sql: string): string {
  let out = ''
  let i = 0
  let n = 0
  let word = ''
  let state: 'normal' | 'sq' | 'dq' | 'line' | 'block' = 'normal'

  const flushWord = () => {
    if (!word) return
    // SQLite 的 LIKE 默认大小写不敏感，PG 的 LIKE 区分大小写；统一改为 ILIKE 保持一致
    out += /^like$/i.test(word) ? 'ILIKE' : word
    word = ''
  }

  while (i < sql.length) {
    const ch = sql[i]
    const nx = sql[i + 1]

    if (state === 'sq') {
      out += ch
      if (ch === "'") {
        if (nx === "'") { out += nx; i += 2; continue }
        state = 'normal'
      }
      i++
      continue
    }
    if (state === 'dq') {
      out += ch
      if (ch === '"') state = 'normal'
      i++
      continue
    }
    if (state === 'line') {
      out += ch
      if (ch === '\n') state = 'normal'
      i++
      continue
    }
    if (state === 'block') {
      out += ch
      if (ch === '*' && nx === '/') { out += '/'; i += 2; state = 'normal'; continue }
      i++
      continue
    }

    if (ch === "'") { flushWord(); state = 'sq'; out += ch; i++; continue }
    if (ch === '"') { flushWord(); state = 'dq'; out += ch; i++; continue }
    if (ch === '-' && nx === '-') { flushWord(); state = 'line'; out += '--'; i += 2; continue }
    if (ch === '/' && nx === '*') { flushWord(); state = 'block'; out += '/*'; i += 2; continue }
    if (ch === '?') { flushWord(); n++; out += `$${n}`; i++; continue }
    if (/[A-Za-z_]/.test(ch)) { word += ch; i++; continue }
    if (word) flushWord()
    out += ch
    i++
  }
  flushWord()
  return out
}

export interface ExecResult { rows: any[]; rowsAffected: number }

export interface RawClient {
  /** 兼容 libsql：execute(sql, args) 与 execute({ sql, args }) 两种写法 */
  execute(arg: string | { sql: string; args?: any[] }, args?: any[]): Promise<ExecResult>
  /** 直接取多行（便捷方法） */
  query<T = any>(sql: string, args?: any[]): Promise<T[]>
  transaction<T>(fn: (tx: RawClient) => Promise<T>): Promise<T>
  close(): Promise<void>
  readonly driver: 'postgres'
}

type Queryable = { query: (text: string, values?: any[]) => Promise<any> }

function makeClient(executor: Queryable, release?: () => void): RawClient {
  const run = async (
    arg: string | { sql: string; args?: any[] },
    extraArgs?: any[],
  ): Promise<ExecResult> => {
    const raw = typeof arg === 'string' ? arg : arg.sql
    const values = typeof arg === 'string' ? (extraArgs || []) : (arg.args || [])
    const res = await executor.query(toPgSql(raw), values)
    return { rows: res.rows || [], rowsAffected: res.rowCount ?? 0 }
  }

  return {
    driver: 'postgres',
    execute: run,
    async query<T = any>(sql: string, args: any[] = []) {
      return (await run({ sql, args })).rows as T[]
    },
    async transaction<T>(fn: (tx: RawClient) => Promise<T>) {
      // 池上的 client 不支持嵌套事务：进入事务时换用专用连接
      const pool = executor as unknown as pg.Pool
      if (typeof (pool as any).connect !== 'function') {
        throw new Error('transaction() 只能在连接池上开启')
      }
      const conn = await pool.connect()
      try {
        await conn.query('BEGIN')
        const result = await fn(makeClient(conn))
        await conn.query('COMMIT')
        return result
      } catch (err) {
        try { await conn.query('ROLLBACK') } catch { /* ignore */ }
        throw err
      } finally {
        conn.release()
      }
    },
    async close() {
      // 共享连接池不随请求关闭；仅释放事务连接（如果有）
      if (release) release()
    },
  }
}

const compatCache = new Map<string, RawClient>()

function compatFor(database: string): RawClient {
  const cached = compatCache.get(database)
  if (cached) return cached
  const client = makeClient(getPool(database))
  compatCache.set(database, client)
  return client
}

// ===== 建库 / 建表 =====
async function ensureDatabase(database: string) {
  if (ensuredDatabases.has(database)) return
  const admin = new pg.Client({ ...baseConfig(), database: 'postgres' })
  await admin.connect()
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [database])
    if (!exists.rowCount) {
      if (!/^[A-Za-z0-9_]+$/.test(database)) {
        throw new Error(`非法数据库名：${database}`)
      }
      await admin.query(`CREATE DATABASE "${database}"`)
      console.log(`[ClassFire][pg] 已创建数据库 ${database}`)
    }
  } finally {
    await admin.end()
  }
  ensuredDatabases.add(database)
}

async function ensureSchema(database: string, ddl: string[]) {
  const key = `${database}::${ddl.length}`
  if (ensuredSchemas.has(key)) return
  await ensureDatabase(database)
  await runDdl(compatFor(database), ddl)
  ensuredSchemas.add(key)
}

export async function ensureMainSchema() {
  await ensureSchema(mainDatabaseName(), MAIN_DDL)
}

export async function ensureSchoolSchema(schoolId: number) {
  await ensureSchema(schoolDatabaseName(schoolId), SCHOOL_DDL)
}

/** 物理删除某个学校的数据库（对应旧版删除 .db 文件） */
export async function dropSchoolDatabase(schoolId: number) {
  const name = schoolDatabaseName(schoolId)
  const admin = new pg.Client({ ...baseConfig(), database: 'postgres' })
  await admin.connect()
  try {
    // WITH (FORCE) 会断开残留连接（PG 13+）
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
  } finally {
    await admin.end()
  }
  ensuredDatabases.delete(name)
  ensuredSchemas.delete(`${name}::${SCHOOL_DDL.length}`)
  const pool = pools.get(name)
  if (pool) {
    try { await pool.end() } catch { /* ignore */ }
    pools.delete(name)
  }
  compatCache.delete(name)
  console.log(`[ClassFire][pg] 已删除学校数据库 ${name}`)
}

// ===== Drizzle 方言兼容层 =====
// 历史代码大量使用 SQLite 方言的 .get() / .all()（PG 方言没有这两个方法）。
// 这里在 QueryBuilder 原型上补一份等价实现，避免改动 200+ 处调用点。
function installSqliteCompat(db: any, sampleTable: any) {
  const protos = new Set<any>()
  const add = (builder: any) => {
    if (!builder) return
    const p = Object.getPrototypeOf(builder)
    if (p) protos.add(p)
  }

  try { add(db.select().from(sampleTable)) } catch { /* ignore */ }
  try { add(db.insert(sampleTable).values({} as any)) } catch { /* ignore */ }
  try { add(db.insert(sampleTable).values({} as any).returning()) } catch { /* ignore */ }
  try { add(db.update(sampleTable).set({} as any)) } catch { /* ignore */ }
  try { add(db.delete(sampleTable)) } catch { /* ignore */ }

  for (const proto of protos) {
    if ((proto as any).__cfCompat) continue
    Object.defineProperty(proto, '__cfCompat', { value: true, configurable: true })

    Object.defineProperty(proto, 'all', {
      configurable: true,
      writable: true,
      value: async function () {
        return await this.execute()
      },
    })

    Object.defineProperty(proto, 'get', {
      configurable: true,
      writable: true,
      value: async function () {
        const limited = typeof this.limit === 'function' ? this.limit(1) : this
        const rows = await limited.execute()
        return Array.isArray(rows) ? rows[0] : rows
      },
    })
  }

  return db
}

// ===== 主库 =====
let _mainDb: any = null

export function useMainDb() {
  if (_mainDb) return _mainDb
  _mainDb = installSqliteCompat(
    drizzle(getPool(mainDatabaseName()), { schema: mainSchema }),
    mainSchema.schools,
  )
  return _mainDb
}

/** 主库原始 client（兼容 libsql 调用形态） */
export function getMainRawClient(): RawClient {
  return compatFor(mainDatabaseName())
}

/**
 * 兼容旧代码：指向 useMainDb()
 * @deprecated 新代码请用 useMainDb() / useSchoolDb()
 */
export function useDb() {
  console.warn('[ClassFire] useDb() 已废弃，请迁移到 useMainDb() / useSchoolDb()')
  return useMainDb()
}

/**
 * 【安全】校验学校在主库 schools 表中真实存在。
 * 防止超管传入任意 schoolId 时凭空建出"幽灵库"。
 */
async function assertSchoolExists(schoolId: number) {
  if (!Number.isInteger(schoolId) || schoolId <= 0) {
    throw createError({ statusCode: 400, message: `schoolId 不合法：${schoolId}` })
  }

  try {
    const rows = await compatFor(mainDatabaseName()).query('SELECT id FROM schools WHERE id = $1 LIMIT 1', [schoolId])
    if (rows.length === 0) {
      throw createError({ statusCode: 404, message: `学校不存在（schoolId=${schoolId}）` })
    }
  } catch (e: any) {
    // 主库尚未建表（首次启动）时放行，交由 initDatabase 流程处理
    if (e?.code === '42P01' || e?.message?.includes('does not exist')) return
    throw e
  }
}

// ===== 学校库 =====
export async function useSchoolDb(event: any, schoolId: number) {
  const key = `_schoolDb_${schoolId}`
  if (event.context[key]) return event.context[key]

  await assertSchoolExists(schoolId)
  await ensureSchoolSchema(schoolId)

  const db = installSqliteCompat(
    drizzle(getPool(schoolDatabaseName(schoolId)), { schema: schoolSchema }),
    schoolSchema.grades,
  )
  event.context[key] = db
  event.context[`_schoolClient_${schoolId}`] = compatFor(schoolDatabaseName(schoolId))
  return db
}

/** 学校库原始 client（raw SQL / JOIN 场景） */
export async function getSchoolRawClient(event: any, schoolId: number): Promise<RawClient> {
  const key = `_schoolClient_${schoolId}`
  if (!event.context[key]) {
    await useSchoolDb(event, schoolId)
  }
  return event.context[key]
}

/**
 * 兼容旧签名：历史上用于按需执行 schema 迁移。
 * PG 下建表统一由 ensureSchoolSchema 幂等完成，这里保留空实现避免调用方报错。
 */
export async function migrateSchoolDb(_client: any, _schoolId: number) {
  // no-op
}

/**
 * 启动期确保所有学校库就绪（建库 + 建表）。
 * 学校列表以主库 schools 表为准，不再扫描磁盘文件。
 */
export async function migrateAllSchoolDbs() {
  let schools: { id: number }[] = []
  try {
    schools = await compatFor(mainDatabaseName()).query<{ id: number }>('SELECT id FROM schools')
  } catch (e: any) {
    console.warn('[ClassFire][pg] 读取学校列表失败，跳过学校库初始化:', e?.message || e)
    return
  }

  let ok = 0
  let fail = 0
  for (const s of schools) {
    try {
      await ensureSchoolSchema(Number(s.id))
      ok++
    } catch (e: any) {
      fail++
      console.error(`[ClassFire][pg] 学校库 ${s.id} 初始化失败:`, e?.message || e)
    }
  }
  console.log(`[ClassFire][pg] 学校库就绪：成功 ${ok}，失败 ${fail}`)
}
