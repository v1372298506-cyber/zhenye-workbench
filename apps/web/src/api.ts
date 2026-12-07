import {transientReads} from './shared/data/loading';
import {dataLoadLabel,dataLoadProblem,notifyDataLoadProblem} from './shared/data/data-load-feedback';
const base = import.meta.env.VITE_API_BASE ?? '/api';
const readLocal=(key:string)=>{try{return localStorage.getItem(key)??undefined;}catch{return undefined;}};
const writeLocal=(key:string,value?:string)=>{try{if(value===undefined)localStorage.removeItem(key);else localStorage.setItem(key,value);}catch{/* Restrictive browser storage should never prevent a normal login. */}};
const tokenExpired=(token:string)=>{try{const encoded=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'),payload=JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length/4)*4,'=')));return typeof payload.exp==='number'&&payload.exp*1000<=Date.now();}catch{return true;}};
let accessToken:string|undefined=readLocal('workbenchToken');
const departmentTeamKey='workbenchDepartmentTeam';
let departmentTeam=(()=>{try{return sessionStorage.getItem(departmentTeamKey)??undefined;}catch{return undefined;}})();
const dispatchCityViews=new Map<string,{value:unknown;expiresAt:number}>();
let dataViewScope=0;
function invalidateDataViews(){dispatchCityViews.clear();dataViewScope++;}
export const setDepartmentTeam=(teamId?:string)=>{
  if(teamId!==departmentTeam)invalidateDataViews();
  if(!teamId)departmentTeam=undefined;
  try{
    if(teamId)sessionStorage.setItem(departmentTeamKey,teamId);
    else sessionStorage.removeItem(departmentTeamKey);
    departmentTeam=teamId;
    return true;
  }catch{return !teamId;}
};
const scopedHeaders=(token:string|undefined,team:string|undefined)=>({
  ...(token?{Authorization:`Bearer ${token}`}:{}),
  ...(token&&team?{'X-Workbench-Department-Team':team}:{}),
});
const authHeaders=()=>scopedHeaders(accessToken,departmentTeam);
const deviceId=(()=>{const existing=readLocal('workbenchDeviceId');if(existing)return existing;const created=globalThis.crypto?.randomUUID?.()??`${Date.now()}-${Math.random().toString(36).slice(2)}`;writeLocal('workbenchDeviceId',created);return created;})();
export const setAccessToken = (token?:string) => { if(token!==accessToken)invalidateDataViews(); if(!token||!accessToken)setDepartmentTeam(); accessToken = token; writeLocal('workbenchToken',token); };
export const hasAccessToken = () => {if(accessToken&&tokenExpired(accessToken))setAccessToken();return !!accessToken;};
const expireSession=()=>{setAccessToken();window.dispatchEvent(new Event('workbench-auth-expired'));};
const newRequestId=()=>globalThis.crypto?.randomUUID?.()??'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,(char)=>{const value=Math.floor(Math.random()*16);return (char==='x'?value:(value&0x3)|0x8).toString(16);});
const readInFlight=transientReads();
type RequestOptions=RequestInit&{dataLoadFeedback?:boolean;dispatchCityView?:'reuse'|'refresh'};
export function api<T>(path:string,options?:RequestOptions):Promise<T>{
  const {dataLoadFeedback=true,dispatchCityView,...init}=options??{};
  if(dispatchCityView&&path.startsWith('/metrics/sales-board?')){
    const params=new URLSearchParams(path.split('?')[1]);
    if(params.get('section')==='dispatch-city'){
      params.sort();
      const key=params.toString(),found=dispatchCityViews.get(key);
      if(dispatchCityView==='reuse'&&found&&found.expiresAt>Date.now())return Promise.resolve(found.value as T);
      if(dispatchCityView==='refresh')dispatchCityViews.delete(key);
      const scope=dataViewScope;
      return requestApi<T>(path,init,accessToken,departmentTeam,dataLoadFeedback).then(value=>{
        const result=value as {syncStatus?:string;cities?:unknown}|null;
        if(dataViewScope===scope&&!init.signal?.aborted&&result?.syncStatus==='SUCCESS'&&Array.isArray(result.cities)){
          if(dispatchCityViews.size>=24)dispatchCityViews.delete(dispatchCityViews.keys().next().value!);
          dispatchCityViews.set(key,{value,expiresAt:Date.now()+30_000});
        }
        return value;
      });
    }
  }
  const token=accessToken,team=departmentTeam;
  // Only identical plain GETs share their currently pending response. Token is
  // part of this in-memory key; nothing is retained after completion or logged.
  if((init?.method??'GET').toUpperCase()==='GET'&&Object.keys(init??{}).every(key=>key==='method'||key==='cache')){
    return readInFlight(`${token??''}:${team??''}:${base}:${path}:${init.cache??''}:${dataLoadFeedback}`,()=>requestApi<T>(path,init,token,team,dataLoadFeedback));
  }
  return requestApi<T>(path,init,token,team,dataLoadFeedback);
}
async function requestApi<T>(path:string, init:RequestInit|undefined, token:string|undefined, team:string|undefined,dataLoadFeedback:boolean):Promise<T> {
  const requestId=newRequestId();
  const route=path.split('?')[0];
  const loadLabel=dataLoadFeedback?dataLoadLabel(path,(init?.method??'GET').toUpperCase()):undefined;
  const page=typeof window==='undefined'?'':window.location.pathname;
  const reportLoadProblem=(partial:boolean)=>{
    if(loadLabel&&token===accessToken&&team===departmentTeam&&!init?.signal?.aborted){
      notifyDataLoadProblem({page,label:loadLabel,partial});
    }
  };
  const startedAt=performance.now();
  let status:number|string='NETWORK_ERROR';
  try {
    const response = await fetch(`${base}${path}`, { ...init, headers: { ...(init?.body instanceof FormData?{}:{'Content-Type':'application/json'}), 'X-Workbench-Device':deviceId, 'X-Request-ID':requestId, ...scopedHeaders(token,team), ...(init?.headers ?? {}) } });
    status=response.status;
    if(response.status===401&&token===accessToken)expireSession();
    if (!response.ok){
      if(response.status===403&&team){
        const failure=await response.clone().json().catch(()=>({}));
        if(failure.error==='DEPARTMENT_TEAM_FORBIDDEN'){
          if(route==='/me'&&departmentTeam===team){setDepartmentTeam();return requestApi<T>(path,init,token,undefined,dataLoadFeedback);}
          throw new Error('当前小组的管理授权已变更，请重新选择小组或刷新页面。');
        }
      }
      if(path.startsWith('/points')){
        const failure=await response.json().catch(()=>({}));
        const detail=typeof failure.message==='string'?failure.message:undefined;
        throw Object.assign(new Error(response.status>=500?'积分暂时无法保存或读取，请稍后重试。':response.status===413?'图片过大，请缩小后重试。':detail??`请求失败 ${response.status}`),{status:response.status});
      }
      throw Object.assign(new Error(`请求失败 ${response.status}`),{status:response.status});
    }
    const payload=await response.json();
    if(payload?.error) throw new Error(payload.error==='CRM_DATA_UNAVAILABLE'?'部分 CRM 数据待确认，请稍后重试或检查员工关联。':payload.error==='QUERY_BUDGET_EXCEEDED'?'查询超出总等待时间，请刷新当前模块重试。':payload.error);
    const problem=loadLabel?dataLoadProblem(payload,path):undefined;
    if(problem)reportLoadProblem(problem==='partial');
    return payload;
  } catch(error) {
    if(status!==401&&!(error instanceof Error&&error.name==='AbortError'))reportLoadProblem(false);
    throw error;
  } finally {
    if(route.includes('/metrics/')) console.info('[workbench:request-timing]',{requestId,route,status,durationMs:Math.round((performance.now()-startedAt)*10)/10});
  }
}
export async function uploadEvidence(file:File):Promise<{id:string;name:string;url:string}> {const body=new FormData();body.append('file',file);const response=await fetch(`${base}/evidence-files`,{method:'POST',headers:authHeaders(),body});if(!response.ok)throw new Error(`上传失败 ${response.status}`);const payload=await response.json();if(payload?.error)throw new Error(payload.error);return payload;}
export async function downloadEvidence(path:string,name='证据文件'){const response=await fetch(`${base}${path}`,{headers:authHeaders()});if(!response.ok)throw new Error(`下载失败 ${response.status}`);const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download=name;link.click();URL.revokeObjectURL(url);}
/** 服务端在存储层返回的是 /api 开头的相对地址；统一按当前 base 重新拼接，避免部署在子路径时取不到资源。 */
/** OSS 等对象存储签发的是绝对短期地址，不能再套工作台 `/api` 前缀。 */
export const isAbsoluteUrl=(path:string)=>/^https?:\/\//i.test(path);
export const apiUrl=(path:string)=>isAbsoluteUrl(path) ? path : `${base}${path.replace(/^\/api/,'')}`;
/**
 * 按上传授权直传对象存储。走不了 api()——那是 JSON 通道，这里要发原始文件。
 * 令牌短期有效且只覆盖单个对象，过期后重新申请授权即可，不需要用户重选文件。
 */
export async function uploadToTicket(ticket:{uploadUrl:string;headers?:Record<string,string>},file:File):Promise<{sizeBytes?:number}>{
  const directObjectStorage=isAbsoluteUrl(ticket.uploadUrl);
  // 本地开发适配器仍经过工作台 API；生产 OSS 必须浏览器直传，且不能把工作台会话令牌泄露给 OSS。
  const response=await fetch(apiUrl(ticket.uploadUrl),{method:'PUT',headers:{...(ticket.headers??{}),...(!directObjectStorage?authHeaders():{})},body:file});
  if(!response.ok){
    if(response.status===403)throw new Error('OSS_UPLOAD_FORBIDDEN');
    if(response.status===413)throw new Error('UPLOAD_REQUEST_TOO_LARGE');
    throw new Error(`上传失败 ${response.status}`);
  }
  const payload=await response.json().catch(()=>({}));
  if(payload?.error)throw new Error(payload.error);
  return payload;
}

export async function readAuthenticatedBlob(path:string,signal?:AbortSignal):Promise<Blob>{
  const token=accessToken;
  const response=await fetch(`${base}${path}`,{signal,headers:scopedHeaders(token,departmentTeam)});
  if(response.status===401&&token===accessToken)expireSession();
  if(!response.ok)throw new Error('图片暂时无法读取');
  return response.blob();
}
