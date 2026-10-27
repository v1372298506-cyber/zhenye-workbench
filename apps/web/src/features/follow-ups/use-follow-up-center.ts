import {useCallback,useEffect,useRef,useState} from 'react';
import {api} from '../../api';
import type {FollowUpCenter} from '../../types';

type Assessment={syncStatus:'SUCCESS'|'STALE';checkedAt:string;warning?:string};
type Scope={identity:string;teamId?:string;memberId?:string;status?:string;dimension?:string;refreshToken?:string};

/** Saved records render independently of the slow, side-effecting assessment. */
export function useFollowUpCenter(scope:Scope){
  const scopeKey=JSON.stringify([scope.identity,scope.teamId]);
  const query=new URLSearchParams();
  for(const key of ['teamId','memberId','status','dimension'] as const)if(scope[key])query.set(key,scope[key]!);
  const queryString=query.toString(),recordsKey=JSON.stringify([scope.identity,queryString]);
  const current=useRef({scopeKey,recordsKey,active:true});current.current={scopeKey,recordsKey,active:true};
  const recordRun=useRef(0),recordController=useRef<AbortController|undefined>(undefined);
  const pending=useRef<{key:string;promise:Promise<void>}|undefined>(undefined);
  const [result,setResult]=useState<FollowUpCenter>();
  const resultKey=useRef(''),assessmentKey=useRef('');
  const [loading,setLoading]=useState(false),[refreshing,setRefreshing]=useState(false);
  const [error,setError]=useState(''),[assessment,setAssessment]=useState<Assessment>();
  const load=useCallback(async()=>{
    const run=++recordRun.current;recordController.current?.abort();
    const controller=new AbortController();recordController.current=controller;
    const active=()=>current.current.active&&current.current.recordsKey===recordsKey&&run===recordRun.current;
    setLoading(true);setError('');
    try{const value=await api<FollowUpCenter>(`/management-follow-ups/center?${queryString}`,{signal:controller.signal});if(active()){resultKey.current=recordsKey;setResult(value);}}
    catch{if(active()&&!controller.signal.aborted)setError('跟进记录暂时无法读取或刷新，已显示的记录不保证最新；请重试，这不代表没有工单。');}
    finally{if(active())setLoading(false);}
  },[recordsKey]);
  const latestLoad=useRef(load);latestLoad.current=load;
  const refresh=useCallback(()=>{
    if(pending.current?.key===scopeKey)return pending.current.promise;
    const active=()=>current.current.active&&current.current.scopeKey===scopeKey&&pending.current?.promise===promise;
    setRefreshing(true);setAssessment(undefined);
    const query=new URLSearchParams();if(scope.teamId)query.set('teamId',scope.teamId);
    const promise=Promise.resolve().then(async()=>{
      try{
        const value=await api<Assessment>(`/management-follow-ups/refresh?${query}`,{method:'POST'});
        if(!active())return;
        if(!['SUCCESS','STALE'].includes(value.syncStatus))throw Error('INVALID_REFRESH');
        assessmentKey.current=scopeKey;setAssessment(value);await latestLoad.current();
      }catch{if(active()){assessmentKey.current=scopeKey;setAssessment({syncStatus:'STALE',checkedAt:new Date().toISOString(),warning:'经营判定暂时未能刷新，当前仍展示已保存的跟进状态；可重试，不会将未知 CRM 数据当作达标。'});}}
      finally{if(active())setRefreshing(false);if(pending.current?.promise===promise)pending.current=undefined;}
    });
    pending.current={key:scopeKey,promise};return promise;
  },[scopeKey]);
  useEffect(()=>{current.current.active=true;return()=>{current.current.active=false;recordRun.current++;recordController.current?.abort();};},[]);
  useEffect(()=>{setResult(undefined);void load();return()=>{recordRun.current++;recordController.current?.abort();};},[load,scope.refreshToken]);
  useEffect(()=>{void refresh();},[refresh,scope.refreshToken]);
  return {result:resultKey.current===recordsKey?result:undefined,loading,refreshing,error,assessment:assessmentKey.current===scopeKey?assessment:undefined,load,refresh};
}
