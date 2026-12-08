import { and, eq, isNull } from 'drizzle-orm'
import { ensureMainSchema, getMainRawClient, useMainDb } from './db'
import { admins } from './schema.main'
import bcrypt from 'bcryptjs'

/**
 * 初始化主库（PostgreSQL）。
 * 建表由 ensureMainSchema() 幂等完成；这里只做种子数据与数据修补。
 */
export async function initDatabase() {
  await ensureMainSchema()

  const client = getMainRawClient()
  const db = useMainDb()

  // ===== 1. 插入超级管理员（如果不存在）=====
  const existingAdmin = await db
    .select({ id: admins.id })
    .from(admins)
    .where(and(eq(admins.username, 'admin'), isNull(admins.schoolId)))
    .limit(1)

  if (!existingAdmin.length) {
    const anyAdmin = await db.select({ id: admins.id }).from(admins).limit(1)
    if (!anyAdmin.length) {
      const passwordHash = bcrypt.hashSync('admin123', 10)
      await db.insert(admins).values({
        username: 'admin',
        passwordHash,
        role: 'super_admin',
        schoolId: null,
        // 初始超管使用默认口令，强制首次登录改密
        mustChangePassword: 1,
        createdAt: new Date().toISOString(),
      })
      console.log('[ClassFire] 超级管理员已创建: admin / admin123（已强制首次登录修改密码）')
    }
  }

  // ===== 2. 界面设置默认值 =====
  const uiDefaults: { key: string; value: string; desc: string }[] = [
    { key: 'system_title', value: 'ClassFire 班级操行分管理系统', desc: '系统标题' },
    { key: 'nav_title', value: 'ClassFire', desc: '导航栏标题' },
    { key: 'show_ranking', value: '1', desc: '显示排行榜' },
    { key: 'show_search', value: '1', desc: '显示搜索' },
    { key: 'enable_user_detail', value: '1', desc: '启用用户详情' },
    { key: 'show_statistics', value: '1', desc: '显示统计' },
  ]
  for (const u of uiDefaults) {
    await client.execute({
      sql: `INSERT INTO system_settings (setting_key, setting_value, description, updated_at)
            VALUES (?, ?, ?, ?) ON CONFLICT (setting_key) DO NOTHING`,
      args: [u.key, u.value, u.desc, new Date().toISOString()],
    })
  }
  console.log('[ClassFire] 界面设置默认值已就绪')

  // ===== 3. 邮件设置默认值 =====
  const emailDefaults: { key: string; value: string; desc: string }[] = [
    { key: 'mail_provider', value: 'custom', desc: '邮件服务提供商' },
    { key: 'mail_smtp_host', value: '', desc: 'SMTP 服务器地址' },
    { key: 'mail_secure', value: 'tls', desc: '安全连接：none / ssl / tls' },
    { key: 'mail_port', value: '587', desc: 'SMTP 端口号' },
    { key: 'mail_username', value: '', desc: 'SMTP 认证用户名' },
    { key: 'mail_password', value: '', desc: 'SMTP 认证密码' },
    { key: 'mail_from_name', value: '', desc: '发件人名称' },
    { key: 'mail_from_address', value: '', desc: '发件人邮箱' },
  ]
  for (const e of emailDefaults) {
    await client.execute({
      sql: `INSERT INTO system_settings (setting_key, setting_value, description, updated_at)
            VALUES (?, ?, ?, ?) ON CONFLICT (setting_key) DO NOTHING`,
      args: [e.key, e.value, e.desc, new Date().toISOString()],
    })
  }
  console.log('[ClassFire] 邮件设置默认值已就绪')

  // ===== 4. 旧邮件设置 → mail_services 第一条记录 =====
  const svcCountRows = await client.execute('SELECT COUNT(*) AS c FROM mail_services')
  const svcCount = Number((svcCountRows.rows[0] as any)?.c || 0)
  if (svcCount === 0) {
    const getOld = async (k: string) => {
      const r = await client.execute({ sql: 'SELECT setting_value FROM system_settings WHERE setting_key = ?', args: [k] })
      return (r.rows[0] as any)?.setting_value ?? ''
    }
    const oldHost = await getOld('mail_smtp_host')
    const oldUser = await getOld('mail_username')
    const oldPass = await getOld('mail_password')
    const oldFromName = await getOld('mail_from_name')
    const oldFromAddr = await getOld('mail_from_address')
    const oldSecure = await getOld('mail_secure')
    const oldPort = await getOld('mail_port')
    const oldProvider = await getOld('mail_provider')
    if (oldHost || oldFromAddr || oldUser || oldPass) {
      const resolvedSecure = ['none', 'ssl', 'tls'].includes(oldSecure) ? oldSecure : 'tls'
      const resolvedPort = Number(oldPort) || (resolvedSecure === 'ssl' ? 465 : 587)
      await client.execute({
        sql: `INSERT INTO mail_services (name, provider, host, port, secure, username, password, from_name, from_address, priority, enabled, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          '默认邮件服务（迁移自旧配置）',
          oldProvider || 'custom',
          oldHost,
          resolvedPort,
          resolvedSecure,
          oldUser,
          oldPass,
          oldFromName,
          oldFromAddr,
          0,
          1,
          new Date().toISOString(),
          new Date().toISOString(),
        ],
      })
      console.log('[ClassFire] 已将旧邮件设置迁移为 mail_services 记录')
    }
  }

  // ===== 5. 种子化邮件模板 =====
  const verificationCodeTemplate = {
    slug: 'verification_code',
    name: '邮箱验证码',
    subject: '【ClassFire】您的邮箱验证码',
    variables: ['code', 'email', 'expiresMinutes'],
    bodyHtml: `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#0b1220;color:#e2e8f0;border-radius:16px">
  <h2 style="color:#4a7ab5;margin:0 0 16px">ClassFire 班级积分管理系统</h2>
  <p style="margin:0 0 12px">您好，您正在申请入驻 ClassFire，本次操作的邮箱验证码为：</p>
  <div style="font-size:32px;font-weight:700;letter-spacing:6px;color:#4a7ab5;margin:12px 0">{{code}}</div>
  <p style="margin:0 0 8px;color:#94a3b8;font-size:14px">验证码有效期 {{expiresMinutes}} 分钟，请勿泄露给他人。若非本人操作请忽略本邮件。</p>
  <p style="margin:24px 0 0;color:#64748b;font-size:12px">本邮件由系统自动发送，请勿直接回复。</p>
</div>`,
  }
  const approvedTemplate = {
    slug: 'application_approved',
    name: '入驻申请通过通知',
    subject: '【ClassFire】您的入驻申请已通过',
    variables: ['applicantName', 'schoolName', 'role', 'username', 'password', 'loginUrl', 'schoolId'],
    bodyHtml: `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#0b1220;color:#e2e8f0;border-radius:16px">
  <h2 style="color:#4a7ab5;margin:0 0 16px">恭喜，申请已通过</h2>
  <p style="margin:0 0 12px">尊敬的 {{applicantName}}：</p>
  <p style="margin:0 0 12px">您提交的「{{schoolName}}」入驻申请已审核通过，您的账号已创建，可使用以下凭据登录系统：</p>
  <div style="background:#1a2233;border:1px solid rgba(74,122,181,0.35);border-radius:12px;padding:16px;margin:12px 0">
    <div style="margin:0 0 8px"><span style="color:#94a3b8;font-size:13px">角色</span><br><b style="color:#e2e8f0">{{role}}</b></div>
    <div style="margin:0 0 8px"><span style="color:#94a3b8;font-size:13px">用户名</span><br><b style="color:#4a7ab5;font-family:ui-monospace,monospace">{{username}}</b></div>
    <div style="margin:0"><span style="color:#94a3b8;font-size:13px">初始密码</span><br><b style="color:#4a7ab5;font-family:ui-monospace,monospace">{{password}}</b></div>
  </div>
  <p style="margin:0 0 8px;color:#94a3b8;font-size:14px">学校ID：{{schoolId}}</p>
  <p style="margin:0 0 8px"><a href="{{loginUrl}}" style="color:#4a7ab5">点击此处登录系统</a></p>
  <p style="margin:0;color:#fbbf24;font-size:13px">提示：出于安全考虑，首次登录后请立即修改密码。</p>
  <p style="margin:24px 0 0;color:#64748b;font-size:12px">本邮件由系统自动发送，请勿直接回复。</p>
</div>`,
  }
  const rejectedTemplate = {
    slug: 'application_rejected',
    name: '入驻申请驳回通知',
    subject: '【ClassFire】您的入驻申请未通过',
    variables: ['schoolName', 'applicantName', 'reason'],
    bodyHtml: `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#0b1220;color:#e2e8f0;border-radius:16px">
  <h2 style="color:#c0564a;margin:0 0 16px">很抱歉，申请未通过</h2>
  <p style="margin:0 0 12px">尊敬的 {{applicantName}}：</p>
  <p style="margin:0 0 12px">您提交的「{{schoolName}}」入驻申请未能通过审核，原因如下：</p>
  <blockquote style="margin:8px 0;padding:12px 16px;background:#1a2233;border-left:3px solid #c0564a;color:#cbd5e1">{{reason}}</blockquote>
  <p style="margin:0;color:#94a3b8;font-size:14px">如需进一步沟通，请联系管理员。</p>
</div>`,
  }
  const templateDefaults = [verificationCodeTemplate, approvedTemplate, rejectedTemplate]
  for (const t of templateDefaults) {
    await client.execute({
      sql: `INSERT INTO mail_templates (slug, name, subject, body_html, variables, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (slug) DO NOTHING`,
      args: [t.slug, t.name, t.subject, t.bodyHtml, JSON.stringify(t.variables), new Date().toISOString(), new Date().toISOString()],
    })
  }
  console.log('[ClassFire] 邮件模板已就绪')

  // ===== 6. 升级旧版「入驻申请通过通知」模板 =====
  {
    const oldApproved = await client.execute({
      sql: 'SELECT id, subject, body_html FROM mail_templates WHERE slug = ?',
      args: ['application_approved'],
    })
    const oldRow = (oldApproved.rows as any[])[0]
    const stockSubjects = [
      '【ClassFire】您的入驻申请已通过',
      '【CSMS】您的入驻申请已通过',
    ]
    if (oldRow && stockSubjects.includes(oldRow.subject) && !(oldRow.body_html || '').includes('{{username}}')) {
      await client.execute({
        sql: 'UPDATE mail_templates SET subject = ?, body_html = ?, variables = ?, updated_at = ? WHERE slug = ?',
        args: [
          approvedTemplate.subject,
          approvedTemplate.bodyHtml,
          JSON.stringify(approvedTemplate.variables),
          new Date().toISOString(),
          'application_approved',
        ],
      })
      console.log('[ClassFire] 已升级 application_approved 邮件模板（补充账号密码字段）')
    }
  }

  // ===== 7. 升级「入驻申请通过通知」模板，附带学校 ID =====
  {
    const tplRows = await client.execute({
      sql: 'SELECT id, variables, body_html FROM mail_templates WHERE slug = ?',
      args: ['application_approved'],
    })
    const row = (tplRows.rows as any[])[0]
    if (row) {
      let vars: string[] = []
      try { vars = JSON.parse(row.variables || '[]') } catch { vars = [] }
      let body: string = row.body_html || ''
      let changed = false

      if (!vars.includes('schoolId')) {
        vars = [...vars, 'schoolId']
        changed = true
      }
      const footerAnchor = '本邮件由系统自动发送'
      if (!body.includes('{{schoolId}}') && body.includes(footerAnchor)) {
        body = body.replace(footerAnchor, '学校ID：{{schoolId}}<br/>' + footerAnchor)
        changed = true
      }
      if (changed) {
        await client.execute({
          sql: 'UPDATE mail_templates SET variables = ?, body_html = ?, updated_at = ? WHERE slug = ?',
          args: [JSON.stringify(vars), body, new Date().toISOString(), 'application_approved'],
        })
        console.log('[ClassFire] 已升级 application_approved 邮件模板（补充学校 ID 字段）')
      }
    }
  }

  console.log('[ClassFire] 主库初始化完成')
}
