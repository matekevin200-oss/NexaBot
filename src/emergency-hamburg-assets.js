const { createReadStream } = require('node:fs');
const { stat } = require('node:fs/promises');
const { createRequire } = require('node:module');
const { dirname, join, resolve } = require('node:path');
const { pipeline } = require('node:stream/promises');

const root = process.cwd();
const projectRequire = createRequire(resolve(root, 'package.json'));
const packageDir = name => dirname(projectRequire.resolve(`${name}/package.json`));
const prefix = '/assets/eh-ocr/';
const javascript = 'text/javascript; charset=utf-8';
const files = new Map([
  ['/assets/nexa-eh-observer.js', [join(root, 'assets', 'nexa-eh-observer.js'), javascript]],
  [`${prefix}tesseract.min.js`, [join(packageDir('tesseract.js'), 'dist', 'tesseract.min.js'), javascript]],
  [`${prefix}worker.min.js`, [join(packageDir('tesseract.js'), 'dist', 'worker.min.js'), javascript]],
  [`${prefix}eng.traineddata.gz`, [join(packageDir('@tesseract.js-data/eng'), '4.0.0_best_int', 'eng.traineddata.gz'), 'application/gzip']]
]);

const core = packageDir('tesseract.js-core');
for (const variant of ['lstm', 'simd-lstm', 'relaxedsimd-lstm']) {
  const filename = `tesseract-core-${variant}.wasm`;
  files.set(prefix + filename, [join(core, filename), 'application/wasm']);
  files.set(`${prefix}${filename}.js`, [join(core, `${filename}.js`), javascript]);
}

async function serve(request, response, pathname, baseHeaders) {
  const file = files.get(pathname);
  if (!file || !['GET', 'HEAD'].includes(request.method)) return false;
  const [path, type] = file;
  const info = await stat(path);
  const headers = { 'Content-Type': type, 'Content-Length': info.size, 'Cache-Control': 'public, max-age=86400' };
  if (pathname === `${prefix}worker.min.js`) {
    headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
  }
  response.writeHead(200, baseHeaders(headers));
  if (request.method === 'HEAD') response.end();
  else await pipeline(createReadStream(path), response).catch(() => response.destroy());
  return true;
}

function pageHeaders(base) {
  return {
    'Content-Security-Policy': `${base['Content-Security-Policy']}; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; media-src 'self' blob:`,
    'Permissions-Policy': `${base['Permissions-Policy']}, display-capture=(self)`
  };
}

module.exports = { serve, pageHeaders };
