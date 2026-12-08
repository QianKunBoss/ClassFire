import { requireAdmin, getSchoolIdFromRequest, verifyAdminPassword } from '../../utils/auth'
import { getSchoolRawClient } from '../../database/db'

// POST /api/admin/term-switch — 新学期切换（清空学校库数据）
export default defineEventHandler(async (event) => {
  const admin = await requireAdmin(event)
  const schoolId = await getSchoolIdFromRequest(event)
  const client = await getSchoolRawClient(event, schoolId)

  const body = await readBody(event) as {
    password: string
    keepUsers?: boolean
    keepRecords?: boolean
  }

  if (!body.password) {
    throw createError({ statusCode: 400, message: '请输入管理员密码进行确认' })
  }

  const valid = await verifyAdminPassword(admin.id, body.password)
  if (!valid) {
    throw createError({ statusCode: 403, message: '密码错误' })
  }

  try {
    await client.transaction(async (tx) => {
      if (!body.keepUsers) {
        // users 的外键级联会一并清空 score_logs / seat_data
        await tx.execute('DELETE FROM users')
        await tx.execute('ALTER SEQUENCE users_id_seq RESTART WITH 1')
      }

      if (!body.keepRecords) {
        await tx.execute('DELETE FROM score_logs')
        await tx.execute('ALTER SEQUENCE score_logs_id_seq RESTART WITH 1')
      }
    })
    return { success: true, message: '新学期切换成功' }
  } catch {
    throw createError({ statusCode: 500, message: '操作失败' })
  }
})
