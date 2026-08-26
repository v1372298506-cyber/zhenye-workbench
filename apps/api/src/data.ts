export type Role = 'OPERATOR' | 'MANAGER' | 'SUPER_ADMIN';
export type TaskStatus = 'TODO' | 'SUBMITTED' | 'DONE' | 'REJECTED';

export const company = { id: 'company-1', name: '帧颜' };
export const teams = [
  { id: 'team-1', companyId: company.id, name: '增长一组' },
  { id: 'team-2', companyId: company.id, name: '增长二组' },
];
export const members = [
  { id: 'u-admin', name: '超级管理员', username: 'admin', authSubject: null, crmEmployeeId:null, passwordHash:null, passwordSalt:null, mustChangePassword:true, tokenVersion:0, role: 'SUPER_ADMIN' as Role, teamId: null, active: true },
  { id: 'u-manager', name: '王组长', username: 'manager', authSubject: null, crmEmployeeId:null, passwordHash:null, passwordSalt:null, mustChangePassword:true, tokenVersion:0, role: 'MANAGER' as Role, teamId: 'team-1', active: true },
  { id: 'u-operator', name: '小帧', username: 'operator', authSubject: null, crmEmployeeId: '1836329200961851392', passwordHash:null, passwordSalt:null, mustChangePassword:true, tokenVersion:0, role: 'OPERATOR' as Role, teamId: 'team-1', active: true },
];
export const apps = [
  { id: 'image-ai', name: 'AI 生图', description: '快速生成获客与沟通素材', icon: 'PictureOutlined', url: 'https://image.grsai.ai/', openMode: 'EMBED', roles: ['OPERATOR','MANAGER','SUPER_ADMIN'] as Role[], teamIds: [], sort: 1, enabled: true },
  { id: 'chat-helper', name: '聊天辅助', description: '沟通建议与话术辅助', icon: 'MessageOutlined', url: 'http://47.100.82.52:8000/', openMode: 'NEW_TAB', roles: ['OPERATOR','MANAGER','SUPER_ADMIN'] as Role[], teamIds: [], sort: 2, enabled: true },
  { id: 'lead-ai', name: 'AI 自动获客', description: '自动化获客工具入口', icon: 'ThunderboltOutlined', url: 'http://47.109.27.37/login', openMode: 'NEW_TAB', roles: ['OPERATOR','MANAGER','SUPER_ADMIN'] as Role[], teamIds: [], sort: 3, enabled: true },
];
export const metrics = [
  { id: 'm-leads', code: 'valid_leads', name: '有效客户', unit: '人', crmField: 'valid_customer_count', enabled: true },
  { id: 'm-deal-customers', code: 'deal_customers', name: '成交客户', unit: '人', crmField: 'deal_customers', enabled: true },
  { id: 'm-gmv', code: 'gmv', name: '成交金额', unit: '元', crmField: 'gmv', enabled: true },
];
export const goals = [
  { id: 'g1', month: '2026-08', scope: 'USER', userId: 'u-operator', teamId: null, metricCode: 'valid_leads', target: 120 },
  { id: 'g2', month: '2026-08', scope: 'USER', userId: 'u-operator', teamId: null, metricCode: 'gmv', target: 100000 },
  { id: 'g3', month: '2026-08', scope: 'TEAM', userId: null, teamId: 'team-1', metricCode: 'gmv', target: 500000 },
];
export const dailyGoals: Array<{id:string;date:string;userId:string;target:number;creatorId:string;createdAt:string}> = [];
export const battleSteps = [
  { id:'battle-target', title:'确认今日目标', description:'确认今天需要完成的有效客资目标', completionType:'DAILY_GOAL', metricCode:null, threshold:1, actionType:'NONE', appId:null, teamIds:[] as string[], sort:1, enabled:true },
  { id:'battle-acquire', title:'启动获客', description:'使用获客工具完成第一批客资入库', completionType:'METRIC', metricCode:'total_customers', threshold:1, actionType:'APP', appId:'lead-ai', teamIds:[], sort:2, enabled:true },
  { id:'battle-qualify', title:'筛选有效客资', description:'判断需求并用聊天辅助推进沟通', completionType:'METRIC', metricCode:'valid_leads', threshold:1, actionType:'APP', appId:'chat-helper', teamIds:[], sort:3, enabled:true },
  { id:'battle-dispatch', title:'推进首次派单', description:'把有效客户推进到明确项目和机构', completionType:'METRIC', metricCode:'dispatch_customers', threshold:1, actionType:'APP', appId:'chat-helper', teamIds:[], sort:4, enabled:true },
  { id:'battle-tasks', title:'完成今日待办', description:'处理并闭环今天分配给你的任务', completionType:'TASKS_CLOSED', metricCode:null, threshold:1, actionType:'TASKS', appId:null, teamIds:[], sort:5, enabled:true },
];
export const tasks: Array<{id:string;title:string;description:string;assigneeId:string;creatorId:string;teamId:string|null;dueAt:string;requiresApproval:boolean;status:TaskStatus;submittedAt?:string;completedAt?:string}> = [
  { id: 't1', title: '完成今日30个有效触达', description: '完成后填写获客记录', assigneeId: 'u-operator', creatorId: 'u-manager', teamId: 'team-1', dueAt: '2026-08-25T18:00:00+08:00', requiresApproval: false, status: 'TODO' },
  { id: 't2', title: '复盘本周未成交客户', description: '提交3个典型案例供组长验收', assigneeId: 'u-operator', creatorId: 'u-manager', teamId: 'team-1', dueAt: '2026-08-26T18:00:00+08:00', requiresApproval: true, status: 'TODO' },
];
