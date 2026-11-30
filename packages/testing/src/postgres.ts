import { PostgreSqlContainer } from '@testcontainers/postgresql';

export async function startPostgres() {
  const container = await new PostgreSqlContainer(
    'pgvector/pgvector:pg16',
  ).start();
  return {
    connectionString: container.getConnectionUri(),
    async stop(): Promise<void> {
      await container.stop();
    },
  };
}
