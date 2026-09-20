import dayjs from 'dayjs';
import { Alert, Button, Card, Col, DatePicker, Descriptions, InputNumber, Row, Select, Space, Tag, Tooltip, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import type { ForecastAccuracy, ForecastConfidence, ForecastContext, ForecastTemplates } from '../../types';
import { ConfidenceBadge } from './ForecastAmount';
import {
  baseMonthSourceLabels,
  confidenceLabels,
  countText,
  dateTimeText,
  moneyText,
  monthLabel,
  percentText,
  rateText,
  scopeLevelLabels,
  snapshotStatusLabels,
} from './sales-forecast-shared';

export type ForecastSelection = {
  /** 不传表示「用快照的最近可用月份/品牌」，避免把默认值当成用户的选择。 */
  brand?: string;
  baseMonth?: string;
  /** undefined = 还没选，默认取第一名；'' = 明确不选渠道。 */
  channelId?: string;
  trialTarget?: number;
};

/**
 * 顶部条件（规格 7.1）：完整基准月、预测对象、正式与试算目标、参考渠道模板、
 * CRM 数据截止日 / 模型版本 / 生成时间 / 可信度。
 *
 * 两个刻意的选择：
 * 1. **预测对象只展示不可切换**：现有快照是品牌口径汇总，换成「本人 / 团队」但数字仍是品牌汇总，
 *    会被读成「这是我的预估」。接口的 dataLevelNote 明确要求页面标注口径，所以这里如实说明，
 *    等按对象生成快照后再放开选择。
 * 2. **正式目标只读**：正式目标来自目标管理，页面上可改的只有临时试算目标，
 *    避免出现「试算写回正式目标」的通道。
 */
export function ForecastConditions({ context, templates, selection, confidence, accuracy, onChange, onRefresh, refreshing }: {
  context?: ForecastContext;
  templates?: ForecastTemplates;
  selection: ForecastSelection;
  confidence?: ForecastConfidence;
  accuracy?: ForecastAccuracy;
  onChange: (patch: ForecastSelection) => void;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const brand = selection.brand ?? context?.brand;
  const baseMonth = selection.baseMonth ?? context?.baseMonth;
  const model = context?.model;
  const channelId = selection.channelId === undefined ? templates?.channels[0]?.channelId : selection.channelId;
  const formal = context?.targets?.formal;

  return <Card className="panel forecast-conditions" title="条件与模型状态" extra={
    <Space size={8}>
      <Typography.Text type="secondary">默认基准月：上个自然月 {context ? monthLabel(context.defaultBaseMonth) : '—'}</Typography.Text>
      <Button size="small" icon={<ReloadOutlined />} loading={refreshing} onClick={onRefresh}>刷新</Button>
    </Space>
  }>
    <Row gutter={[16, 12]} align="bottom">
      <Col xs={24} md={12} xl={5}>
        <Typography.Text className="forecast-field-label">品牌</Typography.Text>
        <Select
          value={brand}
          placeholder="请选择品牌"
          options={(context?.brandOptions?.options ?? []).map((item) => ({ value: item.brand, label: item.label }))}
          onChange={(value) => onChange({ brand: value, baseMonth: undefined, channelId: undefined })}
          disabled={!context || context.brandOptions.options.length <= 1}
        />
        <Typography.Text type="secondary" className="forecast-field-hint">
          {context?.brandOptions?.requiresExplicitBrand
            ? '总超管必须明确选一个品牌：两个品牌的历史数据、模型互不通用。'
            : '品牌由账号推导，页面无法切换到别的品牌。'}
        </Typography.Text>
      </Col>

      <Col xs={24} md={12} xl={4}>
        <Typography.Text className="forecast-field-label">完整基准月</Typography.Text>
        <DatePicker
          picker="month"
          value={baseMonth ? dayjs(`${baseMonth}-01`) : undefined}
          placeholder="默认最近可用月份"
          allowClear
          disabledDate={(current) => !!current && current.isAfter(dayjs().subtract(1, 'month'), 'month')}
          onChange={(value) => onChange({ baseMonth: value ? value.format('YYYY-MM') : undefined })}
        />
        <Typography.Text type="secondary" className="forecast-field-hint">
          {baseMonth ? `当前：${monthLabel(baseMonth)}（${baseMonthSourceLabels[context?.baseMonthSource ?? 'NONE']}）` : '请选择完整月份'}
        </Typography.Text>
      </Col>

      <Col xs={24} md={12} xl={5}>
        <Typography.Text className="forecast-field-label">预测对象</Typography.Text>
        <div className="forecast-field-static">
          <Tag color="geekblue">{scopeLevelLabels[context?.scope?.level ?? ''] ?? '—'}</Tag>
          <span>{context?.scope?.teamName ?? context?.brandLabel ?? '—'}</span>
        </div>
        <Typography.Text type="secondary" className="forecast-field-hint">
          {context?.scope?.dataLevelNote ?? '按权限范围取数'}
        </Typography.Text>
      </Col>

      <Col xs={24} md={12} xl={5}>
        <Typography.Text className="forecast-field-label">正式目标（来自目标管理，只读）</Typography.Text>
        <div className="forecast-field-static">
          <span>{moneyText(formal?.month1 ?? null) ?? '未设置'}</span>
          <span>+</span>
          <span>{moneyText(formal?.month2 ?? null) ?? '未设置'}</span>
        </div>
        <Typography.Text type="secondary" className="forecast-field-hint">{formal?.sourceLabel ?? '目标管理中还没有这两个月的成交目标'}</Typography.Text>
      </Col>

      <Col xs={24} md={12} xl={5}>
        <Typography.Text className="forecast-field-label">临时试算目标（每月，单位：元）</Typography.Text>
        <InputNumber
          min={0}
          precision={0}
          style={{ width: '100%' }}
          placeholder="不填则不比较试算目标"
          value={selection.trialTarget}
          onChange={(value) => onChange({ trialTarget: value == null ? undefined : Number(value) })}
        />
        <Typography.Text type="secondary" className="forecast-field-hint">只用于本次比较，不写回目标管理，也不覆盖正式目标。</Typography.Text>
      </Col>

      <Col xs={24} md={12} xl={5}>
        <Typography.Text className="forecast-field-label">参考渠道模板</Typography.Text>
        <Select
          value={channelId}
          placeholder="默认第 1 名"
          allowClear
          options={(templates?.channels ?? []).map((item) => ({ value: item.channelId, label: `第 ${item.rank} 名 · ${item.channelName}` }))}
          onChange={(value) => onChange({ channelId: value ?? '' })}
        />
        <Typography.Text type="secondary" className="forecast-field-hint">
          {templates?.available
            ? '渠道模板只提供客户结构；成交率与客单价统一取自品牌同项目参数。'
            : templates?.reason ?? '渠道榜读取中…'}
        </Typography.Text>
      </Col>
    </Row>

    <Descriptions
      size="small"
      column={{ xs: 1, md: 2, xl: 4 }}
      className="forecast-model-status"
      items={[
        { key: 'status', label: '快照状态', children: <Space size={6}>
          <Tag color={model?.status === 'SUCCESS' ? 'green' : model?.status === 'FAILED' ? 'red' : 'default'}>{snapshotStatusLabels[model?.status ?? 'MISSING']}</Tag>
          {model?.stale && <Tooltip title={model.reason}><Tag color="orange">已过期</Tag></Tooltip>}
        </Space> },
        { key: 'cutoff', label: 'CRM 数据截止', children: `${monthLabel(model?.dataCutoffMonth)}月末` },
        { key: 'version', label: '模型版本', children: model?.modelVersion ?? '—' },
        { key: 'generatedAt', label: '生成时间', children: dateTimeText(model?.generatedAt) },
        { key: 'confidence', label: '可信度', children: <Space size={6} wrap>
          {confidence ? <ConfidenceBadge level={confidence.level} label={confidenceLabels[confidence.level]} /> : <Tag>待判定</Tag>}
          {confidence?.provisional && <Tag color="orange">回测未生成</Tag>}
        </Space> },
        { key: 'maturity', label: '队列成熟度', children: model?.maturity
          ? `第 1 月 ${model.maturity.lag1.mature ? '已成熟' : '未成熟'} · 第 2 月 ${model.maturity.lag2.mature ? '已成熟' : '未成熟'}`
          : '—' },
        { key: 'coverage', label: '参数覆盖', children: model?.paramCoverage
          ? `第 1 月 ${model.paramCoverage.lag1.usableProjects}/${model.paramCoverage.projects} 个项目可用（${countText(model.paramCoverage.lag1.usableCustomers)}，占 ${percentText(model.paramCoverage.lag1.totalCustomers ? model.paramCoverage.lag1.usableCustomers / model.paramCoverage.lag1.totalCustomers * 100 : null)}）`
          : '—' },
        { key: 'coverage2', label: '参数覆盖（第 2 月）', children: model?.paramCoverage
          ? `${model.paramCoverage.lag2.usableProjects}/${model.paramCoverage.projects} 个项目可用（${countText(model.paramCoverage.lag2.usableCustomers)}，占 ${percentText(model.paramCoverage.lag2.totalCustomers ? model.paramCoverage.lag2.usableCustomers / model.paramCoverage.lag2.totalCustomers * 100 : null)}）`
          : '—' },
      ]}
    />

    {model && !model.available && <Alert
      type={model.status === 'FAILED' ? 'error' : 'warning'}
      showIcon
      message={`${snapshotStatusLabels[model.status]}：本页不显示任何金额`}
      description={<Space direction="vertical" size={2}>
        <span>{model.reason}</span>
        {model.error && <span>失败原因：{model.error}</span>}
        <span>不存在成功快照时页面显示不可用，也不会用一个 0 冒充预估。</span>
      </Space>}
    />}

    {model?.stale && model.available && <Alert type="warning" showIcon message={model.reason} />}

    {(model?.warnings?.length ?? 0) > 0 && <Alert type="warning" showIcon message="快照生成时的提醒" description={<ul className="forecast-notes">{model?.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>} />}

    {(model?.availableMonths?.length ?? 0) > 0 && <div className="forecast-available-months">
      <Typography.Text type="secondary">快照有哪些月份：</Typography.Text>
      <Space size={6} wrap>
        {model?.availableMonths.map((row) => <Tag
          key={`${row.baseMonth}-${row.status}`}
          color={row.status === 'SUCCESS' ? 'green' : 'red'}
          className={row.baseMonth === model.baseMonth ? 'is-current' : ''}
          onClick={() => onChange({ baseMonth: row.baseMonth })}
        >
          {monthLabel(row.baseMonth)} · {snapshotStatusLabels[row.status] ?? row.status}
        </Tag>)}
      </Space>
    </div>}

    {templates && !templates.available && <Alert type="info" showIcon message={templates.reason} />}

    {confidence && <Typography.Text type="secondary" className="forecast-field-hint">
      可信度由代码按回测 WAPE {accuracy?.available ? rateText(accuracy.overall?.wape) : '（尚未生成）'} 与样本量判定，TypeSafe 只允许保持或降级；客观回测误差在第一屏下方完整展示，不只给一个标签。
    </Typography.Text>}
  </Card>;
}
