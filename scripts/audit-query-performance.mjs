/** Static GET dependency inventory. Reads source only; never connects to a service. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const require = createRequire(resolve(root, 'package.json'));
const ts = require('typescript');
const moduleFile = 'apps/api/src/app.module.ts';
const parseSource = file => ts.createSourceFile(file, readFileSync(resolve(root, file), 'utf8'), ts.ScriptTarget.Latest, true);
const decorators = node => ts.getDecorators(node) ?? [];
const moduleSource = parseSource(moduleFile);
const appModule = moduleSource.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === 'AppModule');
const registration = decorators(appModule).find(item => ts.isCallExpression(item.expression) && item.expression.expression.getText(moduleSource) === 'Module');
const controllers = registration.expression.arguments[0].properties.find(item => item.name?.getText(moduleSource) === 'controllers');
const controllerNames = new Set(controllers.initializer.elements.map(item => item.getText(moduleSource)));
const files = moduleSource.statements.filter(ts.isImportDeclaration)
  .filter(node => node.importClause?.namedBindings?.elements?.some(item => controllerNames.has(item.name.text)))
  .map(node => 'apps/api/src/' + node.moduleSpecifier.text.replace(/^\.\//, '') + '.ts');
const inventorySource = readFileSync(resolve(root, 'apps/api/src/query-inventory.ts'), 'utf8');
const expected = [...inventorySource.match(/GET_QUERY_ROUTES=\[([\s\S]*?)\] as const/)[1].matchAll(/'([^']+)'/g)].map(match => '/api/' + match[1]);
const output = [];
for (const file of files) {
  const source = parseSource(file);
  for (const node of source.statements.filter(ts.isClassDeclaration)) {
    if (!controllerNames.has(node.name?.text)) continue;
    const controller = (ts.getDecorators(node) ?? []).find(d => ts.isCallExpression(d.expression) && d.expression.expression.getText(source) === 'Controller');
    if (!controller) continue;
    const prefix = controller.expression.arguments[0]?.text ?? '';
    if (prefix !== 'api') continue;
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
          if (/^this\.crm\.\w+$/.test(expression)) crm.add(expression.slice(9));
          else if (/^store\.\w+$/.test(expression)) store.add(expression.slice(6));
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
const missing=expected.filter(route => !found.has(route));
const extra=[...found].filter(route => !expected.includes(route));
if (missing.length || extra.length || output.length !== found.size) {
  throw Error('GET_INVENTORY_MISMATCH '+JSON.stringify({missing,extra,duplicateCount:output.length-found.size}));
}
console.log(JSON.stringify({ moduleFile, readOnlyStaticAudit: true, routes: output.length, jsonRoutes: output.filter(row => !row.stream).length,
  note: 'Reports controller-local calls, method helpers and recognized planners. Imported business logic also needs runtime tests.', entries: output }, null, 2));
