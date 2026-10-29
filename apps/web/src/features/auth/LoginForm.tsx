import { useRef, useState } from 'react';
import { normalizeAccountUsername } from '../../account-username';
import { loginContent } from './login-content';

export type LoginValues = { username: string; password: string; remember?: boolean };
export type LoginFormProps = {
  initialValues?: Partial<LoginValues>;
  loading: boolean;
  error?: string;
  onSubmit: (values: LoginValues) => Promise<unknown>;
};

function VisibilityIcon({ visible }: { visible: boolean }) {
  return <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>{!visible&&<path d="m4 4 16 16"/>}
  </svg>;
}

export function LoginForm({ initialValues, loading, error, onSubmit }: LoginFormProps) {
  const [username, setUsername] = useState(initialValues?.username ?? '');
  const [password, setPassword] = useState(initialValues?.password ?? '');
  const [remember, setRemember] = useState(initialValues?.remember ?? false);
  const [visible, setVisible] = useState(false);
  const [invalid, setInvalid] = useState<'username' | 'password'>();
  const usernameRef = useRef<HTMLInputElement>(null), passwordRef = useRef<HTMLInputElement>(null);
  const validationMessage = invalid === 'username' ? loginContent.requiredUsername : invalid === 'password' ? loginContent.requiredPassword : '';
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (loading) return;
    const account = normalizeAccountUsername(username);
    if (!account) { setInvalid('username'); usernameRef.current?.focus(); return; }
    if (!password) { setInvalid('password'); passwordRef.current?.focus(); return; }
    setInvalid(undefined);
    await onSubmit({ username: account, password, remember });
  };
  const inputClass = 'signin-input si-w-full si-rounded-[8px] si-border si-border-solid si-bg-auth-paper si-px-[14px] si-py-[13px] si-text-[14.5px] si-leading-[normal] si-text-auth-text si-outline-none';
  return <form onSubmit={event => void submit(event)} noValidate aria-busy={loading}>
    <div className="si-mb-[18px]">
      <label className="signin-field-label si-mb-2 si-block si-text-[13.5px] si-font-medium" htmlFor="signin-username">{loginContent.usernameLabel}</label>
      <input ref={usernameRef} id="signin-username" name="username" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} required placeholder={loginContent.usernamePlaceholder} value={username} className={`${inputClass} si-pr-[42px]`} aria-invalid={invalid==='username'} aria-describedby={invalid==='username'?'signin-validation':undefined} onChange={event=>{setUsername(normalizeAccountUsername(event.target.value));if(invalid==='username')setInvalid(undefined);}}/>
    </div>
    <div className="si-relative si-mb-[18px]">
      <label className="signin-field-label si-mb-2 si-block si-text-[13.5px] si-font-medium" htmlFor="signin-password">{loginContent.passwordLabel}</label>
      <input ref={passwordRef} id="signin-password" name="password" type={visible?'text':'password'} autoComplete="current-password" required placeholder={loginContent.passwordPlaceholder} value={password} className={`${inputClass} si-pr-12`} aria-invalid={invalid==='password'} aria-describedby={invalid==='password'?'signin-validation':undefined} onChange={event=>{setPassword(event.target.value);if(invalid==='password')setInvalid(undefined);}}/>
      <button type="button" className="signin-password-toggle si-absolute si-right-0 si-bottom-0 si-h-[46px] si-flex si-w-12 si-items-center si-justify-center si-rounded-r-[8px] si-border-0 si-bg-transparent si-text-auth-muted" aria-label={visible?'隐藏密码':'显示密码'} aria-pressed={visible} onClick={()=>setVisible(value=>!value)}><VisibilityIcon visible={visible}/></button>
    </div>
    <div className="signin-remember si-flex si-flex-wrap si-items-center si-justify-between si-gap-2">
      <label className="si-inline-flex si-cursor-pointer si-items-center si-gap-2 si-text-[12px] si-text-auth-muted"><input type="checkbox" name="remember" checked={remember} onChange={event=>setRemember(event.target.checked)} className="signin-checkbox"/>{loginContent.remember}</label>
      <span className="si-text-[11px] si-text-auth-muted">{loginContent.rememberHint}</span>
    </div>
    {(validationMessage||error)&&<div id="signin-validation" className="signin-error si-mt-3 si-flex si-items-start si-gap-2 si-text-[12px] si-leading-5" role="alert"><span aria-hidden="true">!</span><p>{validationMessage||error}</p></div>}
    <button className="signin-submit si-mt-4 si-flex si-w-full si-cursor-pointer si-items-center si-justify-center si-gap-2 si-rounded-[8px] si-border-0 si-px-4 si-py-[14px] si-text-[15px] si-font-bold si-leading-[18px]" type="submit" disabled={loading}>{loading&&<span className="signin-spinner" aria-hidden="true"/>}{loading?loginContent.submitting:loginContent.submit}</button>
  </form>;
}
