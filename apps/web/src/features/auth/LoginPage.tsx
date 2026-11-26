import {useEffect,useRef,useState} from 'react';
import {LoginForm,type LoginFormProps} from './LoginForm';
import {LoginMark,PlaceholderEntryIcon} from './LoginMark';
import {loginContent,placeholderEntries,type LoginInfoKey} from './login-content';
import './signin.css';

export function LoginPage(props:LoginFormProps){
  const [info,setInfo]=useState<LoginInfoKey>();
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(info)dialog.current?.showModal();else dialog.current?.close();},[info]);
  return <main id="signin-screen" className="signin-screen">
    <section className="signin-card si-w-full si-max-w-[460px] si-bg-white" aria-labelledby="signin-title">
      <div className="signin-wordmark si-mb-[34px] si-flex si-items-center si-gap-[9px]" aria-label={loginContent.brandLabel}><LoginMark/><span>{loginContent.brand}</span></div>
      <h1 id="signin-title" className="si-m-0 si-mb-[6px] si-text-[26px] si-font-extrabold si-leading-[30px] si-tracking-[-.01em]">{loginContent.heading}</h1>
      <p className="signin-subtitle si-mb-[26px] si-text-[14.5px] si-leading-[normal] si-text-auth-muted">{loginContent.subtitle}</p>
      <LoginForm {...props}/>
      <div className="signin-divider si-my-[26px] si-flex si-items-center si-gap-[14px] si-text-[13.5px]" aria-hidden="true">{loginContent.divider}</div>
      <div className="signin-entry-row si-mb-7 si-grid si-grid-cols-3 si-gap-3" aria-label="占位登录入口">{placeholderEntries.map(entry=><button className="signin-entry-button si-flex si-cursor-pointer si-items-center si-justify-center si-rounded-[8px] si-border si-border-solid si-px-[10px] si-py-[13px]" type="button" key={entry.id} aria-label={entry.label} title={entry.label} onClick={()=>setInfo('placeholder')}><PlaceholderEntryIcon kind={entry.icon}/></button>)}</div>
      <div className="signin-signup si-mb-[30px] si-text-[14.5px]">{loginContent.newUser} <button className="signin-text-link" type="button" onClick={()=>setInfo('access')}>{loginContent.access}<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M5 12h14m-7-7 7 7-7 7"/></svg></button></div>
      <footer className="signin-footer si-flex si-flex-wrap si-gap-[18px] si-text-[13px]">{loginContent.footerLinks.map(link=><button type="button" key={link.key} onClick={()=>setInfo(link.key)}>{link.label}</button>)}</footer>
    </section>
    <dialog ref={dialog} className="signin-info-dialog si-rounded-[16px] si-border-0 si-bg-white si-p-6 si-text-auth-text" aria-labelledby="signin-info-title" onCancel={()=>setInfo(undefined)} onClick={event=>{if(event.target===dialog.current)setInfo(undefined);}}>{info&&<><h2 id="signin-info-title" className="si-m-0 si-text-[20px] si-font-bold">{loginContent.info[info].title}</h2><p className="si-mt-3 si-mb-6 si-text-[14px] si-leading-6 si-text-auth-muted">{loginContent.info[info].body}</p><button className="signin-submit si-w-full si-rounded-[8px] si-border-0 si-px-4 si-py-[14px] si-text-[15px] si-font-bold" type="button" onClick={()=>setInfo(undefined)}>知道了</button></>}</dialog>
  </main>;
}
