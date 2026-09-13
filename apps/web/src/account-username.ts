/** Login accounts never need whitespace. Keep symbols intact, but remove
 * spaces, tabs and line breaks before the value reaches the API. */
export const normalizeAccountUsername=(value:string)=>value.replace(/\s+/gu,'');
