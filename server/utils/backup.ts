// 通用的数据库 dump / restore（PostgreSQL）
// 把每个库的所有用户表序列化为 JSON；恢复时清空并重新插入。

/** SQL 标识符加引号 */
const q = (name: string) => `"${name.replace(/"/g, '""')}"`

/** 依赖顺序（父表在前），未知表排最后 */
const TABLE_ORDER = [
  'schools', 'grades', 'admins', 'classes', 'users',
  'applications', 'announcements',
  'score_logs', 'score_templates', 'seat_layout_config', 'seat_data',
  'mail_services', 'mail_templates', 'api_tokens', 'api_audit_logs',
  'admin_impersonation_logs', 'api_idempotency',
  'third_party_apis', 'system_settings',
]

function sortTables(tables: string[]): string[] {
  const rank = (t: string) => {
    const i = TABLE_ORDER.indexOf(t)
    return i === -1 ? 999 : i
  }
  return [...tables].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

async function listTables(client: any): Promise<string[]> {
  const rows = await client.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
     ORDER BY table_name`,
  )
  return rows.map((r: any) => r.table_name as string)
}

async function tableColumns(client: any, table: string): Promise<string[]> {
  const rows = await client.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [table],
  )
  return rows.map((r: any) => r.column_name as string)
}

export interface DumpedTable {
  table: string
  columns: string[]
  rows: Record<string, any>[]
}

/** 导出某个库的所有表 */
export async function dumpDb(client: any): Promise<DumpedTable[]> {
  const tables = sortTables(await listTables(client))
  const dumped: DumpedTable[] = []
  for (const t of tables) {
    const cols = await tableColumns(client, t)
    const rows = await client.query(`SELECT * FROM ${q(t)}`)
    dumped.push({
      table: t,
      columns: cols,
      rows: rows.map((r: any) => {
        const o: Record<string, any> = {}
        for (const c of cols) o[c] = r[c]
        return o
      }),
    })
  }
  return dumped
}

/** 恢复某个库：清空并插入（仅处理已存在的表，忽略 schema 差异列） */
export async function restoreDb(
  client: any,
  tables: { table: string; columns?: string[]; rows?: Record<string, any>[] }[],
): Promise<{ tables: number; rows: number }> {
  const existing = new Set(await listTables(client))
  const targets = sortTables((tables || []).map((t) => t.table).filter((t) => existing.has(t)))

  if (targets.length) {
    await client.execute(`TRUNCATE TABLE ${targets.map(q).join(', ')} RESTART IDENTITY CASCADE`)
  }

  let tableCount = 0
  let rowCount = 0

  for (const t of targets) {
    const entry = (tables || []).find((x) => x.table === t)
    if (!entry) continue

    const cols = await tableColumns(client, t)
    const validCols = (entry.columns || []).filter((c) => cols.includes(c))
    if (!validCols.length) continue

    tableCount++
    const placeholders = validCols.map(() => '?').join(',')
    const sql = `INSERT INTO ${q(t)} (${validCols.map(q).join(',')}) VALUES (${placeholders})`

    for (const row of entry.rows || []) {
      await client.execute({ sql, args: validCols.map((c) => (row as any)[c] ?? null) })
      rowCount++
    }

    // 重置自增序列，避免显式 id 插入后新记录主键冲突
    try {
      await client.execute(
        `SELECT setval(pg_get_serial_sequence('${t.replace(/'/g, "''")}', 'id'),
          COALESCE((SELECT MAX(id) FROM ${q(t)}), 1),
          (SELECT MAX(id) FROM ${q(t)}) IS NOT NULL)`,
      )
    } catch {
      // 无 id 列或非 serial 的表忽略
    }
  }

  return { tables: tableCount, rows: rowCount }
}
