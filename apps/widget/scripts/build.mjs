import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

const ROOT_DIR = resolve(import.meta.dirname, '..');
const DIST_DIR = join(ROOT_DIR, 'dist');
const PUBLIC_DIR = join(ROOT_DIR, 'public');
const LOADER_BUDGET_BYTES = 10 * 1024;
const WIDGET_BUDGET_BYTES = 50 * 1024;
const DEV_PORT = Number(process.env.WIDGET_DEV_PORT ?? 5173);

const isWatch = process.argv.includes('--watch');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

async function buildOnce() {
  await rm(DIST_DIR, { recursive: true, force: true });
  await mkdir(DIST_DIR, { recursive: true });

  const mainResult = await esbuild.build({
    entryPoints: [join(ROOT_DIR, 'src/index.ts')],
    bundle: true,
    minify: !isWatch,
    sourcemap: isWatch,
    format: 'iife',
    target: ['es2019'],
    write: false,
    define: {
      __WIDGET_API_URL__: JSON.stringify(process.env.WIDGET_API_URL ?? 'http://localhost:4000'),
    },
  });

  const mainOutput = mainResult.outputFiles[0];
  if (!mainOutput) {
    throw new Error('esbuild produced no output for widget main bundle');
  }

  const hash = createHash('sha256').update(mainOutput.contents).digest('hex').slice(0, 8);
  const mainFileName = `widget.${hash}.js`;
  await writeFile(join(DIST_DIR, mainFileName), mainOutput.contents);

  const manifest = {
    version: '1.0.0',
    min_api_version: '1.0.0',
    entry: mainFileName,
  };
  await writeFile(join(DIST_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const loaderResult = await esbuild.build({
    entryPoints: [join(ROOT_DIR, 'src/loader/loader.entry.ts')],
    bundle: true,
    minify: !isWatch,
    sourcemap: isWatch,
    format: 'iife',
    target: ['es2019'],
    write: false,
    define: {
      __WIDGET_CDN_BASE__: JSON.stringify(process.env.WIDGET_CDN_BASE ?? ''),
      __WIDGET_DEFAULT_ENTRY__: JSON.stringify(mainFileName),
    },
  });

  const loaderOutput = loaderResult.outputFiles[0];
  if (!loaderOutput) {
    throw new Error('esbuild produced no output for widget loader');
  }
  await writeFile(join(DIST_DIR, 'loader.js'), loaderOutput.contents);

  const loaderGzipBytes = gzipSync(loaderOutput.contents).byteLength;
  const widgetGzipBytes = gzipSync(mainOutput.contents).byteLength;

  process.stdout.write(
    `[widget] built loader.js (${loaderGzipBytes} B gz) and ${mainFileName} (${widgetGzipBytes} B gz)\n`,
  );

  if (!isWatch) {
    if (loaderGzipBytes > LOADER_BUDGET_BYTES) {
      throw new Error(
        `loader.js gzipped size (${loaderGzipBytes} B) exceeds budget (${LOADER_BUDGET_BYTES} B)`,
      );
    }
    if (widgetGzipBytes > WIDGET_BUDGET_BYTES) {
      throw new Error(
        `${mainFileName} gzipped size (${widgetGzipBytes} B) exceeds budget (${WIDGET_BUDGET_BYTES} B)`,
      );
    }
  }
}

async function startDevServer() {
  await buildOnce();

  const server = createServer(async (req, res) => {
    const reqPath = (req.url ?? '/').split('?')[0] ?? '/';
    const targetPath =
      reqPath === '/'
        ? join(PUBLIC_DIR, 'dev.html')
        : join(DIST_DIR, reqPath.replace(/^\/widget\/v1\//, '').replace(/^\/+/, ''));

    try {
      const content = await readFile(targetPath);
      const mime = MIME_TYPES[extname(targetPath)] ?? 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime });
      res.end(content);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    }
  });

  server.listen(DEV_PORT, () => {
    process.stdout.write(`[widget] dev page ready at http://localhost:${DEV_PORT}\n`);
  });
}

if (isWatch) {
  await startDevServer();
} else {
  await buildOnce();
}
