/** Same-period GMV / actual dispatched customers, never the first-dispatch count. */
export function periodDispatchCustomerValue(amount:number|null|undefined,customers:number|null|undefined):number|null{
  if(typeof amount!=='number'||!Number.isFinite(amount)||amount<0||typeof customers!=='number'||!Number.isSafeInteger(customers)||customers<=0)return null;
  return Math.round(amount/customers*100)/100;
}
