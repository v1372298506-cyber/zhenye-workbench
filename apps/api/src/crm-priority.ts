import { AsyncLocalStorage } from 'node:async_hooks';

export type CrmPriority = 'interactive' | 'reference' | 'background';
const priority = new AsyncLocalStorage<CrmPriority>();
export const crmPriority = () => priority.getStore() ?? 'interactive';
export const withCrmPriority = <T>(value:CrmPriority, read:()=>T):T => priority.run(value, read);
export const crmRoutePriority = (path:string):CrmPriority => new Set([
  '/metrics/effectiveness','/metrics/team-performance','/metrics/recent-deals',
  '/metrics/brand-summary','/metrics/team-overview','/metrics/personal-benchmarks','/metrics/manager-dashboard/benchmark',
  '/metrics/intervention-effects',
]).has(path.replace(/^\/api(?=\/)/,''))?'reference':'interactive';
