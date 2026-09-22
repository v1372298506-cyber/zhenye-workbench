export type Metrics = {
  samples: number; buyers60: number; repeatBuyers60: number; repeatRate60: number | null;
  meanCycleDays: number | null; medianCycleDays: number | null;
  windows: Array<{ month: number; buyers: number; amount: number; rate: number | null; ticket: number | null;
    perCustomer: number | null; repeatAmount: number; repeatPerCustomer: number | null }>;
};
export type Project = {
  id: string; name: string; parent: string; level: 'PARENT' | 'CHILD';
  source: 'SELF' | 'PARENT' | 'INSUFFICIENT'; sourceName: string;
  observed: Metrics; parameters: Metrics | null;
  backtest: { months: number; results: Array<{ period: number; wape: number | null; bias: number | null }> };
};
export type ReferenceModel = {
  schemaVersion: number; brand: 'ZHENYAN'; trainingStart: string; cutoffExclusive: string;
  generatedAt: string; modelVersion: string; timeBasis: string; repeatDefinition: string;
  projects: Project[]; validation: { passed: boolean; unmappedSamples: number; backtestNote: string };
};
export type ReferenceResponse = { available: boolean; reason?: string; model: ReferenceModel | null };

export function calculateReference(project: Project | undefined, customers: number | null) {
  if (!project?.parameters || customers === null || !Number.isSafeInteger(customers) || customers < 0 || customers > 1000000) return null;
  const windows = project.parameters.windows.map(w => ({
    month: w.month,
    customers: customers * (w.rate ?? 0),
    amount: customers * (w.rate ?? 0) * (w.ticket ?? 0),
    repeatAmount: customers * (w.repeatPerCustomer ?? 0),
  }));
  return { windows, total: windows.reduce((sum,w) => sum+w.amount,0), repeatTotal: windows.reduce((sum,w) => sum+w.repeatAmount,0) };
}

export function reliability(project: Project) {
  const error = project.backtest.results[2]?.wape;
  if (project.backtest.months < 3 || error == null) return '回测证据不足';
  if (error > 0.35) return '历史波动较大，仅作参考';
  return '已提供历史回测，结果供参考';
}
