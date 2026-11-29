import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import App from './App';
import { AuthGate } from './auth';
import { DataLoadNotifications } from './shared/components/DataLoadNotifications';
import './styles.css';
import './mobile.css';
import './visual-foundation.css';

dayjs.locale('zh-cn');

async function start(){
  // This entry is eliminated from production builds and is restricted to loopback.
  const preview=import.meta.env.DEV&&['127.0.0.1','localhost','[::1]'].includes(location.hostname)&&new URLSearchParams(location.search).get('preview')==='desktop';
  const signinPreview=import.meta.env.DEV&&['127.0.0.1','localhost','[::1]'].includes(location.hostname)&&new URLSearchParams(location.search).get('preview')==='signin';
  const SigninPreview=signinPreview?(await import('./dev/SigninPreview')).SigninPreview:null;
  const PreviewBanner=preview?(await import('./dev/desktop-preview')).installDesktopPreview():null;
  const palette:Record<string,string>={purple:'#6d5dfc',navy:'#28578a',green:'#327565',graphite:'#4d5667'};
  const primary=preview ? palette[document.documentElement.dataset.previewSkin??'purple']??palette.purple : palette.purple;
  const app=<BrowserRouter><DataLoadNotifications/><App/></BrowserRouter>;
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode><ConfigProvider locale={zhCN} theme={{ token:{ colorPrimary:primary, borderRadius:14, fontFamily:'Inter, "PingFang SC", sans-serif' } }}>{SigninPreview?<SigninPreview/>:PreviewBanner?<><PreviewBanner/>{app}</>:<AuthGate>{app}</AuthGate>}</ConfigProvider></React.StrictMode>
  );
}
void start();
