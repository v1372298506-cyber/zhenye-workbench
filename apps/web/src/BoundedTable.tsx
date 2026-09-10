import { useSyncExternalStore } from 'react';
import { Table as AntTable } from 'antd';
import type { TableProps } from 'antd';

const query='(min-width: 1024px)';
const subscribe=(listener:()=>void)=>{const media=window.matchMedia(query);media.addEventListener('change',listener);return()=>media.removeEventListener('change',listener);};
const snapshot=()=>window.matchMedia(query).matches;

/** Keep growing desktop tables inside their panel; leave existing mobile behavior intact. */
export function BoundedTable<T extends object>(props:TableProps<T>) {
  const desktop=useSyncExternalStore(subscribe,snapshot,()=>false);
  return <div className="bounded-table-shell"><AntTable<T> {...props} className={[props.className,desktop?'bounded-data-table':''].filter(Boolean).join(' ')} scroll={desktop?{...props.scroll,y:props.scroll?.y??'min(520px, 58vh)'}:props.scroll}/><span className="mobile-table-scroll-note">左右滑动查看完整数据</span></div>;
}
