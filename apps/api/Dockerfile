# AWS maintains the RDS roots included with its Node.js Lambda runtime.
# https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html#nodejs-certificate-loading
FROM amazon/aws-lambda-nodejs:22 AS aws-trust

FROM node:22-bookworm-slim AS build
WORKDIR /repo
# Set this build argument to /run/secrets/registry_ca and mount that public CA
# bundle as a BuildKit secret when the build runner uses a corporate TLS proxy.
ARG NODE_EXTRA_CA_CERTS
RUN --mount=type=secret,id=registry_ca npm install --global pnpm@10.32.1
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
RUN --mount=type=secret,id=registry_ca pnpm fetch --frozen-lockfile
COPY . .
RUN --mount=type=secret,id=registry_ca pnpm install --offline --frozen-lockfile && pnpm exec turbo run build --filter=@mba/api && pnpm --filter @mba/api --prod deploy /out

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
# The ECS TLS sidecar creates a fresh certificate inside each task.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
COPY --from=build --chown=node:node /out ./
COPY --from=build --chown=node:node /repo/apps/api/dist ./dist
COPY --from=build --chown=node:node /repo/infra/runtime ./infra/runtime
COPY --from=aws-trust /var/runtime/ca-cert.pem ./infra/runtime/rds-ca.pem
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||3001)+'/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
