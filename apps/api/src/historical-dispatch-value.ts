/**
 * Historical dispatch customer value is deliberately fixed at a closed monthly
 * cutoff.  It must never include the currently selected month.
 */
export const historicalDispatchCustomerValue = (dealAmount: number, dispatchCustomers: number) => {
  if (!Number.isFinite(dealAmount) || !Number.isFinite(dispatchCustomers) || dispatchCustomers <= 0) return null;
  return Math.round(dealAmount / dispatchCustomers * 100) / 100;
};

export const historicalDispatchCacheId = (input: { memberId: string; crmEmployeeId: string; brand: string; startDate: string; endDate: string }) =>
  `historical-dispatch:${input.memberId}:${input.crmEmployeeId}:${input.brand}:${input.startDate}:${input.endDate}`;
