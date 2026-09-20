import { Alert, Card, Col, Descriptions, Row, Space, Table, Tag, Typography } from 'antd';
import type { ForecastAccuracy, ForecastBacktestLag, ForecastCoverageTier, ForecastSimulation, ForecastTargetView } from '../../types';
import { ConfidenceBadge, ForecastAmount } from './ForecastAmount';
import {
  EXPECTATION_NOTE,
  confidenceLabels,
  countText,
  moneyText,
  monthLabel,
  numberText,
  rateText,
  signedRateText,
  targetSourceText,
} from './sales-forecast-shared';

/** 缺口：金额减目标。负数才是「还缺」，正数是超出，不能用同一个说法糊过去。 */
function gapText(gap: number | null | undefined) {
  if (gap == null) return '—';
  if (gap === 0) return '刚好持平';
  const text = moneyText(Math.abs(gap));
  return gap < 0 ? `还缺 ${text}` : `已超出 ${text}`;
}

/**
 * 覆盖率与缺口。两个月合计只对比两个月目标之和（规格 3.1），
 * 这里不做任何「两个月金额比单月目标」的混算，缺失时不给覆盖率也不给 0。
 */
function CoverageBlock({ title, tier, target, months, color }: { title: string; tier: ForecastCoverageTier | null; target: ForecastTargetView | null; months: { lag1: string; lag2: string }; color?: string }) {
  if (!tier) {
    return <div className="forecast-coverage-block">
      <b>{title}</b>
      <Typography.Text type="secondary">{targetSourceText(target)}</Typography.Text>
      <Typography.Text type="secondary">没有目标就不计算缺口与覆盖率，也不假设一个目标值。</Typography.Text>
    </div>;
  }
  const rows = [
    { key: 'month1', label: monthLabel(months.lag1), item: tier.month1 },
    { key: 'month2', label: monthLabel(months.lag2), item: tier.month2 },
    { key: 'combined', label: '两月合计', item: tier.combined },
  ];
  return <div className="forecast-coverage-block">
    <Space size={6} wrap>
      <b>{title}</b>
      {color && target?.sourceLabel && <Tag color={color}>{target.sourceLabel}</Tag>}
    </Space>
    {rows.map((row) => <div className="forecast-coverage-line" key={row.key}>
      <span>{row.label}</span>
      <span>目标 {moneyText(row.item.target) ?? '—'}</span>
      <span>预估 {moneyText(row.item.amount) ?? '—'}</span>
      <span className={row.item.gap != null && row.item.gap < 0 ? 'is-short' : 'is-over'}>
        {gapText(row.item.gap)}{row.item.coverage != null ? ` · 覆盖 ${(row.item.coverage * 100).toFixed(1)}%` : ''}
      </span>
    </div>)}
    {tier.month1.target > 0 && tier.month2.target > 0 && <Typography.Text type="secondary" className="forecast-coverage-note">
      两月合计对比的是两个月目标之和（{moneyText(tier.month1.target)} + {moneyText(tier.month2.target)}），不是单月目标。
    </Typography.Text>}
  </div>;
}

/** 回测误差（规格 6.3）：标签是判断，误差是依据，两个都要给。 */
function AccuracyEvidence({ accuracy }: { accuracy?: ForecastAccuracy }) {
  if (!accuracy) return <Typography.Text type="secondary">回测误差读取中…</Typography.Text>;
  if (!accuracy.available) {
    return <Space direction="vertical" size={2}>
      <Typography.Text type="warning">{accuracy.reason}</Typography.Text>
      {accuracy.notes.map((note) => <Typography.Text type="secondary" key={note}>{note}</Typography.Text>)}
    </Space>;
  }
  const overall = accuracy.overall;
  return <Space direction="vertical" size={4} className="forecast-accuracy">
    <Space size={16} wrap>
      <span>回测 WAPE <b>{rateText(overall?.wape)}</b></span>
      <span>金额偏差 <b>{signedRateText(overall?.amountBias)}</b></span>
      <span>简单基线 WAPE <b>{rateText(overall?.baselineWape)}</b></span>
      <span>回测样本 <b>{numberText(overall?.samples)} 个回测点</b></span>
      <span>回测月份 {overall?.asOfMonths.length ?? 0} 个</span>
      {overall?.beatsBaseline === false && <Tag color="orange">未证明优于简单基线，不标记为可靠</Tag>}
    </Space>
    <Table<ForecastBacktestLag>
      size="small"
      rowKey="lag"
      pagination={false}
      dataSource={accuracy.byLag}
      columns={[
        { title: '预测月', dataIndex: 'lag', width: 90, render: (lag: number) => `第 ${lag} 月` },
        { title: 'WAPE', width: 100, render: (_, row) => rateText(row.wape) },
        { title: '金额偏差', width: 110, render: (_, row) => signedRateText(row.amountBias) },
        { title: '基线 WAPE', width: 110, render: (_, row) => rateText(row.baselineWape) },
        { title: '样本', width: 90, render: (_, row) => `${numberText(row.samples)} 个` },
        { title: '与简单基线对比', render: (_, row) => row.comparedRows === 0
          ? <Typography.Text type="secondary">没有可对比的基线记录</Typography.Text>
          : <Typography.Text type={row.modelBetterRows >= row.modelWorseRows ? 'success' : 'warning'}>优于基线 {row.modelBetterRows} / 对比 {row.comparedRows} 次</Typography.Text> },
      ]}
    />
    <Typography.Text type="secondary">{accuracy.notes.join('；')}。</Typography.Text>
  </Space>;
}

/**
 * 第一屏核心结果（规格 7.2）：只突出五件事。
 * 1. 当前结构第 1 月客观预估；2. 第 2 月；3. 两月含复购总潜力；
 * 4. 选定渠道的两月冲刺潜力；5. 正式 / 试算目标的覆盖率与缺口。
 */
export function ForecastHeadline({ simulation, accuracy }: { simulation: ForecastSimulation; accuracy?: ForecastAccuracy }) {
  const { current, channel, coverage, confidence, targets, months } = simulation;
  const level = confidence.level;
  const insufficientReason = confidence.reason;
  const excluded = current.lag1.excludedCustomers + current.lag2.excludedCustomers;
  const sprintExcluded = channel ? channel.lag1.excludedCustomers + channel.lag2.excludedCustomers : 0;
  const sprintUnresolved = channel ? (channel.sources.counts.UNRESOLVED ?? 0) : 0;
  const sprintProjects = channel ? channel.lag1.projects.length + channel.lag2.projects.length : 0;

  return <div className="forecast-headline">
    <Alert
      type={level === 'RELIABLE' ? 'success' : level === 'DIRECTIONAL' ? 'warning' : 'error'}
      showIcon
      message={<Space size={8} wrap>
        <span>可信度：{confidenceLabels[level]}</span>
        <ConfidenceBadge level={level} />
        {confidence.provisional && <Tag color="orange">可信度待确认</Tag>}
        {confidence.fromTypeSafe && <Tag color="blue">TypeSafe 参与判定</Tag>}
      </Space>}
      description={<Space direction="vertical" size={4} className="forecast-confidence-detail">
        <span>判定依据：{confidence.reason}</span>
        <span>{confidence.note}</span>
        <span>口径：{simulation.scope.teamName ?? simulation.brandLabel} · 基准月 {simulation.model.baseMonth || '—'} 快照，模型版本 {simulation.model.modelVersion ?? '—'}，数据截止 {simulation.model.dataCutoffMonth || '—'}。</span>
        {level === 'DIRECTIONAL' && <b>金额已弱化：当前等级只支持判断项目结构方向，不能当作目标管理依据。</b>}
        {level === 'INSUFFICIENT' && <b>金额已隐藏：证据不足时不展示具体金额，下面只说明缺什么。</b>}
      </Space>}
    />

    <Row gutter={[16, 16]}>
      <Col xs={24} md={12} xl={8}>
        <Card className="panel forecast-kpi" title={`当前结构 · ${monthLabel(months.lag1)} 客观预估`}>
          <ForecastAmount value={current.lag1.firstAmount} level={level} size="hero" insufficientReason={insufficientReason} suffixNote="首次成交" />
          <Descriptions size="small" column={1} className="forecast-kpi-detail" items={[
            { key: 'total', label: '含复购总潜力', children: <ForecastAmount value={current.lag1.totalAmount} level={level} insufficientReason={insufficientReason} /> },
            { key: 'repeat', label: '其中复购增加', children: <ForecastAmount value={current.lag1.repeatAmount} level={level} insufficientReason={insufficientReason} /> },
            { key: 'excluded', label: '未计入', children: current.lag1.excludedCustomers > 0 ? `${countText(current.lag1.excludedCustomers)}派单客户的项目参数不足，未计入本月金额` : '全部项目参数齐全' },
          ]} />
        </Card>
      </Col>

      <Col xs={24} md={12} xl={8}>
        <Card className="panel forecast-kpi" title={`当前结构 · ${monthLabel(months.lag2)} 客观预估`}>
          <ForecastAmount value={current.lag2.firstAmount} level={level} size="hero" insufficientReason={insufficientReason} suffixNote="首次成交" />
          <Descriptions size="small" column={1} className="forecast-kpi-detail" items={[
            { key: 'total', label: '含复购总潜力', children: <ForecastAmount value={current.lag2.totalAmount} level={level} insufficientReason={insufficientReason} /> },
            { key: 'repeat', label: '其中复购增加', children: <ForecastAmount value={current.lag2.repeatAmount} level={level} insufficientReason={insufficientReason} /> },
            { key: 'excluded', label: '未计入', children: current.lag2.excludedCustomers > 0 ? `${countText(current.lag2.excludedCustomers)}派单客户的项目参数不足，未计入本月金额` : '全部项目参数齐全' },
          ]} />
        </Card>
      </Col>

      <Col xs={24} xl={8}>
        <Card className="panel forecast-kpi is-accent" title="当前结构 · 两月含复购总潜力">
          <ForecastAmount value={current.combined.totalAmount} level={level} size="hero" insufficientReason={insufficientReason} suffixNote={`${monthLabel(months.lag1)} + ${monthLabel(months.lag2)}`} />
          <Descriptions size="small" column={1} className="forecast-kpi-detail" items={[
            { key: 'first', label: '两月首次成交合计', children: <ForecastAmount value={current.combined.firstAmount} level={level} insufficientReason={insufficientReason} /> },
            { key: 'repeat', label: '两月复购增加合计', children: <ForecastAmount value={current.combined.repeatAmount} level={level} insufficientReason={insufficientReason} /> },
            { key: 'note', label: '口径', children: '只把第 1、2 月相加（两月首次成交互不重叠），不包含历史待转化客户池' },
          ]} />
        </Card>
      </Col>
    </Row>

    <Row gutter={[16, 16]}>
      <Col xs={24} xl={12}>
        <Card
          className="panel forecast-kpi is-sprint"
          title={channel ? `选定渠道冲刺潜力 · ${channel.channel.channelName}` : '选定渠道冲刺潜力'}
          extra={channel && <Tag color="purple">第 {channel.channel.rank} 名 · 累计成交 {moneyText(channel.channel.dealAmount) ?? '—'}</Tag>}
        >
          {channel
            ? <>
              <ForecastAmount value={channel.combined.totalAmount} level={level} size="hero" insufficientReason={insufficientReason} suffixNote={`两月含复购 · ${monthLabel(months.lag1)} + ${monthLabel(months.lag2)}`} />
              <Typography.Paragraph className="forecast-kpi-warning">
                这是「达到该渠道水平后的冲刺潜力」，不是客观预估：它复制的是该渠道的客户结构，咨询承接与客户质量等能力未必能被直接复制。
              </Typography.Paragraph>
              <Descriptions size="small" column={1} className="forecast-kpi-detail" items={[
                { key: 'first', label: '两月首次成交合计', children: <ForecastAmount value={channel.combined.firstAmount} level={level} insufficientReason={insufficientReason} /> },
                { key: 'baseline', label: '分配基数', children: `${countText(channel.baselineCustomers)}派单客户按该渠道历史项目占比重新分配，总量保持不变` },
                { key: 'source', label: '参数来源', children: sprintUnresolved > 0
                  ? `品牌同项目参数；其中 ${sprintUnresolved} 个项目样本不达标，不给金额也不当作 0`
                  : `品牌同项目参数（${sprintProjects} 个项目参数全部达标）；渠道榜不含分渠道成交参数` },
              ]} />
            </>
            : <Typography.Text type="secondary">还没有选择渠道模板。选中一个渠道后，这里显示「同样多的派单客户换成该渠道结构」的冲刺潜力；不选就不给金额。</Typography.Text>}
        </Card>
      </Col>

      <Col xs={24} xl={12}>
        <Card className="panel forecast-kpi" title="目标覆盖率与缺口">
          <CoverageBlock title="正式目标" tier={coverage.total.formal} target={targets.formal} months={months} color="blue" />
          {coverage.total.trial
            ? <CoverageBlock title="临时试算目标（每月同等金额）" tier={coverage.total.trial} target={targets.trial} months={months} color="orange" />
            : <div className="forecast-coverage-block">
              <b>临时试算目标</b>
              <Typography.Text type="secondary">还没有填写试算目标。填写后只用于本次比较，不写入目标管理，也不会覆盖正式目标。</Typography.Text>
            </div>}
          <Typography.Text type="secondary" className="forecast-coverage-note">{targets.note}</Typography.Text>
          {!coverage.total.formal && !coverage.total.trial && <Typography.Text type="secondary">没有可用目标时不给覆盖率与缺口，也不假设一个目标值。</Typography.Text>}
        </Card>
      </Col>
    </Row>

    {(excluded > 0 || sprintExcluded > 0) && <Alert
      type="warning"
      showIcon
      message="有项目因参数不足未计入金额"
      description={<Space direction="vertical" size={2}>
        {current.lag1.excludedCustomers > 0 && <span>当前结构 {monthLabel(months.lag1)}：未计入 {countText(current.lag1.excludedCustomers)}派单客户。</span>}
        {current.lag2.excludedCustomers > 0 && <span>当前结构 {monthLabel(months.lag2)}：未计入 {countText(current.lag2.excludedCustomers)}派单客户。</span>}
        {(channel?.lag1.excludedCustomers ?? 0) > 0 && <span>渠道冲刺第 1 月：未计入 {countText(channel?.lag1.excludedCustomers ?? 0)}模拟派单客户。</span>}
        {(channel?.lag2.excludedCustomers ?? 0) > 0 && <span>渠道冲刺第 2 月：未计入 {countText(channel?.lag2.excludedCustomers ?? 0)}模拟派单客户。</span>}
        <span>未计入的部分不给 0，避免看起来像「预估为零」；缺参数的样本量与原因在「结构差距与行动建议」里逐项列出。</span>
      </Space>}
    />}

    <Card className="panel forecast-notes-card" title="口径与边界">
      <ul className="forecast-notes">
        {simulation.notes.map((note) => <li key={note}>{note}</li>)}
        <li>{EXPECTATION_NOTE}：全部金额都是历史成熟样本的期望值，真实结果会高于或低于它。</li>
        <li>历史待转化客户池的金额单独展示，不计入上面的基准月派单队列预估，避免把存量复购当成新派单产出。</li>
      </ul>
    </Card>

    <Card className="panel forecast-notes-card" title="客观回测误差（不是标签，是依据）">
      <AccuracyEvidence accuracy={accuracy} />
    </Card>
  </div>;
}
