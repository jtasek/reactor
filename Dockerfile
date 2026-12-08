# syntax=docker/dockerfile:1

ARG NODE_IMAGE=node:22.18-alpine

# ---------- Build stage ----------
FROM ${NODE_IMAGE} AS builder

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH
RUN corepack enable

WORKDIR /app

# Install dependencies first to maximize layer caching.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# Build the production bundle into /app/dist.
COPY . .
RUN pnpm build

# ---------- Production dependencies stage ----------
FROM ${NODE_IMAGE} AS deps

ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH
RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --prod --frozen-lockfile --ignore-scripts

# ---------- Runtime stage ----------
FROM ${NODE_IMAGE} AS runner

ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0

WORKDIR /app

# Runtime needs only production deps, the built bundle, static assets and the server.
COPY --chown=node:node --from=deps /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/dist ./dist
COPY --chown=node:node --from=builder /app/dist-preview ./dist-preview
COPY --chown=node:node static ./static
COPY --chown=node:node server.prod.ts server.preview.ts package.json ./
COPY --chown=node:node server ./server
# Code the server shares with the editor lives in src/shared, copied whole.
COPY --chown=node:node src/shared ./src/shared

# Drop privileges; the app never writes to disk so the FS can be mounted read-only.
USER node

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.prod.ts"]
