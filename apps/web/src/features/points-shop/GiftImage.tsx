import {useEffect,useRef,useState} from 'react';
import {GiftOutlined} from '@ant-design/icons';
import {readAuthenticatedBlob} from '../../api';
import type {PointBrand} from '../points/types';
import type {Gift} from './types';

export function GiftImage({gift,brand,eager=false}:{gift:Gift;brand:PointBrand;eager?:boolean}){
 const root=useRef<HTMLDivElement>(null),[visible,setVisible]=useState(eager),[src,setSrc]=useState<string>(),[failed,setFailed]=useState(false);
 useEffect(()=>{
  if(visible)return;
  if(typeof IntersectionObserver==='undefined'){setVisible(true);return;}
  const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);observer.disconnect();}},{rootMargin:'160px'});
  if(root.current)observer.observe(root.current);return()=>observer.disconnect();
 },[visible]);
 useEffect(()=>{
  if(!visible)return;
  const controller=new AbortController();let url:string|undefined;setSrc(undefined);setFailed(false);
  void readAuthenticatedBlob(`/points/shop/gifts/${encodeURIComponent(gift.id)}/image?brand=${brand}`,controller.signal).then(blob=>{
   if(!controller.signal.aborted){url=URL.createObjectURL(blob);setSrc(url);}
  }).catch(()=>{if(!controller.signal.aborted)setFailed(true);});
  return()=>{controller.abort();if(url)URL.revokeObjectURL(url);};
 },[visible,brand,gift.id,gift.version]);
 return <div ref={root} className="points-gift-image">{src&&!failed?<img src={src} alt="" onError={()=>setFailed(true)}/>:<span><GiftOutlined/>{failed&&<small>图片暂不可用</small>}</span>}</div>;
}

const MAX_IMAGE=800*1024;
export async function prepareGiftImage(file:File):Promise<File>{
 if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('请选择 JPG、PNG 或 WebP 图片');
 if(!file.size||file.size>25*1024*1024)throw new Error('图片不能为空，原始大小不能超过 25 MB');
 if(file.size<=MAX_IMAGE)return file;
 const url=URL.createObjectURL(file);
 try{
  const image=await new Promise<HTMLImageElement>((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('无法打开这张图片，请换一张试试'));img.src=url;});
  const scale=Math.min(1,1200/Math.max(image.naturalWidth,image.naturalHeight));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  const context=canvas.getContext('2d');if(!context)throw new Error('浏览器无法压缩图片，请上传较小的图片');
  context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
  for(const quality of [.85,.68,.5]){
   const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
   if(blob&&blob.size<=MAX_IMAGE)return new File([blob],'gift.jpg',{type:'image/jpeg'});
  }
  throw new Error('压缩后图片仍过大，请换一张较小的图片');
 }finally{URL.revokeObjectURL(url);}
}
