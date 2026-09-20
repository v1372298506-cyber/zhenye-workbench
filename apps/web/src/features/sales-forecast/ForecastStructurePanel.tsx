import { useMemo } from 'react';
import { Alert, Button, Card, Col, InputNumber, Row, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { UndoOutlined } from '@ant-design/icons';
import type {
  ForecastCityRow,
  ForecastConfidenceLevel,
  ForecastCurrentView,
  ForecastPool,
  ForecastPoolBand,
  ForecastProjectLine,
  ForecastSimulation,
  ForecastSprintProjectRow,
  ForecastTemplates,
} from '../../types';
import { AmountDisclaimer, ForecastAmount, ForecastAmountCell } from './ForecastAmount';
import {
  CITY_NOTE,
  EXPECTATION_NOTE,
  SIMULATION_NOTE,
  buildTargetReversePlan,
  countText,
  customerValueOf,
  dealCycleHint,
  monthLabel,
  rateText,
  shareText,
  yuanText,
} from './sales-forecast-shared';

type ReversePriorityRow = { project: string; value: number; gapCustomers: number; gapAmount: number };

/** 参数格子：达标时显示数值 + 样本量，未达标时只显示原因，绝不显示一个没有依据的数字。 */
function ParamCell({ params, kind }: { params: ForecastProjectLine['lag1']['params']; kind: 'rate' | 'ticket' }) {
  if (!params.usable) {
    return <span className="forecast-param">
      <Typography.Text type="warning" className="forecast-param-missing">样本不足</Typography.Text>
      <Typography.Text type="secondary" className="forecast-param-sample">{params.note || '无成熟队列样本'}</Typography.Text>
    </span>;
  }
  const value = kind === 'rate' ? rateText(params.firstRate) : yuanText(params.firstTicket);
  return <span className="forecast-param">
    <b>{value}</b>
    <Typography.Text type="secondary" className="forecast-param-sample">
      样本：成熟派单 {countText(params.matureCustomers)} / 首次成交 {countText(params.firstCustomers)}
    </Typography.Text>
  </span>;
}

/** 项目人数试算（规格 7.3）：改人数实时试算，但不落库、不写 CRM、不改正式目标。 */
function SimulationEditor({ current, overrides, level, onOverridesChange }: {
  current: ForecastCurrentView;
  overrides: Record<string, number>;
  level: ForecastConfidenceLevel;
  onOverridesChange: (next: Record<string, number>) => void;
}) {
  const changed = current.lines.filter((line) => overrides[line.project] != null && overrides[line.project] !== line.baselineCustomers);
  const baselineTotal = current.lines.reduce((sum, line) => sum + line.baselineCustomers, 0);
  const trialTotal = current.lines.reduce((sum, line) => sum + line.dispatchCustomers, 0);

  return <Card
    className="panel forecast-simulator"
    title={<Space size={8}><span>项目人数试算</span>{current.overridden && <Tag color="orange">模拟数据</Tag>}</Space>}
    extra={<Space size={8}>
      <Typography.Text type="secondary">共 {current.lines.length} 个项目</Typography.Text>
      <Button size="small" icon={<UndoOutlined />} disabled={!current.overridden} onClick={() => onOverridesChange({})}>恢复基准月人数</Button>
    </Space>}
  >
    <Alert
      type="warning"
      showIcon
      className="forecast-sim-alert"
      message="下面改出来的是模拟数据，不是真实派单结果"
      description={`${SIMULATION_NOTE}。试算只影响本页显示：别人打开这个页面看到的仍然是基准月的真实结构与预估。`}
    />
    <Table<ForecastProjectLine>
      size="small"
      rowKey="project"
      pagination={false}
      scroll={{ x: 820 }}
      dataSource={current.lines}
      columns={[
        { title: '派单项目', width: 180, render: (_, row) => <Space direction="vertical" size={0}>
          <b>{row.project}</b>
          <Typography.Text type="secondary">{row.parentGroup}</Typography.Text>
        </Space> },
        { title: '基准月人数', width: 110, align: 'right', render: (_, row) => countText(row.baselineCustomers) },
        { title: '试算人数（可改）', width: 160, render: (_, row) => <InputNumber
          min={0}
          precision={0}
          size="small"
          style={{ width: '100%' }}
          value={overrides[row.project] ?? row.baselineCustomers}
          onChange={(value) => {
            const next = { ...overrides };
            const amount = Number(value ?? 0);
            if (amount === row.baselineCustomers) delete next[row.project];
            else next[row.project] = amount;
            onOverridesChange(next);
          }}
        /> },
        { title: '试算后占比', width: 110, align: 'right', render: (_, row) => shareText(row.share) },
        { title: '每派单客户两月期望金额', width: 230, align: 'right', render: (_, row) => {
          const value = customerValueOf(row);
          return <span className="forecast-param">
            <ForecastAmountCell value={value} level={level} />
            <Typography.Text type="secondary" className="forecast-param-sample">{value == null ? '参数不足，不参与目标反推' : '每多 1 位派单客户的期望金额'}</Typography.Text>
          </span>;
        } },
      ]}
      footer={() => <Space size={8} wrap>
        <Typography.Text type="secondary">基准月共 {countText(baselineTotal)}派单客户；试算后 {countText(trialTotal)}。</Typography.Text>
        {changed.length > 0
          ? <Typography.Text type="warning">已改：{changed.map((line) => `${line.project} ${line.baselineCustomers}→${line.dispatchCustomers}`).join('、')}</Typography.Text>
          : <Typography.Text type="secondary">人数与快照一致。</Typography.Text>}
      </Space>}
    />
    <AmountDisclaimer extra="试算后的金额同样是期望值，只用于对比结构差异。" />
  </Card>;
}

/**
 * 结构差距与行动建议（规格 7.3）。
 * 对比当前 / 试算 / 渠道标杆的项目人数与占比、成交率、客单价、第 1、2 月预计贡献、
 * 派单客户价值与成交周期，并按目标反推需要补多少派单客户。
 */
export function ForecastStructurePanel({ simulation, templates, pool, overrides, level, onOverridesChange }: {
  simulation: ForecastSimulation;
  templates?: ForecastTemplates;
  /** 历史待转化客户池来自 context（simulate 不返回它），没有快照时为 null。 */
  pool: ForecastPool | null;
  overrides: Record<string, number>;
  level: ForecastConfidenceLevel;
  onOverridesChange: (next: Record<string, number>) => void;
}) {
  const { current, channel, coverage, months } = simulation;

  const channelShare = useMemo(() => {
    const map: Record<string, number> = {};
    for (const row of channel?.lag1.projects ?? []) {
      if (!(row.project in map)) map[row.project] = row.share;
    }
    return map;
  }, [channel]);

  const gapTier = coverage.total.formal?.combined.gap != null
    ? { gap: coverage.total.formal.combined.gap, source: 'FORMAL' as const }
    : coverage.total.trial?.combined.gap != null
      ? { gap: coverage.total.trial.combined.gap, source: 'TRIAL' as const }
      : { gap: null, source: null };
  /** 有目标才会算覆盖率与缺口：两者都没有时不给反推，也不假设一个目标值。 */
  const hasTarget = !!coverage.total.formal || !!coverage.total.trial;
  const plan = useMemo(() => buildTargetReversePlan({
    current,
    gapTotal: gapTier.gap != null && gapTier.gap < 0 ? -gapTier.gap : null,
    gapSource: gapTier.source,
  }), [current, gapTier.gap, gapTier.source]);

  return <div className="forecast-structure">
    <SimulationEditor current={current} overrides={overrides} level={level} onOverridesChange={onOverridesChange} />

    <Card
      className="panel"
      title="结构差距：当前 / 试算 vs 渠道标杆"
      extra={channel
        ? <Tag color="purple">{channel.channel.channelName}（第 {channel.channel.rank} 名）</Tag>
        : <Typography.Text type="secondary">未选渠道模板，只显示当前结构</Typography.Text>}
    >
      <Table<ForecastProjectLine>
        size="small"
        rowKey="project"
        pagination={false}
        scroll={{ x: 1500 }}
        dataSource={current.lines}
        columns={[
          { title: '派单项目', width: 160, fixed: 'left', render: (_, row) => <Space direction="vertical" size={0}>
            <b>{row.project}</b>
            <Typography.Text type="secondary">{row.parentGroup}</Typography.Text>
          </Space> },
          { title: '当前人数', width: 100, align: 'right', render: (_, row) => countText(row.baselineCustomers) },
          { title: '当前占比', width: 100, align: 'right', render: (_, row) => shareText(current.structure.totalCustomers ? row.baselineCustomers / current.structure.totalCustomers : null) },
          { title: '试算人数', width: 100, align: 'right', render: (_, row) => countText(row.dispatchCustomers) },
          { title: '试算占比', width: 100, align: 'right', render: (_, row) => shareText(row.share) },
          { title: '标杆占比', width: 100, align: 'right', render: (_, row) => channel ? shareText(channelShare[row.project] ?? null) : '—' },
          { title: `第 1 月成交率（${monthLabel(months.lag1)}）`, width: 215, render: (_, row) => <ParamCell params={row.lag1.params} kind="rate" /> },
          { title: '第 1 月成交客单价', width: 215, render: (_, row) => <ParamCell params={row.lag1.params} kind="ticket" /> },
          { title: `第 2 月成交率（${monthLabel(months.lag2)}）`, width: 215, render: (_, row) => <ParamCell params={row.lag2.params} kind="rate" /> },
          { title: '第 2 月成交客单价', width: 215, render: (_, row) => <ParamCell params={row.lag2.params} kind="ticket" /> },
          { title: '每派单客户两月期望金额', width: 150, align: 'right', render: (_, row) => <ForecastAmountCell value={customerValueOf(row)} level={level} /> },
          { title: '第 1 月预计贡献', width: 140, align: 'right', render: (_, row) => <ForecastAmountCell value={row.lag1.forecast.totalAmount} level={level} /> },
          { title: '第 2 月预计贡献', width: 140, align: 'right', render: (_, row) => <ForecastAmountCell value={row.lag2.forecast.totalAmount} level={level} /> },
          { title: '两月合计', width: 140, align: 'right', render: (_, row) => <ForecastAmountCell value={row.lag1.forecast.totalAmount != null && row.lag2.forecast.totalAmount != null ? row.lag1.forecast.totalAmount + row.lag2.forecast.totalAmount : null} level={level} /> },
          { title: '成交周期', width: 320, render: (_, row) => <Typography.Text type="secondary">{dealCycleHint(row)}</Typography.Text> },
        ]}
      />
      <AmountDisclaimer extra="「样本」列写明每个数基于多少成熟派单客户与多少位首次成交客户：样本不足的项目只显示原因，不给数字、也不给 0。" />
      {current.structure.unlabeled && <Alert
        type="warning"
        showIcon
        style={{ marginTop: 12 }}
        message={`有 ${countText(current.structure.unlabeled.dispatchCustomers)}派单客户的项目无法识别（未标记项目）`}
        description="未识别的项目统一进「未标记项目」并显示这一行，不会被静默丢弃或并进其他项目。"
      />}
    </Card>

    <Card
      className="panel"
      title="渠道冲刺明细"
      extra={<Space size={6}><Tag color="orange">模拟数据</Tag>{channel && <Tag color="purple">{channel.channel.channelName}</Tag>}</Space>}
    >
      {!channel && <Typography.Text type="secondary">未选择渠道模板：不给出冲刺潜力，也不做等比估计。</Typography.Text>}
      {channel && <>
        <Alert
          type="warning"
          showIcon
          className="forecast-sim-alert"
          message="冲刺潜力复制的是该渠道的客户结构，不是客观预估"
          description={<Space direction="vertical" size={2}>
            <span>它回答的是「同样多的派单客户，换成这个结构会怎样」，不包含该渠道的咨询承接能力。{SIMULATION_NOTE}。</span>
            {channel.notes.map((note) => <span key={note}>{note}</span>)}
          </Space>}
        />
        <Table<ForecastSprintProjectRow>
          size="small"
          rowKey="project"
          pagination={false}
          scroll={{ x: 1100 }}
          dataSource={channel.lag1.projects}
          columns={[
            { title: '派单项目', width: 170, render: (_, row) => <Space direction="vertical" size={0}>
              <b>{row.project}</b>
              <Typography.Text type="secondary">{row.parentGroup}</Typography.Text>
            </Space> },
            { title: '标杆占比', width: 100, align: 'right', render: (_, row) => shareText(row.share) },
            { title: '模拟派单人数', width: 130, align: 'right', render: (_, row) => countText(row.simulatedCustomers) },
            { title: '参数来源', width: 150, render: (_, row) => <Tooltip title={row.note}>
              <Tag color={row.source == null ? 'red' : row.source === 'PERSONAL' ? 'green' : 'blue'}>{row.sourceLabel}</Tag>
            </Tooltip> },
            { title: '参数说明（含样本量）', width: 300, render: (_, row) => <Typography.Text type="secondary" className="forecast-param-sample">{row.note}</Typography.Text> },
            { title: `第 1 月（${monthLabel(months.lag1)}）`, width: 140, align: 'right', render: (_, row) => <ForecastAmountCell value={row.totalAmount} level={level} /> },
            { title: `第 2 月（${monthLabel(months.lag2)}）`, width: 140, align: 'right', render: (_, row) => <ForecastAmountCell value={channel.lag2.projects.find((item) => item.project === row.project)?.totalAmount ?? null} level={level} /> },
            { title: '两月合计', width: 140, align: 'right', render: (_, row) => {
              const lag2Row = channel.lag2.projects.find((item) => item.project === row.project);
              return <ForecastAmountCell value={row.totalAmount != null && lag2Row?.totalAmount != null ? row.totalAmount + lag2Row.totalAmount : null} level={level} />;
            } },
          ]}
        />
        <AmountDisclaimer extra="参数来源三层：个人参数 / Top10整体回退 / 品牌项目回退；渠道榜不含分渠道成交参数，因此这里的成交率与客单价统一取自品牌同项目参数，三层都不达标的项目不给金额、也不当作 0。" />
      </>}
    </Card>

    <Card className="panel" title="目标反推：还差多少派单客户">
      {level === 'INSUFFICIENT'
        ? <Alert type="error" showIcon message="证据不足，不做目标反推" description={`反推完全建立在预估金额之上，金额已按可信度隐藏时不再给出人数建议。原因：${simulation.confidence.reason}`} />
        : <>
          <Row gutter={[16, 16]}>
            <Col xs={24} md={8}>
              <Card size="small" className="forecast-reverse-item">
                <Typography.Text type="secondary">缺口金额（{gapTier.source === 'TRIAL' ? '临时试算目标' : '正式目标'}两月合计）</Typography.Text>
                {plan.gapAmount != null
                  ? <ForecastAmount value={plan.gapAmount} level={level} size="hero" insufficientReason={simulation.confidence.reason} />
                  : <span className="forecast-reverse-value">{hasTarget ? '目标已覆盖，无需补缺口' : '没有可用目标'}</span>}
              </Card>
            </Col>
            <Col xs={24} md={8}>
              <Card size="small" className="forecast-reverse-item">
                <Typography.Text type="secondary">加权平均每派单客户价值</Typography.Text>
                <span className="forecast-reverse-value">{yuanText(plan.averageValue) ?? '—'}</span>
                <Typography.Text type="secondary">按当前结构的派单客户数加权，只用参数达标且价值为正的项目</Typography.Text>
                <Typography.Text type="secondary">{EXPECTATION_NOTE}。</Typography.Text>
              </Card>
            </Col>
            <Col xs={24} md={8}>
              <Card size="small" className="forecast-reverse-item is-accent">
                <Typography.Text type="secondary">补足缺口需要增加的派单客户</Typography.Text>
                <span className="forecast-reverse-value">{plan.extraCustomers == null ? '—' : countText(plan.extraCustomers)}</span>
                <Typography.Text type="secondary">缺口金额 ÷ 加权平均每派单客户价值，向上取整</Typography.Text>
              </Card>
            </Col>
          </Row>

          {plan.gapAmount == null && <Alert
            type="info"
            showIcon
            style={{ marginTop: 12 }}
            message="没有需要补的缺口"
            description="目标未设置、或者两月含复购总潜力已经覆盖目标时，这里不给反推人数——没有目标就不假设一个目标值，也不会给出一个「0 人」的假结论。"
          />}

          <Table<ReversePriorityRow>
            size="small"
            rowKey="project"
            pagination={false}
            style={{ marginTop: 12 }}
            dataSource={plan.priorities}
            locale={{ emptyText: '没有参数达标且价值为正的项目，无法反推优先补哪些项目。' }}
            columns={[
              { title: '优先补的项目', dataIndex: 'project', width: 200 },
              { title: '每多 1 位派单客户的期望金额', width: 240, align: 'right', render: (_, row) => yuanText(row.value) ?? '—' },
              { title: '若缺口全部由它补齐，约需增加', width: 240, align: 'right', render: (_, row) => (plan.gapAmount == null ? '—' : countText(row.gapCustomers)) },
            ]}
          />
          <Typography.Text type="secondary" className="forecast-table-note">
            反推只用参数达标（样本足够）的项目：本次有 {plan.usableProjects} 个项目可用，{plan.skippedProjects} 个项目因参数不足被排除。
            人数按线性外推估算，真实结果会受客户质量与承接能力影响，不是承诺；反推金额同样只是{EXPECTATION_NOTE}。
          </Typography.Text>
        </>}
    </Card>

    <PoolCard pool={pool} level={level} baselineAmount={current.combined.totalAmount} months={months} />

    <Card className="panel" title="标杆常派城市参考">
      <Alert type="info" showIcon message={CITY_NOTE} description="城市取派单承接机构所在城市；无法从派单记录确认时归入「城市待确认」，不用客户所在地或成交机构所在地猜测。" />
      {(!templates || templates.cities.length === 0)
        ? <Typography.Text type="secondary">这个基准月的快照里没有城市参考数据。</Typography.Text>
        : <Table<ForecastCityRow>
          size="small"
          rowKey="city"
          pagination={false}
          style={{ marginTop: 12 }}
          dataSource={templates.cities}
          columns={[
            { title: '承接机构城市', dataIndex: 'city', width: 200 },
            { title: '去重派单客户', width: 140, align: 'right', render: (_, row) => countText(row.dispatchCustomers) },
            { title: '占比', width: 110, align: 'right', render: (_, row) => shareText(row.share) },
            { title: '主要派单项目', render: (_, row) => (row.topProjects.length ? row.topProjects.join('、') : '—') },
          ]}
        />}
      <Typography.Text type="secondary" className="forecast-table-note">
        当前参考的渠道模板：{channel ? channel.channel.channelName : '未选择'}。城市不参与金额公式：改成任何城市都不会让上面的金额变化。
      </Typography.Text>
    </Card>
  </div>;
}

/**
 * 历史待转化客户池（规格 4.3）。
 * 金额必须拆成「基准月派单队列贡献」「历史待转化客户贡献」「合计潜力」，
 * 并明确说明历史池不计入第一屏的客观预估——否则存量会被当成新派单产出。
 */
function PoolCard({ pool, level, baselineAmount, months }: { pool: ForecastPool | null; level: ForecastConfidenceLevel; baselineAmount: number | null; months: { lag1: string; lag2: string } }) {
  const combined = baselineAmount != null && pool?.estimate != null ? baselineAmount + pool.estimate : null;
  return <Card className="panel" title="历史待转化客户池（与基准月派单队列分开看）">
    {!pool
      ? <Typography.Text type="secondary">该品牌还没有可用的历史池快照，不显示金额。</Typography.Text>
      : <>
        <Alert type="info" showIcon className="forecast-sim-alert" message="历史池金额不计入第一屏的客观预估" description="基准月派单队列的预估讲的是「这批新派单客户」，历史池讲的是「以前派过、还没成交的存量客户」，两者加在一起才是这个对象手上的全部潜力。" />
        <Row gutter={[16, 16]}>
          <Col xs={24} md={8}>
            <div className="forecast-pool-item">
              <Typography.Text type="secondary">基准月派单队列贡献（两月含复购）</Typography.Text>
              <ForecastAmount value={baselineAmount} level={level} />
            </div>
          </Col>
          <Col xs={24} md={8}>
            <div className="forecast-pool-item">
              <Typography.Text type="secondary">历史待转化客户贡献</Typography.Text>
              <ForecastAmount value={pool.estimate} level={level} />
              <Typography.Text type="secondary">
                金额基数 {countText(pool.pendingCustomers)}未成交客户（池子规模 {countText(pool.totalCustomers)}）{pool.amountBaseEstimated ? '；部分分层缺少未成交客户数，基数退化为该层全部客户，会偏高' : ''}
              </Typography.Text>
            </div>
          </Col>
          <Col xs={24} md={8}>
            <div className="forecast-pool-item is-accent">
              <Typography.Text type="secondary">合计潜力（队列 + 历史池）</Typography.Text>
              <ForecastAmount value={combined} level={level} />
              <Typography.Text type="secondary">两处都算得出金额时才给合计，缺一块就不给</Typography.Text>
            </div>
          </Col>
        </Row>
        <Typography.Text type="secondary" className="forecast-table-note">{pool.note}</Typography.Text>
        <Table<ForecastPoolBand>
          size="small"
          rowKey="band"
          pagination={false}
          style={{ marginTop: 12 }}
          dataSource={pool.bands}
          columns={[
            { title: '距最近派单时间', width: 200, render: (_, row) => <span>{row.label}</span> },
            { title: '池内客户', width: 120, align: 'right', render: (_, row) => countText(row.customers) },
            { title: '未成交客户（金额基数）', width: 200, align: 'right', render: (_, row) => <Space size={4}>{countText(row.unconvertedCustomers)}{row.unconvertedEstimated && <Tag color="orange">估算</Tag>}</Space> },
            { title: '条件成交率', width: 120, align: 'right', render: (_, row) => rateText(row.rate) },
            { title: '成交客单价', width: 140, align: 'right', render: (_, row) => yuanText(row.ticket) ?? '—' },
            { title: '成熟样本', width: 120, align: 'right', render: (_, row) => countText(row.matureCustomers) },
            { title: '该层金额', width: 140, align: 'right', render: (_, row) => row.awaitingParams
              ? <Tooltip title="该层有未成交客户但参数不可用，不给金额，也不当作 0"><Typography.Text type="warning">参数不足</Typography.Text></Tooltip>
              : <ForecastAmountCell value={row.estimate} level={level} /> },
          ]}
        />
        <AmountDisclaimer extra={`池子按月龄分层使用各自的成交率与客单价：365 天以上单列为沉睡客户，仍纳入潜力池，但不套用新派单客户成交率。预测月：${monthLabel(months.lag1)}、${monthLabel(months.lag2)}。`} />
      </>}
  </Card>;
}
