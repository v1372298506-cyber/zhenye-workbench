import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AppModule } from './app.module';
import {describe,expect,it} from 'vitest';
import {GET_QUERY_ROUTES,queryRoute} from './query-inventory';
describe('query performance inventory',()=>{
  it('covers every registered GET query so additions require a conscious performance entry',()=>{
    const controllers: Array<{ prototype: Record<string, unknown> }> =
      Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, AppModule);
    const routes = controllers
      .filter(controller => Reflect.getMetadata(PATH_METADATA, controller) === 'api')
      .flatMap(({ prototype }) => Object.getOwnPropertyNames(prototype)
        .map(name => prototype[name])
        .filter((handler): handler is Function =>
          typeof handler === 'function' && Reflect.getMetadata(METHOD_METADATA, handler) === RequestMethod.GET)
        .map(handler => Reflect.getMetadata(PATH_METADATA, handler) as string));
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
