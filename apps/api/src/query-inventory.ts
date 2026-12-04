/** Registered GET query templates only. Never log actual IDs or query strings. */
export const GET_QUERY_ROUTES=[
  'health','evidence-files/:fileId','me','companies','teams','departments','departments/managed-teams','members','admin/leave-requests','member-vacations',
  'management-reviews','management-alert-rules','apps','battle-steps','admin/battle-steps','learning/modules',
  'learning/submissions','admin/learning/modules','learning-library/options','learning-library/collections',
  'learning-library/resources','learning-library/my-submissions','learning-library/resources/:id',
  'admin/learning-library/review-queue','learning-library/local-objects','admin/apps','admin/operations',
  'metric-definitions','goals','daily-goals','operating-accounts','daily-reports','admin/brand-goals',
  'management-follow-ups','notifications','management-follow-ups/center','management-follow-ups/manager-ranking','tasks',
  'metrics/daily-guidance','metrics/summary','metrics/historical-dispatch-value','metrics/historical-dispatch-values',
  'metrics/brand-summary','metrics/sales-board','metrics/member-progress','metrics/personal-dashboard',
  'metrics/personal-benchmarks','metrics/data-center','metrics/member-comparison','metrics/weekly-report','metrics/weekly-report/projects','metrics/weekly-report/cycle','metrics/weekly-report/deal-breakdown','metrics/customer-quality',
  'metrics/deep-dive','metrics/acquisition-direction','metrics/effectiveness','metrics/recent-deals','metrics/today',
  'metrics/team-ranking','metrics/manager-dashboard/records','metrics/manager-dashboard/benchmark',
  'metrics/manager-dashboard','metrics/yesterday-lead-completion','metrics/admin-yesterday-briefing','metrics/dispatch-warnings',
  'metrics/team-overview','metrics/team-performance','metrics/intervention-effects',
] as const;
// Separate explicit write/assessment entrypoints; never remove their CRM read latency from reports.
export const ASSESSMENT_QUERY_ROUTES=['metrics/manager-dashboard/refresh','management-follow-ups/refresh','internal/effectiveness-snapshot'] as const;
const fileStreams=new Set<string>(['evidence-files/:fileId','learning-library/local-objects']);
export function queryRoute(path:string){
  const clean=path.split('?')[0].replace(/^\/api(?=\/)/,'').replace(/^\//,'').replace(/\/$/,'');
  // Exact templates precede parameter matches, even if a static word could be
  // a valid opaque ID. The returned path is always from this fixed inventory.
  const template=GET_QUERY_ROUTES.find(route=>route===clean)??GET_QUERY_ROUTES.find(route=>{
    const parts=route.split('/'),actual=clean.split('/');
    return parts.length===actual.length&&parts.every((part,index)=>part.startsWith(':')?!!actual[index]:part===actual[index]);
  });
  return template?{route:`/${template}`,kind:fileStreams.has(template)?'file-stream':'json'}:undefined;
}
