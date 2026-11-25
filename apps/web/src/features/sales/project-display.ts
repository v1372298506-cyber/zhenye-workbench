type ProjectNode<T>={name:string;dispatch_customers?:number;focus?:'MAJOR'|'REGENERATIVE';children?:T[]};

/** Display-only flattening: retain CRM leaf values and the unchanged parent total. */
export function injectionProjectRows<T extends ProjectNode<T>>(projects:T[]):T[]{
  const leaves=(rows:T[],focus?:T['focus']):T[]=>rows.flatMap(row=>row.children?.length
    ?leaves(row.children,row.focus??focus)
    :[{...row,...(row.focus??focus?{focus:row.focus??focus}:{} )}]);
  return projects.map(row=>row.name==='微整注射'&&row.children?.length
    ?{...row,children:leaves(row.children).filter(child=>(child.dispatch_customers??0)>0)}:row);
}
