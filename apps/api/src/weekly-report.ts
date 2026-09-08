export type DispatchProject={name:string;dispatch_customers?:number;deal_customers?:number;deal_orders?:number;gmv?:number};
export type WeeklyProject={name:string;dispatchCustomers:number;dealCustomers:number;dealOrders:number;gmv:number;share:number};

export const weeklyRate=(numerator:number,denominator:number)=>denominator?Math.round(numerator/denominator*10_000)/100:0;

export function weeklyProjectCategory(name:string){
  const value=name.replace(/\s/g,'');
  if(/再生|胶原/.test(value))return '再生/胶原';
  if(/胸|隆胸|假体/.test(value))return '胸部整形';
  if(/轮廓|下颌|颧|面部/.test(value))return '面部轮廓整形';
  if(/吸脂|体雕/.test(value))return '吸脂整形';
  if(/眼|双眼皮|开眼/.test(value))return '眼部整形';
  if(/鼻/.test(value))return '鼻部整形';
  if(/私密|阴|处女/.test(value))return '私密整形';
  if(/微整|注射|玻尿酸|肉毒|水光/.test(value))return '微整注射';
  return '其他';
}

export function groupWeeklyDispatchProjects(projects:DispatchProject[]):WeeklyProject[]{
  const grouped=new Map<string,Omit<WeeklyProject,'share'>>();
  for(const project of projects){
    const name=weeklyProjectCategory(project.name),current=grouped.get(name)??{name,dispatchCustomers:0,dealCustomers:0,dealOrders:0,gmv:0};
    current.dispatchCustomers+=Number(project.dispatch_customers??0);
    current.dealCustomers+=Number(project.deal_customers??0);
    current.dealOrders+=Number(project.deal_orders??0);
    current.gmv+=Number(project.gmv??0);
    grouped.set(name,current);
  }
  const total=[...grouped.values()].reduce((sum,item)=>sum+item.dispatchCustomers,0);
  return [...grouped.values()].map(item=>({...item,share:weeklyRate(item.dispatchCustomers,total)})).sort((a,b)=>b.dispatchCustomers-a.dispatchCustomers||a.name.localeCompare(b.name,'zh-CN'));
}
