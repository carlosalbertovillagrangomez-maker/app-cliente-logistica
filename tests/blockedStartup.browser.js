import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { pathToFileURL } from 'node:url';

// Playwright se instala aislado en RUNNER_TEMP; no forma parte del backend.
const { chromium } = await import(pathToFileURL(resolve(process.argv[2])).href);
const root = resolve(process.env.TRIPLOGIX_TEST_WEB_ROOT || 'dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const file = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolveListening => server.listen(0, '127.0.0.1', resolveListening));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ headless: true });
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const page = await browser.newPage({ viewport });
    const errors = [], external = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      if (route.request().url().startsWith(origin + '/')) return route.continue();
      external.push(route.request().url());
      return route.abort();
    });
    await page.goto(origin, { waitUntil: 'networkidle' });
    await page.getByRole('alert').waitFor();
    assert.match(await page.getByRole('alert').innerText(), /Entorno de pruebas bloqueado/);
    assert.equal(await page.locator('input, form').count(), 0, 'No debe montarse el acceso heredado');
    assert.deepEqual(errors, [], 'El bloqueo debe mostrar una pantalla válida, sin excepción de JavaScript');
    assert.deepEqual(external.filter(url => /googleapis\.com|firebase|stripe\.com|sistema-transporte-dec9d/.test(url)), [],
      'El arranque bloqueado no debe consultar proveedores ni el proyecto operativo');
    console.log(`PASS blocked QA startup ${viewport.width}x${viewport.height}`);
    await page.close();
  }
} finally {
  await browser?.close();
  await new Promise(resolveClosed => server.close(resolveClosed));
}
