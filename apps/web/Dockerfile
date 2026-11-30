FROM node:22-bookworm-slim AS build
WORKDIR /repo
# Set this build argument to /run/secrets/registry_ca and mount that public CA
# bundle as a BuildKit secret when the build runner uses a corporate TLS proxy.
ARG NODE_EXTRA_CA_CERTS
RUN --mount=type=secret,id=registry_ca npm install --global pnpm@10.32.1
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
RUN --mount=type=secret,id=registry_ca pnpm fetch --frozen-lockfile
COPY . .
RUN --mount=type=secret,id=registry_ca pnpm install --offline --frozen-lockfile && pnpm exec turbo run build --filter=@mba/web && mkdir -p apps/web/public

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
