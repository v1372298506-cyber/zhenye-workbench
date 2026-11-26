/** Shared workbench mark, also used by the browser and installed app. */
export function LoginMark(){
  return <img src="/pwa-icon.svg" width="26" height="26" alt="" aria-hidden="true"/>;
}

export function PlaceholderEntryIcon({kind}:{kind:'square'|'circle'|'diamond'}){
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">{kind==='square'?<><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8 12h8m-4-4v8"/></>:kind==='circle'?<><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/></>:<><path d="m12 3 9 9-9 9-9-9Z"/><path d="m9 12 2 2 4-4"/></>}</svg>;
}
