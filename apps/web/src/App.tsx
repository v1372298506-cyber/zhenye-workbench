import { DataCenterPage } from "./features/data-center/DataCenterPage";
import { dataCenterView } from "./features/data-center/report-types";
import { activeWorkspaceEntry, workspaceDirections } from "./features/workspace/WorkspaceDirections";
import { DepartmentTeamSwitcher } from "./features/organization/DepartmentTeamSwitcher";
import "./features/organization/organization.css";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import dayjs from "dayjs";
import "./features/manager/manager-priority-panels.css";
import { FeedbackState } from "./shared/components/FeedbackState";
import "./shared/components/desktop-scroll.css";
import { AppstoreOutlined, DashboardOutlined, LogoutOutlined, MessageOutlined, MenuFoldOutlined, MenuUnfoldOutlined, ThunderboltOutlined, UserOutlined, ReadOutlined, SafetyCertificateOutlined, SettingOutlined } from "@ant-design/icons";
import { Avatar, Button, Card, Drawer, Dropdown, Empty, Layout, Menu, Modal, Space, Spin, Typography } from "antd";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { logout } from "./auth";
import { NotificationCenter } from "./features/notifications/NotificationCenter";
import { PwaUpdatePrompt } from "./app/PwaUpdatePrompt";
import { canViewFeature, isAdminRole } from "./app/access";
import { useWorkspace } from "./app/useWorkspace";
import { roleLabel } from "./features/organization/member-role-options";
import { Home } from "./features/home/WorkbenchHome";
import { AppsPage, EmbeddedApp } from "./features/apps-admin/AppCatalog";
export { canViewFeature, canViewHomeModule, managerFeatureOptions, managerHomeModuleOptions, operatorFeatureOptions, operatorHomeModuleOptions } from './app/access';
export { newMemberRoleOptions } from './features/organization/member-role-options';

const { Header, Sider, Content } = Layout;

const AppsAdminPage = lazy(() => import("./features/apps-admin/AppsAdminPage").then(module => ({default: module.AppsAdminPage})));
const OperationsPage = lazy(() => import("./features/apps-admin/OperationsPage").then(module => ({default: module.OperationsPage})));
const MetricPage = lazy(() => import("./features/goals/GoalManagementPage").then(module => ({default: module.MetricPage})));
const TeamPage = lazy(() => import("./features/organization/OrganizationPage").then(module => ({default: module.TeamPage})));
const MemberProfilePage = lazy(() => import("./features/personal/MemberProfilePage").then(module => ({default: module.MemberProfilePage})));
const AcquisitionDirectionPage = lazy(() => import("./features/workspace/AcquisitionDirectionPage").then(module => ({default: module.AcquisitionDirectionPage})));
const PointsCenter = lazy(() => import("./features/points/PointsCenter").then(module => ({default: module.PointsCenter})));
const DispatchWarningsPage = lazy(() => import("./features/manager/DispatchWarnings").then(module => ({default: module.DispatchWarningsPage})));
const BattleStepsAdminPage = lazy(() => import("./features/learning-library/LearningPages").then(module => ({default: module.BattleStepsAdminPage})));
const LearningPage = lazy(() => import("./features/learning-library/LearningPages").then(module => ({default: module.LearningPage})));
const TasksPage=lazy(()=>import("./features/tasks/TasksPage").then(({TasksPage})=>({default:TasksPage})));

const FollowUpCenterPage=lazy(()=>import("./features/follow-ups/FollowUpCenterPage").then(({FollowUpCenterPage})=>({default:FollowUpCenterPage})));

const DailyReportsPageV2=lazy(()=>import("./features/daily-reports/DailyReportsPage").then(({DailyReportsPage})=>({default:DailyReportsPage})));


const MobileDailyBriefing=lazy(()=>import("./features/daily-briefing/MobileDailyBriefing").then(({MobileDailyBriefing})=>({default:MobileDailyBriefing})));

function AdminPlaceholder({ title, kind }: { title: string; kind: string }) {
  return (
    <div className="page">
      <Typography.Title level={2}>{title}</Typography.Title>
      <Card className="panel">
        <Empty description={`${kind}管理界面已预留，首版数据接口已建立`} />
      </Card>
    </div>
  );
}

export default function App() {
  const data = useWorkspace();
  const loc = useLocation();
  const nav = useNavigate();
  const [mobile, setMobile] = useState(false);
  const [mobileMenuOpen,setMobileMenuOpen]=useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [installPrompt,setInstallPrompt]=useState<any>();
  const [installHelp,setInstallHelp]=useState(false);
  const standalone=window.matchMedia('(display-mode: standalone)').matches;
  useEffect(()=>{const handler=(event:Event)=>{event.preventDefault();setInstallPrompt(event);};window.addEventListener('beforeinstallprompt',handler);return()=>window.removeEventListener('beforeinstallprompt',handler);},[]);
  const install=async()=>{if(installPrompt){await installPrompt.prompt();setInstallPrompt(undefined);}else setInstallHelp(true);};
  const directions=useMemo(()=>data.user?workspaceDirections(data.user):[],[data.user]);
  const homeItem={key:'/',icon:<DashboardOutlined/>,label:data.user?.role==='MANAGER'?'工作台':'工作台首页'};
  const directionMenu=directions.map(group=>({
    key:group.key,icon:group.icon,label:group.label,
    children:group.entries.map(entry=>({key:entry.path,icon:entry.icon,label:entry.label})),
  }));
  const activeNavigation=activeWorkspaceEntry(directions,loc);
  const [openNavigation,setOpenNavigation]=useState<string>();
  useEffect(()=>setOpenNavigation(activeNavigation.groupKey),[activeNavigation.groupKey,loc.key]);
  const openKeys=openNavigation?[openNavigation]:[];
  const changeOpenNavigation=(keys:string[])=>setOpenNavigation(keys[keys.length-1]);
  const openDirection=(key:string)=>{
    setOpenNavigation(key);
    if(mobile)setMobileMenuOpen(true);
    else setCollapsed(false);
  };
  const selectedKeys=activeNavigation.entryKey?[activeNavigation.entryKey]:[];
  const reportView=dataCenterView(loc.search);
  const availableEntries=directions.flatMap(group=>group.entries);
  const managerMobileFocus=['/team','/follow-ups','/tasks','/metrics','/data-center','/apps','/learning'].find(path=>availableEntries.some(entry=>entry.path===path));
  const reportShortcut={
    key:'/daily-reports',
    icon:<MessageOutlined/>,
    label:data.user?.role==='OPERATOR'?'每日数据填报':data.user?.role==='MANAGER'?'每日核验':'数据核验',
  };
  const mobileFocus=availableEntries.find(entry=>entry.path===(data.user?.role==='MANAGER'?managerMobileFocus:'/tasks'));
  const mobilePrimaryMenu=[homeItem,reportShortcut,...(mobileFocus?[{key:mobileFocus.path,icon:mobileFocus.icon,label:mobileFocus.label}]:[])];
  const mobileBadgeCount=(key:string)=>{if(key==='/daily-reports')return data.user?.role==='OPERATOR'?(data.dailyReports.some(report=>report.userId===data.user?.id&&report.date===dayjs().format('YYYY-MM-DD'))?0:1):data.dailyReports.filter(report=>report.status!=='APPROVED').length;if(key==='/tasks')return data.tasks.filter(task=>task.assigneeId===data.user?.id&&task.status!=='DONE').length;if(key==='/follow-ups')return data.tasks.filter(task=>task.status==='SUBMITTED').length;return 0;};
  const openDailyBriefing=()=>window.dispatchEvent(new Event('zhenye:open-daily-briefing'));
  const briefingTeam=data.effectiveness?.teams.find(team=>team.teamId===data.user?.teamId)??data.effectiveness?.teams[0];
  const briefingMonthlyByMember=data.monthlyMembers??(briefingTeam?Object.fromEntries(briefingTeam.members.map(member=>[member.memberId,member.values])):undefined);
  if (data.loading)
    return (
      <div className="loading">
        <Spin size="large" />
        <span>正在进入工作台</span>
      </div>
    );
  if (data.error || !data.user)
    return (
      <main className="login-page">
        <section className="login-card">
          <Typography.Title level={2}>暂时无法进入工作台</Typography.Title>
          <Typography.Paragraph>{data.error}</Typography.Paragraph>
          <Button type="primary" onClick={() => void logout()}>
            退出并更换账号
          </Button>
        </section>
      </main>
    );
  return (
    <><PwaUpdatePrompt/><Layout className="shell">
      <Header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-label="全站运营工作台"><img src="/pwa-icon.svg" alt="" aria-hidden="true" /></div>
          <div>
            <b>全站运营工作台</b>
            <small>让工具创造结果</small>
          </div>
        </div>
        <Space className="user-actions" size={12}>
          <DepartmentTeamSwitcher user={data.user!} teamName={data.teams.find(team=>team.id===data.user?.departmentTeamId)?.name}/>
          {(data.user!.role==='MANAGER'||data.user!.role==='OPERATOR'||isAdminRole(data.user!.role))&&<Button type="text" className="daily-briefing-entry" aria-label="查看新版经营简报" title="查看新版经营简报" icon={<ReadOutlined/>} onClick={openDailyBriefing}/>}
          <NotificationCenter user={data.user!} onChanged={data.refreshDirectory}/>
          <PointsCenter user={data.user!}/>
          {data.user.role==='SUPER_ADMIN'?<Dropdown trigger={['click']} placement="bottomRight" menu={{items:[
            {key:'/battle-steps',label:'作战流程',icon:<ThunderboltOutlined/>},
            {key:'/settings',label:'应用管理',icon:<SettingOutlined/>},
            {key:'/operations',label:'运行保障',icon:<SafetyCertificateOutlined/>},
          ],onClick:({key})=>nav(key)}}>
            <Button className="user-avatar" shape="circle" icon={<SettingOutlined/>} aria-label="系统管理" title="系统管理"/>
          </Dropdown>:<Avatar className="user-avatar" icon={<UserOutlined />} />}
          <div className="user-name">
            <b>{data.user!.name}</b>
            <small>{data.user!.departmentAdmin?'部门超管':data.user!.departmentLead?'部门负责人':roleLabel[data.user!.role]}</small>
          </div>
          {!standalone&&<Button className="install-button" onClick={()=>void install()}>安装到桌面</Button>}
          <Button
            type="text"
            className="logout-button"
            aria-label="退出登录"
            icon={<LogoutOutlined />}
            onClick={() => void logout()}
          >
            <span className="logout-label">退出登录</span>
          </Button>
        </Space>
      </Header>
      <Layout>
        <Sider
          breakpoint="lg"
          width={228}
          collapsedWidth="72"
          collapsible
          collapsed={collapsed}
          onCollapse={setCollapsed}
          onBreakpoint={setMobile}
          trigger={null}
          className="sidebar"
        >
          <button className="sidebar-collapse" type="button" aria-label={collapsed?'展开导航':'收起导航'} title={collapsed?'展开导航':'收起导航'} onClick={()=>setCollapsed(value=>!value)}>{collapsed?<MenuUnfoldOutlined/>:<><MenuFoldOutlined/><span>收起导航</span></>}</button>
          <Menu className="workspace-navigation" mode="inline" inlineIndent={18}
            selectedKeys={selectedKeys} items={[homeItem,...directionMenu]}
            {...(!collapsed?{openKeys,onOpenChange:changeOpenNavigation}:{})}
            onClick={({key})=>nav(key)}/>
          <div className="workspace-version" title="版本目标 1.0">{!collapsed&&<span>版本目标</span>}<b>1.0</b></div>
        </Sider>
        <Content className="content">
          {loc.pathname!=='/'&&!data.configurationReady?<div className="page"><FeedbackState kind="loading" title="正在读取工作台配置"/></div>:
          <Suspense fallback={<div className="page"><FeedbackState kind="loading" title="正在打开功能页面" detail="首次打开会加载对应模块"/></div>}>
          <Routes>
            <Route path="/" element={<Home data={data} directions={directions} onOpenDirection={openDirection}/>} />
            <Route path="/workspace/goals/acquisition" element={<AcquisitionDirectionPage key={data.user.id} user={data.user} teamBrand={data.teams.find(team=>team.id===data.user?.teamId)?.brand}/>}/>
            <Route path="/apps" element={canViewFeature(data.user,'APPS')?<AppsPage apps={data.apps}/>:<Navigate to="/" replace/>} />
            <Route path="/learning" element={canViewFeature(data.user,'LEARNING')?<LearningPage data={data}/>:<Navigate to="/" replace/>} />
            <Route path="/members/:id" element={<MemberProfilePage data={data}/>} />
            <Route
              path="/apps/:id"
              element={canViewFeature(data.user,'APPS')?<EmbeddedApp apps={data.apps} />:<Navigate to="/" replace/>}
            />
            <Route path="/tasks" element={canViewFeature(data.user,'TASKS')?<TasksPage data={data}/>:<Navigate to="/" replace/>} />
            <Route path="/daily-reports" element={<DailyReportsPageV2 data={data}/>} />
            <Route path="/team" element={canViewFeature(data.user,'TEAM')?<TeamPage data={data}/>:<Navigate to="/" replace/>} />
            <Route path="/follow-ups" element={data.user?.role!=='OPERATOR'&&canViewFeature(data.user,'FOLLOW_UPS')?<FollowUpCenterPage data={data}/>:<Navigate to="/" replace/>} />
            <Route path="/metrics" element={canViewFeature(data.user,'METRICS')?<MetricPage data={data}/>:<Navigate to="/" replace/>} />
            <Route path="/dispatch-warnings" element={data.user?<DispatchWarningsPage
              scopeKey={`${data.user.id}:${data.user.role}`} personal={data.user.role==='OPERATOR'&&!data.user.departmentLead}/>:<Navigate to="/" replace/>}/>
            <Route path="/data-center" element={canViewFeature(data.user,'DATA_CENTER')?<DataCenterPage key={reportView??'saved'} data={data} requestedView={reportView}/>:<Navigate to="/" replace/>}/>
            <Route
              path="/settings"
              element={
                data.user?.role === "SUPER_ADMIN" ? (
                  <AppsAdminPage reloadWorkspace={data.reload} teams={data.teams} />
                ) : (
                  <Navigate to="/" replace />
                )
              }
            />
            <Route path="/operations" element={data.user?.role==='SUPER_ADMIN'?<OperationsPage/>:<Navigate to="/" replace/>}/>
            <Route path="/battle-steps" element={data.user?.role==='SUPER_ADMIN'?<BattleStepsAdminPage data={data}/>:<Navigate to="/" replace/>}/>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </Suspense>}
        </Content>
      </Layout>
      {(data.user.role==='MANAGER'||data.user.role==='OPERATOR'||isAdminRole(data.user.role))&&<Suspense fallback={null}><MobileDailyBriefing user={data.user} month={data.selectedMonth} goals={data.goals} members={data.members} monthlyByMember={briefingMonthlyByMember} monthlyLoading={data.refreshing} teamSummary={data.summary} automaticEnabled={loc.pathname==='/'&&!loc.hash}/></Suspense>}
      {mobile&&<><nav className="mobile-nav" aria-label="手机导航">{mobilePrimaryMenu.map((item)=>{const badge=mobileBadgeCount(item.key);return <button key={item.key} className={loc.pathname===item.key||item.key!=='/'&&loc.pathname.startsWith(item.key)?'active':''} onClick={()=>nav(item.key)}>{item.icon}<span>{item.key==='/'?'首页':item.label}</span>{badge>0&&<i className="mobile-nav-badge">{badge>9?'9+':badge}</i>}</button>})}{directionMenu.length>0&&<button type="button" className={!mobilePrimaryMenu.some(item=>item.key===activeNavigation.entryKey)&&Boolean(activeNavigation.groupKey)?'active':''} onClick={()=>setMobileMenuOpen(true)}><AppstoreOutlined/><span>更多</span></button>}</nav><Drawer className="mobile-menu-drawer" title="工作方向" placement="bottom" height="auto" open={mobileMenuOpen} onClose={()=>setMobileMenuOpen(false)}>{<Menu className="workspace-navigation" mode="inline" inlineIndent={18} selectedKeys={selectedKeys} items={directionMenu} openKeys={openKeys} onOpenChange={changeOpenNavigation} onClick={({key})=>{setMobileMenuOpen(false);nav(key);}}/>}</Drawer></>}
    </Layout><Modal title="安装全站运营工作台" open={installHelp} footer={<Button type="primary" onClick={()=>setInstallHelp(false)}>知道了</Button>} onCancel={()=>setInstallHelp(false)}><Typography.Paragraph>{window.isSecureContext?'苹果手机请在 Safari 中点击“分享”，选择“添加到主屏幕”；安卓手机请使用浏览器菜单中的“安装应用”或“添加到主屏幕”。':'当前使用的是服务器 IP 和 HTTP，浏览器会限制直接安装。手机端页面已经可以正常使用；配置域名和 HTTPS 后即可正式安装到桌面。'}</Typography.Paragraph></Modal></>
  );
}
