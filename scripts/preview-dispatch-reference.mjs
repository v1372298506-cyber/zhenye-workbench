// Local-only preview of the actual workbench component using the generated aggregate model.
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { loadReferenceModel } = require(resolve(root, 'apps/api/dist/dispatch-reference/model.js'));
const modelPath = resolve(root, 'data/dispatch-reference/ZHENYAN.json');
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>帧颜派单成交参考 · 本地验收</title><style>body{margin:0;padding:28px;background:#f5f7fa;font-family:Arial,sans-serif}aside{margin-bottom:16px;color:#666}</style></head><body><aside>本地验收预览 · 使用真实聚合参数 · 尚未部署</aside><div id="root"></div><script type="module">import React from 'react';import{createRoot}from'react-dom/client';import Calculator from'/src/features/dispatch-reference/DispatchReferenceCalculator.tsx';createRoot(document.getElementById('root')).render(React.createElement(Calculator));</script></body></html>`;
if (process.argv.includes('--export')) {
  const { build } = await import('esbuild');
  const response = loadReferenceModel(modelPath);
  if (!response.available) throw new Error('MODEL_UNAVAILABLE');
  const bundle = await build({
    stdin: { contents: "import React from 'react';import{createRoot}from'react-dom/client';import Calculator from './apps/web/src/features/dispatch-reference/DispatchReferenceCalculator';createRoot(document.getElementById('root')).render(React.createElement(Calculator));", resolveDir: root, loader: 'tsx' },
    bundle: true, minify: true, write: false, format: 'iife', outfile: 'preview.js',
    define: { 'process.env.NODE_ENV': '"production"' }, jsx: 'automatic',
    plugins: [{ name: 'local-aggregate-only', setup(build) {
      build.onLoad({ filter: /apps\/web\/src\/api\.ts$/ }, () => ({ contents: `export const api = async () => (${JSON.stringify(response)});`, loader: 'js' }));
    } }],
  });
  const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text.replace(/<\/script/gi, '<\\/script');
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '';
  const output = resolve(root, 'data/dispatch-reference/帧颜派单成交参考_本地预览.html');
  writeFileSync(output, html.replace(/<script type="module">[\s\S]*?<\/script>/, () => `<style>${css}</style><script>${js}</script>`));
  console.log(output);
  process.exit(0);
}
const server = await createServer({
  optimizeDeps: { entries: [resolve(root, 'apps/web/src/features/dispatch-reference/DispatchReferenceCalculator.tsx')] },
  configFile: false, root: resolve(root, 'apps/web'), plugins: [react(), {
    name: 'reference-local-preview',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url === '/api/dispatch-reference/model') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(loadReferenceModel(modelPath)));
        } else if (req.url === '/') {
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(await server.transformIndexHtml('/', html));
        } else next();
      });
    },
  }], server: { host: '127.0.0.1', port: 5187, strictPort: true },
});
await server.listen();
console.log('本地验收预览：http://127.0.0.1:5187');
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, async () => { await server.close(); process.exit(0); });
