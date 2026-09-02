export type PaceState = 'UNSET' | 'UNAVAILABLE' | 'NOT_STARTED' | 'DONE' | 'BEHIND' | 'AHEAD' | 'ON_TRACK';

export function monthPace(month: string, date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())) {
  const [year, monthNumber] = month.split('-').map(Number);
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const elapsed = month < date.slice(0, 7) ? days : month > date.slice(0, 7) ? 0 : Number(date.slice(8, 10));
  return { days, elapsed, remaining: days - elapsed, percent: elapsed / days * 100 };
}

export function goalProgress(current: number | undefined, target: number | undefined, timePercent: number, reliable = true) {
  const configured = typeof target === 'number' && target > 0;
  const percent = configured && current !== undefined ? current / target * 100 : undefined;
  const expected = configured ? target * timePercent / 100 : undefined;
  const state: PaceState = !configured ? 'UNSET' : current === undefined || !reliable ? 'UNAVAILABLE' : timePercent === 0 ? 'NOT_STARTED' : current >= target ? 'DONE' : timePercent === 100 || percent! < timePercent - 5 ? 'BEHIND' : percent! > timePercent + 5 ? 'AHEAD' : 'ON_TRACK';
  return { current, target: configured ? target : undefined, percent, expected, state, gap: current !== undefined && expected !== undefined ? current - expected : undefined };
}

export const paceLabels: Record<PaceState, { label: string; color: string }> = {
  UNSET: { label: '未设置目标', color: 'default' },
  UNAVAILABLE: { label: '待数据核验', color: 'orange' },
  NOT_STARTED: { label: '尚未开始', color: 'default' },
  DONE: { label: '已达标', color: 'green' },
  BEHIND: { label: '进度落后', color: 'red' },
  AHEAD: { label: '进度领先', color: 'cyan' },
  ON_TRACK: { label: '进度正常', color: 'blue' },
};
