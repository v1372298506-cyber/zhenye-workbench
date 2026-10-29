/** Only the dispatch RATE changes. Never substitute the actual dispatch count. */
export function dispatchRateFacts(row:Record<string,unknown>):Record<string,number> {
  const count=row.filed_first_dispatch_customers,total=row.total_customers;
  if(row.dispatch_rate_basis!=='filed-and-first-dispatched-v1'||
    typeof count!=='number'||!Number.isSafeInteger(count)||count<0||
    typeof total!=='number'||!Number.isSafeInteger(total)||total<0||count>total)return {};
  return {filed_first_dispatch_customers:count,...(total>0?{dispatch_rate:Math.round(count/total*10_000)/100}:{})};
}
