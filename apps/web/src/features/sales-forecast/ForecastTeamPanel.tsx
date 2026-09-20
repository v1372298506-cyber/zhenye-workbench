import { Alert, Card, Col, Descriptions, Row, Space, Table, Tag, Typography } from 'antd';
import type { ForecastConfidenceLevel, ForecastTeamComparison, ForecastTeamRow } from '../../types';
import { AmountDisclaimer, ForecastAmountCell } from './ForecastAmount';
import { countText, moneyText, monthLabel } from './sales-forecast-shared';

/**
 * 团队视角（规格 7.4）。组长可查看：
 * 团队整体客观预估与目标缺口、每位成员的结构差距与可信度、
 * 本团队与同品牌其他团队的汇总差异、与品牌 Top10 综合模板的差异。
 *
 * 权限由服务端判定，页面只显示服务端愿意下发的字段：
 * 其他团队的成员数以外的明细（memberCount 之外）不会下发，也不会在这里被推算出来。
 * 团队级数字只来自该团队自己的快照行，**不从品牌快照拆算**。
 */
export function ForecastTeamPanel({ comparison, level }: { comparison?: ForecastTeamComparison; level: ForecastConfidenceLevel }) {
  if (!comparison) return <Card className="panel"><Typography.Text type="secondary">团队对比读取中…</Typography.Text></Card>;

  const aggregate = comparison.brandAggregate;
  const ownTeam = comparison.teams.find((team) => team.isOwnTeam);

  return <div className="forecast-team">
    <Alert
      type="info"
      showIcon
      message="团队视角的可见范围"
      description={<Space direction="vertical" size={2}>
        <span>组长可以看同品牌其他团队的聚合值，看不到其他团队的成员明细与个人 CRM 数据。</span>
        <span>{comparison.note}</span>
      </Space>}
    />

    <Row gutter={[16, 16]}>
      <Col xs={24} xl={10}>
        <Card className="panel" title={`品牌汇总 · ${comparison.brand === 'YEMEI' ? '野美' : '帧颜'}`}>
          {!aggregate
            ? <Typography.Text type="secondary">该品牌还没有可用的成功快照，团队对比暂无数据。</Typography.Text>
            : <>
              <Descriptions size="small" column={1} className="forecast-team-detail" items={[
                { key: 'lag1', label: `${monthLabel(aggregate.lag1Month)} 含复购总潜力`, children: <ForecastAmountCell value={aggregate.lag1TotalAmount} level={level} /> },
                { key: 'lag2', label: `${monthLabel(aggregate.lag2Month)} 含复购总潜力`, children: <ForecastAmountCell value={aggregate.lag2TotalAmount} level={level} /> },
                { key: 'customers', label: '基准月派单客户', children: countText(aggregate.dispatchCustomers) },
                { key: 'base', label: '基准月 / 数据截止', children: `${monthLabel(aggregate.baseMonth)} / ${monthLabel(aggregate.dataCutoffMonth)}月末` },
                { key: 'scope', label: '口径', children: '全品牌口径，不能代表某个团队的真实水平' },
              ]} />
              <AmountDisclaimer extra="品牌汇总不是团队数字：按团队取数需要各自生成快照。" />
            </>}
        </Card>
      </Col>

      <Col xs={24} xl={14}>
        <Card className="panel" title="本团队与同品牌其他团队">
          {ownTeam && <Typography.Paragraph>
            本团队：<b>{ownTeam.teamName}</b>（{countText(ownTeam.memberCount)}）·
            {ownTeam.forecast
              ? `已有 ${monthLabel(ownTeam.forecast.baseMonth)} 独立快照`
              : '还没有独立快照，下面显示未生成而不是从品牌数字拆算'}
            。
          </Typography.Paragraph>}
          <Table<ForecastTeamRow>
            size="small"
            rowKey="teamId"
            pagination={false}
            scroll={{ x: 900 }}
            dataSource={comparison.teams}
            columns={[
              { title: '团队', width: 180, render: (_, row) => <Space size={6}>
                <b>{row.teamName}</b>
                {row.isOwnTeam && <Tag color="blue">本团队</Tag>}
              </Space> },
              { title: '在职人数', width: 100, align: 'right', render: (_, row) => countText(row.memberCount) },
              { title: '正式目标（两月）', width: 190, align: 'right', render: (_, row) => row.target
                ? `${moneyText(row.target.month1) ?? '未设置'} + ${moneyText(row.target.month2) ?? '未设置'}`
                : '—' },
              { title: '第 1 月含复购', width: 140, align: 'right', render: (_, row) => row.forecast
                ? <ForecastAmountCell value={row.forecast.lag1TotalAmount} level={level} />
                : <Typography.Text type="secondary">未生成</Typography.Text> },
              { title: '第 2 月含复购', width: 140, align: 'right', render: (_, row) => row.forecast
                ? <ForecastAmountCell value={row.forecast.lag2TotalAmount} level={level} />
                : <Typography.Text type="secondary">未生成</Typography.Text> },
              { title: '快照状态', width: 210, render: (_, row) => row.forecast
                ? <Space size={4} wrap>
                  <Tag color={row.forecast.stale ? 'orange' : 'green'}>{row.forecast.stale ? '过期快照' : '已生成'}</Tag>
                  <Typography.Text type="secondary">{monthLabel(row.forecast.baseMonth)}</Typography.Text>
                </Space>
                : <Typography.Text type="secondary">{row.canSeeAggregate ? row.forecastUnavailableReason : '不在可见范围内'}</Typography.Text> },
            ]}
          />
          <AmountDisclaimer extra="团队级金额来自该团队自己的快照行；没有独立快照时显示「未生成」，不做等比拆分。" />
        </Card>
      </Col>
    </Row>

    <Card className="panel" title="成员级结构与可信度">
      <Typography.Text type="secondary">
        成员级的结构差距与可信度需要按成员生成快照后才可展示。当前品牌级快照是品牌汇总，
        把一个品牌平均拆成每个成员的数字会得到一个看起来精确、实际没有依据的结果，因此这里不做拆分。
        本团队可进入「团队成员」查看成员的真实经营数据；其他团队的成员明细在任何情况下都不展示。
      </Typography.Text>
    </Card>
  </div>;
}
