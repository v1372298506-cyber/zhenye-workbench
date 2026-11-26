type ProjectCount = {
  project_id: string | null;
  tenant_id: string | null;
  name: string;
  dispatch_customers: number;
};

export function rankDispatchProjects(rows: ProjectCount[]) {
  // The project dimension assigns each actual dispatched customer to one row,
  // including unmarked projects. Take the denominator before slicing TOP5.
  const total = rows.reduce((sum,row) => sum + row.dispatch_customers, 0);
  if (!Number.isSafeInteger(total)) throw Error('OPEN_PLATFORM_QUERY_INVALID_RESPONSE');
  return rows.filter(row => row.dispatch_customers > 0)
    .sort((a,b) => b.dispatch_customers - a.dispatch_customers
      || a.name.localeCompare(b.name,'zh-CN')
      || (a.tenant_id ?? '').localeCompare(b.tenant_id ?? '')
      || String(a.project_id).localeCompare(String(b.project_id)))
    .slice(0,5)
    .map(row => ({
      id: `${row.tenant_id}:${row.project_id ?? 'unmarked'}`,
      name: row.name,
      dispatchCustomers: row.dispatch_customers,
      share: Math.round(row.dispatch_customers / total * 10_000) / 100,
    }));
}
