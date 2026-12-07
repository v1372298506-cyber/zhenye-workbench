import {ReloadOutlined} from '@ant-design/icons';
import {Button,type ButtonProps} from 'antd';

export function RefreshDataButton({loading,icon=<ReloadOutlined/>,className,children,...props}:ButtonProps){
  return <Button {...props} loading={loading} icon={icon} aria-busy={Boolean(loading)}
    className={['data-refresh-button',className].filter(Boolean).join(' ')}>
    {loading?'刷新中…':children??'刷新数据'}
  </Button>;
}
