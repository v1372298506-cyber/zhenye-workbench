import { useEffect, useRef, useState } from 'react';
import { LoginBrandPanel } from './LoginBrandPanel';
import { LoginForm, type LoginFormProps } from './LoginForm';
import { loginContent } from './login-content';
import './signin.css';

export function LoginPage(props: LoginFormProps) {
  const [info, setInfo] = useState<'password'|'access'>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(info)dialog.current?.showModal();else dialog.current?.close();},[info]);
  return <main id="signin-screen" className="signin-screen">
    <LoginBrandPanel/>
    <section className="signin-form-panel si-relative si-flex si-items-center si-justify-center si-bg-auth-paper" aria-labelledby="signin-title">
      <div className="signin-auth si-w-full si-max-w-[420px]">
        <h1 id="signin-title" className="si-m-0 si-mb-6 si-text-center si-text-[23px] si-font-bold si-leading-[28px] si-tracking-[-.018em]">{loginContent.heading}</h1>
        <LoginForm {...props}/>
        <div className="signin-links si-mt-12 si-flex si-flex-wrap si-items-center si-justify-center si-gap-x-6 si-gap-y-3 si-text-[14px] si-text-auth-muted">
          <button className="signin-text-link" type="button" onClick={()=>setInfo('password')}>{loginContent.help}</button>
          <span className="si-whitespace-nowrap">{loginContent.newUser} <button className="signin-text-link" type="button" onClick={()=>setInfo('access')}>{loginContent.access}</button></span>
        </div>
      </div>
      <footer className="signin-assurance si-absolute si-flex si-items-center si-gap-2 si-text-[11px] si-tracking-[.02em]">
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><rect x="3.2" y="6.4" width="9.6" height="7.5" rx="2"/><path d="M5 6.4V4a3 3 0 0 1 6 0v2.4"/></svg><span>{loginContent.footer}</span>
      </footer>
    </section>
    <dialog ref={dialog} className="signin-info-dialog si-rounded-[16px] si-border-0 si-bg-auth-paper si-p-6 si-text-auth-text" aria-labelledby="signin-info-title" onCancel={()=>setInfo(undefined)} onClick={event=>{if(event.target===dialog.current)setInfo(undefined);}}>
      {info&&<><h2 id="signin-info-title" className="si-m-0 si-text-[20px] si-font-bold">{loginContent.info[info].title}</h2><p className="si-mt-3 si-mb-6 si-text-[14px] si-leading-6 si-text-auth-muted">{loginContent.info[info].body}</p><button className="signin-submit si-w-full si-rounded-[999px] si-border-0 si-px-5 si-py-3 si-text-[14px] si-font-semibold" type="button" onClick={()=>setInfo(undefined)}>知道了</button></>}
    </dialog>
  </main>;
}
