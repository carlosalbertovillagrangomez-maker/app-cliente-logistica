import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { calculateConnectQuote } from '../../../src/stripeConnectQuote.js';
import { issueInvite } from '../../../server/authMigration/invite.js';

const directory = mkdtempSync(join(tmpdir(), 'triplogix-parity-'));
try {
  const pricing = { processingRateBps: 360, processingFixedCents: 300, processingTaxBps: 1600, connectEstimatedFeeCents: 0 };
  const quotes = [1000, 10001, 8000, 10000, 100005].map(baseFareCents => {
    const input = { ...pricing, baseFareCents };
    return { input, expected: calculateConnectQuote(input) };
  });
  const invite = issueInvite({ role: 'cliente', legacyId: 'legacy0001', email: 'new@example.invalid' }, Buffer.alloc(32, 'x').toString('base64url'));
  const path = join(directory, 'fixtures.json');
  writeFileSync(path, JSON.stringify({ quotes, invite }), { mode: 0o600 });
  const result = spawnSync(process.env.PHP_BINARY || 'php', ['-n', join(dirname(fileURLToPath(import.meta.url)), 'run.php')], {
    env: { ...process.env, TRIPLOGIX_JS_FIXTURES: path }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  process.stdout.write(result.stdout || '');
  process.stderr.write(result.stderr || '');
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
