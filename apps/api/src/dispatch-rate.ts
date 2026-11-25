/** Only the dispatch RATE changes. Never substitute the actual dispatch count. */
export function dispatchRateFacts(row:Record<string,unknown>):Record<string,number> {
  const count=row.first_dispatch_customers;
  if(row.dispatch_rate_basis!=='first-dispatched-v2'||
    typeof count!=='number'||!Number.isSafeInteger(count)||count<0)return {};
  const atomic=Object.prototype.hasOwnProperty.call(row,'dispatch_rate_total_customers');
  const total=atomic?row.dispatch_rate_total_customers:row.total_customers;
  // An explicitly unavailable same-query denominator cannot use another snapshot.
  if(typeof total!=='number'||!Number.isSafeInteger(total)||total<0)return {first_dispatch_customers:count};
  return {first_dispatch_customers:count,rate_total_customers:total,...(total>0?{dispatch_rate:Math.round(count/total*10_000)/100}:{})};
}

/** Optional new facts are independent; never coerce an unavailable field to zero. */
export function funnelFacts(row:Record<string,unknown>):Record<string,number>{
  const result:Record<string,number>={};
  for(const field of ['wechat_passed_customers','arrival_customers','wechat_pass_rate']){
    const value=row[field];if(typeof value==='number'&&Number.isFinite(value)&&value>=0&&(field==='wechat_pass_rate'||Number.isSafeInteger(value)))result[field]=value;
  }
  return result;
}
