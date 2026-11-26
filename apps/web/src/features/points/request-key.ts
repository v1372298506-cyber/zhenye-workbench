/** The production site may use HTTP; randomUUID is not available there. */
export const pointRequestKey=()=>globalThis.crypto?.randomUUID?.()??'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const value=Math.floor(Math.random()*16);return (c==='x'?value:(value&3)|8).toString(16);});
