#!/bin/bash
# ===========================================
# ClassFire v0.3.3 - 一键部署脚本（PostgreSQL 版）
# 支持 Docker 和 PM2 两种方式
# ===========================================

set -e

echo "========================================"
echo "  ClassFire v0.3.3 部署脚本（PostgreSQL）"
echo "========================================"

# 检查 .env 文件
if [ ! -f .env ]; then
    echo "⚠️  未找到 .env 文件，从模板创建..."
    cp .env.example .env
    echo "📝 请编辑 .env 修改 NUXT_SESSION_PASSWORD！"
    echo "   生成密钥: openssl rand -base64 32"
    exit 1
fi

# 检查占位值是否修改（密钥 / 数据库密码）
if grep -qE "change-this|change-me" .env; then
    echo "⚠️  .env 里还有占位值（NUXT_SESSION_PASSWORD 或 PGPASSWORD），请先修改！"
    echo "   会话密钥: openssl rand -hex 32"
    echo "   数据库密码: 填写实际的 PostgreSQL 账号密码"
    exit 1
fi

# 校验必填的 PG 变量
for key in PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE; do
    if ! grep -q "^${key}=" .env; then
        echo "❌ .env 缺少必填项 ${key}，请从 .env.example 复制完整模板"
        exit 1
    fi
done

# 选择部署方式
echo ""
echo "请选择部署方式:"
echo "  1) Docker (推荐 - 一键启动，含 Nginx)"
echo "  2) PM2 (轻量 - 需要 Node.js 环境)"
echo "  3) 仅构建 (不自动启动)"
read -p "输入选项 [1/2/3]: " DEPLOY_MODE

case $DEPLOY_MODE in
    1)
        echo ""
        echo "🚢 Docker 部署模式"
        
        # 检查 Docker
        if ! command -v docker &> /dev/null; then
            echo "❌ Docker 未安装，请先安装 Docker"
            exit 1
        fi
        
        if ! command -v docker-compose &> /dev/null && ! docker compose version &> /dev/null; then
            echo "❌ Docker Compose 未安装"
            exit 1
        fi
        
        # 构建
        echo "🔨 构建 Docker 镜像..."
        docker compose build
        
        # 启动
        echo "🚀 启动服务..."
        docker compose up -d
        
        echo ""
        echo "✅ 部署完成！"
        echo "   访问: http://localhost"
        echo "   查看日志: docker compose logs -f"
        echo "   停止服务: docker compose down"
        echo "   数据备份: pg_dump -h \$PGHOST -p \$PGPORT -U \$PGUSER -Fc \$PGDATABASE > backup/classfire.dump"
        echo "   若使用内置 PG：docker compose --profile pg up -d --build"
        ;;
    
    2)
        echo ""
        echo "⚡ PM2 部署模式"
        
        # 检查 Node.js
        if ! command -v node &> /dev/null; then
            echo "❌ Node.js 未安装"
            exit 1
        fi
        
        # 安装 PM2
        if ! command -v pm2 &> /dev/null; then
            echo "📦 安装 PM2..."
            npm install -g pm2
        fi
        
        # 构建
        echo "🔨 构建 Nuxt 生产包..."
        npm install --production=false
        npm run build
        
        # 启动（把 .env 注入 shell 环境，PM2 配置会读取这些变量）
        echo "🚀 启动 PM2..."
        set -a
        . ./.env
        set +a
        pm2 start ecosystem.config.cjs
        
        # 保存 PM2 进程列表
        pm2 save
        
        echo ""
        echo "✅ 部署完成！"
        echo "   访问: http://localhost:3000"
        echo "   查看日志: pm2 logs classfire"
        echo "   停止服务: pm2 stop classfire"
        echo "   设置开机自启: pm2 startup"
        ;;
    
    3)
        echo ""
        echo "🔨 仅构建模式"
        npm install --production=false
        npm run build
        echo "✅ 构建完成！"
        echo "   手动启动: node .output/server/index.mjs"
        ;;
    
    *)
        echo "❌ 无效选项"
        exit 1
        ;;
esac
