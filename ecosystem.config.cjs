// ClassFire v0.3.3 — PM2 进程配置（PostgreSQL 版）
// 启动前先在 shell 里加载 .env：
//   set -a; . ./.env; set +a; pm2 start ecosystem.config.cjs
// （Windows PowerShell：$env:... 逐项设置，或使用 node --env-file=.env 直接启动）
module.exports = {
  apps: [{
    name: 'classfire',
    script: '.output/server/index.mjs',
    // PG 版无本地状态，可按需多实例；默认 1 便于平滑过渡
    instances: Number(process.env.CLASSFIRE_INSTANCES || 1),
    exec_mode: 'fork',
    env: {
      NODE_ENV: 'production',
      HOST: process.env.HOST || '0.0.0.0',
      PORT: process.env.PORT || '3000',
      TZ: process.env.TZ || 'Asia/Shanghai',
      NUXT_SESSION_PASSWORD: process.env.NUXT_SESSION_PASSWORD || '',
      PGHOST: process.env.PGHOST || '127.0.0.1',
      PGPORT: process.env.PGPORT || '5432',
      PGUSER: process.env.PGUSER || 'postgres',
      PGPASSWORD: process.env.PGPASSWORD || '',
      PGDATABASE: process.env.PGDATABASE || 'classfire',
      PG_POOL_MAX: process.env.PG_POOL_MAX || '8',
    },
    max_memory_restart: '512M',
    error_file: './logs/classfire-error.log',
    out_file: './logs/classfire-out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
  }],
}
