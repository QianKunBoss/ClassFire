# ============================
# ClassFire v0.3.3 - Multi-stage Docker Build
# Nuxt 4 + Vue 3 + Drizzle ORM (pg-core) + PostgreSQL
# 所有依赖均为纯 JS，无需 C++ 编译工具链
# ============================

# ---- Stage 1: Build ----
FROM node:22-alpine AS builder

WORKDIR /app

# Copy package files first (better layer caching)
COPY package.json package-lock.json ./

# Install all dependencies (including devDependencies for build)
RUN npm ci

# Copy source code
COPY . .

# Build Nuxt production output
RUN npm run build

# ---- Stage 2: Production ----
FROM node:22-alpine AS production

WORKDIR /app

# Copy package files
COPY package.json package-lock.json ./

# Install only production dependencies
# pg / drizzle-orm are pure JS — no C++ build tools needed!
RUN npm ci --omit=dev && npm cache clean --force

# Copy built output from builder
COPY --from=builder /app/.output .output

# PostgreSQL 连接通过环境变量注入，镜像内不再需要 data/ 目录

# Expose port
ENV HOST=::
ENV PORT=3000
ENV NODE_ENV=production

EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget --no-verbose --tries=1 --spider http://localhost:3000/api/settings/public || exit 1

# Start Nuxt server
CMD ["node", ".output/server/index.mjs"]
