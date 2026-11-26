// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {AuthGate} from './auth';
import {api,hasAccessToken,setAccessToken} from './api';
import type {LoginFormProps} from './features/auth/LoginForm';
let shown:LoginFormProps;
vi.mock('./features/auth/LoginPage',()=>({LoginPage:(props:LoginFormProps)=>{shown=props;return <div>sign-in-view</div>;}}));
vi.mock('./api',()=>({api:vi.fn(),hasAccessToken:vi.fn(()=>false),setAccessToken:vi.fn()}));
let host:HTMLDivElement,root:ReturnType<typeof createRoot>;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;localStorage.clear();vi.clearAllMocks();vi.mocked(hasAccessToken).mockReturnValue(false);host=document.createElement('div');root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());localStorage.clear();});
it('forwards normalized account credentials to the unchanged login API and opens the workspace',async()=>{
  vi.mocked(api).mockResolvedValue({token:'test-only-token'});
  await act(async()=>root.render(<AuthGate><p>workspace-view</p></AuthGate>));
  await act(async()=>{await shown.onSubmit({username:' example user ',password:'test-only-password',remember:true});});
  expect(api).toHaveBeenCalledWith('/auth/login',{method:'POST',body:JSON.stringify({username:'exampleuser',password:'test-only-password'})});
  expect(setAccessToken).toHaveBeenCalledWith('test-only-token');expect(host.textContent).toBe('workspace-view');
  expect(JSON.parse(localStorage.getItem('workbenchRememberedCredentials')!).username).toBe('exampleuser');
  await act(async()=>window.dispatchEvent(new Event('workbench-auth-expired')));expect(host.textContent).toBe('sign-in-view');
});
it('keeps lockout errors and failed authentication visible without storing submitted credentials',async()=>{
  vi.mocked(api).mockRejectedValue(Error('ACCOUNT_TEMPORARILY_LOCKED'));
  await act(async()=>root.render(<AuthGate><p>workspace-view</p></AuthGate>));
  await act(async()=>{await shown.onSubmit({username:'example',password:'test-only-password',remember:true});});
  expect(shown.error).toContain('15 分钟');expect(shown.loading).toBe(false);expect(setAccessToken).not.toHaveBeenCalled();expect(localStorage.getItem('workbenchRememberedCredentials')).toBeNull();
});
it('preserves remembered initial values and clears them when remember is unchecked',async()=>{
  localStorage.setItem('workbenchRememberedCredentials',JSON.stringify({username:'example',password:'test-only-password'}));vi.mocked(api).mockResolvedValue({token:'test-only-token'});
  await act(async()=>root.render(<AuthGate><p>workspace-view</p></AuthGate>));
  expect(shown.initialValues).toEqual({username:'example',password:'test-only-password',remember:true});
  await act(async()=>{await shown.onSubmit({username:'example',password:'test-only-password',remember:false});});expect(localStorage.getItem('workbenchRememberedCredentials')).toBeNull();
});
