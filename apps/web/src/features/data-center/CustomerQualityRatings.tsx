import {StarFilled} from '@ant-design/icons';
import {Alert, Card, Flex, Progress, Space, Statistic, Typography} from 'antd';
import {useEffect, useState} from 'react';
import {api} from '../../api';
import {RefreshDataButton} from '../../shared/components/RefreshDataButton';

type QualityResult = {
  syncStatus: 'SUCCESS' | 'UNBOUND' | 'UNAVAILABLE';
  rated: number | null;
  stars: number[] | null;
};

type Distribution = {rated: number; stars: number[]};

const format = new Intl.NumberFormat('zh-CN');
const formatShare = new Intl.NumberFormat('zh-CN', {style: 'percent', maximumFractionDigits: 2});

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function CustomerQualityRatings({query}: {query: string}) {
  const [revision, setRevision] = useState(0);
  const [settledRevision, setSettledRevision] = useState(-1);
  const [report, setReport] = useState<Distribution>();
  const [error, setError] = useState('');
  const loading = settledRevision !== revision;

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const {syncStatus, rated, stars} = await api<QualityResult>(`/metrics/customer-quality?${query}`,
          {signal: controller.signal});
        if (controller.signal.aborted) return;
        if (syncStatus === 'UNBOUND') {
          setReport(undefined);
          setError('当前范围有成员未绑定 CRM 员工 ID。');
        } else if (syncStatus === 'SUCCESS' && isCount(rated) && Array.isArray(stars) &&
          stars.length === 5 && stars.every(isCount) && stars.reduce((sum, count) => sum + count, 0) === rated) {
          setReport({rated, stars});
          setError('');
        } else {
          setError('客户质量星级暂时无法读取，请重试。');
        }
      } catch {
        if (!controller.signal.aborted) setError('客户质量星级暂时无法读取，请重试。');
      } finally {
        if (!controller.signal.aborted) setSettledRevision(revision);
      }
    }
    void read();
    return () => controller.abort();
  }, [query, revision]);

  const visibleError = loading ? '' : error;
  return <Card className="panel" title="客户质量星级"
    extra={<RefreshDataButton loading={loading} onClick={() => setRevision(value => value + 1)}>刷新星级</RefreshDataButton>}>
    <Space direction="vertical" size={16} style={{width: '100%'}} aria-busy={loading}>
      <Typography.Text type="secondary">按所选期间建档的客户统计，使用 CRM 当前星级。各星级占比以已评级客户为分母。</Typography.Text>
      {visibleError && <Alert type={report ? 'warning' : 'error'} showIcon message={visibleError}
        description={report ? '当前显示同一筛选范围上次成功加载的数据。' : undefined}/>}
      {loading && !report && <Typography.Text type="secondary" role="status">正在读取客户质量星级…</Typography.Text>}
      {report && <>
        <Statistic title="已评级客户" value={report.rated} suffix="人"/>
        {report.rated === 0 && <Typography.Text type="secondary">所选范围暂无已评级客户。</Typography.Text>}
        <div style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 160px), 1fr))', gap: 12}}>
          {report.stars.slice(0, report.stars[4] > 0 ? 5 : 4).map((count, index) => {
            const share = report.rated ? count / report.rated : null;
            return <Card key={index} size="small">
              <Flex justify="space-between" align="center" gap={12}>
                <Typography.Text strong><StarFilled aria-hidden style={{color: '#9b6500', marginInlineEnd: 6}}/>{index + 1} 星</Typography.Text>
                <Typography.Text type="secondary">{share === null ? '—' : formatShare.format(share)}</Typography.Text>
              </Flex>
              <Typography.Text strong>{format.format(count)} 人</Typography.Text>
              {share !== null && <Progress percent={share * 100} showInfo={false} strokeColor="#7455db"
                aria-label={`${index + 1} 星客户占比`}/>}
            </Card>;
          })}
        </div>
      </>}
    </Space>
  </Card>;
}
