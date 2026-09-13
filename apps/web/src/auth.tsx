import { useEffect,useState, type ReactNode } from 'react';
import { Alert, Button, Checkbox, Form, Input, Typography } from 'antd';
import { AppstoreOutlined, LoginOutlined } from '@ant-design/icons';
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
  if (!signedIn) return <main className="login-page"><section className="login-card"><div className="brand-mark login-mark" aria-label="全站运营工作台"><AppstoreOutlined /></div><Typography.Title level={1}>全站运营工作台</Typography.Title><Typography.Paragraph>由管理员开通账号后登录。</Typography.Paragraph>{error&&<Alert type="error" showIcon message={error} style={{marginBottom:16}}/>}<Form layout="vertical" onFinish={login} initialValues={{username:rememberedCredentials?.username,password:rememberedCredentials?.password,remember:!!rememberedCredentials}} requiredMark={false}><Form.Item label="登录账号" name="username" extra="空格、换行会自动忽略" rules={[{required:true,message:'请输入登录账号'}]}><Input autoComplete="username" size="large" onChange={event=>{const normalized=normalizeAccountUsername(event.target.value);if(normalized!==event.target.value)event.currentTarget.value=normalized;}}/></Form.Item><Form.Item label="密码" name="password" rules={[{required:true,message:'请输入密码'}]}><Input.Password autoComplete="current-password" size="large"/></Form.Item><Form.Item name="remember" valuePropName="checked" style={{marginBottom:18}}><Checkbox>记住账号和密码（仅限本人设备）</Checkbox></Form.Item><Button block type="primary" htmlType="submit" size="large" icon={<LoginOutlined/>} loading={loading}>登录工作台</Button></Form></section></main>;
  return children;
}
