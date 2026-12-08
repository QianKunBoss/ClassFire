# ClassFire v0.3.3 发布说明

> 发布日期：2026-12-08
> 核心变更：**数据库由 SQLite 迁移到 PostgreSQL**

---

## 1. 版本亮点

### 1.1 数据库迁移到 PostgreSQL

- 整体从 SQLite（`@libsql/client`）切换到 PostgreSQL（`pg` + `drizzle-orm/node-postgres`）。
- 保留原有「**一租户一库**」结构：主库 `classfire`，各学校库 `classfire_school_<schoolId>`。
- 新增薄兼容层，使既有 138 处原生 SQL 与 215 处 `.get()` / `.all()` 调用无需逐条改写：
  - 原生 SQL 的 `?` 占位符自动转 `$n`（跳过字符串/注释内部）；
  - `LIKE` 自动转 `ILIKE`，保持 SQLite 大小写不敏感的搜索语义；
  - `QueryBuilder.get()` / `.all()` 在 PG 方言下补齐等价实现；
  - `bigint` / `numeric` 统一转 `number`，`count(*)` 行为与旧版一致。
- 所有时间列继续以 **ISO 8601 字符串（TEXT）** 存储，前端格式化逻辑零改动。
- 备份/恢复从「拷贝 `.db` 文件」改为逻辑 dump（`information_schema` + `TRUNCATE ... RESTART IDENTITY` + 序列重置）。
- 删除学校时的「同时删除数据」改为 `DROP DATABASE ... WITH (FORCE)`。

### 1.2 超级管理员组织视图

- **双视图切换**：概览页「组织结构 / 用户星图」一体化分段控件，滑块左右平移 + 内容淡入淡出。
- **位置缓动**：两个视图在展开/收起时，节点与连线逐帧插值（`easeInOutCubic`，约 500ms），先加速后减速。
- **组织结构图重绘**：连接线改为按节点几何中心绘制的 SVG 路径，修复单子节点连线中段错位。
- **用户星图**：以当前用户为圆心向外生长，分为「管理员」（学校 → 学校/年级/班级管理员 → 账号）与「学生」（学校 → 班级 → 学生，按需加载）。

### 1.3 进入组织与审计

- 右键学校 / 年级 / 班级可免密进入对应层级的管理员身份，**严格层级匹配、不向上回退**。
- 顶部常驻「退出模拟」，一键恢复超管身份。
- 新增 `admin_impersonation_logs` 审计表（操作人 / 目标 / 节点 / IP / UA），**写日志失败即拒绝放行**。
- 学生节点支持封禁/启用、查看详情、编辑资料、重置密码。

### 1.4 缺陷修复

- 修复「整页刷新或直接访问受保护页面被踢回登录页」：SSR 阶段的内部请求无法可靠携带入站 Cookie，改为 SSR 跳过鉴权、由客户端统一校验（页面数据本就全部由客户端带会话拉取）。
- 修复组织图/星图节点点击无效：拖拽实现不再使用 `setPointerCapture`，避免兼容鼠标事件被重定向到画布。

---

## 2. 破坏性变更

| 项目 | v0.3.2 | v0.3.3 |
|---|---|---|
| 数据库 | SQLite（`data/classfire.db`、`data/schools/<id>.db`） | PostgreSQL（主库 + 每校一库） |
| 必需环境变量 | `NUXT_SESSION_PASSWORD` | 追加 `PGHOST` `PGPORT` `PGUSER` `PGPASSWORD` `PGDATABASE` |
| 备份文件 | `.db` 文件拷贝 | 逻辑 dump（JSON） |

> `data/` 目录不再被运行时写入，可作为历史快照保留或删除。

---

## 3. 升级步骤

### 3.1 准备 PostgreSQL

```sql
-- 建议使用独立账号（示例）
CREATE USER classfire WITH PASSWORD '<强密码>';
CREATE DATABASE classfire OWNER classfire;
ALTER USER classfire CREATEDB;   -- 需要为每所学校自动建库
```

### 3.2 配置环境变量

```bash
PGHOST=127.0.0.1
PGPORT=5432
PGUSER=classfire
PGPASSWORD=<强密码>
PGDATABASE=classfire
PG_POOL_MAX=8
```

### 3.3 迁移历史数据（可选，仅从 v0.3.2 升级时需要）

```bash
# 源目录结构：classfire.db + schools/<id>.db（含 -wal / -shm）
node --experimental-strip-types scripts/migrate-sqlite-to-pg.mjs /path/to/data
```

脚本行为：

1. 按 `PGDATABASE` / `${PGDATABASE}_school_<id>` 建库（不存在时）；
2. 执行最新 DDL（幂等）；
3. 逐表迁移，`TRUNCATE ... RESTART IDENTITY CASCADE` 后重灌，可重复执行；
4. 自动跳过源库多出的历史列（如 `seat_data.username`）；
5. 迁移后重置所有 `serial` 序列，并逐表校验行数。

### 3.4 启动

```bash
npm install
npm run build
node --env-file=.env .output/server/index.mjs
```

启动时会自动完成：主库建表、种子数据、每所学校库建库建表。

---

## 4. 验证记录

迁移后在本地 PostgreSQL 19 上完成以下验证（临时超管账号，测后即删）：

| 检查项 | 结果 |
|---|---|
| 登录 / `/api/auth/me` | ✅ |
| 学校 / 管理员 / 班级 / 年级列表 | ✅ |
| 学生列表（原生 SQL + 作用域） | ✅ 5 条 |
| 学生详情（JOIN + 聚合） | ✅ |
| 统计概览 / 积分趋势 / 按日聚合 | ✅ |
| 管理员学生列表（`LIKE` → `ILIKE`） | ✅ |
| 全量备份 dump | ✅ |
| 新学期切换（事务 BEGIN/COMMIT） | ✅ |
| 行数校验（主库 105 行 + 4 个学校库） | ✅ 全部一致 |

---

## 5. 已知限制

- `term-switch` / 删除学校等**破坏性接口**未在验证中执行（避免清空生产数据），逻辑已按 PostgreSQL 语义改写。
- 首次部署前请确认数据库账号具备 `CREATEDB` 权限，否则新增学校会失败。
- 连接池默认上限 8，若并发较高可调 `PG_POOL_MAX`。
