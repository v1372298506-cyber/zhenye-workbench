import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {GET_QUERY_ROUTES,queryRoute} from './query-inventory';
describe('query performance inventory',()=>{
  it('covers every registered GET query so additions require a conscious performance entry',()=>{
    const routes=[...readFileSync('src/main.ts','utf8').matchAll(/@Get\('([^']+)'\)/g)].map(match=>match[1]);
    const model=readFileSync('src/dispatch-reference/api.ts','utf8');
    expect(model).toContain("@Get('model')");routes.push('dispatch-reference/model');
    expect([...GET_QUERY_ROUTES].sort()).toEqual(routes.sort());
    expect(new Set(GET_QUERY_ROUTES).size).toBe(GET_QUERY_ROUTES.length);
  });
  it('redacts dynamic IDs and records static paths without query values',()=>{
    expect(queryRoute('/api/learning-library/resources/private-title?token=never-log')).toEqual({route:'/learning-library/resources/:id',kind:'json'});
    expect(queryRoute('/api/learning-library/my-submissions')).toEqual({route:'/learning-library/my-submissions',kind:'json'});
    expect(queryRoute('/api/evidence-files/private-id')).toEqual({route:'/evidence-files/:fileId',kind:'file-stream'});
    expect(queryRoute('/api/unregistered/private-id')).toBeUndefined();
  });
});
