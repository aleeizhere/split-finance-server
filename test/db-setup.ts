import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const docker = (...args: string[]) =>
  execFileSync('docker', args, { encoding: 'utf8' }).trim();

// Every run gets its own empty Postgres in Docker, so the tests can never
// reach the database in .env.
export default async function setup() {
  const container = docker(
    ...['run', '-d', '--rm', '-p', '127.0.0.1::5432'],
    ...['-e', 'POSTGRES_PASSWORD=test', '--tmpfs', '/var/lib/postgresql/data'],
    'postgres:16',
  );
  process.env.TEST_DB_CONTAINER = container;

  try {
    const address = docker('port', container, '5432/tcp');
    process.env.DATABASE_URL = `postgresql://postgres:test@${address}/postgres`;

    await waitUntilReady(container);
    // dotenv keeps a variable that is already set, so this is the URL above
    execFileSync(
      'pnpm',
      ['prisma', 'migrate', 'deploy', '--config', 'prisma7.config.ts'],
      { stdio: 'pipe' },
    );
  } catch (error) {
    docker('stop', '-t', '0', container);
    throw error;
  }
}

async function waitUntilReady(container: string) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      // over TCP: the image's first, temporary server only has a Unix socket
      docker('exec', container, 'pg_isready', '-h', '127.0.0.1');
      return;
    } catch {
      await sleep(500);
    }
  }
  throw new Error('The test Postgres did not start');
}
