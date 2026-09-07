import { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { Alert, Card, Col, DatePicker, Descriptions, InputNumber, Row, Select, Space, Spin, Statistic, Table, Tag, Typography } from 'antd';
import { api } from './api';
import './sales-forecast.css';

type ForecastParameter = {
  model: string;
  category: string;
  lag: number;
  matureCustomers: number;
  firstBuyers: number;
  firstRate: number;
  ticket: number;
  repeatGmvPerCustomer: number;
  source: string;
  confidence: '高' | '中' | '低';
};

type ForecastHistory = {
  model: string;
  category: string;
  month: string;
  customers: number;
  month0FirstBuyers: number;
};

type ForecastModel = {
  generatedAt: string;
  trainingPeriod: string;
  forecastBaseMonth: string;
  models: string[];
  categories: string[];
  parameters: ForecastParameter[];
  history: ForecastHistory[];
  validation: { yemeiChannels:number; zhimeChannels:number; dispatches:number; parentCohorts:number; firstEvents:number; repeatEvents:number };
  notes: string[];
};

type ForecastRow = ForecastParameter & {
  key: number;
  targetMonth: string;
  firstBuyerForecast: number;
  firstGmv: number;
  repeatGmv: number;
  totalGmv: number;
};

const formatter = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const money = (value:number) => `${formatter.format(value / 10000)} 万`;
const percent = (value:number) => `${(value * 100).toFixed(2)}%`;
const monthLabel = (value:string) => dayjs(`${value}-01`).format('YYYY年M月');
const lagLabel = (lag:number) => lag===0 ? '派单当月' : lag===1 ? '派单次月' : `派单后第${lag}个月`;
const addMonths = (value:string, lag:number) => dayjs(`${value}-01`).add(lag, 'month').format('YYYY-MM');
const confidenceColor = (value:string) => value==='高' ? 'green' : value==='中' ? 'gold' : 'default';

export function SalesForecastPage() {
  const [modelData, setModelData] = useState<ForecastModel>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [model, setModel] = useState('野美渠道');
  const [category, setCategory] = useState('微整注射');
  const [month, setMonth] = useState('');
  const [customers, setCustomers] = useState(80);

  useEffect(() => {
    api<ForecastModel>('/sales-forecast/model')
      .then((result) => {
        setModelData(result);
        setModel(result.models.includes('野美渠道') ? '野美渠道' : result.models[0] ?? '');
        setCategory(result.categories.includes('微整注射') ? '微整注射' : result.categories[0] ?? '');
        setMonth(result.forecastBaseMonth);
      })
      .catch(() => setError('模型数据暂时无法读取，请确认 CRM 预估模型已部署。'))
      .finally(() => setLoading(false));
  }, []);

  const rows = useMemo<ForecastRow[]>(() => {
    if (!modelData || !month) return [];
    return modelData.parameters
      .filter((item) => item.model===model && item.category===category)
      .sort((left, right) => left.lag-right.lag)
      .map((item) => {
        const firstBuyerForecast = customers * item.firstRate;
        const firstGmv = firstBuyerForecast * item.ticket;
        const repeatGmv = customers * item.repeatGmvPerCustomer;
        return { ...item, key:item.lag, targetMonth:addMonths(month,item.lag), firstBuyerForecast, firstGmv, repeatGmv, totalGmv:firstGmv+repeatGmv };
      });
  }, [modelData, model, category, month, customers]);
  const firstThree = rows.slice(0,3);
  const firstThreeGmv = firstThree.reduce((sum, item) => sum+item.totalGmv, 0);
  const firstThreeBuyers = firstThree.reduce((sum, item) => sum+item.firstBuyerForecast, 0);
  const current = rows[0];
  const history = useMemo(() => modelData?.history
    .filter((item) => item.model===model && item.category===category)
    .sort((left,right) => right.month.localeCompare(left.month)).slice(0,6) ?? [], [modelData, model, category]);

  if (loading) return <div className="page sales-forecast-loading"><Spin size="large" /><span>正在加载成交预估模型</span></div>;
  if (error || !modelData) return <div className="page"><Alert type="error" showIcon message={error || '预估模型不可用'} /></div>;

  return <div className="page sales-forecast-page">
    <section className="sales-forecast-hero">
      <div>
        <Typography.Text className="sales-forecast-eyebrow">DISPATCH-TO-DEAL FORECAST</Typography.Text>
        <Typography.Title level={2}>成交预估</Typography.Title>
        <Typography.Paragraph>输入某个项目父类的去重派单客户数，预估这批客户未来的首次成交、后续复购和项目归因 GMV。</Typography.Paragraph>
      </div>
      <div className="sales-forecast-hero-note"><span>当前模型训练期</span><b>{modelData.trainingPeriod}</b><small>数据刷新：{modelData.generatedAt}</small></div>
    </section>

    <Card className="panel sales-forecast-filter-card">
      <Row gutter={[16,16]} align="bottom">
        <Col xs={24} md={12} xl={7}><Typography.Text>渠道模型</Typography.Text><Select value={model} options={modelData.models.map((item) => ({ value:item, label:item }))} onChange={setModel} /></Col>
        <Col xs={24} md={12} xl={7}><Typography.Text>派单项目父类</Typography.Text><Select value={category} options={modelData.categories.map((item) => ({ value:item, label:item }))} onChange={setCategory} /></Col>
        <Col xs={24} md={12} xl={5}><Typography.Text>派单月份</Typography.Text><DatePicker picker="month" allowClear={false} value={month?dayjs(`${month}-01`):undefined} onChange={(value) => value&&setMonth(value.format('YYYY-MM'))} /></Col>
        <Col xs={24} md={12} xl={5}><Typography.Text>去重派单客户数</Typography.Text><InputNumber min={0} precision={0} value={customers} onChange={(value) => setCustomers(Math.max(0, Number(value ?? 0)))} /></Col>
      </Row>
      <Alert className="sales-forecast-rule" type="info" showIcon message="项目父类分别建队列：同一客户可派多个父类，跨项目 GMV 不可直接相加为品牌真实总业绩。" />
    </Card>

    <Row gutter={[16,16]} className="sales-forecast-kpis">
      <Col xs={24} md={12} xl={8}><Card className="sales-forecast-primary-stat"><Statistic title="前 3 个月预计总 GMV" value={firstThreeGmv / 10000} precision={2} suffix="万" /><Typography.Text>{customers} 个去重派单客户 · {category}</Typography.Text></Card></Col>
      <Col xs={24} md={12} xl={5}><Card><Statistic title="前 3 个月预计首次成交客户" value={firstThreeBuyers} precision={1} suffix="人" /><Typography.Text type="secondary">按分月首次成交率计算</Typography.Text></Card></Col>
      <Col xs={24} md={12} xl={5}><Card><Statistic title="派单当月预计 GMV" value={(current?.totalGmv ?? 0) / 10000} precision={2} suffix="万" /><Typography.Text type="secondary">首次与复购分开估算</Typography.Text></Card></Col>
      <Col xs={24} md={12} xl={6}><Card><Statistic title="派单当月首次成交率" value={(current?.firstRate ?? 0) * 100} precision={2} suffix="%" /><Typography.Text type="secondary">成熟样本 {current?.matureCustomers.toLocaleString() ?? 0} 个客户</Typography.Text></Card></Col>
    </Row>

    <Row gutter={[16,16]}>
      <Col xs={24} xl={16}><Card className="panel sales-forecast-table-card" title="未来 6 个月成交推演" extra={<Tag color="blue">{model} · {category}</Tag>}>
        <Table<ForecastRow> rowKey="key" pagination={false} dataSource={rows} scroll={{x:900}} columns={[
          { title:'预计成交时间', width:145, render:(_,row) => <Space direction="vertical" size={0}><b>{lagLabel(row.lag)}</b><Typography.Text type="secondary">{monthLabel(row.targetMonth)}</Typography.Text></Space> },
          { title:'首次成交率', width:125, align:'right', render:(_,row) => <b>{percent(row.firstRate)}</b> },
          { title:'预计首次成交客户', width:145, align:'right', render:(_,row) => `${formatter.format(row.firstBuyerForecast)} 人` },
          { title:'预计首次 GMV', width:130, align:'right', render:(_,row) => money(row.firstGmv) },
          { title:'预计后续复购 GMV', width:150, align:'right', render:(_,row) => money(row.repeatGmv) },
          { title:'预计总 GMV', width:130, align:'right', render:(_,row) => <b className="sales-forecast-gmv">{money(row.totalGmv)}</b> },
        ]} />
      </Card></Col>
      <Col xs={24} xl={8}><Card className="panel sales-forecast-parameter-card" title="当前参数依据">
        {rows.slice(0,3).map((row) => <div className="sales-forecast-parameter" key={row.lag}><div><Typography.Text>{lagLabel(row.lag)} · 成熟样本 {row.matureCustomers.toLocaleString()} 人</Typography.Text><b>成交率 {percent(row.firstRate)}　客单价 {money(row.ticket)}</b><small>每派单客户复购 GMV {formatter.format(row.repeatGmvPerCustomer)} 元</small><small>{row.source}</small></div><Tag color={confidenceColor(row.confidence)}>{row.confidence}稳定性</Tag></div>)}
      </Card></Col>
    </Row>

    <Row gutter={[16,16]} className="sales-forecast-bottom">
      <Col xs={24} xl={15}><Card className="panel" title="最近历史派单队列"><div className="sales-forecast-history">{history.map((item) => <div key={item.month}><Typography.Text>{monthLabel(item.month)}</Typography.Text><b>{item.customers.toLocaleString()} 人</b><small>当月首次成交 {item.month0FirstBuyers.toLocaleString()} 人</small></div>)}</div></Card></Col>
      <Col xs={24} xl={9}><Card className="panel" title="模型覆盖与边界"><Descriptions size="small" column={1} items={[
        {key:'channels',label:'渠道覆盖',children:`野美 ${modelData.validation.yemeiChannels} 个；智美星翰 ${modelData.validation.zhimeChannels} 个`},
        {key:'cohort',label:'项目父类队列',children:`${modelData.validation.parentCohorts.toLocaleString()} 个`},
        {key:'formula',label:'GMV 公式',children:'派单客户 × 首次成交率 × 客单价 + 派单客户 × 平均复购 GMV'},
      ]} /><ul className="sales-forecast-notes">{modelData.notes.map((item) => <li key={item}>{item}</li>)}</ul></Card></Col>
    </Row>
  </div>;
}
