import { Tag } from 'antd';
import type { NewcomerInfo } from '../../newcomer';

/** Small, literal identity marker used next to a member name in data views. */
export function NewcomerTag({value}:{value?:NewcomerInfo|null}){
  return value?.isNewcomer?<Tag color="cyan" title={`入职第 ${value.dayNumber} 天，处于新人期`}>{value.label} · 第{value.dayNumber}天</Tag>:null;
}
