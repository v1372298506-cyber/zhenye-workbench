export type DispatchCityCount = {
  city_code: string | null;
  city_name: string;
  unresolved: boolean;
  dispatch_customers: number;
};

export type DispatchCityCounts = {
  cities: DispatchCityCount[];
  total_dispatch_customers: number | null;
};

const compareCodes = (a: DispatchCityCount, b: DispatchCityCount) =>
  (a.city_code ?? '999999').localeCompare(b.city_code ?? '999999');

export function dispatchCityCoverage(raw: DispatchCityCounts, partialScope: boolean, requireTotal = true) {
  const ordered = [...raw.cities].sort((a, b) =>
    Number(a.unresolved) - Number(b.unresolved) || b.dispatch_customers - a.dispatch_customers || compareCodes(a, b));
  const coverageCount = ordered.reduce((sum, row) => sum + row.dispatch_customers, 0);
  if (!Number.isSafeInteger(coverageCount)) throw Error('OPEN_PLATFORM_QUERY_INVALID_RESPONSE');
  const total = raw.total_dispatch_customers;
  const consistent = total === null ? !requireTotal
    : coverageCount >= total && ordered.every(city => city.dispatch_customers <= total);
  const warning = partialScope ? '部分成员未绑定 CRM，以下仅显示已绑定成员的派单人数。'
    : !consistent ? '派单总人数与城市数据暂无法核对，占比待确认。'
    : undefined;

  const shares = new Map<DispatchCityCount, number>();
  if (!warning && coverageCount > 0) {
    const denominator = BigInt(coverageCount);
    const rounded = ordered.map(city => {
      const numerator = BigInt(city.dispatch_customers) * 10000n;
      return {city, points: Number(numerator / denominator), remainder: numerator % denominator};
    });
    const unassigned = 10000 - rounded.reduce((sum, entry) => sum + entry.points, 0);
    rounded.sort((a, b) => a.remainder === b.remainder
      ? compareCodes(a.city, b.city) : a.remainder > b.remainder ? -1 : 1);
    rounded.forEach(({city, points}, index) => shares.set(city, (points + Number(index < unassigned)) / 100));
  }

  return {
    totalDispatchCustomers: total,
    coverageCount,
    cities: ordered.map(city => ({
      cityCode: city.city_code,
      cityName: city.city_name,
      unresolved: city.unresolved,
      dispatchCustomers: city.dispatch_customers,
      share: shares.get(city) ?? null,
    })),
    syncStatus: warning ? 'PARTIAL' : 'SUCCESS',
    warning,
  };
}
