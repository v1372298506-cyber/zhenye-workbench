export const monthlyGoalMetrics=[{code:'first_dispatch_customers',name:'派单客资',unit:'人'},{code:'gmv',name:'成交金额',unit:'元'}];
export const isMonthlyGoalMetric=(code:string)=>monthlyGoalMetrics.some(metric=>metric.code===code);
