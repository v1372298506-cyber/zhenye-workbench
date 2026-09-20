/**
 * 生成器 CLI 的入口别名。
 *
 * 实现在 `sales-forecast/cli.ts`（与快照生成逻辑放在一起），
 * 这里只是让编译产物落在 `dist/sales-forecast-cli.js`，与运维文档里的命令一致：
 *
 *     node apps/api/dist/sales-forecast-cli.js --base-month 2026-06
 *
 * `tsconfig` 的 outDir 会把 `src/sales-forecast/cli.ts` 编到 `dist/sales-forecast/cli.js`，
 * 两个入口都能跑，运维按文档里的那个就行。
 */

import { main } from './sales-forecast/cli';

void main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
