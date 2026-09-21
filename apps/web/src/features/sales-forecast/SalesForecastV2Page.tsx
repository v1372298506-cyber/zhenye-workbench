import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Card, Select, Space, Spin, Tabs, Tag, Typography } from 'antd';
import { api } from '../../api';
import { FeedbackState } from '../../shared/components/FeedbackState';
import type { ForecastAccuracy, ForecastContext, ForecastSimulation, ForecastTeamComparison, ForecastTemplates } from '../../types';
import { ForecastConditions, type ForecastSelection } from './ForecastConditions';
import { ForecastHeadline } from './ForecastHeadline';
import { ForecastProjectCalculator } from './ForecastProjectCalculator';
import { ForecastStructurePanel } from './ForecastStructurePanel';
import { ForecastTeamPanel } from './ForecastTeamPanel';
import { SIMULATION_NOTE, forecastErrorText, monthLabel } from './sales-forecast-shared';
import './sales-forecast-v2.css';

const buildQuery = (params: Record<string, string | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  const text = search.toString();
  return text ? `?${text}` : '';
};

/**
 * 总超管第一次打开时还没有选品牌，服务端会返回 BRAND_REQUIRED——此时只有服务端知道有哪些品牌可选，
 * 但请求本身失败拿不到 brandOptions。这里用两个已知品牌兜底，先让用户选出品牌；
 * 选出后 context 会返回权威的 brandOptions（谁能选哪些由服务端决定），兜底列表随即被替换。
 */
const FALLBACK_BRANDS: Array<{ value: string; label: string }> = [
  { value: 'ZHENYAN', label: '范围一' },
  { value: 'YEMEI', label: '范围二' },
];

/**
 * 成交预估 V2 页面（规格 docs/sales-forecast-v2.md 第 7 节）。
 *
 * 与工作台其余模块的两点不同，都是刻意的：
 * 1. **自己按需拉取，不并入 useWorkspace 的 refreshLive**：成交预估读的是按月快照，
 *    和首页看板不是同一批数据，跟着首页刷新只会让首页变慢。
 * 2. **入口已接入菜单，按独立权限码 SALES_FORECAST 控制**：规格第 9 节要求新页面通过后再移除
 *    旧的静态模型页面，切换期间旧入口（/sales-forecast）仍可由总超管直达，只是菜单不再指向它。
 */
export default function SalesForecastV2Page() {
  const [selection, setSelection] = useState<ForecastSelection>({});
  const [context, setContext] = useState<ForecastContext>();
  const [templates, setTemplates] = useState<ForecastTemplates>();
  const [accuracy, setAccuracy] = useState<ForecastAccuracy>();
  const [simulation, setSimulation] = useState<ForecastSimulation>();
  const [teamComparison, setTeamComparison] = useState<ForecastTeamComparison>();
  const [overrides, setOverrides] = useState<Record<string, number>>({});
  const [contextError, setContextError] = useState('');
  const [contextErrorCode, setContextErrorCode] = useState('');
  const [simulateError, setSimulateError] = useState('');
  const [teamError, setTeamError] = useState('');
  const [loadingContext, setLoadingContext] = useState(true);
  const [loadingSimulation, setLoadingSimulation] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);
  const [tab, setTab] = useState('HEADLINE');
  const [visitedTabs, setVisitedTabs] = useState<string[]>(['HEADLINE']);
  /** 项目人数试算的请求序号：只接受最后一次响应，避免慢请求覆盖新结果。 */
  const simulationSeq = useRef(0);

  const switchTab = (key: string) => {
    setTab(key);
    setVisitedTabs((list) => (list.includes(key) ? list : [...list, key]));
  };

  /** 顶部条件变化：换品牌 / 换基准月时必须丢掉渠道与试算，否则会把上一个月的结构混进这一月。 */
  const handleSelectionChange = (patch: ForecastSelection) => {
    const resetsSnapshot = patch.brand !== undefined || 'baseMonth' in patch;
    setSelection((prev) => ({
      ...prev,
      ...patch,
      ...(resetsSnapshot ? { channelId: undefined, trialTarget: patch.trialTarget ?? prev.trialTarget } : {}),
    }));
    if (resetsSnapshot) {
      setOverrides({});
      setSimulation(undefined);
      setSimulateError('');
      setTemplates(undefined);
      setTeamComparison(undefined);
      if (patch.brand !== undefined) setAccuracy(undefined);
    }
  };

  // 条件 → context。不传 brand/baseMonth 时由服务端给出「最近可用月份」，避免把默认值写死在前端。
  useEffect(() => {
    let cancelled = false;
    setLoadingContext(true);
    setContextError('');
    setContextErrorCode('');
    api<ForecastContext>(`/sales-forecast/context${buildQuery({ brand: selection.brand, baseMonth: selection.baseMonth })}`)
      .then((result) => { if (!cancelled) setContext(result); })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setContext(undefined);
        setTemplates(undefined);
        setAccuracy(undefined);
        setSimulation(undefined);
        setContextError(forecastErrorText(reason, '成交预估暂时无法打开，请稍后重试。'));
        setContextErrorCode(reason instanceof Error ? reason.message : '');
      })
      .finally(() => { if (!cancelled) setLoadingContext(false); });
    return () => { cancelled = true; };
  }, [selection.brand, selection.baseMonth, reloadToken]);

  // 模板与回测误差：都按品牌 + 基准月取，和 context 用同一份快照口径。
  useEffect(() => {
    if (!context) return undefined;
    let cancelled = false;
    const params = { brand: context.brand, baseMonth: context.baseMonth };
    api<ForecastTemplates>(`/sales-forecast/templates${buildQuery(params)}`)
      .then((result) => { if (!cancelled) setTemplates(result); })
      .catch(() => { if (!cancelled) setTemplates(undefined); });
    api<ForecastAccuracy>(`/sales-forecast/accuracy${buildQuery({ brand: context.brand })}`)
      .then((result) => { if (!cancelled) setAccuracy(result); })
      .catch(() => { if (!cancelled) setAccuracy(undefined); });
    return () => { cancelled = true; };
  }, [context, reloadToken]);

  const channelId = selection.channelId === undefined ? templates?.channels[0]?.channelId : selection.channelId;
  const overridesKey = useMemo(() => JSON.stringify(overrides), [overrides]);
  // 响应结构不完整时按「不可试算」处理：宁可少算一次，也不要整页崩成白屏。
  const canSimulate = !!context?.model?.available;

  // 试算：改人数或试算目标后防抖再算，避免每敲一个数字都打一次接口。
  useEffect(() => {
    if (!context || !canSimulate) return undefined;
    const seq = simulationSeq.current + 1;
    simulationSeq.current = seq;
    const timer = setTimeout(() => {
      setLoadingSimulation(true);
      setSimulateError('');
      api<ForecastSimulation>('/sales-forecast/simulate', {
        method: 'POST',
        body: JSON.stringify({
          brand: context.brand,
          baseMonth: context.baseMonth,
          channelId: channelId || undefined,
          trialTarget: selection.trialTarget,
          projectOverrides: JSON.parse(overridesKey) as Record<string, number>,
        }),
      })
        .then((result) => { if (simulationSeq.current === seq) setSimulation(result); })
        .catch((reason: unknown) => {
          if (simulationSeq.current !== seq) return;
          setSimulation(undefined);
          setSimulateError(forecastErrorText(reason, '试算没有成功，请稍后重试。'));
        })
        .finally(() => { if (simulationSeq.current === seq) setLoadingSimulation(false); });
    }, 350);
    return () => clearTimeout(timer);
  }, [context, canSimulate, channelId, selection.trialTarget, overridesKey]);

  // 团队视角按需拉取：没打开过的页签不发请求（与学习库的做法一致）。
  useEffect(() => {
    if (!context || !visitedTabs.includes('TEAM')) return undefined;
    let cancelled = false;
    setTeamError('');
    api<ForecastTeamComparison>(`/sales-forecast/team-comparison${buildQuery({ brand: context.brand, baseMonth: context.baseMonth })}`)
      .then((result) => { if (!cancelled) setTeamComparison(result); })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setTeamComparison(undefined);
        setTeamError(forecastErrorText(reason, '团队对比暂时无法读取，请稍后重试。'));
      });
    return () => { cancelled = true; };
  }, [context, visitedTabs]);

  const refresh = useCallback(() => setReloadToken((value) => value + 1), []);
  const level = simulation?.confidence.level ?? 'INSUFFICIENT';
  const showTeamTab = context?.scope?.level !== 'SELF';

  if (loadingContext && !context) {
    return <div className="page"><FeedbackState kind="loading" title="正在打开成交预估" detail="读取权限范围、基准月快照与正式目标" /></div>;
  }
  if (contextError && !context) {
    return <div className="page"><Card className="panel">
      <FeedbackState kind="error" title="成交预估暂时无法打开" detail={contextError} onRetry={refresh} />
      {/* 总超管没有自己的品牌，必须先显式选一个；这是唯一一个「选完才能继续」的入口。 */}
      {contextErrorCode === 'BRAND_REQUIRED' && <div className="forecast-brand-required">
        <Typography.Text>总超管需要先选择一个品牌：</Typography.Text>
        <Select
          style={{ minWidth: 200 }}
          placeholder="请选择品牌"
          options={FALLBACK_BRANDS}
          onChange={(value) => handleSelectionChange({ brand: value })}
        />
        <Typography.Text type="secondary">两个品牌的历史数据、模型与渠道模板互相独立，不会合并计算，也不能选「全部」。</Typography.Text>
      </div>}
    </Card></div>;
  }

  return <div className="page forecast-page">
    <section className="forecast-hero">
      <div>
        <Typography.Text className="forecast-eyebrow">SALES FORECAST V2</Typography.Text>
        <Typography.Title level={2}>成交预估（新）</Typography.Title>
        <Typography.Paragraph>
          按上一个完整月的真实派单结构，预估未来第 1、2 个月的首次成交与复购，
          并与正式目标或临时试算目标比较还缺多少派单客户。金额由确定性代码计算，
          可信度由代码按滚动回测结果判定，TypeSafe 只允许保持或降级；页面同时展示客观回测误差，不只给一个标签。
        </Typography.Paragraph>
        <Space wrap size={6}>
          <Tag color="green">这是新页面</Tag>
          <Typography.Text className="forecast-hero-note">
            这是重做后的新页面：旧的静态模型页面（仅总超管可直达，菜单已不再指向它）暂时保留，等新页面通过验收后再移除，切换期间不会中断。
            组长和组员需要在账号权限里开通「成交预估」，菜单里才会出现本页入口。
          </Typography.Text>
        </Space>
      </div>
      <div className="forecast-hero-status">
        <span>基准月</span>
        <b>{context ? monthLabel(context.baseMonth) : '—'}</b>
        <small>预测月：{context?.targets ? `${monthLabel(context.targets.months.lag1)} / ${monthLabel(context.targets.months.lag2)}` : '—'}</small>
        <small>数据截止：{context?.model ? monthLabel(context.model.dataCutoffMonth) : '—'}月末</small>
        <small>模型版本：{context?.model?.modelVersion ?? '—'}</small>
      </div>
    </section>

    <ForecastConditions
      context={context}
      templates={templates}
      selection={selection}
      confidence={simulation?.confidence ?? accuracy?.confidence}
      accuracy={accuracy}
      onChange={handleSelectionChange}
      onRefresh={refresh}
      refreshing={loadingContext || loadingSimulation}
    />

    {simulateError && <Alert
      type="error"
      showIcon
      message="这次试算没有成功"
      description={<Space direction="vertical" size={2}>
        <span>{simulateError}</span>
        {simulation && <span>下面显示的仍然是上一次成功的结果，请核对后再用。</span>}
      </Space>}
    />}

    <Tabs
      activeKey={tab}
      onChange={switchTab}
      items={[
        {
          key: 'HEADLINE',
          label: '核心结果',
          children: visitedTabs.includes('HEADLINE') ? <>
            {simulation
              ? <ForecastHeadline simulation={simulation} accuracy={accuracy} />
              : <Card className="panel">
                {canSimulate
                  ? <FeedbackState kind="loading" title={loadingSimulation ? '正在试算' : '正在读取预估结果'} detail="按基准月快照计算当前结构与渠道冲刺潜力" />
                  : <FeedbackState
                    kind="empty"
                    title="这个品牌还没有可用的成交预估快照"
                    detail={context?.model?.reason || '没有成功快照时不显示任何金额，也不会用 0 冒充预估。'}
                  />}
              </Card>}
          </> : null,
        },
        {
          key: 'STRUCTURE',
          label: '结构差距与行动建议',
          children: visitedTabs.includes('STRUCTURE') ? (simulation
            ? <ForecastStructurePanel simulation={simulation} templates={templates} pool={context?.pool ?? null} overrides={overrides} level={level} onOverridesChange={setOverrides} />
            : <Card className="panel"><FeedbackState kind="empty" title="还没有可试算的结构" detail="需要该品牌该基准月有可用的成交预估快照。" /></Card>) : null,
        },
        {
          key: 'CALCULATOR',
          label: '项目派单试算',
          // 这一页从空白开始填自己的计划，不依赖 simulation——它读的是全周期产值，
          // 与基准月无关。所以只要求 context 里有 lifetime，没有也能明确说明原因。
          children: visitedTabs.includes('CALCULATOR') ? <>
            {context?.lifetime
              ? <ForecastProjectCalculator lifetime={context.lifetime} level={level} />
              : <Card className="panel"><FeedbackState
                kind="empty"
                title="这个品牌还没有全周期项目产值"
                detail="它随快照一起生成。如果快照是在本功能上线前生成的，需要重新生成一次快照才会出现。"
              /></Card>}
          </> : null,
        },
        ...(showTeamTab ? [{
          key: 'TEAM',
          label: '团队视角',
          children: visitedTabs.includes('TEAM') ? (teamError
            ? <Card className="panel"><FeedbackState kind="error" title="团队对比读取失败" detail={teamError} onRetry={refresh} /></Card>
            : teamComparison
              ? <ForecastTeamPanel comparison={teamComparison} level={level} />
              : <Card className="panel"><FeedbackState kind="loading" title="正在读取团队对比" /></Card>) : null,
        }] : []),
      ]}
    />

    {loadingSimulation && simulation && <div className="forecast-refreshing"><Spin size="small" /><span>正在重新试算…</span></div>}
    {simulation?.current.overridden && <div className="forecast-sim-badge">
      <Tag color="orange">当前显示模拟数据</Tag>
      <Typography.Text type="secondary">{SIMULATION_NOTE}；点「恢复基准月人数」即回到真实结构。</Typography.Text>
    </div>}
  </div>;
}
