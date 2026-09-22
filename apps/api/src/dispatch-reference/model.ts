import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export type WindowMetrics = {
  month: number; buyers: number; amount: number; rate: number | null; ticket: number | null;
  perCustomer: number | null; repeatAmount: number; repeatPerCustomer: number | null;
};
export type Metrics = {
  samples: number; buyers60: number; repeatBuyers60: number; repeatRate60: number | null;
  meanCycleDays: number | null; medianCycleDays: number | null; windows: WindowMetrics[];
};
export type ReferenceProject = {
  id: string; name: string; parent: string; level: 'PARENT' | 'CHILD';
  source: 'SELF' | 'PARENT' | 'INSUFFICIENT'; sourceName: string;
  observed: Metrics; parameters: Metrics | null;
  backtest: { months: number; results: Array<{ period: number; wape: number | null; bias: number | null }> };
};
export type ReferenceModel = {
  schemaVersion: number; brand: 'ZHENYAN'; trainingStart: string; cutoffExclusive: string;
  generatedAt: string; modelVersion: string; timeBasis: string; repeatDefinition: string;
  projects: ReferenceProject[]; validation: { passed: boolean; unmappedSamples: number; backtestNote: string };
};

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const count = (n: unknown): n is number => finite(n) && Number.isSafeInteger(n) && n >= 0;
const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * 1e-8);

function checkMetrics(m: Metrics) {
  if (!m || !count(m.samples) || !count(m.buyers60) || !count(m.repeatBuyers60)
    || m.buyers60 > m.samples || m.repeatBuyers60 > m.buyers60 || m.windows?.length !== 2) throw new Error('INVALID_MODEL');
  if (m.buyers60 ? !finite(m.repeatRate60) || !close(m.repeatRate60, m.repeatBuyers60 / m.buyers60) : m.repeatRate60 !== null) throw new Error('INVALID_MODEL');
  for (const value of [m.meanCycleDays, m.medianCycleDays]) {
    if (m.buyers60 ? !finite(value) || value < 0 || value >= 60 : value !== null) throw new Error('INVALID_MODEL');
  }
  m.windows.forEach((w, i) => {
    if (w.month !== i + 1 || !count(w.buyers) || w.buyers > m.buyers60
      || !finite(w.amount) || w.amount < 0 || !finite(w.repeatAmount) || w.repeatAmount < 0
      || w.repeatAmount > w.amount + 0.01 || (w.buyers > 0) !== (w.amount > 0)) throw new Error('INVALID_MODEL');
    if (!m.samples) {
      if ([w.rate, w.ticket, w.perCustomer, w.repeatPerCustomer].some(v => v !== null)) throw new Error('INVALID_MODEL');
    } else if (!finite(w.rate) || !finite(w.ticket) || !finite(w.perCustomer) || !finite(w.repeatPerCustomer)
      || !close(w.rate, w.buyers / m.samples) || !close(w.ticket, w.buyers ? w.amount / w.buyers : 0)
      || !close(w.perCustomer, w.amount / m.samples) || !close(w.repeatPerCustomer, w.repeatAmount / m.samples)
      || !close(w.rate * w.ticket, w.perCustomer)) throw new Error('INVALID_MODEL');
  });
}

export function validateReferenceModel(input: unknown): ReferenceModel {
  const m = input as ReferenceModel;
  if (!m || m.schemaVersion !== 1 || m.brand !== 'ZHENYAN' || m.validation?.passed !== true
    || !Array.isArray(m.projects) || !m.projects.length || !m.modelVersion
    || !Number.isFinite(Date.parse(m.generatedAt))) throw new Error('INVALID_MODEL');
  if (!/^\d{4}-\d{2}-01$/.test(m.trainingStart) || !/^\d{4}-\d{2}-01$/.test(m.cutoffExclusive)) throw new Error('INVALID_MODEL');
  const start = new Date(m.trainingStart); const end = new Date(m.cutoffExclusive);
  if (!Number.isFinite(+start) || !Number.isFinite(+end) || +start >= +end
    || end.getUTCFullYear() - start.getUTCFullYear() !== 1 || end.getUTCMonth() !== start.getUTCMonth()) throw new Error('INVALID_MODEL');
  const ids = new Set<string>();
  for (const p of m.projects) {
    if (!p.id || ids.has(p.id) || !p.name || !p.parent || !['PARENT', 'CHILD'].includes(p.level)
      || !['SELF', 'PARENT', 'INSUFFICIENT'].includes(p.source)) throw new Error('INVALID_MODEL');
    ids.add(p.id); checkMetrics(p.observed);
    if (p.source === 'INSUFFICIENT') { if (p.parameters !== null) throw new Error('INVALID_MODEL'); }
    else {
      if (!p.parameters) throw new Error('INVALID_MODEL');
      checkMetrics(p.parameters);
      if (p.parameters.samples < 30 || p.parameters.buyers60 < 3) throw new Error('INVALID_MODEL');
      const expected = p.source === 'SELF' ? p : m.projects.find(q => q.level === 'PARENT' && q.name === p.parent);
      if (!expected || p.sourceName !== expected.name || JSON.stringify(p.parameters) !== JSON.stringify(expected.observed)) throw new Error('INVALID_MODEL');
    }
    if (!count(p.backtest?.months) || p.backtest?.results?.length !== 3) throw new Error('INVALID_MODEL');
    p.backtest.results.forEach((r,i) => {
      if (r.period !== i + 1 || (r.wape !== null && (!finite(r.wape) || r.wape < 0)) || (r.bias !== null && !finite(r.bias))) throw new Error('INVALID_MODEL');
    });
  }
  return m;
}

export function loadReferenceModel(path = process.env.DISPATCH_REFERENCE_MODEL_PATH
  ?? resolve(dirname(resolve(process.env.DATA_FILE ?? '../../data/workbench.json')), 'dispatch-reference/ZHENYAN.json')) {
  try {
    const model = validateReferenceModel(JSON.parse(readFileSync(path, 'utf8')));
    return { available: true as const, model };
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    return { available: false as const, model: null,
      reason: missing ? '帧颜固定参数尚未导入，请先生成并安装模型。' : '模型文件未通过完整性校验，请重新生成；当前不展示金额。' };
  }
}
