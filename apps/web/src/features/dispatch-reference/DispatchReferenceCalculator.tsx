import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Collapse, Descriptions, InputNumber, Select, Space, Spin, Statistic, Table, Tag, Typography } from 'antd';
import { api } from '../../api';
import { calculateReference, reliability, type ReferenceResponse } from './reference-model';
import './dispatch-reference.css';

const money = (n: number | null | undefined) => n == null ? '暂无' : `${n.toLocaleString('zh-CN', { maximumFractionDigits: 0 })} 元`;
const rate = (n: number | null | undefined) => n == null ? '暂无' : `${(n * 100).toFixed(1)}%`;
const days = (n: number | null | undefined) => n == null ? '无成交周期样本' : `${n.toFixed(1)} 天`;

export default function DispatchReferenceCalculator() {
  const [response, setResponse] = useState<ReferenceResponse>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [parent, setParent] = useState('微整注射');
  const [child, setChild] = useState<string>();
  const [customers, setCustomers] = useState<number | null>(80);
  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(''); setResponse(undefined);
    api<ReferenceResponse>('/dispatch-reference/model').then(result => {
      if (!cancelled) setResponse(result);
    }).catch((reason: unknown) => {
      if (cancelled) return;
      const code = reason instanceof Error ? reason.message : '';
      setError(code.includes('NOT_FOUND') || code.includes('OUTSIDE_SCOPE')
        ? '本计算器目前仅提供帧颜参数，请使用帧颜所属账号或总管理员账号。'
        : code.includes('FORBIDDEN') ? '当前账号尚未开通派单成交参考权限。' : '固定模型读取失败，请重试。');
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [reload]);

  const model = response?.model;
  const parents = useMemo(() => model?.projects.filter(p => p.level === 'PARENT') ?? [], [model]);
  const selectedParent = parents.find(p => p.name === parent) ?? parents[0];
  const children = model?.projects.filter(p => p.level === 'CHILD' && p.parent === selectedParent?.name) ?? [];
  const selected = children.find(p => p.id === child) ?? selectedParent;
  const estimate = calculateReference(selected, customers);
  const metrics = selected?.parameters;
  const expired = model && Date.now() - Date.parse(model.cutoffExclusive) > 90 * 86400000;

  return <div className="dispatch-reference">
    <Card className="panel" title="帧颜 · 派单成交参考">
      <Typography.Paragraph type="secondary">选择项目、填写去重派单人数，查看派单后前30天和第31—60天的参考成交金额。</Typography.Paragraph>
      {loading ? <Spin tip="正在读取固定模型"><div style={{ height: 90 }} /></Spin> : error || !response?.available || !model
        ? <Alert type="warning" showIcon message={error || response?.reason || '尚无可用模型'}
          action={<Button onClick={() => setReload(n => n + 1)}>重新读取</Button>} />
        : <>
          <div className="dispatch-reference-inputs">
            <label>项目父类<Select aria-label="项目父类" value={selectedParent?.name}
              options={parents.map(p => ({ value: p.name, label: p.name }))}
              onChange={value => { setParent(value); setChild(undefined); }} /></label>
            <label>具体子项目<Select aria-label="具体子项目" value={child ?? ''}
              options={[{ value: '', label: '全部子项目（按父类估算）' }, ...children.map(p => ({ value: p.id, label: p.name }))]}
              onChange={value => setChild(value || undefined)} /></label>
            <label>首次派到该项目的去重人数<InputNumber aria-label="去重派单人数" min={0} max={1000000} precision={0}
              value={customers} onChange={setCustomers} addonAfter="人" /></label>
          </div>
          <Typography.Text type="secondary">同项目重复派单只计1人。选择父类时，旗下多个子项目按客户合并去重；各项目预估不可直接相加。</Typography.Text>
          <div className="dispatch-reference-meta">
            <Tag>固定一年参数</Tag><Tag>{selected?.source === 'PARENT' ? `参考父类：${selected.sourceName}` : '本项目历史参数'}</Tag>
            {selected && <Tag color="orange">{reliability(selected)}</Tag>}
          </div>
          {selected?.source === 'PARENT' && <Alert type="info" showIcon
            message={`${selected.name}历史样本为${selected.observed.samples}名派单客户、${selected.observed.buyers60}名60天成交客户，暂采用${selected.sourceName}的整套参数。`} />}
          {expired && <Alert type="warning" showIcon message="模型数据截止已超过90天，建议复核并更新参数后再用于计划。" />}
          {!metrics ? <Alert type="warning" message="该项目及所属父类样本不足，暂不展示金额。" />
            : !estimate ? <Alert type="info" message="请输入0到1000000之间的整数人数。" />
            : <>
              <div className="dispatch-reference-results">
                {estimate.windows.map(w => <Card key={w.month}>
                  <Statistic title={w.month === 1 ? '第1个月参考金额（前30天）' : '第2个月参考金额（第31—60天）'} value={w.amount} precision={0} suffix="元" />
                  <div>其中CRM复购贡献 {money(w.repeatAmount)}</div>
                  <Typography.Text type="secondary">预计该时段成交 {w.customers.toFixed(1)} 人</Typography.Text>
                </Card>)}
                <Card className="dispatch-reference-total"><Statistic title="两个月累计参考金额" value={estimate.total} precision={0} suffix="元" />
                  <div>已包含复购贡献 {money(estimate.repeatTotal)}</div>
                  <Typography.Text type="secondary">历史平均参考，不是保证业绩</Typography.Text>
                </Card>
              </div>
              <Table size="small" rowKey="month" pagination={false} dataSource={metrics.windows}
                columns={[
                  { title: '计算依据', render: (_,w) => w.month === 1 ? '前30天' : '第31—60天' },
                  { title: '成交客户率', render: (_,w) => rate(w.rate) },
                  { title: '成交客户平均贡献金额（含复购）', render: (_,w) => money(w.ticket) },
                  { title: '该时段历史成交客户', dataIndex: 'buyers' },
                  { title: '计算公式', render: (_,w) => `${customers}人 × ${rate(w.rate)} × ${money(w.ticket)}` },
                ]} scroll={{ x: 850 }} />
              <Typography.Paragraph type="secondary">展示参数经过四舍五入，结果使用未舍入参数计算。第2个月包含新成交及再次成交；两个月成交人数不可直接相加。复购已含在金额中。</Typography.Paragraph>
              <Descriptions size="small" column={3} items={[
                { key: 'samples', label: '参数派单样本', children: `${metrics.samples.toLocaleString()} 人` },
                { key: 'buyers', label: '60天成交客户', children: `${metrics.buyers60.toLocaleString()} 人` },
                { key: 'repeat', label: '派单后再次购买率', children: rate(metrics.repeatRate60) },
                { key: 'mean', label: '平均首次成交周期', children: days(metrics.meanCycleDays) },
                { key: 'median', label: '中位首次成交周期', children: days(metrics.medianCycleDays) },
                { key: 'repeatbuyers', label: '派单后再次购买客户', children: `${metrics.repeatBuyers60} 人` },
              ]} />
            </>}
          <Collapse items={[{ key: 'evidence', label: '查看数据范围、复购口径与历史验证', children: <Space direction="vertical" style={{ width: '100%' }}>
            <span>历史窗口：{model.trainingStart} 至 {model.cutoffExclusive}（不含截止当天）。只纳入已观察满60天的首次项目派单客户。</span>
            <span>成交时间口径：{model.timeBasis}。派单当天为第1天。</span>
            <span>{model.repeatDefinition}。老客派单后的首笔CRM复购计入复购金额，但不当作派单后再次购买。</span>
            <span>周期均值和中位数仅描述60天内已成交客户，不代表未成交客户会在这些天数内成交。</span>
            <span>历史成交按客户派单后有效成交归因，不要求成交项目相同；因此是派单客户贡献参考。</span>
            <span>模型版本：{model.modelVersion}；生成时间：{new Date(model.generatedAt).toLocaleString('zh-CN')}。</span>
            <span>未识别项目的成熟客户样本：{model.validation.unmappedSamples}；未纳入标准项目参数。</span>
            <span>所选项目已回测{selected?.backtest.months ?? 0}个完整派单月份。{model.validation.backtestNote}</span>
            <Table size="small" pagination={false} rowKey="period" dataSource={selected?.backtest.results ?? []} columns={[
              { title: '验证周期', render: (_,r) => ['第1个月', '第2个月', '累计60天'][r.period-1] },
              { title: '加权绝对误差', render: (_,r) => rate(r.wape) },
              { title: '金额偏差（正数为高估）', render: (_,r) => rate(r.bias) },
            ]} />
            <Typography.Text type="secondary">误差为各回测月份绝对偏差之和÷实际金额之和。实际金额为0时不显示误差率；回测月份少或偏差大时仅供方向参考，未生成保证覆盖率的金额区间。</Typography.Text>
          </Space> }]} />
        </>}
    </Card>
  </div>;
}
