// ===== PostgreSQL DDL（一租户一库）=====
// 主库与学校库的建表语句集中在此，init / 建库 / 迁移脚本共用，避免结构漂移。
// 约定：所有时间列仍用 TEXT 存 ISO 8601 字符串，与历史数据、前端格式化逻辑保持一致。

/** 与 new Date().toISOString() 等价的默认值（UTC，毫秒，带 Z） */
export const ISO_NOW_DEFAULT =
  `(to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))`

const TS = `text NOT NULL DEFAULT ${ISO_NOW_DEFAULT}`

export const MAIN_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS schools (
    id serial PRIMARY KEY,
    name text NOT NULL,
    disabled integer NOT NULL DEFAULT 0,
    created_at ${TS},
    CONSTRAINT schools_name_unq UNIQUE (name)
  )`,

  `CREATE TABLE IF NOT EXISTS admins (
    id serial PRIMARY KEY,
    username text NOT NULL,
    password_hash text NOT NULL,
    role text NOT NULL DEFAULT 'school_admin',
    school_id integer REFERENCES schools(id) ON DELETE CASCADE,
    grade_id integer,
    class_id integer,
    api_token text,
    must_change_password integer NOT NULL DEFAULT 0,
    disabled integer NOT NULL DEFAULT 0,
    email text,
    email_bound_at text,
    created_at ${TS},
    last_login text,
    CONSTRAINT admins_username_school_unq UNIQUE (username, school_id),
    CONSTRAINT admins_email_unq UNIQUE (email)
  )`,

  `CREATE TABLE IF NOT EXISTS applications (
    id serial PRIMARY KEY,
    school_name text NOT NULL,
    grade_name text,
    class_name text,
    applicant_name text NOT NULL,
    contact_phone text,
    contact_email text,
    reason text,
    status text NOT NULL DEFAULT 'pending',
    review_note text,
    reviewed_by integer REFERENCES admins(id),
    reviewed_at text,
    created_school_id integer REFERENCES schools(id),
    created_admin_id integer REFERENCES admins(id),
    school_deleted integer NOT NULL DEFAULT 0,
    deleted_school_id integer,
    created_at ${TS}
  )`,

  `CREATE TABLE IF NOT EXISTS announcements (
    id serial PRIMARY KEY,
    title text NOT NULL,
    content text NOT NULL,
    type text NOT NULL DEFAULT 'info',
    active integer NOT NULL DEFAULT 1,
    created_by integer REFERENCES admins(id),
    created_at ${TS},
    updated_at text
  )`,

  `CREATE TABLE IF NOT EXISTS third_party_apis (
    id serial PRIMARY KEY,
    api_name text NOT NULL,
    api_url text NOT NULL,
    created_at ${TS}
  )`,

  `CREATE TABLE IF NOT EXISTS system_settings (
    id serial PRIMARY KEY,
    setting_key text NOT NULL UNIQUE,
    setting_value text,
    description text,
    updated_at text
  )`,

  `CREATE TABLE IF NOT EXISTS mail_services (
    id serial PRIMARY KEY,
    name text NOT NULL,
    provider text NOT NULL DEFAULT 'custom',
    host text NOT NULL,
    port integer NOT NULL DEFAULT 587,
    secure text NOT NULL DEFAULT 'tls',
    username text NOT NULL DEFAULT '',
    password text NOT NULL DEFAULT '',
    from_name text NOT NULL DEFAULT '',
    from_address text NOT NULL DEFAULT '',
    priority integer NOT NULL DEFAULT 0,
    enabled integer NOT NULL DEFAULT 1,
    created_at ${TS},
    updated_at text
  )`,

  `CREATE TABLE IF NOT EXISTS mail_templates (
    id serial PRIMARY KEY,
    slug text NOT NULL UNIQUE,
    name text NOT NULL,
    subject text NOT NULL DEFAULT '',
    body_html text NOT NULL DEFAULT '',
    variables text NOT NULL DEFAULT '[]',
    created_at ${TS},
    updated_at text
  )`,

  `CREATE TABLE IF NOT EXISTS api_tokens (
    id serial PRIMARY KEY,
    name text NOT NULL,
    token_prefix text NOT NULL,
    token_hash text NOT NULL UNIQUE,
    school_id integer NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
    scope_type text NOT NULL,
    scope_grade_id integer,
    scope_class_id integer,
    scopes text NOT NULL DEFAULT '[]',
    created_by_admin_id integer REFERENCES admins(id) ON DELETE SET NULL,
    created_by_role text NOT NULL,
    disabled integer NOT NULL DEFAULT 0,
    expires_at text,
    last_used_at text,
    last_used_ip text,
    call_count integer NOT NULL DEFAULT 0,
    created_at ${TS}
  )`,
  `CREATE INDEX IF NOT EXISTS api_tokens_school_idx ON api_tokens(school_id)`,

  `CREATE TABLE IF NOT EXISTS api_audit_logs (
    id serial PRIMARY KEY,
    token_id integer,
    token_prefix text,
    school_id integer,
    method text NOT NULL,
    path text NOT NULL,
    status_code integer NOT NULL,
    latency_ms integer NOT NULL DEFAULT 0,
    ip text,
    user_agent text,
    request_id text NOT NULL DEFAULT '',
    error_message text,
    created_at ${TS}
  )`,
  `CREATE INDEX IF NOT EXISTS api_audit_logs_token_idx ON api_audit_logs(token_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS api_audit_logs_created_idx ON api_audit_logs(created_at)`,

  `CREATE TABLE IF NOT EXISTS admin_impersonation_logs (
    id serial PRIMARY KEY,
    action text NOT NULL,
    actor_id integer NOT NULL,
    actor_name text NOT NULL,
    target_id integer,
    target_name text,
    school_id integer,
    school_name text,
    node_kind text,
    node_name text,
    bypassed_security integer NOT NULL DEFAULT 0,
    ip text,
    user_agent text,
    created_at ${TS}
  )`,
  `CREATE INDEX IF NOT EXISTS imp_logs_created_idx ON admin_impersonation_logs(created_at)`,
  `CREATE INDEX IF NOT EXISTS imp_logs_actor_idx ON admin_impersonation_logs(actor_id, created_at)`,
]

export const SCHOOL_DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS grades (
    id serial PRIMARY KEY,
    name text NOT NULL,
    created_at ${TS},
    CONSTRAINT grades_name_unq UNIQUE (name)
  )`,

  `CREATE TABLE IF NOT EXISTS classes (
    id serial PRIMARY KEY,
    grade_id integer NOT NULL REFERENCES grades(id) ON DELETE CASCADE,
    name text NOT NULL,
    created_at ${TS},
    CONSTRAINT classes_grade_name_unq UNIQUE (grade_id, name)
  )`,

  `CREATE TABLE IF NOT EXISTS users (
    id serial PRIMARY KEY,
    class_id integer REFERENCES classes(id) ON DELETE CASCADE,
    username text NOT NULL,
    password_hash text NOT NULL,
    actual_name text,
    email text,
    email_bound_at text,
    disabled integer NOT NULL DEFAULT 0,
    must_change_password integer NOT NULL DEFAULT 0,
    total_score integer NOT NULL DEFAULT 0,
    add_score integer NOT NULL DEFAULT 0,
    deduct_score integer NOT NULL DEFAULT 0,
    score_count integer NOT NULL DEFAULT 0,
    created_at ${TS},
    CONSTRAINT users_class_username_unq UNIQUE (class_id, username),
    CONSTRAINT users_email_unq UNIQUE (email)
  )`,

  `CREATE TABLE IF NOT EXISTS score_logs (
    id serial PRIMARY KEY,
    user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    username text NOT NULL,
    score_change integer NOT NULL,
    description text,
    created_at ${TS}
  )`,
  `CREATE INDEX IF NOT EXISTS score_logs_user_idx ON score_logs(user_id)`,

  `CREATE TABLE IF NOT EXISTS score_templates (
    id serial PRIMARY KEY,
    class_id integer REFERENCES classes(id) ON DELETE CASCADE,
    name text NOT NULL,
    score_change integer NOT NULL,
    description text,
    created_at ${TS},
    updated_at ${TS}
  )`,

  `CREATE TABLE IF NOT EXISTS seat_layout_config (
    id serial PRIMARY KEY,
    class_id integer NOT NULL UNIQUE REFERENCES classes(id) ON DELETE CASCADE,
    group_count integer NOT NULL DEFAULT 4,
    rows_per_group integer NOT NULL DEFAULT 3,
    cols_per_group integer NOT NULL DEFAULT 3,
    has_aisle integer NOT NULL DEFAULT 0
  )`,

  `CREATE TABLE IF NOT EXISTS seat_data (
    id serial PRIMARY KEY,
    class_id integer NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    group_index integer NOT NULL,
    row_index integer NOT NULL,
    col_index integer NOT NULL,
    user_id integer REFERENCES users(id) ON DELETE SET NULL,
    is_aisle integer NOT NULL DEFAULT 0,
    created_at ${TS},
    updated_at ${TS},
    CONSTRAINT seat_data_unique UNIQUE (class_id, group_index, row_index, col_index)
  )`,

  `CREATE TABLE IF NOT EXISTS api_idempotency (
    id serial PRIMARY KEY,
    token_id integer NOT NULL,
    key text NOT NULL,
    endpoint text NOT NULL,
    response_json text NOT NULL,
    created_at ${TS},
    CONSTRAINT api_idempotency_token_key_unq UNIQUE (token_id, key)
  )`,
]

/** 批量执行 DDL（幂等） */
export async function runDdl(client: { execute: (sql: string) => Promise<any> }, ddl: string[]) {
  for (const sql of ddl) {
    await client.execute(sql)
  }
}
