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
