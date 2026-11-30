# 0001 · Adopt the MBA platform stack

Accepted 2026-11-29. MBA needs a common language across its browser, API and background services, with an auditable data store and India-region hosting. Use strict TypeScript on Node 22, pnpm workspaces and Turborepo. Next.js serves the web app, NestJS with Fastify serves REST and a separate Node worker consumes SQS. Share schemas through Zod and use Drizzle with PostgreSQL 16 and pgvector. Provision the AWS infrastructure in Mumbai with CDK. Docker Compose supplies local services. Vitest, Testcontainers and Playwright exercise the same boundaries in CI.

This follows the founder's architecture decision. A single repository lets schema and consumer changes ship in one review, while web, API and worker keep independent entry points and deployment artifacts.
