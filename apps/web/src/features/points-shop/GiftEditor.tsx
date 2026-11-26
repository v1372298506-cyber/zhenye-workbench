import {useEffect,useRef,useState} from 'react';
import {Alert,Form,Input,InputNumber,Modal} from 'antd';
import {GiftOutlined} from '@ant-design/icons';
import {api} from '../../api';
import type {PointBrand} from '../points/types';
import {GiftImage,prepareGiftImage} from './GiftImage';
import type {Gift} from './types';

export function GiftEditor({gift,brand,onClose,onSaved}:{gift?:Gift;brand:PointBrand;onClose:()=>void;onSaved:()=>void}){
 const [form]=Form.useForm(),[file,setFile]=useState<File>(),[preview,setPreview]=useState<string>();
 const [error,setError]=useState(''),[preparing,setPreparing]=useState(false),[saving,setSaving]=useState(false);
 const pending=useRef(false),fileEpoch=useRef(0);
 useEffect(()=>{if(!file){setPreview(undefined);return;}const url=URL.createObjectURL(file);setPreview(url);return()=>URL.revokeObjectURL(url);},[file]);
 const pick=async(chosen:File)=>{
  const epoch=++fileEpoch.current;setError('');setPreparing(true);setFile(undefined);
  try{const prepared=await prepareGiftImage(chosen);if(epoch===fileEpoch.current)setFile(prepared);}
  catch(e){if(epoch===fileEpoch.current)setError(e instanceof Error?e.message:'图片无法读取');}
  finally{if(epoch===fileEpoch.current)setPreparing(false);}
 };
 const save=async()=>{
  if(pending.current||preparing)return;
  pending.current=true;setError('');
  try{
   const value=await form.validateFields();
   if(!gift&&!file){setError('请先上传礼品图片');return;}
   const body=new FormData();body.set('brand',brand);body.set('name',value.name.trim());body.set('cost',String(value.cost));body.set('stock',String(value.stock));
   if(gift)body.set('version',String(gift.version));if(file)body.set('image',file);
   setSaving(true);await api(gift?`/points/shop/gifts/${encodeURIComponent(gift.id)}`:'/points/shop/gifts',{method:gift?'PATCH':'POST',body});onSaved();
  }catch(e){if(!(e as {errorFields?:unknown}).errorFields)setError(e instanceof Error?e.message:'保存失败，请重试');}
  finally{pending.current=false;setSaving(false);}
 };
 return <Modal open title={gift?'编辑礼品':'上传礼品'} okText={gift?'保存礼品':'保存并上架'} cancelText="取消" confirmLoading={saving} okButtonProps={{disabled:preparing}} cancelButtonProps={{disabled:saving}} onOk={()=>void save()} onCancel={()=>{if(!saving){fileEpoch.current++;onClose();}}}>
  {error&&<Alert type="error" showIcon message={error}/>}
  <div className="points-gift-editor"><div><label htmlFor="points-gift-file">礼品图片 · 3:4</label>
    {preview?<div className="points-gift-image"><img src={preview} alt="礼品图片预览"/></div>:gift?<GiftImage gift={gift} brand={brand} eager/>:<div className="points-gift-image"><span><GiftOutlined/></span></div>}
    <input id="points-gift-file" type="file" accept="image/jpeg,image/png,image/webp" disabled={saving} onChange={e=>{const selected=e.currentTarget.files?.[0];e.currentTarget.value='';if(selected)void pick(selected);}}/>
    <small>{preparing?'正在处理图片…':'JPG、PNG、WebP；大图自动压缩。'}</small>
   </div><Form form={form} layout="vertical" initialValues={{name:gift?.name,cost:gift?.cost,stock:gift?.stock??0}} disabled={saving}>
    <Form.Item name="name" label="礼品名称" rules={[{required:true,whitespace:true,message:'请输入礼品名称'}]}><Input maxLength={80} placeholder="例如：无线鼠标"/></Form.Item>
    <Form.Item name="cost" label="所需积分" rules={[{required:true,type:'integer',min:1,message:'请输入正整数积分'}]}><InputNumber min={1} max={1_000_000_000} precision={0} style={{width:'100%'}}/></Form.Item>
    <Form.Item name="stock" label="可兑换库存" rules={[{required:true,type:'integer',min:0,message:'请输入非负整数库存'}]}><InputNumber min={0} max={1_000_000} precision={0} style={{width:'100%'}}/></Form.Item>
   </Form></div>
 </Modal>;
}
