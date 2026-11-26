type ProjectNode<T> = {name:string;dispatch_customers?:number;children?:T[]};

export const isRegenerativeProject = (name:string) => name.trim() === '再生';

/** Display-only flattening preserves CRM leaf values and the parent total. */
export function injectionProjectRows<T extends ProjectNode<T>>(projects:T[]):T[] {
  const leaves = (rows:T[]):T[] => rows.flatMap(row => row.children?.length ? leaves(row.children) : [row]);
  return projects.map(row => row.name === '微整注射' && row.children?.length
    ? {...row,children:leaves(row.children).filter(child => (child.dispatch_customers ?? 0) > 0)} : row);
}
