import { ensureSchoolSchema } from '../database/db'

/**
 * 为新学校创建独立数据库（PostgreSQL）并初始化所有表。
 * 幂等：已存在则只做建表检查。
 */
export async function createSchoolDb(schoolId: number) {
  await ensureSchoolSchema(schoolId)
  console.log(`[ClassFire][pg] 学校 ID=${schoolId} 的数据库已就绪`)
}
