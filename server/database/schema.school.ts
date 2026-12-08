// 学校库 schema：grades / classes / users / score_logs / score_templates / seat_layout / seat_data
// 数据库：PostgreSQL（每校一个独立数据库）
import { pgTable, text, integer, serial, unique, index } from 'drizzle-orm/pg-core'

// ===== grades =====
export const grades = pgTable('grades', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  unique('grades_name_unq').on(table.name),
])

// ===== classes =====
export const classes = pgTable('classes', {
  id: serial('id').primaryKey(),
  gradeId: integer('grade_id').notNull().references(() => grades.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  unique('classes_grade_name_unq').on(table.gradeId, table.name),
])

// ===== users =====
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  classId: integer('class_id').references(() => classes.id, { onDelete: 'cascade' }),
  username: text('username').notNull(),
  passwordHash: text('password_hash').notNull(),
  actualName: text('actual_name'),
  email: text('email'),
  emailBoundAt: text('email_bound_at'),
  disabled: integer('disabled').notNull().default(0),
  mustChangePassword: integer('must_change_password').notNull().default(0),
  totalScore: integer('total_score').notNull().default(0),
  addScore: integer('add_score').notNull().default(0),
  deductScore: integer('deduct_score').notNull().default(0),
  scoreCount: integer('score_count').notNull().default(0),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  unique('users_class_username_unq').on(table.classId, table.username),
  unique('users_email_unq').on(table.email),
])

// ===== score_logs =====
export const scoreLogs = pgTable('score_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  username: text('username').notNull(),
  scoreChange: integer('score_change').notNull(),
  description: text('description'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index('score_logs_user_idx').on(table.userId),
])

// ===== score_templates =====
export const scoreTemplates = pgTable('score_templates', {
  id: serial('id').primaryKey(),
  classId: integer('class_id').references(() => classes.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  scoreChange: integer('score_change').notNull(),
  description: text('description'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()).$onUpdate(() => new Date().toISOString()),
})

// ===== seat_layout_config =====
export const seatLayoutConfig = pgTable('seat_layout_config', {
  id: serial('id').primaryKey(),
  classId: integer('class_id').notNull().unique().references(() => classes.id, { onDelete: 'cascade' }),
  groupCount: integer('group_count').notNull().default(4),
  rowsPerGroup: integer('rows_per_group').notNull().default(3),
  colsPerGroup: integer('cols_per_group').notNull().default(3),
  hasAisle: integer('has_aisle').notNull().default(0),
})

// ===== seat_data =====
export const seatData = pgTable('seat_data', {
  id: serial('id').primaryKey(),
  classId: integer('class_id').notNull().references(() => classes.id, { onDelete: 'cascade' }),
  groupIndex: integer('group_index').notNull(),
  rowIndex: integer('row_index').notNull(),
  colIndex: integer('col_index').notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  isAisle: integer('is_aisle').notNull().default(0),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()).$onUpdate(() => new Date().toISOString()),
}, (table) => [
  unique('seat_data_unique').on(table.classId, table.groupIndex, table.rowIndex, table.colIndex),
])

// ===== api_idempotency（外部 API 幂等键）=====
export const apiIdempotency = pgTable('api_idempotency', {
  id: serial('id').primaryKey(),
  tokenId: integer('token_id').notNull(),
  key: text('key').notNull(),
  endpoint: text('endpoint').notNull(),
  responseJson: text('response_json').notNull(),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  unique('api_idempotency_token_key_unq').on(table.tokenId, table.key),
])
