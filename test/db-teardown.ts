import { execFileSync } from 'node:child_process';

export default function teardown() {
  const container = process.env.TEST_DB_CONTAINER;
  if (container) execFileSync('docker', ['stop', '-t', '0', container]);
}
