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
export type ReliabilityTier = 'REFERENCE' | 'DIRECTIONAL' | 'INSUFFICIENT';

export type ReliabilityProfile = {
  tier: ReliabilityTier;
  label: string;
  reason: string;
};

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

export function reliabilityProfile(project: Project | undefined): ReliabilityProfile {
  if (!project?.parameters || project.source !== 'SELF' || project.observed.samples < 100 || project.observed.buyers60 < 10) {
    return { tier: 'INSUFFICIENT', label: '样本不足，不给金额', reason: '需要项目自身至少100名成熟派单客户和10名60天成交客户。' };
  }
  const error = project.backtest.results[2]?.wape;
  if (project.backtest.months < 5 || error == null || error >= 0.5) {
    return { tier: 'DIRECTIONAL', label: '仅作方向判断', reason: '历史回测波动较大，不能把金额均值当作可承诺目标。' };
  }
  return { tier: 'REFERENCE', label: '可作相对参考', reason: '已有较完整的样本与回测，仍不构成业绩承诺。' };
}

export function reliability(project: Project) {
  return reliabilityProfile(project).label;
}

export function buyerSignal(project: Project | undefined, customers: number | null) {
  if (!project?.parameters || customers === null || !Number.isSafeInteger(customers) || customers < 0 || customers > 1000000) return null;
  const { samples, buyers60, windows } = project.parameters;
  if (!samples || !buyers60) return null;
  const tickets = windows.filter(window => window.buyers > 0 && window.ticket !== null).map(window => window.ticket!);
  return {
    expectedBuyers60: customers * buyers60 / samples,
    customersForOneBuyer: Math.ceil(samples / buyers60),
    ticketLow: tickets.length ? Math.min(...tickets) : null,
    ticketHigh: tickets.length ? Math.max(...tickets) : null,
  };
}
