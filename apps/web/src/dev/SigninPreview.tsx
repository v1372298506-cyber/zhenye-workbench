import {useState} from 'react';
import {LoginPage} from '../features/auth/LoginPage';
import type {LoginValues} from '../features/auth/LoginForm';

/** Dev-only isolated UI preview: never sends or stores entered credentials. */
export function SigninPreview(){
  const state=new URLSearchParams(location.search).get('state');
  const [loading,setLoading]=useState(state==='loading');
  const [error,setError]=useState(state==='error'?'账号或密码不正确，或账号已停用':'');
  const submit=async(_values:LoginValues)=>{setLoading(true);setError('');await new Promise(resolve=>setTimeout(resolve,700));setLoading(false);setError('演示：账号或密码不正确，请检查后重试');};
  return <><div style={{position:'fixed',top:12,right:14,zIndex:10,fontSize:10,color:'#9e8b8d',pointerEvents:'none'}}>#249 本地登录页预览 · 不发送登录请求</div><LoginPage loading={loading} error={error} onSubmit={submit}/></>;
}
