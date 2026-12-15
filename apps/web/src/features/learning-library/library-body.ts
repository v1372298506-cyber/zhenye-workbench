export type BodyBlock = { type: 'text'; text: string } | { type: 'image'; mediaIndex: number; caption: string } | { type: 'update'; date: string; text: string };
export type LibraryBody = { blocks: BodyBlock[] };
const FORMAT = 'workbench-learning-library-body';
export const emptyBody = (): LibraryBody => ({ blocks: [{ type: 'text', text: '' }] });
export const bodyTextOf = (body: LibraryBody) => body.blocks.map(b => b.type === 'image' ? b.caption : b.type === 'update' ? b.date + '\n' + b.text : b.text).join('\n\n');
export const validUpdateDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
export const beijingDate = () => {
  const parts = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  return ['year', 'month', 'day'].map(type => parts.find(p => p.type === type)!.value).join('-');
};
export function parseLibraryBody(raw: string): LibraryBody {
  let value: any;
  try { value = JSON.parse(raw); } catch { return { blocks: [{ type: 'text', text: raw }] }; }
  if (value?.format === FORMAT && value.version === 2) {
    if (!Array.isArray(value.blocks) || value.blocks.length > 2000 || !value.blocks.every((b: any) =>
      b?.type === 'text' ? typeof b.text === 'string' :
      b?.type === 'image' ? Number.isSafeInteger(b.mediaIndex) && b.mediaIndex >= 0 && typeof b.caption === 'string' :
      b?.type === 'update' ? typeof b.date === 'string' && validUpdateDate(b.date) && typeof b.text === 'string' : false)) throw new Error('BODY_INVALID');
    return { blocks: value.blocks.map((b: BodyBlock) => b.type === 'image' ? { type: b.type, mediaIndex: b.mediaIndex, caption: b.caption } : b.type === 'update' ? { type: b.type, date: b.date, text: b.text } : { type: b.type, text: b.text }) };
  }
  if (value?.format === FORMAT && value.version !== 1) throw new Error('BODY_INVALID');
  return { blocks: [{ type: 'text', text: typeof value?.text === 'string' ? value.text : raw }] };
}
export const serializeLibraryBody = (body: LibraryBody) => JSON.stringify({ format: FORMAT, version: 2, blocks: body.blocks });
