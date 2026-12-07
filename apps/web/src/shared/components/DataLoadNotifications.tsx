import {notification} from 'antd';
import {useEffect} from 'react';
import {useLocation} from 'react-router-dom';
import {dataLoadEvent,type DataLoadProblem} from '../data/data-load-feedback';

const key='workbench-data-load';

export function DataLoadNotifications(){
  const [api,context]=notification.useNotification();
  const {pathname}=useLocation();
  useEffect(()=>{
    const problems=new Map<string,boolean>();
    let timer:ReturnType<typeof setTimeout>|undefined;
    const clear=()=>{problems.clear();};
    const receive=(event:Event)=>{
      const {page,label,partial}=(event as CustomEvent<DataLoadProblem>).detail;
      if(page!==pathname||problems.get(label)===partial)return;
      problems.set(label,partial);
      if(timer)return;
      timer=setTimeout(()=>{
        timer=undefined;
        const failures=[...problems].some(([,item])=>!item);
        api[failures?'error':'warning']({
          key,placement:'topRight',duration:8,message:failures?'数据加载失败':'部分数据待确认',onClose:clear,
          description:<div>
            {[...problems].map(([name,isPartial])=><div key={name}>{name} · {isPartial?'部分数据待确认':'暂时无法读取'}</div>)}
            <p className="data-load-notice-hint">可使用对应模块的刷新按钮重试。</p>
          </div>,
        });
      },400);
    };
    window.addEventListener(dataLoadEvent,receive);
    return ()=>{
      window.removeEventListener(dataLoadEvent,receive);
      clearTimeout(timer);
      api.destroy(key);
    };
  },[api,pathname]);
  return context;
}
