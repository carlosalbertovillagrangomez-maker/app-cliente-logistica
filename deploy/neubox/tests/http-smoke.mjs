import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';

const privateDirectory = mkdtempSync(join(tmpdir(), 'triplogix-http-'));
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const child = spawn(process.env.PHP_BINARY || 'php', ['-n', '-S', '127.0.0.1:8765', '-t', root, join(root, 'index.php')], {
  env: { ...process.env, TRIPLOGIX_LOCAL_TEST: 'true', TRIPLOGIX_TEST_PRIVATE_DIRECTORY: privateDirectory },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let logs = '';
child.stderr.on('data', data => { logs += data; });
child.on('error', error => { logs += error.message; });
const base = 'http://127.0.0.1:8765';
try {
  let started = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    try { if ((await fetch(base + '/api/health')).status === 200) { started = true; break; } } catch { /* Waiting for the local test server. */ }
    await setTimeout(100);
  }
  assert.ok(started, 'PHP test server did not start: ' + logs);
  const health = await fetch(base + '/api/health');
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await health.json()).realChargesEnabled, false);
  const cases = [
    ['/api/stripe/authorize', { method: 'POST', body: '{}' }, 401],
    ['/api/stripe/authorize', { method: 'POST', body: '{}', headers: { authorization: 'Bearer offline' } }, 423],
    ['/api/auth-migration/claim', { method: 'POST', body: '{}', headers: { authorization: 'Bearer offline' } }, 423],
    ['/api/stripe/capture', { method: 'GET' }, 405],
    ['/api/stripe/webhook', { method: 'POST', body: '{}' }, 423],
    ['/api/health', { headers: { origin: 'https://attacker.invalid' } }, 403],
    ['/src/Config.php', {}, 404],
    ['/config.php', {}, 404],
    ['/.env', {}, 404],
    ['/api/stripe/config', {}, 200],
  ];
  for (const [path, options, expected] of cases) {
    const response = await fetch(base + path, options);
    assert.equal(response.status, expected, path);
    const text = await response.text();
    assert.ok(!text.includes('<?php') && !text.includes(privateDirectory), 'Unexpected source/path disclosure');
  }
  const preview = await fetch(base + '/api/stripe/quote-preview', { method: 'POST', body: JSON.stringify({ baseFareCents: 10000 }) });
  const quote = await preview.json();
  assert.equal(quote.totalCents, 10000);
  assert.equal(quote.simulatorOnly, true);
  console.log('PASS 12 HTTP checks: default locks, authorization, CORS, methods, JSON and private source isolation.');
} finally {
  child.kill('SIGTERM');
  await new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
  rmSync(privateDirectory, { recursive: true, force: true });
}
