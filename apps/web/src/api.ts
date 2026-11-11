import {transientReads} from './shared/data/loading';
const base = import.meta.env.VITE_API_BASE ?? '/api';
const readLocal=(key:string)=>{try{return localStorage.getItem(key)??undefined;}catch{return undefined;}};
const writeLocal=(key:string,value?:string)=>{try{if(value===undefined)localStorage.removeItem(key);else localStorage.setItem(key,value);}catch{/* Restrictive browser storage should never prevent a normal login. */}};
const tokenExpired=(token:string)=>{try{const encoded=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'),payload=JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length/4)*4,'=')));return typeof payload.exp==='number'&&payload.exp*1000<=Date.now();}catch{return true;}};
let accessToken:string|undefined=readLocal('workbenchToken');
const deviceId=(()=>{const existing=readLocal('workbenchDeviceId');if(existing)return existing;const created=globalThis.crypto?.randomUUID?.()??`${Date.now()}-${Math.random().toString(36).slice(2)}`;writeLocal('workbenchDeviceId',created);return created;})();
export const setAccessToken = (token?:string) => { accessToken = token; writeLocal('workbenchToken',token); };
export const hasAccessToken = () => {if(accessToken&&tokenExpired(accessToken))setAccessToken();return !!accessToken;};
const expireSession=()=>{setAccessToken();window.dispatchEvent(new Event('workbench-auth-expired'));};
const newRequestId=()=>globalThis.crypto?.randomUUID?.()??'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,(char)=>{const value=Math.floor(Math.random()*16);return (char==='x'?value:(value&0x3)|0x8).toString(16);});
const readInFlight=transientReads();
export function api<T>(path:string,init?:RequestInit):Promise<T>{
  const token=accessToken;
  // Only identical plain GETs share their currently pending response. Token is
  // part of this in-memory key; nothing is retained after completion or logged.
  if((init?.method??'GET').toUpperCase()==='GET'&&Object.keys(init??{}).every(key=>key==='method'||key==='cache')){
    return readInFlight(`${token??''}:${base}:${path}:${init?.cache??''}`,()=>requestApi<T>(path,init,token));
  }
  return requestApi<T>(path,init,token);
}
async function requestApi<T>(path:string, init:RequestInit|undefined, token:string|undefined):Promise<T> {
  const requestId=newRequestId();
  const route=path.split('?')[0];
  const startedAt=performance.now();
  let status:number|string='NETWORK_ERROR';
  try {
    const response = await fetch(`${base}${path}`, { ...init, headers: { ...(init?.body instanceof FormData?{}:{'Content-Type':'application/json'}), 'X-Workbench-Device':deviceId, 'X-Request-ID':requestId, ...(token ? { Authorization:`Bearer ${token}` } : {}), ...(init?.headers ?? {}) } });
    status=response.status;
    if(response.status===401&&token===accessToken)expireSession();
    if (!response.ok){
      if(path.startsWith('/points')){
        const failure=await response.json().catch(()=>({}));
        const detail=typeof failure.message==='string'?failure.message:undefined;
        throw Object.assign(new Error(response.status>=500?'积分暂时无法保存或读取，请稍后重试。':response.status===413?'图片过大，请缩小后重试。':detail??`请求失败 ${response.status}`),{status:response.status});
      }
      throw new Error(`请求失败 ${response.status}`);
    }
    const payload=await response.json();
    if(payload?.error) throw new Error(payload.error==='CRM_DATA_UNAVAILABLE'?'部分 CRM 数据待确认，请稍后重试或检查员工关联。':payload.error==='QUERY_BUDGET_EXCEEDED'?'查询超出总等待时间，请刷新当前模块重试。':payload.error);
    return payload;
  } finally {
    if(route.includes('/metrics/')) console.info('[workbench:request-timing]',{requestId,route,status,durationMs:Math.round((performance.now()-startedAt)*10)/10});
  }
}
export async function uploadEvidence(file:File):Promise<{id:string;name:string;url:string}> {const body=new FormData();body.append('file',file);const response=await fetch(`${base}/evidence-files`,{method:'POST',headers:accessToken?{Authorization:`Bearer ${accessToken}`}:{},body});if(!response.ok)throw new Error(`上传失败 ${response.status}`);const payload=await response.json();if(payload?.error)throw new Error(payload.error);return payload;}
export async function downloadEvidence(path:string,name='证据文件'){const response=await fetch(`${base}${path}`,{headers:accessToken?{Authorization:`Bearer ${accessToken}`}:{}});if(!response.ok)throw new Error(`下载失败 ${response.status}`);const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download=name;link.click();URL.revokeObjectURL(url);}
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
  const response=await fetch(apiUrl(ticket.uploadUrl),{method:'PUT',headers:{...(ticket.headers??{}),...(!directObjectStorage&&accessToken?{Authorization:`Bearer ${accessToken}`}:{})},body:file});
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
  const response=await fetch(`${base}${path}`,{signal,headers:token?{Authorization:`Bearer ${token}`}:{}});
  if(response.status===401&&token===accessToken)expireSession();
  if(!response.ok)throw new Error('图片暂时无法读取');
  return response.blob();
}
