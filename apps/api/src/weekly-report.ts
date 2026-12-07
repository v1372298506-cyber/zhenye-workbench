export type DispatchProject={name:string;dispatch_customers?:number;deal_customers?:number;deal_orders?:number;gmv?:number;cycle_days?:number|null;cycle_samples?:number};
export type WeeklyProject={id:string;name:string;dispatchCustomers:number;dealCustomers:number;dealOrders:number;gmv:number;share:number;cycleDays?:number|null;cycleSamples?:number;focus?:'MAJOR'|'REGENERATIVE';children?:WeeklyProject[]};
type DirectionProjectShare={name:string;dispatchCustomers:number;share:number};
export type AcquisitionDirection={name:'三大项'|'微整注射'|'其他';dispatchCustomers:number;share:number;details:Array<DirectionProjectShare&{children?:Array<DirectionProjectShare&{id:string}>}>};

type ProjectCategory='胸部整形'|'面部轮廓整形'|'吸脂整形'|'微整注射'|'再生/胶原'|'毛发种植'|'口腔治疗'|'私密整形'|'看脸'|'冷门项目'|'眼部整形'|'鼻部整形'|'其他';
type ProjectParent='三大项'|Exclude<ProjectCategory,'胸部整形'|'面部轮廓整形'|'吸脂整形'|'再生/胶原'>;

const categoryOrder:ProjectParent[]=['三大项','微整注射','毛发种植','口腔治疗','私密整形','看脸','冷门项目','眼部整形','鼻部整形','其他'];
const majorCategories:ProjectCategory[]=['胸部整形','面部轮廓整形','吸脂整形'];
const idPart=(value:string)=>value.replace(/\s/g,'').replace(/[^\w\u4e00-\u9fa5/-]/g,'-');
const numeric=(value:number|undefined|null)=>Number(value??0);

export const weeklyRate=(numerator:number,denominator:number)=>denominator?Math.round(numerator/denominator*10_000)/100:0;

type ReportGoals = {gmv:number; firstDispatchCustomers:number};

export function prorateReportGoals(
  startDate: string,
  endDate: string,
  monthlyGoals: (month: string, start: string, end: string) => ReportGoals,
) {
  const lastDay = Date.parse(endDate);
  const dayMs = 86_400_000;
  const total: {[K in keyof ReportGoals]: number | null} = {gmv:0, firstDispatchCustomers:0};
  let cursor = Date.parse(startDate);
  while (cursor <= lastDay) {
    const day = new Date(cursor);
    const month = day.toISOString().slice(0, 7);
    day.setUTCDate(1);
    const first = day.getTime();
    day.setUTCMonth(day.getUTCMonth() + 1);
    const next = day.getTime();
    const end = Math.min(next - dayMs, lastDay);
    const fraction = (end - cursor + dayMs) / (next - first);
    const goals = monthlyGoals(month, new Date(cursor).toISOString().slice(0, 10), new Date(end).toISOString().slice(0, 10));
    for (const metric of ['gmv', 'firstDispatchCustomers'] as const) {
      const target = goals[metric];
      const accumulated = total[metric];
      total[metric] = accumulated !== null && Number.isFinite(target) && target > 0
        ? accumulated + target * fraction
        : null;
    }
    cursor = next;
  }
  return total;
}

export const weeklyCrmScope=(scoped:boolean|string|null|undefined,employeeIds:string[])=>scoped
  ? {crmEmployeeIds:[...new Set(employeeIds)],bindingRequired:true}
  : {crmEmployeeIds:[],bindingRequired:false};

export const reliableSummaryValue=(summary:{syncStatus:string;warning?:string;values:Record<string,number>},metric:string):number|null=>{
  const value=summary.values[metric];
  return summary.syncStatus==='SUCCESS'&&!summary.warning&&typeof value==='number'&&Number.isFinite(value)?value:null;
};

/** Customer price must always divide the GMV and order count from one CRM result. */
export const consistentAverageOrderValue=(gmv:number|undefined|null,dealOrders:number|undefined|null)=>{
  const amount=Number(gmv??0),orders=Number(dealOrders??0);
  return Number.isFinite(amount)&&Number.isFinite(orders)&&orders>0?Math.round(amount/orders*100)/100:null;
};

/** Maps CRM project names to the agreed operating taxonomy without changing CRM values. */
export function weeklyProjectCategory(name:string):ProjectCategory{
  const value=name.replace(/\s/g,'');
  if(/再生|胶原/.test(value))return '再生/胶原';
  if(/胸|隆胸|丰胸|乳房|假体/.test(value))return '胸部整形';
  if(/轮廓|下颌|颧|面部|磨骨|改脸/.test(value))return '面部轮廓整形';
  if(/吸脂|体雕|腰腹塑形/.test(value))return '吸脂整形';
  if(/眼|双眼皮|开眼|眼袋|提眉/.test(value))return '眼部整形';
  if(/鼻|隆鼻/.test(value))return '鼻部整形';
  if(/私密|阴|处女/.test(value))return '私密整形';
  if(/毛发|植发|发际线|脱发/.test(value))return '毛发种植';
  if(/口腔|牙|正畸|种植牙/.test(value))return '口腔治疗';
  if(/看脸|面诊/.test(value))return '看脸';
  if(/冷门/.test(value))return '冷门项目';
  if(/微整|注射|玻尿酸|肉毒|水光|填充/.test(value))return '微整注射';
  return '其他';
}

const parentFor=(category:ProjectCategory):ProjectParent=>majorCategories.includes(category)?'三大项':category==='再生/胶原'?'微整注射':category as Exclude<ProjectCategory,'胸部整形'|'面部轮廓整形'|'吸脂整形'|'再生/胶原'>;
const sumRows=(id:string,name:string,rows:DispatchProject[],total:number,focus?:WeeklyProject['focus']):WeeklyProject=>{
  const dispatchCustomers=rows.reduce((sum,row)=>sum+numeric(row.dispatch_customers),0);
  const cycleSamples=rows.reduce((sum,row)=>sum+numeric(row.cycle_samples),0),cycleWeighted=rows.reduce((sum,row)=>sum+numeric(row.cycle_days)*numeric(row.cycle_samples),0);
  return {id,name,dispatchCustomers,dealCustomers:rows.reduce((sum,row)=>sum+numeric(row.deal_customers),0),dealOrders:rows.reduce((sum,row)=>sum+numeric(row.deal_orders),0),gmv:rows.reduce((sum,row)=>sum+numeric(row.gmv),0),share:weeklyRate(dispatchCustomers,total),cycleDays:cycleSamples?Math.round(cycleWeighted/cycleSamples*100)/100:null,cycleSamples,...(focus?{focus}:{})};
};
const rawRows=(rows:DispatchProject[],total:number,parentId:string):WeeklyProject[]=>rows.map((row,index)=>sumRows(`${parentId}/crm-${idPart(row.name)}-${index}`,row.name,[row],total)).sort((a,b)=>b.dispatchCustomers-a.dispatchCustomers||a.name.localeCompare(b.name,'zh-CN'));

/** Parent rows are sums of CRM rows; expanding rows exposes the exact CRM project names. */
export function groupWeeklyDispatchProjects(projects:DispatchProject[]):WeeklyProject[]{
  const total=projects.reduce((sum,row)=>sum+numeric(row.dispatch_customers),0);
  const categories=new Map<ProjectCategory,DispatchProject[]>();
  for(const row of projects){const category=weeklyProjectCategory(row.name);categories.set(category,[...(categories.get(category)??[]),row]);}
  const result:WeeklyProject[]=[];
  for(const parent of categoryOrder){
    const childCategories=parent==='三大项'?majorCategories:[...categories.keys()].filter(category=>parentFor(category)===parent);
    const parentRows=childCategories.flatMap(category=>categories.get(category)??[]);
    if(!parentRows.length)continue;
    const item=sumRows(`parent-${idPart(parent)}`,parent,parentRows,total,parent==='三大项'?'MAJOR':undefined);
    if(parent==='三大项')item.children=childCategories.filter(category=>(categories.get(category)?.length??0)>0).map(category=>{
      const rows=categories.get(category)??[],child=sumRows(`${item.id}/${idPart(category)}`,category,rows,total,'MAJOR'),children=rawRows(rows,total,child.id);
      if(!(children.length===1&&children[0].name===category))child.children=children;
      return child;
    });
    else if(parent==='微整注射')item.children=childCategories.map(category=>{
      const rows=categories.get(category)??[],child=sumRows(`${item.id}/${idPart(category)}`,category,rows,total,category==='再生/胶原'?'REGENERATIVE':undefined),children=rawRows(rows,total,child.id);
      if(!(children.length===1&&children[0].name===category))child.children=children;
      return child;
    }).sort((a,b)=>(b.focus==='REGENERATIVE'?1:0)-(a.focus==='REGENERATIVE'?1:0)||b.dispatchCustomers-a.dispatchCustomers);
    else {const children=rawRows(parentRows,total,item.id);if(!(children.length===1&&children[0].name===parent))item.children=children;}
    result.push(item);
  }
  return result;
}

export type DeepDiveProject={id:string;name:string;dispatch_customers:number;deal_customers:number;deal_orders:number;gmv:number;share:number;cycle_days?:number|null;cycle_samples?:number;focus?:WeeklyProject['focus'];children?:DeepDiveProject[]};
const deepProject=(project:WeeklyProject):DeepDiveProject=>({id:project.id,name:project.name,dispatch_customers:project.dispatchCustomers,deal_customers:project.dealCustomers,deal_orders:project.dealOrders,gmv:project.gmv,share:project.share,cycle_days:project.cycleDays,cycle_samples:project.cycleSamples,focus:project.focus,children:project.children?.map(deepProject)});
export const groupDeepDiveDispatchProjects=(projects:DispatchProject[]):DeepDiveProject[]=>groupWeeklyDispatchProjects(projects).map(deepProject);

/** Reduces detailed CRM project rows to the three directions used in the mobile daily brief. */
export function acquisitionDirections(projects:DispatchProject[]):AcquisitionDirection[]{
  const grouped=groupWeeklyDispatchProjects(projects),total=grouped.reduce((sum,row)=>sum+row.dispatchCustomers,0);
  const direction=(name:AcquisitionDirection['name'],rows:WeeklyProject[]):AcquisitionDirection=>{
    const dispatchCustomers=rows.reduce((sum,row)=>sum+row.dispatchCustomers,0);
    const parents = name==='其他' ? rows : rows.flatMap(row=>row.children??[]);
    const details = parents.map(parent=>{
      const children = parent.children?.filter(child=>child.dispatchCustomers>0).map(child=>({
        id:child.id, name:child.name, dispatchCustomers:child.dispatchCustomers,
        share:weeklyRate(child.dispatchCustomers,total),
      }));
      return {name:parent.name,dispatchCustomers:parent.dispatchCustomers,share:weeklyRate(parent.dispatchCustomers,total),
        ...(children?.length?{children}:{})};
    }).sort((a,b)=>b.dispatchCustomers-a.dispatchCustomers||a.name.localeCompare(b.name,'zh-CN'));
    return {name,dispatchCustomers,share:weeklyRate(dispatchCustomers,total),details};
  };
  const major=grouped.filter(row=>row.name==='三大项'),injection=grouped.filter(row=>row.name==='微整注射'),other=grouped.filter(row=>row.name!=='三大项'&&row.name!=='微整注射');
  return [direction('三大项',major),direction('微整注射',injection),direction('其他',other)].sort((a,b)=>b.dispatchCustomers-a.dispatchCustomers||a.name.localeCompare(b.name,'zh-CN'));
}

/** Use the same project taxonomy as the count-only acquisition report. */
export function acquisitionDirectionCycles(projects:{name:string;days:number|null;samples:number|null}[]) {
  const buckets=new Map<AcquisitionDirection['name'],Map<string,typeof projects>>();
  const summarize=(rows:typeof projects)=>{
    if(rows.some(row=>row.samples===null||row.samples>0&&row.days===null))return {days:null,samples:null};
    const samples=rows.reduce((sum,row)=>sum+(row.samples??0),0);
    const weighted=rows.reduce((sum,row)=>sum+(row.days??0)*(row.samples??0),0);
    return {days:samples?Math.round(weighted/samples*100)/100:null,samples};
  };
  for(const project of projects){
    const category=weeklyProjectCategory(project.name),parent=parentFor(category);
    const direction=parent==='三大项'||parent==='微整注射'?parent:'其他';
    const items=buckets.get(direction)??new Map<string,typeof projects>();
    const rows=items.get(category)??[];
    rows.push(project);
    items.set(category,rows);
    buckets.set(direction,items);
  }
  return Array.from(buckets,([name,items])=>({
    name,...summarize(Array.from(items.values()).flat()),
    details:Array.from(items,([name,rows])=>({name,...summarize(rows)})),
  }));
}
