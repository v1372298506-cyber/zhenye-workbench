import { useEffect,useState, type ReactNode } from 'react';
import {LoginPage} from './features/auth/LoginPage';
import { api, hasAccessToken, setAccessToken } from './api';
import { normalizeAccountUsername } from './account-username';

export async function logout() {
  setAccessToken();
  window.location.href = '/';
}

const rememberedCredentialsKey='workbenchRememberedCredentials';
type RememberedCredentials={username:string;password:string};
const readRememberedCredentials=():RememberedCredentials|undefined=>{try{const value=JSON.parse(localStorage.getItem(rememberedCredentialsKey)??'') as Partial<RememberedCredentials>;return value.username&&value.password?{username:value.username,password:value.password}:undefined;}catch{return undefined;}};
const saveRememberedCredentials=(values:RememberedCredentials,remember:boolean)=>{try{if(remember)localStorage.setItem(rememberedCredentialsKey,JSON.stringify(values));else localStorage.removeItem(rememberedCredentialsKey);}catch{/* Private browsing or restrictive browser settings: login still works. */}};

export function AuthGate({children}:{children:ReactNode}) {
  const [signedIn,setSignedIn]=useState(hasAccessToken());
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [rememberedCredentials]=useState(readRememberedCredentials);
  useEffect(()=>{const onExpired=()=>setSignedIn(false);window.addEventListener('workbench-auth-expired',onExpired);return()=>window.removeEventListener('workbench-auth-expired',onExpired);},[]);
  const login=async(values:{username:string;password:string;remember?:boolean})=>{const username=normalizeAccountUsername(values.username);setLoading(true);setError('');try{const result=await api<{token:string}>('/auth/login',{method:'POST',body:JSON.stringify({username,password:values.password})});saveRememberedCredentials({username,password:values.password},!!values.remember);setAccessToken(result.token);setSignedIn(true);}catch(err){const code=err instanceof Error?err.message:'';setError(code.includes('ACCOUNT_TEMPORARILY_LOCKED')?'尝试次数过多，请 15 分钟后再试':'账号或密码不正确，或账号已停用');}finally{setLoading(false);}};
  if (!signedIn) return <LoginPage loading={loading} error={error} initialValues={{...rememberedCredentials,remember:!!rememberedCredentials}} onSubmit={login}/>;
  return children;
}
