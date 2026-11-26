// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {LoginForm} from './LoginForm';
let host:HTMLDivElement,root:ReturnType<typeof createRoot>;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});
const submit=()=>host.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
it('empty submission focuses the missing account and never invokes authentication',async()=>{
  const onSubmit=vi.fn();await act(async()=>root.render(<LoginForm loading={false} onSubmit={onSubmit}/>));await act(async()=>{submit();});
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('请先填写登录账号');expect(document.activeElement?.id).toBe('signin-username');expect(onSubmit).not.toHaveBeenCalled();
});
it('preserves account normalization, remember state, and password visibility',async()=>{
  const onSubmit=vi.fn().mockResolvedValue(undefined);await act(async()=>root.render(<LoginForm loading={false} initialValues={{username:'example user',password:'test-only-password',remember:true}} onSubmit={onSubmit}/>));
  await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="显示密码"]')!.click());expect(host.querySelector('input[name="password"]')?.getAttribute('type')).toBe('text');
  await act(async()=>{submit();});expect(onSubmit).toHaveBeenCalledWith({username:'exampleuser',password:'test-only-password',remember:true});
});
it('loading disables submission including the Enter/submit path',async()=>{
  const onSubmit=vi.fn();await act(async()=>root.render(<LoginForm loading initialValues={{username:'example',password:'test-only-password'}} onSubmit={onSubmit}/>));await act(async()=>{submit();});
  expect(host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);expect(onSubmit).not.toHaveBeenCalled();expect(host.querySelector('form')!.getAttribute('aria-busy')).toBe('true');
});
