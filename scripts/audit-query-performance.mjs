/** Static GET dependency inventory. Reads source only; never connects to a service. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const require = createRequire(resolve(root, 'package.json'));
const ts = require('typescript');
const files = ['apps/api/src/main.ts', 'apps/api/src/dispatch-reference/api.ts'];
const inventorySource = readFileSync(resolve(root, 'apps/api/src/query-inventory.ts'), 'utf8');
const expected = [...inventorySource.match(/GET_QUERY_ROUTES=\[([\s\S]*?)\] as const/)[1].matchAll(/'([^']+)'/g)].map(match => '/api/' + match[1]);
const output = [];
for (const file of files) {
  const source = ts.createSourceFile(file, readFileSync(resolve(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
  for (const node of source.statements.filter(ts.isClassDeclaration)) {
    const controller = (ts.getDecorators(node) ?? []).find(d => ts.isCallExpression(d.expression) && d.expression.expression.getText(source) === 'Controller');
    if (!controller) continue;
    const prefix = controller.expression.arguments[0]?.text ?? '';
    const methods = new Map(node.members.filter(ts.isMethodDeclaration).map(method => [method.name.getText(source), method]));
    const inspect = (method, seen = new Set()) => {
      const crm = new Set(), store = new Set(), helpers = new Set(), queries = new Set();
      const name = method.name.getText(source);
      if (seen.has(name)) return { crm, store, helpers, queries };
      seen.add(name);
      for (const parameter of method.parameters) for (const decorator of ts.getDecorators(parameter) ?? []) {
        const expr = decorator.expression;
        if (ts.isCallExpression(expr) && expr.expression.getText(source) === 'Query' && expr.arguments[0]) queries.add(expr.arguments[0].text);
      }
      const visit = value => {
        if (ts.isCallExpression(value)) {
          const expression = value.expression.getText(source);
          if (expression.startsWith('this.crm.')) crm.add(expression.slice(9));
          else if (expression.startsWith('store.')) store.add(expression.slice(6));
          else if (expression.startsWith('this.') && methods.has(expression.slice(5))) {
            const helper = expression.slice(5);
            helpers.add(helper);
            const dependencies = inspect(methods.get(helper), seen);
            for (const key of ['crm', 'store', 'helpers']) for (const item of dependencies[key]) ({ crm, store, helpers })[key].add(item);
          }
          // Planner helpers consume the injected CRM instance, rather than this.crm.method().
          if (['readSummaryPlan', 'readWeeklySections'].includes(expression)) crm.add(expression === 'readSummaryPlan' ? 'summaryPlan' : 'weeklySectionPlan');
        }
        ts.forEachChild(value, visit);
      };
      if (method.body) visit(method.body);
      return { crm, store, helpers, queries };
    };
    for (const method of methods.values()) {
      const get = (ts.getDecorators(method) ?? []).find(d => ts.isCallExpression(d.expression) && d.expression.expression.getText(source) === 'Get');
      if (!get) continue;
      const route = '/' + [prefix, get.expression.arguments[0]?.text ?? ''].filter(Boolean).join('/');
      const result = inspect(method);
      const stores = [...result.store].sort();
      output.push({ route, file, line: source.getLineAndCharacterOfPosition(method.getStart(source)).line + 1,
        method: method.name.getText(source), queryKeys: [...result.queries].sort(), crmMethods: [...result.crm].sort(),
        storeMethods: stores, helpers: [...result.helpers].sort(),
        possibleBusinessWrites: stores.filter(name => /^(save(?:$|[A-Z])|audit$|create|update|upsert|start|finish|delete|set[A-Z]|mark|record)/.test(name)),
        stream: ['evidence-files/:fileId', 'learning-library/local-objects'].some(suffix => route === '/api/' + suffix) });
    }
  }
}
const found = new Set(output.map(row => row.route));
if (expected.some(route => !found.has(route)) || found.size !== expected.length) throw Error('GET_INVENTORY_MISMATCH');
console.log(JSON.stringify({ baseline: '#237 / 0cc9ac7', readOnlyStaticAudit: true, routes: output.length, jsonRoutes: output.filter(row => !row.stream).length,
  note: 'Dependencies include possible conditional helper branches; this is not runtime speed or authorization evidence.', entries: output }, null, 2));
