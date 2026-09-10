import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import App from './App';
import { AuthGate } from './auth';
import './styles.css';
import './mobile.css';

dayjs.locale('zh-cn');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><ConfigProvider locale={zhCN} theme={{ token:{ colorPrimary:'#6d5dfc', borderRadius:14, fontFamily:'Inter, "PingFang SC", sans-serif' } }}><AuthGate><BrowserRouter><App/></BrowserRouter></AuthGate></ConfigProvider></React.StrictMode>
);
