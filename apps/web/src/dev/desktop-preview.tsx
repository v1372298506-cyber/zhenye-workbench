import {createPointsPreview} from './points-preview';
/** Development-only, in-memory fixtures. No server, CRM request or persistent business data. */
import dayjs from 'dayjs';
import {newcomerInfo} from '../newcomer';
import './visual-skins.css';
import type {Role,User,Team,Department,ManagerDashboard,Summary,Goal,DailyReport,Task,FollowUpCenter,LeaveRequest} from '../types';
export const previewRoles:Role[]=['OPERATOR','MANAGER','SUPER_ADMIN','ZHENYAN_ADMIN','YEMEI_ADMIN'];
const date=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function installDesktopPreview(){
  const params=new URLSearchParams(location.search),requested=params.get('role') as Role;
  const role=previewRoles.includes(requested)?requested:'MANAGER';
  const skins={purple:'紫白',navy:'深蓝雾白',green:'墨绿暖白',graphite:'石墨灰暖白'} as const;
  const requestedSkin=params.get('skin');const previousSkin=sessionStorage.getItem('workbench-preview-skin');
  const skin=(requestedSkin&&requestedSkin in skins?requestedSkin:previousSkin&&previousSkin in skins?previousSkin:'purple') as keyof typeof skins;
  document.documentElement.dataset.previewSkin=skin;sessionStorage.setItem('workbench-preview-skin',skin);
  const skinUrl=(value:string)=>{const next=new URL(location.href);next.searchParams.set('preview','desktop');next.searchParams.set('role',role);next.searchParams.set('skin',value);return `${next.pathname}${next.search}`;};
  const scenario=params.get('scenario')??'normal';
  const currentDate=date(),yesterday=dayjs(currentDate).subtract(1,'day').format('YYYY-MM-DD'),month=currentDate.slice(0,7),now=new Date().toISOString();
  const previewWarningId=`dispatch-warning:${yesterday}:demo:LOW_7`;
  const viewedWarnings=new Set<string>();
  const teams:Team[]=[{id:'demo-t1',companyId:'demo',name:'示例进取组',brand:'ZHENYAN',departmentId:'demo-department'},{id:'demo-t2',companyId:'demo',name:'示例向阳组',brand:'YEMEI'}];
  const departments:Department[]=[{id:'demo-department',name:'示例一部',brand:'ZHENYAN',headMemberId:null}];
  if(scenario==='team-directory'){
    departments[0].headMemberId='demo-m0';
    departments.push(
      {id:'demo-department-2',name:'示例二部',brand:'ZHENYAN',headMemberId:'demo-m4'},
      {id:'demo-department-3',name:'示例运营部',brand:'YEMEI',headMemberId:'demo-m6'},
    );
    const moreTeams=[
      {name:'星火运营组',brand:'ZHENYAN',departmentId:'demo-department'},
      {name:'新程内容组',brand:'ZHENYAN',departmentId:'demo-department'},
      {name:'启航增长组',brand:'ZHENYAN',departmentId:'demo-department-2'},
      {name:'青禾拓展组',brand:'ZHENYAN',departmentId:'demo-department-2'},
      {name:'远山项目组',brand:'YEMEI',departmentId:'demo-department-3'},
      {name:'飞鸟内容组',brand:'YEMEI',departmentId:'demo-department-3'},
      {name:'拾光运营组',brand:'ZHENYAN'},
    ] satisfies Array<Pick<Team,'name'|'brand'|'departmentId'>>;
    teams.push(...moreTeams.map((team,index)=>({...team,id:`demo-t${index+3}`,companyId:'demo'})));
  }
  const base={active:true,mustChangePassword:false,permissions:[],joinedAt:'2026-07-01T00:00:00Z',joinedAtSource:'MANUAL' as const,employmentStatus:'IN_SERVICE' as const,leftAt:null,managerAssignedAt:null};
  const names=['陈桐','林夏','周宁','许晴','唐辰','沈禾','宋悦','叶青','方圆','苏黎','陆遥','季安'];
  const managerNames=['甲','乙','丙','丁','戊','己','庚','辛','壬'];
  const members:User[]=teams.flatMap((team,ti)=>[{...base,id:`demo-m${ti}`,name:`示例组长${managerNames[ti]}`,username:`demo-manager-${ti}`,crmEmployeeId:`demo-crm-m${ti}`,role:'MANAGER' as const,teamId:team.id},...names.map((name,index)=>({...base,id:`demo-u${ti}-${index}`,name:`示例${name}`,username:`demo-member-${ti}-${index}`,crmEmployeeId:`demo-crm-${ti}-${index}`,role:'OPERATOR' as const,teamId:team.id,joinedAt:index===11?`${month}-08T00:00:00Z`:base.joinedAt}))]);
  if(scenario==='team-directory'){
    for(const index of [0,1,2,3]){
      const member=members.find(item=>item.id===`demo-u${index}-9`)!;
      member.active=false;
      member.employmentStatus='LEFT';
      member.leftAt=`${month}-05T00:00:00Z`;
    }
  }
  const user:User=role==='OPERATOR'?members[1]:role==='MANAGER'?members[0]:{...base,id:'demo-admin',name:role==='SUPER_ADMIN'?'示例超级管理员':'示例管理员',username:'demo-admin',crmEmployeeId:null,teamId:null,role};
  if(role==='MANAGER')user.ownManagerTeamId=user.teamId;
  const managedDepartments=departments.filter(department=>department.headMemberId===user.id);
  if(managedDepartments.length){
    user.departmentLead=true;
    user.departmentAdmin=true;
    user.departmentBrand=managedDepartments[0].brand;
  }
  if(scenario==='limited')user.permissions=['HOME_PERSONAL_DIMENSIONS','HOME_PERSONAL','HOME_REPORTS'];
  const allowedTeams=role==='SUPER_ADMIN'?teams:role==='YEMEI_ADMIN'?teams.filter(team=>team.brand==='YEMEI'):
    role==='ZHENYAN_ADMIN'?teams.filter(team=>team.brand==='ZHENYAN'):[teams[0]];
  const allowedMembers=role==='OPERATOR'?[user]:members.filter(member=>allowedTeams.some(team=>team.id===member.teamId));
  const leaveRecords:LeaveRequest[]=allowedMembers.flatMap(member=>{
    if(member.employmentStatus!=='LEFT'||!member.leftAt)return [];
    const reviewedAt=member.leftAt;
    return [{id:`demo-leave-${member.id}`,memberId:member.id,teamId:member.teamId!,requestedBy:'demo-admin',
      leaveDate:reviewedAt.slice(0,10),status:'APPROVED',submittedAt:reviewedAt,reviewerId:'demo-admin',reviewedAt,reviewNote:null,
      memberName:member.name,memberUsername:member.username,requesterName:'示例超级管理员',reviewerName:'示例超级管理员'}];
  });
  const values=(factor=1)=>({total_customers:Math.round(936*factor),valid_leads:Math.round(828*factor),dispatch_customers:Math.round(564*factor),first_dispatch_customers:Math.round(450*factor),dispatch_rate:Math.round(450/936*10000)/100,new_customer_dispatch_customers:Math.round(462*factor),deal_customers:Math.max(1,Math.round(36*factor)),dispatch_deal_customers:Math.round(23*factor),deal_orders:Math.max(1,Math.round(42*factor)),gmv:Math.round(596400*factor)});
  const summary=(m=month,factor=1):Summary=>({month:m,source:'CRM_GATEWAY',syncStatus:scenario==='crm-error'?'STALE':'SUCCESS',syncedAt:now,warning:scenario==='crm-error'?'演示：CRM 暂时无法读取，其他工作台记录仍可使用。':undefined,values:values(factor)});
  const goals:Goal[]=[...allowedMembers.flatMap((member,index)=>['valid_leads','dispatch_customers','gmv'].map((code,i)=>({id:`demo-g-${index}-${code}`,month,scope:'USER' as const,userId:member.id,teamId:member.teamId,metricCode:code,target:[95,65,75000][i]}))),...allowedTeams.flatMap(team=>['valid_leads','dispatch_customers','gmv'].map((code,i)=>({id:`demo-tg-${team.id}-${code}`,month,scope:'TEAM' as const,userId:null,teamId:team.id,metricCode:code,target:[1200,800,950000][i]})))];
  const reportDays=new Map<string,DailyReport[]>();
  const reports=(d:string):DailyReport[]=>{if(d==='all')return [0,1,2].flatMap(offset=>reports(dayjs(yesterday).subtract(offset,'day').format('YYYY-MM-DD')));if(!reportDays.has(d))reportDays.set(d,allowedMembers.filter((_,index)=>index%5!==2&&scenario!=='missing').map((member,index)=>({id:`demo-r-${member.id}-${d}`,date:d,userId:member.id,memberName:member.name,accountCount:5+index%4,activeAccounts:5+index%4,privateMessages:80+index*9,status:index%3===0?'PENDING':index===4?'NEEDS补充':'APPROVED',updatedAt:now,createdAt:now,crmBound:true,crmLeads:3+index%5,qualityRate:4.5,reviewNote:index===4?'请补充当日账号说明':'',evidenceNote:index===4?'已整理账号情况，等待补充':'当日运营记录已整理。',accountDetails:Array.from({length:3+index%4},(_,account)=>({id:`demo-account-${account}`,account:`示例运营号 ${account+1}`,profileUrl:'https://example.com',platform:account%2?'小红书':'抖音',status:'NORMAL',privateMessages:20+account*4,contentCount:2+account%3}))})));return reportDays.get(d)!;};
  const people=allowedMembers.filter(member=>member.role==='OPERATOR');
  let demoTasks:Task[]=Array.from({length:9},(_,i)=>({id:`demo-task-${i}`,title:['完成账号主页检查','整理昨日私信反馈','复盘低转化话术','补充日报账号说明','整理本周优质内容'][i%5],description:'明确执行步骤：核对当前账号资料，记录发现的问题，并整理改进后的结果供组长验收。此处为本地演示。',assigneeId:(people[i%people.length]??user).id,creatorId:members[0].id,teamId:(people[i%people.length]??user).teamId,dueAt:dayjs(now).add(i%3===0?-1:i%3,'day').toISOString(),requiresApproval:true,status:(['TODO','SUBMITTED','TODO','REJECTED','DONE'] as const)[i%5],followUpId:i%3===0?`demo-follow-${i}`:null}));
  const followRows:FollowUpCenter['rows']=Array.from({length:5},(_,i)=>{const member=people[i%people.length]??user;return {id:`demo-follow-${i}`,memberId:member.id,memberName:member.name,managerId:members[0].id,managerName:members[0].name,teamId:member.teamId??teams[0].id,teamName:teams.find(team=>team.id===member.teamId)?.name??'示例团队',dimension:i%2?'PRIVATE_MESSAGES':'ACCOUNT_COUNT',baselineValue:i%2?60:4,targetValue:i%2?90:6,benchmarkValue:i%2?80:5,status:i===1?'RED':i===3?'GREEN':'YELLOW',submissionStatus:null,evidenceUrl:null,sourceAlertStateId:null,submittedAt:null,submissionNote:null,submissionEvidenceUrl:null,reviewedAt:null,reviewNote:null,redAt:null,resolvedAt:null,updatedAt:now,note:'【发现的问题】当前执行量低于约定目标\n【约定动作】梳理账号并优化私信动作\n【组员承诺】按约定完成并反馈结果',dueAt:dayjs(now).add(i===1?-1:1,'day').toISOString(),createdAt:dayjs(now).subtract(2,'day').toISOString(),...(i===1?{redAt:dayjs(now).subtract(1,'day').toISOString()}:{}),...(i===3?{resolvedAt:now}:{}),tasks:demoTasks.filter(task=>task.assigneeId===member.id)} as FollowUpCenter['rows'][number];});

  const rows=(d:string,roster=allowedMembers.filter(member=>member.role==='OPERATOR')):ManagerDashboard['rows']=>roster.map((member,i)=>({memberId:member.id,name:member.name,accountCount:5+i%4,privateMessages:90+i*7,totalCustomers:3+i%5,validLeads:2+i%5,dispatchCustomers:2+i%3,firstDispatchCustomers:1+i%2,dailyLeadTarget:4,conversionRate:Math.round((3.6+i*.2)*100)/100,daysInRole:60+i,newcomer:{isNewcomer:i===11,dayNumber:i===11?21:80,label:i===11?'新人 · 成长期':''},tenureStage:'STEADY',tenureBenchmark:{memberCount:12,accountAverage:7,privateMessageAverage:100,customerAverage:5,conversionRate:4},light:i%4===0?'RED':i%4===1?'YELLOW':i%4===2?'GRAY':'GREEN',dataStatus:i%5===1||scenario==='missing'?'MISSING_REPORT':i===7?'ON_LEAVE':'COMPLETE',onLeave:i===7,vacationNote:i===7?'已安排调休':null,crmBound:true,crmReadable:scenario!=='crm-error',syncStatus:scenario==='crm-error'?'STALE':'SUCCESS',alerts:i%4<2?[{dimension:'ACCOUNT_COUNT',label:'账号数量',currentValue:5+i%4,benchmarkValue:7,suggestedTarget:6+i%4,level:'YELLOW',ruleVersion:1,reason:'当前账号数量低于团队参考，建议明确新增账号的行动与时间。',sourceDate:d,source:'DEMO',alertStateId:`demo-alert-${i}`,consecutiveAbnormal:2,consecutiveRecovery:0,disposition:'ACTIVE'}]:[],followUps:[],speechQuality:'NO_DATA',reportUpdatedAt:i%5===1||scenario==='missing'?null:now,reportStatus:i%5===1||scenario==='missing'?null:i%3===0?'PENDING':'APPROVED'}));
  const dashboard=(d:string)=>({date:d,teamId:user.teamId??teams[0].id,benchmarks:{accountAverage:7,privateMessageAverage:100,teamAverageConversion:4},tenureBenchmarks:{},teamAverageConversion:4,rows:rows(d)});
  const pointPreview=createPointsPreview(user,members,teams);
  let demoApps=[{id:'demo-app-1',name:'示例应用一',description:'用于预览应用管理交互',icon:'AppstoreOutlined',url:'https://example.com',openMode:'NEW_TAB',roles:['OPERATOR','MANAGER','SUPER_ADMIN'],teamIds:[],sort:1,enabled:true},{id:'demo-app-2',name:'示例应用二',description:'可以尝试删除此演示入口',icon:'PictureOutlined',url:'https://example.org',openMode:'EMBED',roles:['SUPER_ADMIN'],teamIds:[],sort:2,enabled:false}];
  const nativeFetch=window.fetch.bind(window);
  const apiBase=new URL(import.meta.env.VITE_API_BASE??'/api',location.origin);
  const apiPrefix=`${apiBase.pathname.replace(/\/$/,'')}/`;
  window.fetch=async(input,init)=>{
    const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,location.origin);
    if(url.origin!==apiBase.origin||!url.pathname.startsWith(apiPrefix))return nativeFetch(input,init);
    const path=url.pathname.slice(apiPrefix.length-1),q=url.searchParams,d=q.get('date')??yesterday,m=q.get('month')??month,teamId=q.get('teamId')??user.teamId??teams[0].id;
    const method=(init?.method??(input instanceof Request?input.method:'GET')).toUpperCase();
    let payload:unknown;
    const submitted=typeof init?.body==='string'?JSON.parse(init.body):init?.body instanceof FormData?Object.fromEntries(init.body.entries()):{};
    if(path.startsWith('/points'))payload=pointPreview(path,method,q,submitted);
    else if(path==='/admin/leave-requests'&&method==='GET')payload=leaveRecords;
    else if(method==='POST'&&/^\/admin\/members\/[^/]+\/confirm-leave$/.test(path)){
      const member=allowedMembers.find(item=>item.id===path.split('/')[3]);
      if(role!=='SUPER_ADMIN')payload={error:'FORBIDDEN'};
      else if(submitted.confirmed!==true)payload={error:'LEAVE_CONFIRMATION_REQUIRED'};
      else if(!member?.teamId||member.employmentStatus==='LEFT')payload={error:'INVALID_LEAVE_MEMBER'};
      else {
        const reviewedAt=new Date().toISOString();
        const record:LeaveRequest={id:`demo-leave-${member.id}`,memberId:member.id,teamId:member.teamId,
          leaveDate:submitted.leaveDate,requestedBy:user.id,reviewerId:user.id,submittedAt:reviewedAt,reviewedAt,
          status:'APPROVED',reviewNote:'总超管直接确认离职',memberName:member.name,memberUsername:member.username,
          requesterName:user.name,reviewerName:user.name};
        Object.assign(member,{employmentStatus:'LEFT',active:false,leftAt:`${record.leaveDate}T00:00:00+08:00`});
        leaveRecords.unshift(record);
        payload={...record,member};
      }
    }
    else if(path==='/departments')payload=departments.filter(item=>role==='SUPER_ADMIN'||allowedTeams.some(team=>team.departmentId===item.id)||item.brand===role.replace('_ADMIN',''));
    else if(path==='/departments/managed-teams')payload=teams.flatMap(team=>{
      const department=managedDepartments.find(item=>item.id===team.departmentId&&item.brand===team.brand);
      return department?[{id:team.id,name:team.name,departmentName:department.name}]:[];
    });
    else if(role==='SUPER_ADMIN'&&((method==='POST'&&path==='/admin/departments')||(method==='PATCH'&&path.startsWith('/admin/departments/')))){
      const existing=departments.find(item=>item.id===path.split('/')[3]);
      const department:Department={id:existing?.id??crypto.randomUUID(),brand:existing?.brand??submitted.brand,name:submitted.name,headMemberId:submitted.headMemberId??null};
      if(existing)Object.assign(existing,department);else departments.push(department);
      const selected=new Set<string>(submitted.teamIds??[]);
      for(const team of teams)if(selected.has(team.id))team.departmentId=department.id;else if(team.departmentId===department.id)team.departmentId=null;
      payload=department;
    }
    else if(role==='SUPER_ADMIN'&&((method==='POST'&&path==='/admin/teams')||(method==='PATCH'&&path.startsWith('/admin/teams/')))){
      const existing=teams.find(item=>item.id===path.split('/')[3]);
      const team:Team={id:existing?.id??crypto.randomUUID(),companyId:'demo',brand:submitted.brand??existing?.brand,name:submitted.name,departmentId:submitted.departmentId??null};
      if(existing)Object.assign(existing,team);else teams.push(team);
      payload=team;
    }
    else if(path==='/admin/apps'&&method==='GET')payload=demoApps;
    else if(path.startsWith('/admin/apps/')&&method==='DELETE'){demoApps=demoApps.filter(item=>item.id!==path.split('/').pop());payload={success:true};}
    else if(method==='PATCH'&&/^\/daily-reports\/[^/]+\/review$/.test(path)){const id=path.split('/')[2];let found:DailyReport|undefined;for(const list of reportDays.values()){const item=list.find(row=>row.id===id);if(item){item.status=submitted.status;item.reviewNote=submitted.reviewNote;item.reviewedAt=new Date().toISOString();found=item;}}payload=found??{error:'REPORT_NOT_FOUND'};}
    else if(method==='POST'&&path==='/tasks'){const task={...submitted,id:`demo-task-added-${Date.now()}`,creatorId:user.id,teamId:user.teamId,status:'TODO'} as Task;demoTasks=[task,...demoTasks];payload=task;}
    else if(method==='PATCH'&&/^\/tasks\/[^/]+\/(submit|approve|reject)$/.test(path)){const id=path.split('/')[2],action=path.split('/')[3],item=demoTasks.find(task=>task.id===id);if(item){item.status=action==='approve'?'DONE':action==='reject'?'REJECTED':item.requiresApproval?'SUBMITTED':'DONE';payload=item;}else payload={error:'TASK_NOT_FOUND'};}
    else if(method==='DELETE'&&/^\/tasks\/[^/]+$/.test(path)){demoTasks=demoTasks.filter(task=>task.id!==path.split('/')[2]);payload={ok:true};}
    else if(method==='POST'&&path==='/management-follow-ups/refresh')payload={syncStatus:'SUCCESS',checkedAt:new Date().toISOString()};
    else if(path==='/notifications/dispatch-warnings/view'&&method==='PATCH'){
      if(submitted.id===previewWarningId){viewedWarnings.add(previewWarningId);payload={viewed:true};}
      else payload={error:'NOT_FOUND'};
    }
    else if(method!=='GET'&&path!=='/metrics/manager-dashboard/refresh')return new Response(JSON.stringify({message:'本地预览不支持此保存操作，真实数据不会改变。'}),{status:400,headers:{'Content-Type':'application/json'}});
    else if(path==='/learning/modules'||path==='/learning/submissions'||path==='/admin/learning/modules')payload=[];
    else if(path==='/learning-library/options')payload={categories:[{code:'PRIVATE_MESSAGE',label:'私信分享'},{code:'CONTENT_SHARING',label:'内容分享'},{code:'DAILY_LEAD_TOP',label:'每日客资 TOP 分享'},{code:'CONSULTATION_FEEDBACK',label:'咨询反馈总结分享'}],forms:[{code:'TEXT',label:'纯文字'},{code:'IMAGE_TEXT',label:'图文'},{code:'VIDEO',label:'视频'}],scopes:[{code:'SHARED',label:'共享资料'}],writableScopes:[],writableScope:null,choosesBrandScope:false,publishesDirectly:false,limits:{maxImages:12,maxImageBytes:12000000,maxVideos:1,maxVideoBytes:100000000,maxTextChars:50000},canReview:false,canManageCollections:false};
    else if(path==='/learning-library/collections')payload={items:[{id:'demo-collection',brandScope:'SHARED',title:'示例 · 私信获客合集',description:'从开场到反馈的学习资料。',itemCount:2,coverUrl:null,sort:1,createdAt:now,updatedAt:now}]};
    else if(path==='/learning-library/resources'||/^\/learning-library\/resources\/demo-library-\d+$/.test(path)){const sample=['私信开场的几个思路','内容选题与日常复盘','优秀客资案例分享','咨询后如何跟进成交'].map((title,i)=>({id:`demo-library-${i}`,brandScope:'SHARED',status:'PUBLISHED',category:['PRIVATE_MESSAGE','CONTENT_SHARING','DAILY_LEAD_TOP','CONSULTATION_FEEDBACK'][i],form:'TEXT',title:`示例 · ${title}`,summary:'演示资料，用于体验搜索、分类与阅读。',tags:['示例','经验'],publishedAt:now,updatedAt:now,authorId:members[0].id,statisticDate:null,reviewNote:null,hasCover:false,favorited:i===0,revisionVersion:1}));if(path==='/learning-library/resources'){const list=sample.filter(item=>(!q.get('q')||`${item.title} ${item.summary} ${item.tags.join(' ')}`.includes(q.get('q')!))&&(!q.has('category')||q.getAll('category').includes(item.category))&&(!q.get('form')||item.form===q.get('form'))&&(!q.get('collectionId')||['demo-library-0','demo-library-1'].includes(item.id)));payload={items:list,total:list.length};}else payload={...sample.find(item=>item.id===path.split('/').pop()),bodyUrl:null,coverUrl:null,media:[],isAuthor:false,canEdit:false,canReview:false,canArchive:false,canProposeShared:false,canPromoteShared:false,canHardDelete:false,sensitiveHints:[]};}
    else if(path==='/me')payload=user;
    else if(path==='/teams')payload=allowedTeams;
    else if(path==='/members')payload=allowedMembers;
    else if(path==='/goals')payload=goals;
    else if(path==='/metric-definitions')payload=['total_customers','valid_leads','dispatch_customers','gmv'].map((code,i)=>({id:code,code,name:['录入客户','有效客资','派单客户','成交金额'][i],unit:i===3?'元':'人'}));
    else if(path==='/apps'||path==='/battle-steps'||path==='/operating-accounts'||path==='/management-follow-ups')payload=[];
    else if(path==='/tasks')payload=demoTasks;
    else if(path==='/daily-reports')payload=reports(d);
    else if(path==='/daily-goals')payload=allowedMembers.map(member=>({id:`demo-dg-${member.id}`,date:d,userId:member.id,target:4,creatorId:members[0].id,createdAt:now}));
    else if(path==='/management-reviews')payload=[{id:'demo-review',date:currentDate,managerId:user.id,teamId:user.teamId,issueSummary:'示例：关注账号与日报缺口',actions:'示例：逐人确认下一步动作',followUpMemberIds:[],tomorrowPlan:'示例：核对执行结果',submittedAt:now,updatedAt:now}];
    else if(path==='/member-vacations')payload=[{id:'demo-vacation',memberId:people[7]?.id,memberName:people[7]?.name,date:q.get('startDate')??yesterday,note:'已安排调休'}];
    else if(path==='/management-follow-ups/center'){const selected=followRows.filter(row=>(!q.get('teamId')||row.teamId===q.get('teamId'))&&(!q.get('memberId')||row.memberId===q.get('memberId'))&&(!q.get('status')||row.status===q.get('status'))&&(!q.get('dimension')||row.dimension===q.get('dimension')));payload={metrics:{total:selected.length,yellow:selected.filter(row=>row.status==='YELLOW').length,red:selected.filter(row=>row.status==='RED').length,green:selected.filter(row=>row.status==='GREEN').length,detected:5,handled:4,responseRate:80,onTimeResolutionRate:75,redEliminationRate:50,averageResolutionHours:16},rows:selected};}
    else if(path==='/management-alert-rules')payload=[];
    else if(path==='/management-follow-ups/manager-ranking')payload={rows:[]};
    else if(path==='/metrics/dispatch-warnings'){
      const personal=role==='OPERATOR'&&!user.departmentLead;
      const accessible=allowedTeams;
      const selected=accessible.filter(team=>(!q.has('brand')||team.brand===q.get('brand'))
        &&(!q.has('departmentId')||team.departmentId===q.get('departmentId'))&&(!q.has('teamId')||team.id===q.get('teamId')));
      const catalog={teams:personal?[]:accessible,
        departments:personal?[]:departments.filter(department=>accessible.some(team=>team.departmentId===department.id))};
      if(q.get('section')==='overtime'){
        const requestedPage=Math.max(1,Number(q.get('page'))||1),pageSize=10;
        const selectedMembers=allowedMembers.filter(member=>member.role==='OPERATOR'&&member.active&&selected.some(team=>team.id===member.teamId));
        const startDate=dayjs(yesterday).subtract(1,'day').format('YYYY-MM-DD');
        const rows=selectedMembers.map((member,index)=>{
          const dayNumber=newcomerInfo(member.joinedAt,currentDate)?.dayNumber??null;
          const target=dayNumber===null||dayNumber<15?null:dayNumber>=22?5:4;
          const firstDispatchCustomers=target!==null&&scenario!=='crm-error'?3+index%4:null;
          const highStarCustomers=firstDispatchCustomers===null?null:index%4;
          return {memberId:member.id,name:member.name,teamName:selected.find(team=>team.id===member.teamId)?.name,
            dayNumber,target,firstDispatchCustomers,highStarCustomers,
            period:target===null?null:{startDate,endDate:yesterday,workdays:[startDate,yesterday]},
            status:dayNumber!==null&&dayNumber<15?'NOT_REQUIRED':firstDispatchCustomers===null?'PENDING':
              firstDispatchCustomers>=target!||(highStarCustomers??0)>=3?'EXEMPT':'BELOW_THRESHOLD'};
        });
        const status=q.get('status');
        const matching=status?rows.filter(row=>row.status===status):rows;
        const page=Math.min(requestedPage,Math.max(1,Math.ceil(matching.length/pageSize)));
        payload={...catalog,section:'overtime',date:currentDate,page,pageSize,total:matching.length,
          rows:matching.slice((page-1)*pageSize,page*pageSize),pendingCount:rows.filter(row=>row.status==='PENDING').length};
      } else {
        const warnings=selected.flatMap(team=>allowedMembers.filter(member=>member.teamId===team.id&&member.role==='OPERATOR'&&member.active)
          .slice(0,3).map((member,index)=>({memberId:member.id,name:member.name,teamId:team.id,teamName:team.name,brand:team.brand,
            kinds:index===0?['YESTERDAY','MISSED_2','LOW_7']:index===1?['YESTERDAY','MISSED_3']:['LOW_7'],
            yesterday:index===1?0:2,target:3,missedDays:index<2?index+2:0,sevenDayCount:index===1?10:7-index,
            tenure:newcomerInfo(index===0?dayjs(currentDate).subtract(11,'day').format('YYYY-MM-DD'):member.joinedAt,currentDate),
            ...(index===0?{monthlyDispatchGoal:{actual:46,target:45}}:{}),...(index===2?{onLeave:true}:{})})));
        payload={...catalog,date:yesterday,startDate:dayjs(yesterday).subtract(6,'day').format('YYYY-MM-DD'),
          rows:scenario==='crm-error'?[]:warnings,pendingMembers:scenario==='crm-error'?(personal?1:2):0,pendingTeams:0};
      }
    }
    else if(path==='/notifications')payload={items:[...(['OPERATOR','MANAGER','ZHENYAN_ADMIN','YEMEI_ADMIN'].includes(role)&&allowedTeams.length&&!viewedWarnings.has(previewWarningId)?[{
      id:previewWarningId,kind:'DISPATCH_WARNING',createdAt:now,pending:true,title:'近 7 天首次派单不超过 7 人',
      detail:role==='OPERATOR'?'你近 7 天首次派单 7 人。':`${allowedTeams[0].name}有 2 人符合提醒条件`,status:'PENDING',
      actionPath:`/dispatch-warnings?${new URLSearchParams(role==='OPERATOR'?{kind:'LOW_7'}:{teamId:allowedTeams[0].id,kind:'LOW_7'})}`,
    }]:[]),{id:'demo-notification-1',kind:'MANAGEMENT_FOLLOW_UP',createdAt:now,pending:true,title:'成员跟进需要处理',detail:'示例成员的账号改善目标即将到期，请查看约定动作。',status:'YELLOW',actionPath:role==='OPERATOR'?'/tasks':'/follow-ups'},{id:'demo-notification-2',kind:'FOLLOW_UP_SUBMISSION',createdAt:now,pending:true,title:'执行结果待验收',detail:'成员已提交行动结果，请查看任务。',status:'YELLOW',actionPath:'/tasks'},{id:'demo-notification-3',kind:'MANAGEMENT_FOLLOW_UP',createdAt:now,pending:false,title:'一项管理跟进已闭环',detail:'成员达到约定目标，跟进已完成。',status:'GREEN',actionPath:role==='OPERATOR'?'/tasks':'/follow-ups'}]};
    else if(path==='/metrics/member-comparison'&&q.get('section')==='cities'){
      const byTeam=q.get('groupBy')==='team';
      const requested=(q.get(byTeam?'teamIds':'memberIds')??'').split(',');
      payload={section:'cities',values:requested.filter(Boolean).map((id,index)=>{
        const cityNames=['北京市','成都市','香港','上海市','广州市','深圳市','城市待确认'];
        const cityCodes=['110000','510100','810000','310000','440100','440300',null];
        const counts=[30+index,26-index,20,10,7,5,2];
        const coverageCount=counts.reduce((sum,count)=>sum+count,0);
        const cityReport={syncStatus:'SUCCESS',totalDispatchCustomers:coverageCount-10,coverageCount,
          cities:cityNames.map((cityName,i)=>({cityName,cityCode:cityCodes[i],unresolved:i===6,dispatchCustomers:counts[i],
            share:Math.round(counts[i]/coverageCount*10000)/100}))};
        return {[byTeam?'teamId':'memberId']:id,status:'LOADED',cityReport};
      })};
    }
    else if(path==='/metrics/member-comparison' && q.get('groupBy')==='team'){
      const isAdmin=role==='SUPER_ADMIN'||role==='ZHENYAN_ADMIN'||role==='YEMEI_ADMIN';
      const managedTeams=teams.filter(team=>departments.some(department=>department.id===team.departmentId&&department.headMemberId===user.id));
      const compareTeams=(isAdmin?allowedTeams:managedTeams).filter(team=>!q.get('brand')||q.get('brand')==='ALL'||q.get('brand')===team.brand);
      const section=q.get('section')??'performance';
      const requested=new Set((q.get('teamIds')??'').split(','));
      const selected=compareTeams.filter(team=>requested.has(team.id));
      if(!isAdmin&&!managedTeams.length)payload={error:'FORBIDDEN'};
      else if(section==='cycle')payload={section,groupBy:'team',values:selected.map(team=>({
        teamId:team.id,...(scenario==='crm-error'?{days:null,samples:null,syncStatus:'UNAVAILABLE'}
          :{days:5.25+teams.indexOf(team)*2.5,samples:8+teams.indexOf(team),syncStatus:'SUCCESS'}),
      }))};
      else if(section==='history')payload={section,groupBy:'team',values:selected.map(team=>({
        teamId:team.id,startDate:'2026-07-01',endDate:dayjs(q.get('endDate')).startOf('month').subtract(1,'day').format('YYYY-MM-DD'),
        syncStatus:'SUCCESS',warning:null,dispatchCustomerValue:1050+teams.indexOf(team)*137,
      }))};
      else if(section==='deal-breakdown')payload={section,groupBy:'team',values:selected.map(team=>{
        const amount=156000-teams.indexOf(team)*9800;
        return {teamId:team.id,sameMonthFiledGmv:amount*.6,otherMonthFiledGmv:amount*.4};
      })};
      else if(section==='projects')payload={section,groupBy:'team',values:selected.map(team=>{
        const counts=[36+teams.indexOf(team),25,16,12,8,5];
        const total=counts.reduce((sum,count)=>sum+count,0);
        return {teamId:team.id,status:'SUCCESS',projects:counts.slice(0,5).map((count,index)=>({
          id:String(index),name:['眼综合','超声提升','再生','玻尿酸','吸脂'][index],
          dispatchCustomers:count,share:Math.round(count/total*10_000)/100,
        }))};
      })};
      else payload={section,groupBy:'team',updatedAt:now,teams:compareTeams.map(team=>({
        ...team,departmentName:departments.find(department=>department.id===team.departmentId)?.name??'未分配部门',
      })),rows:compareTeams.map(team=>{
        const index=teams.indexOf(team);
        return {id:team.id,teamId:team.id,name:team.name,memberCount:members.filter(member=>member.teamId===team.id&&member.active).length,
          syncStatus:'SUCCESS',totalCustomers:232-index*9,acquisitionRate:11.2,validLeads:205-index*9,validRate:88.36,
          firstDispatchCustomers:140-index*8,dispatchRate:60.34,wechatPassRate:91.56,arrivalCustomers:25-index,
          arrivalRate:17.86,arrivalDealRate:48.8,gmv:156000-index*9800,dealCustomers:12,averageOrderValue:13000,
          actualDispatchCustomers:148-index*8};
      })};
    }
    else if(path==='/metrics/member-comparison'){
      const comparisonMembers=allowedMembers.filter(member=>!q.get('brand')||q.get('brand')==='ALL'||teams.find(team=>team.id===member.teamId)?.brand===q.get('brand'));
      if(q.get('section')==='history')payload={section:'history',values:comparisonMembers.filter(member=>(q.get('memberIds')??'').split(',').includes(member.id)).map(member=>({memberId:member.id,startDate:member.joinedAt.slice(0,10),endDate:dayjs(q.get('endDate')).startOf('month').subtract(1,'day').format('YYYY-MM-DD'),syncStatus:'SUCCESS',warning:null,dispatchCustomerValue:1050+comparisonMembers.indexOf(member)*137}))};
      else if(q.get('section')==='deal-breakdown'){
        const selected=new Set((q.get('memberIds')??'').split(','));
        payload={section:'deal-breakdown',values:comparisonMembers.flatMap((member,index)=>{
          if(!selected.has(member.id))return [];
          const amount=index%5===0?0:19500+(12-index%12)*3900;
          return [{memberId:member.id,sameMonthFiledGmv:index===4?null:amount*.6,otherMonthFiledGmv:index===4?null:amount*.4}];
        })};
      }
      else if(q.get('section')==='projects'){
        const selected=new Set((q.get('memberIds')??'').split(','));
        const names=['鼻综合','超声提升','玻尿酸','眼综合','再生材料','吸脂'];
        payload={section:'projects',values:comparisonMembers.flatMap((member,index)=>{
          if(!selected.has(member.id))return [];
          const counts=[16+index%7,12,9,5,3,2],total=counts.reduce((sum,count)=>sum+count,0);
          const projects=counts.slice(0,5).map((dispatchCustomers,rank)=>({
            id:String(rank),name:names[(index+rank)%names.length],dispatchCustomers,
            share:Math.round(dispatchCustomers/total*10_000)/100,
          }));
          return [{memberId:member.id,projects,status:'SUCCESS'}];
        })};
      }
      else payload={section:'performance',updatedAt:now,teams:allowedTeams.filter(team=>q.get('brand')==='ALL'||team.brand===q.get('brand')).map(team=>({...team,departmentName:departments.find(item=>item.id===team.departmentId)?.name??'未分配部门'})),rows:comparisonMembers.map((member,i)=>{const first=19-i%12,total=24-i%12,gmv=i%5===0?0:19500+(12-i%12)*3900;return {id:member.id,name:member.name,username:member.username,role:member.role,teamId:member.teamId,joinedAt:member.joinedAt,syncStatus:i===4?'STALE':'SUCCESS',warning:i===4?'示例：CRM数据待确认':undefined,totalCustomers:i===4?null:total,acquisitionRate:i===4?null:5.8+i*.5,validLeads:i===4?null:total-2,validRate:i===4?null:91.67,firstDispatchCustomers:i===4?null:first,dispatchRate:i===4?null:Math.round(first/total*10000)/100,wechatPassRate:i===4?null:87.5,arrivalCustomers:i===4?null:2+i%4,arrivalRate:i===4?null:15.38,arrivalDealRate:i===4?null:66.67,gmv:i===4?null:gmv,dealCustomers:i===4?null:i%5===0?0:2,averageOrderValue:i===4?null:gmv/3,actualDispatchCustomers:i===4?null:first+2};})};
    }
    else if(path==='/metrics/data-center')payload={brand:q.get('brand')??'ZHENYAN',startDate:q.get('startDate'),endDate:q.get('endDate'),teamId:q.get('teamId'),userId:q.get('userId'),summary:{...summary(),values:{...values(),total_customers:150,valid_leads:140,dispatch_customers:116,first_dispatch_customers:91,dispatch_rate:60.67,deal_customers:9,gmv:145000}},rows:allowedMembers.map((member,i)=>({id:member.id,name:member.name,kind:'MEMBER',memberCount:1,syncStatus:'SUCCESS',syncedAt:now,...values(.065+i*.007),valid_rate:88.46,dispatch_rate:48.08}))};
    else if(path==='/metrics/weekly-report')payload={brand:q.get('brand')??'ZHENYAN',startDate:q.get('startDate'),endDate:q.get('endDate'),month,teamId,syncStatus:'SUCCESS',syncedAt:now,goals:{gmv:950000,firstDispatchCustomers:1200},monthData:{gmv:596400,firstDispatchCustomers:828,syncStatus:'SUCCESS'},week:{memberCount:12,joined:1,left:0,netGrowth:1,privateMessages:6100,contentCount:120,workloadPerMember:518,totalCustomers:150,validLeads:140,validRate:93.33,customersPerMember:12.5,validPerMember:11.67,dispatchCustomers:116,dispatchPerMember:9.67,firstDispatchCustomers:91,dispatchRate:60.67,gmv:145000,dealCustomers:9},coreOutcomes:{dispatchDealRate:7.14,averageOrderValue:16111}};
    else if(path==='/metrics/acquisition-direction'&&q.get('section')==='dispatch-cycle'){
      payload={section:'dispatch-cycle',syncStatus:'SUCCESS',directions:[
        {name:'三大项',days:7,samples:2,details:[{name:'面部轮廓整形',days:7,samples:2}]},
        {name:'微整注射',days:8,samples:5,details:[{name:'微整注射',days:6,samples:3},{name:'再生/胶原',days:11,samples:2}]},
        {name:'其他',days:0,samples:2,details:[{name:'眼部整形',days:0,samples:2}]},
      ]};
    }
    else if(path==='/metrics/acquisition-direction'&&q.get('section')!=='dispatch-city'){
      const groups=[
        {name:'三大项',details:[{name:'面部轮廓整形',dispatchCustomers:28},{name:'吸脂整形',dispatchCustomers:16}]},
        {name:'微整注射',details:[{name:'微整注射',dispatchCustomers:23,children:[
          {id:'hyaluronic',name:'玻尿酸',dispatchCustomers:18,share:18},
          {id:'botulinum',name:'肉毒素',dispatchCustomers:5,share:5},
        ]},{name:'再生/胶原',dispatchCustomers:13}]},
        {name:'其他',details:[{name:'眼部整形',dispatchCustomers:20}]},
      ];
      payload={asOf:q.get('endDate')??yesterday,syncStatus:'SUCCESS',totalDispatchCustomers:100,newCustomerDispatchCustomers:76,
        directions:groups.map(group=>{
          const dispatchCustomers=group.details.reduce((sum,project)=>sum+project.dispatchCustomers,0);
          return {...group,dispatchCustomers,share:dispatchCustomers,details:group.details.map(project=>({...project,share:project.dispatchCustomers}))};
        })};
    }
    else if(path==='/metrics/customer-quality'){
      const roleTeam=role==='MANAGER'&&!user.departmentAdmin?user.teamId:null;
      const selectedTeam=q.get('teamId')||roleTeam;
      const drillDown=role==='OPERATOR'||q.get('userId')?null:selectedTeam?'member':'team';
      const compareTeams=allowedTeams.filter(team=>(!selectedTeam||team.id===selectedTeam)
        &&(!q.get('brand')||q.get('brand')==='ALL'||team.brand===q.get('brand')));
      if(q.get('section')==='breakdown'){
        const kind=drillDown==='member'||q.get('groupBy')==='member'?'member':'team';
        const candidates=kind==='team'?compareTeams:compareTeams.flatMap(team=>allowedMembers
          .filter(member=>member.teamId===team.id).map(member=>({...member,teamName:team.name})));
        const page=Number(q.get('page')??'1'),pageSize=10;
        const rows=candidates.map((item,index)=>({
          id:item.id,name:item.name,teamName:'teamName' in item?item.teamName:undefined,
          syncStatus:'SUCCESS',firstDispatchCustomers:(kind==='team'?95:18)+index*3,stars:[8,4+(index%4),2+(index%2),index%3],
        }));
        const star=Number(q.get('sortStar'))-1;
        if(star>=0&&star<4){
          const direction=q.get('sortDirection')==='asc'?1:-1;
          const sortValue=(row:typeof rows[number])=>row.stars[star]/(q.get('sortBy')==='share'?row.firstDispatchCustomers:1);
          rows.sort((a,b)=>direction*(sortValue(a)-sortValue(b)));
        }
        payload=drillDown?{section:'breakdown',kind,rows:q.get('full')==='true'?rows:rows.slice((page-1)*pageSize,page*pageSize),
          total:candidates.length,pageSize,page,syncStatus:'SUCCESS'}:{error:'OUTSIDE_SCOPE'};
      }else{
        const comparisonTeams=drillDown?compareTeams.map(({id,name,brand})=>({id,name,brand})):[];
        payload=scenario==='crm-error'
          ?{syncStatus:'UNAVAILABLE',firstDispatchCustomers:null,stars:null,drillDown,comparisonTeams}
          :{syncStatus:'SUCCESS',firstDispatchCustomers:120,stars:[12,16,32,24],drillDown,comparisonTeams};
      }
    }
    else if(path==='/metrics/weekly-report/cycle')payload=scenario==='crm-error'
      ?{syncStatus:'UNAVAILABLE',days:null,samples:null}:{syncStatus:'SUCCESS',days:6.4,samples:10};
    else if(path==='/metrics/weekly-report/deal-breakdown')payload=scenario==='crm-error'
      ?{syncStatus:'UNAVAILABLE',sameMonthFiledGmv:null}:{syncStatus:'SUCCESS',sameMonthFiledGmv:q.get('userId')?4500:62700};
    else if(path==='/metrics/weekly-report/projects')payload={projectSyncStatus:'SUCCESS',projects:['眼部','鼻部','微整注射'].map((name,i)=>({id:`demo-p${i}`,name,dispatchCustomers:42,dealCustomers:3,dealOrders:3,gmv:48000,share:33.33})),dealOrders:9,dispatchDealRate:7.14,averageOrderValue:16111};
    else if(path==='/metrics/summary')payload=summary(m,role==='OPERATOR'?.11:1);
    else if(path==='/metrics/brand-summary'){const factor=q.get('brand')==='ALL'?2:1;payload={brand:q.get('brand'),startDate:q.get('startDate'),endDate:q.get('endDate'),month:summary((q.get('startDate')??currentDate).slice(0,7),factor),today:summary(month,.05*factor),goals:['valid_leads','dispatch_customers','gmv'].map((metricCode,i)=>({id:`demo-bg${i}`,month,brand:q.get('brand'),metricCode,target:[1200,800,950000][i]*factor})),completion:{}};}
    else if(path==='/metrics/team-overview')payload={month:m,date:d,rows:allowedTeams.map((team,i)=>({rank:i+1,teamId:team.id,teamName:team.name,managerId:`demo-m${i}`,managerName:`示例组长${i?'乙':'甲'}`,memberCount:13,goalTarget:48,goalCompletionRate:80+i*8,totalCustomers:936+i*160,validLeads:828+i*100,dispatchCustomers:564+i*80,dealCustomers:36+i*5,gmv:596400+i*120000,validRate:88.46,dispatchRate:60.26,pendingTasks:2,status:'ATTENTION'}))};
    else if(path==='/metrics/today')payload={date:d,personal:summary(month,.005),team:summary(month,.05),benchmark:{memberCount:12,values:values(.004)}};
    else if(path==='/metrics/manager-dashboard/records')payload={date:d,teamId:user.teamId,recordsOnly:true,rows:rows(d).map(row=>({...row,totalCustomers:null,validLeads:null,conversionRate:null,privateMessages:row.reportUpdatedAt?row.privateMessages:null,assessmentStatus:'PENDING'}))};
    else if(path==='/metrics/manager-dashboard/refresh'||path==='/metrics/manager-dashboard')payload=dashboard(d);
    else if(path==='/metrics/member-progress')payload={teamId,startDate:q.get('startDate'),endDate:q.get('endDate'),rows:allowedMembers.filter(member=>member.teamId===teamId).map((member,i)=>({memberId:member.id,values:q.get('includeRate')==='false'?Object.fromEntries(Object.entries(values(.065+i*.007)).filter(([key])=>!['first_dispatch_customers','dispatch_rate'].includes(key))):values(.065+i*.007),syncStatus:scenario==='crm-error'?'STALE':'SUCCESS',syncedAt:now,bound:true}))};
    else if(path==='/metrics/historical-dispatch-values'){const history={startDate:'2024-01-01',endDate:dayjs(m).subtract(1,'month').endOf('month').format('YYYY-MM-DD'),syncStatus:'SUCCESS',warning:null,dispatchCustomerValue:1265};payload={month:m,endDate:history.endDate,values:allowedMembers.map((member,i)=>({...history,memberId:member.id,dispatchCustomerValue:1050+i*65})),teamAverage:{...history,memberCount:12,sampleCount:12}};}
    else if(path==='/metrics/historical-dispatch-value')payload={month:m,startDate:'2024-01-01',endDate:dayjs(m).subtract(1,'month').endOf('month').format('YYYY-MM-DD'),syncStatus:'SUCCESS',warning:null,dispatchCustomerValue:q.get('userId')?1050+Math.max(0,allowedMembers.findIndex(member=>member.id===q.get('userId')))*65:q.has('brand')?1265:1365};
    else if(path==='/metrics/daily-guidance')payload={date:currentDate,month,todayActual:3,suggestedToday:4,remainingToday:1,requiredToday:4,manualDailyTarget:4,onboarding:{dayNumber:80,target:4,stage:'STEADY',label:'第三周起'},basis:'MANAGER_SET_TARGET',syncStatus:'SUCCESS'};
    else if(path==='/metrics/yesterday-lead-completion'){
      const completionScope=q.get('scope')??(user.departmentAdmin?'DEPARTMENT':'ACTIVE_TEAM');
      const departmentTeamIds=new Set(teams.filter(team=>managedDepartments.some(department=>department.id===team.departmentId)).map(team=>team.id));
      const completionMembers=members.filter(member=>member.employmentStatus==='IN_SERVICE'&&
        (completionScope==='DEPARTMENT'?departmentTeamIds.has(member.teamId??''):member.teamId===user.teamId)&&
        (completionScope!=='ACTIVE_TEAM'||member.role==='OPERATOR'));
      const completionRows=rows(yesterday,completionMembers).map((row,index)=>{const validLeads=scenario==='crm-error'?null:row.validLeads,status=row.onLeave?'ON_LEAVE':validLeads===null?'UNAVAILABLE':validLeads>=3?'COMPLETED':'BELOW_TARGET',consecutive=status==='BELOW_TARGET'?index%3+1:status==='UNAVAILABLE'?null:0;return {memberId:row.memberId,name:row.name,teamName:teams.find(team=>team.id===completionMembers[index].teamId)?.name,username:`demo-member-${index}`,newcomer:row.newcomer,target:3,onboardingStage:'STEADY',validLeads,firstDispatchCustomers:validLeads,onLeave:row.onLeave,status,missing:validLeads===null?null:Math.max(0,3-validLeads),consecutiveMissedDays:consecutive,history:Array.from({length:4},(_,offset)=>({date:dayjs(yesterday).subtract(offset,'day').format('YYYY-MM-DD'),target:3,onboardingStage:'STEADY',validLeads,firstDispatchCustomers:validLeads,reliable:validLeads!==null,onLeave:row.onLeave,status,warning:validLeads===null?'演示：CRM 数据待确认':null}))};});
      payload={date:yesterday,defaultTarget:3,cachedAt:now,cacheValidUntil:now,cacheTtlSeconds:0,syncStatus:scenario==='crm-error'?'STALE':'SUCCESS',summary:{memberCount:completionRows.length,completed:completionRows.filter(row=>row.status==='COMPLETED').length,notRequired:0,onLeave:completionRows.filter(row=>row.onLeave).length,belowTarget:completionRows.filter(row=>row.status==='BELOW_TARGET').length,unavailable:completionRows.filter(row=>row.status==='UNAVAILABLE').length,consecutive2:completionRows.filter(row=>row.consecutiveMissedDays===2).length,consecutive3:completionRows.filter(row=>(row.consecutiveMissedDays??0)>=3).length,consecutive4:0},rows:completionRows};
    }
    else if(path==='/metrics/personal-dashboard')payload={date:d,accountCount:7,privateMessages:scenario==='missing'?null:120,totalCustomers:scenario==='crm-error'?null:5,validLeads:scenario==='crm-error'?null:4,conversionRate:scenario==='missing'||scenario==='crm-error'?null:4.17,reportUpdatedAt:scenario==='missing'?null:now,reportStatus:scenario==='missing'?null:'PENDING',syncStatus:scenario==='crm-error'?'STALE':'SUCCESS',syncedAt:now,warning:scenario==='crm-error'?'演示：CRM 数据待确认':null};
    else if(path==='/metrics/personal-benchmarks')payload={benchmark:{memberCount:12,accountAverage:6.5,privateMessageAverage:108,customerAverage:4.8,conversionRate:4.4},syncStatus:'SUCCESS',warning:null};
    else if(scenario==='crm-error'&&((path==='/metrics/sales-board'&&['dispatch-city','dispatch-top'].includes(q.get('section')??''))
        ||(path==='/metrics/acquisition-direction'&&q.get('section')==='dispatch-city'))){
      return new Response(JSON.stringify({error:'CRM_QUERY_FAILED'}),{status:503,headers:{'Content-Type':'application/json'}});
    }
    else if((path==='/metrics/sales-board'||path==='/metrics/acquisition-direction')&&q.get('section')==='dispatch-city'){
      const acquisition=path==='/metrics/acquisition-direction';
      const personal=acquisition?!q.has('scope'):q.has('userId');
      const counts=personal?[8,4,3,2,1,1,1]:[46,38,11,8,5,4,3];
      const coverageCount=counts.reduce((sum,count)=>sum+count,0);
      payload={section:'dispatch-city',asOf:acquisition?(q.get('endDate')??yesterday):undefined,syncStatus:'SUCCESS',totalDispatchCustomers:personal?13:85,coverageCount,
        cities:['北京市','成都市','香港','上海市','广州市','深圳市','城市待确认'].map((cityName,index)=>({
          cityName,cityCode:['110000','510100','810000','310000','440100','440300',null][index],unresolved:index===6,
          dispatchCustomers:counts[index],share:counts[index]/coverageCount*100,
        }))};
    }
    else if(path==='/metrics/sales-board'){const projects=['眼部','鼻部','面部轮廓','微整注射','皮肤管理'].map((name,i)=>({id:`demo-p${i}`,name,dispatch_customers:120-i*18,share:30-i*5,deal_customers:12-i*2,deal_orders:15-i*2,gmv:210000-i*40000,cycle_days:24+i*6,cycle_samples:8-i,children:i===0?[{id:'demo-p-eye',name:'眼部综合',dispatch_customers:80,share:20,deal_customers:8,deal_orders:10,gmv:140000,cycle_days:24,cycle_samples:7}]:i===3?[{id:'demo-micro-generic',name:'微整注射',dispatch_customers:52,share:12,deal_customers:4,deal_orders:5,gmv:60000,children:[{id:'demo-hyaluronic',name:'玻尿酸填充',dispatch_customers:40,share:9,deal_customers:3,deal_orders:4,gmv:40000},{id:'demo-toxin',name:'肉毒注射',dispatch_customers:12,share:3,deal_customers:1,deal_orders:1,gmv:20000}]},{id:'demo-regenerative',name:'再生/胶原',focus:'REGENERATIVE',dispatch_customers:14,share:3,deal_customers:2,deal_orders:2,gmv:30000,children:[{id:'demo-collagen',name:'再生',dispatch_customers:10,share:2,deal_customers:2,deal_orders:2,gmv:30000},{id:'demo-collagen-only',name:'胶原',dispatch_customers:4,share:1,deal_customers:0,deal_orders:0,gmv:0}]}]:undefined}));const overview={gmv:145000,deal_orders:10,deal_customers:9,average_order_value:14500,cycle_days:28,cycle_samples:8,cycle_buckets:[2,4,2],dispatch_projects:projects,deal_projects:projects};const leafProjects=(rows:typeof projects):typeof projects=>rows.flatMap(row=>row.children?.length?leafProjects(row.children as typeof projects):[row]);payload=q.get('section')==='dispatch-top'?{projects:leafProjects(projects).sort((a,b)=>b.dispatch_customers-a.dispatch_customers).slice(0,5).map(row=>({id:row.id,name:row.name,dispatchCustomers:row.dispatch_customers,share:row.share})),syncStatus:'SUCCESS'}:q.get('section')==='summary'?{startDate:q.get('startDate'),endDate:q.get('endDate'),summary:{gmv:145000,deal_orders:10,deal_customers:9,average_order_value:14500},syncStatus:'SUCCESS',syncedAt:now,updatedAt:now}:q.get('section')==='members'?{members:allowedMembers.filter(member=>member.teamId===teamId).map((member,i)=>({id:member.id,name:member.name,role:member.role,status:'SUCCESS',previousStatus:'SUCCESS',current:values(.06+i*.008),previous:values(.05+i*.008)}))}:{startDate:q.get('startDate'),endDate:q.get('endDate'),previousStart:dayjs(q.get('startDate')??currentDate).subtract(1,'month').format('YYYY-MM-DD'),previousEnd:dayjs(q.get('endDate')??currentDate).subtract(1,'month').format('YYYY-MM-DD'),current:overview,previous:{...overview,gmv:126000,cycle_days:32},syncStatus:'SUCCESS',syncedAt:now,updatedAt:now};}
    else if(path==='/metrics/recent-deals')payload={month:m,syncStatus:'SUCCESS',deals:[{id:'demo-deal',amount:23600,createdAt:now,dealDate:yesterday,organization:'示例机构',projects:'眼部综合',cycleDays:23}]};
    else payload={error:'本地预览暂未提供此模块的演示数据，不会连接真实服务。'};
    // Personal selection uses distinct demo values so scope changes are visible in preview.
    if(q.get('userId')&&payload&&typeof payload==='object'){
      const result=payload as any;
      if(path==='/metrics/data-center')result.summary.values={...values(.08),total_customers:12,valid_leads:11,first_dispatch_customers:7,dispatch_rate:58.33,deal_customers:1,gmv:12000};
      if(path==='/metrics/weekly-report'){result.goals={gmv:75000,firstDispatchCustomers:95};result.monthData={gmv:48000,firstDispatchCustomers:66,syncStatus:'SUCCESS'};result.week={...result.week,memberCount:1,joined:0,netGrowth:0,privateMessages:480,contentCount:10,workloadPerMember:490,totalCustomers:12,validLeads:11,customersPerMember:12,validPerMember:11,dispatchCustomers:8,dispatchPerMember:8,firstDispatchCustomers:7,dispatchRate:58.33,gmv:12000,dealCustomers:1};}
      if(path==='/metrics/sales-board'){if(result.projects)result.projects=[{id:'demo-personal-project',name:'示例项目',dispatchCustomers:8,share:100}];if(result.summary)result.summary={...result.summary,gmv:12000,deal_orders:1,deal_customers:1,average_order_value:12000};for(const section of ['current','previous'])if(result[section])result[section]={...result[section],gmv:section==='current'?12000:10000,deal_orders:1,deal_customers:1,average_order_value:12000,cycle_samples:1,cycle_buckets:[0,1,0],dispatch_projects:[{id:'demo-personal-project',name:'示例项目',dispatch_customers:8,share:100,deal_customers:1,deal_orders:1,gmv:12000,cycle_days:28,cycle_samples:1}],deal_projects:[{id:'demo-personal-project',name:'示例项目',dispatch_customers:8,share:100,deal_customers:1,deal_orders:1,gmv:12000,cycle_days:28,cycle_samples:1}]};}
    }
    if(path==='/metrics/weekly-report'){
      const result=payload as any;
      let start=dayjs(q.get('startDate'));
      const end=dayjs(q.get('endDate'));
      let fraction=0;
      while(!start.isAfter(end,'day')&&start.isValid()&&end.isValid()){
        const monthEnd=start.endOf('month');
        const cutoff=end.isBefore(monthEnd,'day')?end:monthEnd;
        fraction+=(cutoff.diff(start,'day')+1)/start.daysInMonth();
        start=monthEnd.add(1,'day').startOf('day');
      }
      result.periodGoals={gmv:result.goals.gmv*fraction,firstDispatchCustomers:result.goals.firstDispatchCustomers*fraction};
    }
    if(path==='/metrics/weekly-report'&&q.get('includeSummary')==='true'&&q.get('section')==='week'){
      const result=payload as any;
      const week=result.week;
      result.summary={...summary(),values:{total_customers:week.totalCustomers,valid_leads:week.validLeads,
        dispatch_customers:week.dispatchCustomers,first_dispatch_customers:week.firstDispatchCustomers,
        dispatch_rate:week.dispatchRate,deal_customers:week.dealCustomers,gmv:week.gmv}};
      if(q.get('startDate')===dayjs(q.get('endDate')).startOf('month').format('YYYY-MM-DD')){
        result.monthData={gmv:week.gmv,firstDispatchCustomers:week.firstDispatchCustomers,syncStatus:result.syncStatus};
      }else delete result.monthData;
    }
    if(payload instanceof Response)return payload;
    return new Response(JSON.stringify(payload),{status:200,headers:{'Content-Type':'application/json'}});
  };
  const roleUrl=(value:Role)=>{
    const next=new URL(location.href);
    next.searchParams.set('role',value);
    return `${next.pathname}${next.search}`;
  };
  return function PreviewBanner(){return <div style={{padding:'8px 20px',background:'#fff5db',borderBottom:'1px solid #edddb7',color:'#947029',fontSize:12,display:'flex',justifyContent:'space-between',gap:16,alignItems:'center',position:'relative',zIndex:900}}><span><b>{params.get('view')==='compare'?'成员数据对比预览':scenario==='team-directory'?'#276 团队管理预览':'#269 积分商城与兑换审批预览'} · 演示数据</b> · 操作仅当前预览有效</span><span>配色：{Object.entries(skins).map(([value,label])=><a key={value} style={{marginLeft:10,color:skin===value?'#373047':'#756d60',fontWeight:skin===value?700:400}} href={skinUrl(value)}>{label}</a>)}</span><span>{(['OPERATOR','MANAGER','SUPER_ADMIN','ZHENYAN_ADMIN','YEMEI_ADMIN'] as const).map((value,index)=><a style={{marginLeft:10,color:role===value?'#373047':'#756d60',fontWeight:role===value?700:400}} key={value} href={params.get('view')==='compare'?`/data-center?preview=desktop&view=compare&role=${value}&skin=${skin}${scenario==='team-directory'?'&scenario=team-directory':''}`:scenario==='team-directory'?roleUrl(value):`/?preview=desktop&role=${value}&skin=${skin}`} >{['组员','组长','超管','帧颜管理员','野美管理员'][index]}</a>)}</span></div>;};
}
