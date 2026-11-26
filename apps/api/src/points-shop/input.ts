import {BadRequestException} from '@nestjs/common';
export const MAX_GIFT_IMAGE=800*1024;
export type GiftImage={bytes:Buffer;mime:string};
export function giftImage(file?:{buffer:Buffer;mimetype:string}):GiftImage|undefined{
 if(!file)return undefined;
 const bytes=file.buffer;
 if(!Buffer.isBuffer(bytes)||bytes.length<12||bytes.length>MAX_GIFT_IMAGE)throw new BadRequestException('请上传有效的 JPG、PNG 或 WebP 图片（不超过 800 KB）');
 const mime=bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff]))?'image/jpeg':bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'?'image/webp':null;
 if(!mime||mime!==file.mimetype)throw new BadRequestException('图片格式不正确，请选择 JPG、PNG 或 WebP');
 return {bytes,mime};
}
function integer(value:unknown,max:number,min:number,message:string){
 const parsed=typeof value==='string'&&/^\d+$/.test(value)?Number(value):value;
 if(typeof parsed!=='number'||!Number.isSafeInteger(parsed)||parsed<min||parsed>max)throw new BadRequestException(message);
 return parsed;
}
export function giftDetails(body:Record<string,unknown>){
 const name=typeof body.name==='string'?body.name.trim():'';
 if(!name||name.length>80)throw new BadRequestException('请填写 80 字以内的礼品名称');
 const cost=integer(body.cost,1_000_000_000,1,'兑换积分必须为正整数');
 const stock=integer(body.stock,1_000_000,0,'库存必须为非负整数，最多 100 万件');
 return {name,cost,stock};
}
export function redemptionInput(body:Record<string,unknown>){
 if(typeof body.giftId!=='string'||!body.giftId||typeof body.requestKey!=='string'||!/^[a-f0-9-]{36}$/i.test(body.requestKey))throw new BadRequestException('兑换申请无效，请重新选择礼品');
 const expectedCost=integer(body.expectedCost,1_000_000_000,1,'礼品价格无效，请刷新后重新申请');
 return {giftId:body.giftId,requestKey:body.requestKey,expectedCost};
}
export function decisionInput(body:Record<string,unknown>):{decision:'APPROVE'|'REJECT';note:string}{
 const decision=body.decision,note=typeof body.note==='string'?body.note.trim():'';
 if(decision!=='APPROVE'&&decision!=='REJECT')throw new BadRequestException('请选择通过或驳回');
 if(note.length>200||decision==='REJECT'&&!note)throw new BadRequestException('驳回时请填写 200 字以内的原因');
 return {decision,note};
}

export const giftVersion=(value:unknown)=>integer(value,2_000_000_000,1,'礼品版本无效，请刷新后重试');
