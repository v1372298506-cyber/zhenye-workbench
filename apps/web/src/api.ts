const base = import.meta.env.VITE_API_BASE ?? '/api';
let accessToken:string|undefined=localStorage.getItem('workbenchToken')??undefined;
export const setAccessToken = (token?:string) => { accessToken = token; if(token)localStorage.setItem('workbenchToken',token);else localStorage.removeItem('workbenchToken'); };
export const hasAccessToken = () => !!accessToken;
export async function api<T>(path:string, init?:RequestInit):Promise<T> {
  const response = await fetch(`${base}${path}`, { ...init, headers: { 'Content-Type':'application/json', ...(accessToken ? { Authorization:`Bearer ${accessToken}` } : {}), ...(init?.headers ?? {}) } });
  if (!response.ok) throw new Error(`请求失败 ${response.status}`);
  const payload=await response.json();
  if(payload?.error) throw new Error(payload.error);
  return payload;
}
export async function uploadEvidence(file:File):Promise<{id:string;name:string;url:string}> {const body=new FormData();body.append('file',file);const response=await fetch(`${base}/evidence-files`,{method:'POST',headers:accessToken?{Authorization:`Bearer ${accessToken}`}:{},body});if(!response.ok)throw new Error(`上传失败 ${response.status}`);const payload=await response.json();if(payload?.error)throw new Error(payload.error);return payload;}
export async function downloadEvidence(path:string,name='证据文件'){const response=await fetch(`${base}${path}`,{headers:accessToken?{Authorization:`Bearer ${accessToken}`}:{}});if(!response.ok)throw new Error(`下载失败 ${response.status}`);const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download=name;link.click();URL.revokeObjectURL(url);}
