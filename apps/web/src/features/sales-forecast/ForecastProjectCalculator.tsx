import { useMemo, useState } from 'react';
import { Alert, Card, Input, InputNumber, Space, Table, Tag, Typography } from 'antd';
import type { ForecastConfidenceLevel, ForecastLifetime, ForecastLifetimeRow, ForecastQuadrant } from '../../types';
import { countText, moneyText, rateText, yuanText } from './sales-forecast-shared';

/**
 * 项目派单试算器（规格 7.3 的落地形态）。
 *
 * 与页面上其余试算的**根本区别**：那些从「基准月真实派单结构」出发、由用户改动；
 * 这里从**空白**出发、由用户从零填写自己的派单计划。原因是运营实际想回答的是
 * 「我打算派这些人，能成交多少」，而不是「上个月的结构改一改会怎样」。
 *
 * 口径提醒：本表用**全周期人均产值**（含第 3 个月及以后、含复购），
 * 与按月预估的「成交率 × 客单价」不是同一套算法，两者不可互相换算。
 * 这也是这一屏不复用 ForecastHeadline 那个金额组件的原因。
 */

const QUADRANT_LABELS: Record<ForecastQuadrant, { label: string; color: string; action: string }> = {
  CORE: { label: '主力', color: 'green', action: '人多且值钱，保住并继续投入' },
  VERIFY: { label: '值得验证', color: 'orange', action: '值钱但人少——查清是没人适合，还是没派' },
  BASE: { label: '基本面', color: 'blue', action: '人多但不值钱，试着往高产值项目转' },
  TRIM: { label: '优化空间', color: 'default', action: '人少也不值钱，减少投入' },
};

/** 2×2 决策地图。纯 SVG，不引第三方图表库——只需要散点加两条分界线。 */
function QuadrantMap({ rows, medianShare, averagePerCapita }: {
  rows: ForecastLifetimeRow[];
  medianShare: number | null;
  averagePerCapita: number | null;
}) {
  const W = 560, H = 320, PAD = 44;
  const maxShare = Math.max(...rows.map((row) => row.share), 0.01);
  const maxPerCapita = Math.max(...rows.map((row) => row.perCapita), 1);
  const xy = (row: ForecastLifetimeRow) => ({
    // 横轴用平方根刻度：玻尿酸占了约一半客户，线性刻度会把其余 15 个点全挤在左侧看不出来。
    x: PAD + Math.sqrt(row.share / maxShare) * (W - PAD * 2),
    y: H - PAD - (row.perCapita / maxPerCapita) * (H - PAD * 2),
  });
  const verticalX = medianShare != null ? PAD + Math.sqrt(medianShare / maxShare) * (W - PAD * 2) : null;
  const horizontalY = averagePerCapita != null ? H - PAD - (averagePerCapita / maxPerCapita) * (H - PAD * 2) : null;

  return <svg viewBox={`0 0 ${W} ${H}`} className="forecast-quadrant-map" role="img"
    aria-label="项目人均产值与客户占比分布">
    <rect x={PAD} y={PAD} width={W - PAD * 2} height={H - PAD * 2} fill="none" stroke="currentColor" opacity={0.2} />
    {horizontalY != null && <>
      <line x1={PAD} y1={horizontalY} x2={W - PAD} y2={horizontalY} stroke="currentColor" strokeDasharray="4 4" opacity={0.45} />
      <text x={W - PAD} y={horizontalY - 6} textAnchor="end" fontSize={11} opacity={0.6}>
        全体人均 {yuanText(averagePerCapita)}
      </text>
    </>}
    {verticalX != null && <>
      <line x1={verticalX} y1={PAD} x2={verticalX} y2={H - PAD} stroke="currentColor" strokeDasharray="4 4" opacity={0.45} />
      <text x={verticalX + 6} y={PAD + 12} fontSize={11} opacity={0.6}>占比中位</text>
    </>}
    {rows.map((row) => {
      const { x, y } = xy(row);
      const meta = QUADRANT_LABELS[row.quadrant];
      return <g key={row.project}>
        <circle cx={x} cy={y} r={5} className={`forecast-quadrant-dot is-${row.quadrant.toLowerCase()}`} />
        <title>{`${row.project}：人均 ${yuanText(row.perCapita)}，占比 ${(row.share * 100).toFixed(1)}%（${meta.label}）`}</title>
        <text x={x} y={y - 9} textAnchor="middle" fontSize={10} opacity={0.75}>{row.project}</text>
      </g>;
    })}
    <text x={W / 2} y={H - 12} textAnchor="middle" fontSize={11} opacity={0.6}>客户占比（右＝人多）</text>
    <text x={14} y={H / 2} textAnchor="middle" fontSize={11} opacity={0.6}
      transform={`rotate(-90 14 ${H / 2})`}>人均产值（上＝值钱）</text>
  </svg>;
}

export function ForecastProjectCalculator({ lifetime }: { lifetime: ForecastLifetime; level: ForecastConfidenceLevel }) {
  const [plan, setPlan] = useState<Record<string, number>>({});
  const [keyword, setKeyword] = useState('');

  const rows = useMemo(() => {
    const key = keyword.trim();
    const list = key ? lifetime.rows.filter((row) => row.project.includes(key)) : lifetime.rows;
    return list.map((row) => {
      const planned = plan[row.project] ?? 0;
      return { ...row, planned, estimate: planned * row.perCapita };
    });
  }, [lifetime.rows, plan, keyword]);

  // 合计按**全部**项目算，不受搜索框影响——搜索只是视图过滤，不该改变金额。
  const totalPlanned = useMemo(
    () => lifetime.rows.reduce((sum, row) => sum + (plan[row.project] ?? 0), 0), [lifetime.rows, plan]);
  const totalEstimate = useMemo(
    () => lifetime.rows.reduce((sum, row) => sum + (plan[row.project] ?? 0) * row.perCapita, 0), [lifetime.rows, plan]);

  return <div className="forecast-calculator">
    <Card className="panel forecast-calculator-total" title="按你的派单计划预估">
      <Space direction="vertical" size={4}>
        <Typography.Title level={2} className="forecast-calculator-amount">{moneyText(totalEstimate)}</Typography.Title>
        <Typography.Text type="secondary">
          合计派单 {countText(totalPlanned)} · 按各项目**全周期**人均产值计算
        </Typography.Text>
      </Space>
      <Alert
        type="info"
        showIcon
        style={{ marginTop: 12 }}
        message="这是全周期口径，不是未来两个月的预估"
        description={<Space direction="vertical" size={2}>
          <span>人均产值 = 该项目派单客户的全部成交额 ÷ 派单客户数，含第 3 个月及以后、含复购。</span>
          <span>它与页面上按月的「成交率 × 客单价」不是同一套算法，两个数不能互相换算，也不能相加。</span>
          <span>这里假设客户结构与你历史平均水平一致；如果实际筛选标准变了，这个数会偏。</span>
        </Space>}
      />
    </Card>

    <Card className="panel" title="2×2 决策地图"
      extra={<Typography.Text type="secondary">分界线：纵轴＝全体人均 {yuanText(lifetime.averagePerCapita ?? 0)}，横轴＝占比中位</Typography.Text>}>
      <QuadrantMap rows={lifetime.rows} medianShare={lifetime.medianShare} averagePerCapita={lifetime.averagePerCapita} />
      <div className="forecast-quadrant-legend">
        {(Object.keys(QUADRANT_LABELS) as ForecastQuadrant[]).map((key) => <Space key={key} size={6}>
          <Tag color={QUADRANT_LABELS[key].color}>{QUADRANT_LABELS[key].label}</Tag>
          <Typography.Text type="secondary">{QUADRANT_LABELS[key].action}</Typography.Text>
        </Space>)}
      </div>
    </Card>

    <Card className="panel" title="填写派单计划"
      extra={<Input allowClear size="small" style={{ width: 180 }} placeholder="筛选项目"
        value={keyword} onChange={(event) => setKeyword(event.target.value)} />}>
      <Table<ForecastLifetimeRow & { planned: number; estimate: number }>
        size="small"
        rowKey="project"
        pagination={false}
        scroll={{ x: 900, y: 460 }}
        dataSource={rows}
        columns={[
          { title: '派单项目', width: 190, fixed: 'left', render: (_, row) => <Space direction="vertical" size={0}>
            <b>{row.project}</b>
            <Typography.Text type="secondary">{row.parentGroup}</Typography.Text>
          </Space> },
          { title: '象限', width: 110, render: (_, row) =>
            <Tag color={QUADRANT_LABELS[row.quadrant].color}>{QUADRANT_LABELS[row.quadrant].label}</Tag> },
          { title: '计划派单人数', width: 150, fixed: 'left', render: (_, row) => <InputNumber
            min={0} precision={0} size="small" style={{ width: '100%' }}
            value={plan[row.project] ?? 0}
            onChange={(value) => {
              const amount = Number(value ?? 0);
              setPlan((prev) => {
                const next = { ...prev };
                if (amount > 0) next[row.project] = amount; else delete next[row.project];
                return next;
              });
            }} /> },
          { title: '预估贡献', width: 130, align: 'right', render: (_, row) =>
            row.estimate > 0 ? <b>{moneyText(row.estimate)}</b> : <Typography.Text type="secondary">—</Typography.Text> },
          { title: '人均产值', width: 110, align: 'right', render: (_, row) => <b>{yuanText(row.perCapita)}</b> },
          { title: '历史客户数', width: 110, align: 'right', render: (_, row) => countText(row.customers) },
          { title: '历史占比', width: 100, align: 'right', render: (_, row) => rateText(row.share) },
          { title: '全周期成交率', width: 130, align: 'right', render: (_, row) => rateText(row.conversionRate) },
          { title: '全周期成交额', width: 140, align: 'right', render: (_, row) => yuanText(row.amount) },
        ]}
        footer={() => <Space size={8} wrap>
          <Typography.Text type="secondary">
            合计派单 {countText(totalPlanned)}，预估 {moneyText(totalEstimate)}
          </Typography.Text>
          {totalPlanned > 0 && <Typography.Text type="secondary">
            （下表人数为 0 的项目不计入；合计不受上方筛选影响）
          </Typography.Text>}
        </Space>}
      />
    </Card>
  </div>;
}
