// ===== 主库 schema：schools / admins / applications / announcements =====
// 数据库：PostgreSQL（一租户一库，主库 + 每校一个库）
import { pgTable, text, integer, serial, unique, index } from 'drizzle-orm/pg-core'

export const ROLE_SUPER_ADMIN = 'super_admin'
export const ROLE_SCHOOL_ADMIN = 'school_admin'
export const ROLE_GRADE_ADMIN = 'grade_admin'
export const ROLE_CLASS_ADMIN = 'class_admin'

// ===== schools（主库）=====
export const schools = pgTable('schools', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  disabled: integer('disabled').notNull().default(0),  // 0=正常，1=禁用
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  unique('schools_name_unq').on(table.name),
])

// ===== admins（主库）=====
// schoolId: 该管理员属于哪个学校（null = 超级管理员）
// gradeId/classId: 管辖范围 hint（跨库无 FK）
// 同一学校内用户名唯一；不同学校可以重名
export const admins = pgTable('admins', {
  id: serial('id').primaryKey(),
  username: text('username').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default(ROLE_SCHOOL_ADMIN),
  schoolId: integer('school_id').references(() => schools.id, { onDelete: 'cascade' }),
  gradeId: integer('grade_id'),   // 仅 hint，无跨库 FK
  classId: integer('class_id'),  // 仅 hint，无跨库 FK
  /**
   * @deprecated 已被 api_tokens 表取代（v0.4.0 外部开放 API）。
   * 该字段从未被任何鉴权逻辑读取，仅 server/api/admin/list.get.ts 用它算 hasToken 展示。
   * 保留列以避免迁移风险，后续版本清理。请勿在新代码中使用。
   */
  apiToken: text('api_token'),
  mustChangePassword: integer('must_change_password').notNull().default(0),
  disabled: integer('disabled').notNull().default(0),  // 0=正常，1=禁用
  // 绑定邮箱：用于邮箱登录 / 邮箱验证码登录 / 找回密码。可空（未绑定）；非空时全局唯一
  email: text('email'),
  emailBoundAt: text('email_bound_at'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  lastLogin: text('last_login'),
}, (table) => [
  // 同一学校内用户名唯一（PG 中 NULL 互不冲突，与旧 SQLite 行为一致）
  unique('admins_username_school_unq').on(table.username, table.schoolId),
  // 邮箱唯一（仅对非空值生效，允许多个 NULL）
  unique('admins_email_unq').on(table.email),
])

// ===== applications（主库）=====
export const applications = pgTable('applications', {
  id: serial('id').primaryKey(),
  schoolName: text('school_name').notNull(),
  gradeName: text('grade_name'),
  className: text('class_name'),
  applicantName: text('applicant_name').notNull(),
  contactPhone: text('contact_phone'),
  contactEmail: text('contact_email'),
  reason: text('reason'),
  status: text('status').notNull().default('pending'),
  reviewNote: text('review_note'),
  reviewedBy: integer('reviewed_by').references(() => admins.id),
  reviewedAt: text('reviewed_at'),
  createdSchoolId: integer('created_school_id').references(() => schools.id),
  createdAdminId: integer('created_admin_id').references(() => admins.id),
  // 学校被删除标记：该校审核通过后又被超级管理员删除时为 1
  schoolDeleted: integer('school_deleted').notNull().default(0),
  // 被删学校 ID 快照：删除学校时把 created_school_id 复制到此列再置空（绕开 FK 约束）
  deletedSchoolId: integer('deleted_school_id'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
})

// ===== announcements（主库，全局公告）=====
export const announcements = pgTable('announcements', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  content: text('content').notNull(),
  type: text('type').notNull().default('info'),  // info / warning / important
  active: integer('active').notNull().default(1), // 1=启用，0=禁用
  createdBy: integer('created_by').references(() => admins.id),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at'),
})

// ===== third_party_apis（主库，全局）=====
/**
 * @deprecated 历史遗留空表，从未被任何代码读写。外部开放 API 请用 api_tokens。
 */
export const thirdPartyApis = pgTable('third_party_apis', {
  id: serial('id').primaryKey(),
  apiName: text('api_name').notNull(),
  apiUrl: text('api_url').notNull(),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
})

// ===== system_settings（主库，全局系统设置）=====
export const systemSettings = pgTable('system_settings', {
  id: serial('id').primaryKey(),
  settingKey: text('setting_key').notNull().unique(),
  settingValue: text('setting_value'),
  description: text('description'),
  updatedAt: text('updated_at').$defaultFn(() => new Date().toISOString()),
})

// ===== mail_services（主库，多邮件服务，支持优先级故障转移）=====
export const mailServices = pgTable('mail_services', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  provider: text('provider').notNull().default('custom'),
  host: text('host').notNull(),
  port: integer('port').notNull().default(587),
  secure: text('secure').notNull().default('tls'), // none / ssl / tls
  username: text('username').notNull().default(''),
  password: text('password').notNull().default(''),
  fromName: text('from_name').notNull().default(''),
  fromAddress: text('from_address').notNull().default(''),
  priority: integer('priority').notNull().default(0),
  enabled: integer('enabled').notNull().default(1),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at'),
})

// ===== mail_templates（主库，邮件发件模板）=====
export const mailTemplates = pgTable('mail_templates', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  subject: text('subject').notNull().default(''),
  bodyHtml: text('body_html').notNull().default(''),
  variables: text('variables').notNull().default('[]'), // JSON 数组
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at'),
})

// ===== api_tokens（主库，外部开放 API 凭证）=====
export const apiTokens = pgTable('api_tokens', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  tokenPrefix: text('token_prefix').notNull(),
  tokenHash: text('token_hash').notNull().unique(),    // sha256(明文) hex
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  scopeType: text('scope_type').notNull(),             // 'school' | 'grade' | 'class'
  scopeGradeId: integer('scope_grade_id'),
  scopeClassId: integer('scope_class_id'),
  scopes: text('scopes').notNull().default('[]'),      // JSON 数组
  createdByAdminId: integer('created_by_admin_id').references(() => admins.id, { onDelete: 'set null' }),
  createdByRole: text('created_by_role').notNull(),
  disabled: integer('disabled').notNull().default(0),
  expiresAt: text('expires_at'),
  lastUsedAt: text('last_used_at'),
  lastUsedIp: text('last_used_ip'),
  callCount: integer('call_count').notNull().default(0),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index('api_tokens_school_idx').on(table.schoolId),
])

// ===== api_audit_logs（主库，外部 API 调用审计）=====
export const apiAuditLogs = pgTable('api_audit_logs', {
  id: serial('id').primaryKey(),
  tokenId: integer('token_id'),
  tokenPrefix: text('token_prefix'),
  schoolId: integer('school_id'),
  method: text('method').notNull(),
  path: text('path').notNull(),
  statusCode: integer('status_code').notNull(),
  latencyMs: integer('latency_ms').notNull().default(0),
  ip: text('ip'),
  userAgent: text('user_agent'),
  requestId: text('request_id').notNull().default(''),
  errorMessage: text('error_message'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index('api_audit_logs_token_idx').on(table.tokenId, table.createdAt),
  index('api_audit_logs_created_idx').on(table.createdAt),
])

// ===== admin_impersonation_logs（超管免密进入组织 · 审计）=====
export const adminImpersonationLogs = pgTable('admin_impersonation_logs', {
  id: serial('id').primaryKey(),
  action: text('action').notNull(),                 // enter | exit
  actorId: integer('actor_id').notNull(),
  actorName: text('actor_name').notNull(),
  targetId: integer('target_id'),
  targetName: text('target_name'),
  schoolId: integer('school_id'),
  schoolName: text('school_name'),
  nodeKind: text('node_kind'),                      // school | grade | class
  nodeName: text('node_name'),
  bypassedSecurity: integer('bypassed_security').notNull().default(0),
  ip: text('ip'),
  userAgent: text('user_agent'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index('imp_logs_created_idx').on(table.createdAt),
  index('imp_logs_actor_idx').on(table.actorId, table.createdAt),
])
