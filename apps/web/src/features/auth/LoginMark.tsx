/** Neutral placeholder mark; replace independently of the form. */
export function LoginMark(){
  return <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true"><rect width="26" height="26" rx="6.5" fill="var(--auth-accent)"/><rect x="7" y="7" width="5" height="12" rx="1.5" fill="white"/><rect x="14" y="7" width="5" height="5" rx="1.5" fill="white"/><rect x="14" y="14" width="5" height="5" rx="1.5" fill="white" opacity=".6"/></svg>;
}

export function PlaceholderEntryIcon({kind}:{kind:'square'|'circle'|'diamond'}){
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">{kind==='square'?<><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8 12h8m-4-4v8"/></>:kind==='circle'?<><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/></>:<><path d="m12 3 9 9-9 9-9-9Z"/><path d="m9 12 2 2 4-4"/></>}</svg>;
}
