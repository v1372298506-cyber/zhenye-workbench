import {useState} from 'react';
import {Button,Select} from 'antd';
import type {SelectProps} from 'antd';
import './bulk-select.css';

export type SelectionOption={label:string;value:string;disabled?:boolean};

export function updateSelection(current:string[],options:SelectionOption[],select:boolean,maxCount?:number){
  const available=new Set(options.filter(option=>!option.disabled).map(option=>option.value));
  if(!select){
    return current.filter(value=>!available.has(value));
  }
  const selected=new Set(current);
  const additions=[...available].filter(value=>!selected.has(value));
  return [...selected,...additions.slice(0,maxCount===undefined?additions.length:Math.max(0,maxCount-selected.size))];
}

type Props=Omit<SelectProps<string[],SelectionOption>,'mode'|'options'|'popupRender'|'onChange'|'searchValue'|'onSearch'|'filterOption'> & {
  options:SelectionOption[];onChange?:(value:string[])=>void;
};

export function BulkSelect({options,value,onChange,maxCount,disabled,maxTagCount='responsive',...props}:Props){
  const [search,setSearch]=useState('');
  const selected=value??[];
  const matches=(query:string,option?:SelectionOption)=>!!option&&option.label.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const matching=options.filter(option=>matches(search,option));
  const all=updateSelection(selected,matching,true,maxCount);
  const cleared=updateSelection(selected,matching,false);
  return <Select<string[],SelectionOption> {...props} mode="multiple" showSearch options={options} value={selected}
    maxCount={maxCount} disabled={disabled} maxTagCount={maxTagCount} onChange={onChange}
    searchValue={search} onSearch={setSearch} filterOption={matches}
    onOpenChange={open=>{if(!open)setSearch('');props.onOpenChange?.(open);}}
    popupRender={menu=><>
      <div className="bulk-select-toolbar" onMouseDown={event=>event.preventDefault()}>
        <span>已选 {selected.length}{maxCount!==undefined?` / ${maxCount}`:''}</span>
        <Button size="small" type="link" disabled={disabled||all.length===selected.length} onClick={()=>onChange?.(all)}>
          {search.trim()?'全选匹配项':'全选'}
        </Button>
        <Button size="small" type="text" disabled={disabled||cleared.length===selected.length} onClick={()=>onChange?.(cleared)}>
          {search.trim()?'取消匹配项':'取消全选'}
        </Button>
      </div>
      {menu}
    </>}/>
}
