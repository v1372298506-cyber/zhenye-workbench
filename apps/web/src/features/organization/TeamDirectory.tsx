import {useState,type ReactNode} from 'react';
import {
  ApartmentOutlined, ArrowRightOutlined, DownOutlined, EditOutlined, EllipsisOutlined,
  FolderOpenOutlined, FolderOutlined, InboxOutlined, PlusOutlined, SearchOutlined, TeamOutlined,
} from '@ant-design/icons';
import {Button,Drawer,Dropdown,Empty,Input,Select,Space,Table,Tabs,Tag,Typography} from 'antd';
import type {TableColumnsType} from 'antd';
import type {Department,Team,User} from '../../types';

export const ALL_TEAMS='ALL';
export const UNASSIGNED_TEAMS='UNASSIGNED';
export type DirectoryTab='TEAMS'|'MEMBERS';
type DepartmentChoice={id:string;name:string;count:number;brand?:Team['brand']};
type TeamRow={team:Team;leader?:string;activeCount:number;totalCount:number;joined:User[];left:User[]};
const brandNames={ZHENYAN:'帧颜',YEMEI:'野美'};
const retentionPercent=new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:2});
const retentionRate=(active:number,total:number)=>total?retentionPercent.format(active/total):'—';
const retentionDescription='在职人数 ÷ 总人数。总人数包含已离职成员。';
const beijingDate=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});

export function teamsInDepartment(teams:Team[],departmentId:string){
  if(departmentId===ALL_TEAMS)return teams;
  return teams.filter(team=>departmentId===UNASSIGNED_TEAMS?!team.departmentId:team.departmentId===departmentId);
}

export function departmentChoices(teams:Team[],departments:Department[]|undefined,includeEmpty:boolean){
  const choices:DepartmentChoice[]=[{id:ALL_TEAMS,name:'全部小组',count:teams.length}];
  if(!departments)return choices;
  for(const department of departments){
    const count=teamsInDepartment(teams,department.id).length;
    if(count||includeEmpty)choices.push({id:department.id,name:department.name,count,brand:department.brand});
  }
  const unassigned=teamsInDepartment(teams,UNASSIGNED_TEAMS).length;
  if(unassigned||includeEmpty)choices.push({id:UNASSIGNED_TEAMS,name:'未分配部门',count:unassigned});
  return choices;
}

function teamRows(teams:Team[],members:User[],month:string):TeamRow[]{
  const membersByTeam=new Map<string,User[]>();
  for(const member of members){
    if(!member.teamId)continue;
    const list=membersByTeam.get(member.teamId)??[];
    list.push(member);
    membersByTeam.set(member.teamId,list);
  }
  const isThisMonth=(value:string|null)=>{
    const timestamp=Date.parse(value??'');
    return Number.isFinite(timestamp)&&beijingDate.format(timestamp).startsWith(month);
  };
  return teams.map(team=>{
    const teamMembers=membersByTeam.get(team.id)??[];
    return {
      team,
      leader:teamMembers.find(member=>member.role==='MANAGER'&&member.active)?.name,
      activeCount:teamMembers.filter(member=>member.employmentStatus==='IN_SERVICE'||(!member.employmentStatus&&member.active)).length,
      totalCount:teamMembers.length,
      joined:teamMembers.filter(member=>isThisMonth(member.joinedAt)),
      left:teamMembers.filter(member=>isThisMonth(member.leftAt)),
    };
  });
}

export function TeamDirectory({
  choices,departmentId,department,headName,teams,members,month,tab,onTabChange,onDepartmentChange,
  showBrands,onCreateDepartment,onCreateTeam,onEditDepartment,onEditTeam,onDeleteTeam,onViewMembers,memberTeamId,membersPanel,
}:{
  choices:DepartmentChoice[];departmentId:string;department?:Department;headName?:string;
  teams:Team[];members:User[];month:string;tab:DirectoryTab;onTabChange:(tab:DirectoryTab)=>void;
  onDepartmentChange:(id:string)=>void;showBrands:boolean;onCreateDepartment?:()=>void;onCreateTeam?:()=>void;onEditDepartment?:()=>void;
  onEditTeam?:(team:Team)=>void;onDeleteTeam?:(team:Team)=>void;onViewMembers:(team:Team)=>void;
  memberTeamId?:string;membersPanel:ReactNode;
}){
  const [movementTeamId,setMovementTeamId]=useState<string>();
  const [departmentsExpanded,setDepartmentsExpanded]=useState(true);
  const [search,setSearch]=useState({departmentId,value:''});
  const rows=teamRows(teams,members,month);
  const memberTeam=rows.find(row=>row.team.id===memberTeamId);
  const query=search.departmentId===departmentId?search.value:'';
  const keyword=query.trim().toLowerCase();
  const matchingRows=rows.filter(row=>`${row.team.name} ${row.leader??''}`.toLowerCase().includes(keyword));
  const activeMembers=rows.reduce((sum,row)=>sum+row.activeCount,0);
  const totalMembers=rows.reduce((sum,row)=>sum+row.totalCount,0);
  const movement=rows.find(row=>row.team.id===movementTeamId);
  const activeChoice=choices.find(choice=>choice.id===departmentId)??choices[0];
  const showTeamBrand=showBrands&&!department;
  const departmentNodes=choices.filter(choice=>choice.id!==ALL_TEAMS&&choice.id!==UNASSIGNED_TEAMS);
  const unassigned=choices.find(choice=>choice.id===UNASSIGNED_TEAMS);
  const organizationActions=[
    ...(onCreateDepartment?[{key:'department',icon:<FolderOutlined/>,label:'新增部门',onClick:onCreateDepartment}]:[]),
    ...(onCreateTeam?[{key:'team',icon:<TeamOutlined/>,label:'新增小组',onClick:onCreateTeam}]:[]),
  ];
  const renderDepartment=(choice:DepartmentChoice,icon:ReactNode)=><button key={choice.id} type="button"
    className="team-directory-nav-item" aria-pressed={choice.id===departmentId} onClick={()=>onDepartmentChange(choice.id)}>
    <span className="team-directory-nav-icon" aria-hidden="true">{icon}</span>
    <span className="team-directory-nav-label">{choice.name}
      {showBrands&&choice.brand&&<small>{brandNames[choice.brand]}</small>}
    </span>
    <span className="team-directory-nav-count" aria-label={`${choice.count} 个小组`}>{choice.count}</span>
  </button>;
  const movementButton=(row:TeamRow)=><Button type="text" size="small" className="team-movement-count"
    aria-label={`查看${row.team.name}本月入职 ${row.joined.length} 人、离职 ${row.left.length} 人`}
    onClick={()=>setMovementTeamId(row.team.id)}>
    <span className={row.joined.length?'team-movement-joined':undefined}>{row.joined.length}</span>
    <span className="team-movement-separator" aria-hidden="true">/</span>
    <span className={row.left.length?'team-movement-left':undefined}>{row.left.length}</span>
  </Button>;

  const columns:TableColumnsType<TeamRow>=[
    {title:'小组',key:'name',render:(_,row)=><div className="team-directory-name">
      <span className="team-directory-row-icon" aria-hidden="true"><TeamOutlined/></span>
      <div className="team-directory-row-info">
        <Button type="text" className="team-directory-team-link" onClick={()=>onViewMembers(row.team)}>
          <span>{row.team.name}</span><ArrowRightOutlined aria-hidden="true"/>
        </Button>
        {showTeamBrand&&<div className="team-directory-row-brand">{brandNames[row.team.brand??'ZHENYAN']}</div>}
        <div className="team-directory-mobile-stats">
          <span>组长 {row.leader??'待设置'}</span><span>在职 {row.activeCount} / {row.totalCount} 人</span><span>留存率 {retentionRate(row.activeCount,row.totalCount)}</span><span>入职 / 离职 {movementButton(row)}</span>
        </div>
      </div>
    </div>},
    {title:'组长',key:'leader',className:'team-directory-wide-column',render:(_,row)=>row.leader??<span className="team-directory-unset">待设置</span>},
    {title:'在职 / 总人数',key:'active',className:'team-directory-wide-column',align:'center',render:(_,row)=><b className="team-directory-number">{row.activeCount} / {row.totalCount}</b>},
    {title:'留存率',key:'retention',className:'team-directory-wide-column',align:'center',render:(_,row)=><b className="team-directory-number">{retentionRate(row.activeCount,row.totalCount)}</b>},
    {title:'本月入职 / 离职',key:'movement',className:'team-directory-wide-column',align:'center',render:(_,row)=>movementButton(row)},
  ];
  if(onEditTeam||onDeleteTeam)columns.push({
    title:'操作',key:'actions',className:'team-directory-actions-column',align:'right',render:(_,row)=><Space size={4}>
      {onEditTeam&&<Button type="text" size="small" className="team-directory-edit-action" icon={<EditOutlined/>}
        aria-label={`编辑小组 ${row.team.name}`} onClick={()=>onEditTeam(row.team)}><span>编辑</span></Button>}
      {onDeleteTeam&&<Dropdown trigger={['click']} menu={{items:[{key:'delete',label:'删除小组',danger:true}],onClick:()=>onDeleteTeam(row.team)}}>
        <Button type="text" size="small" icon={<EllipsisOutlined/>} aria-label={`${row.team.name}更多操作`}/>
      </Dropdown>}
    </Space>,
  });

  return <div className="team-directory-layout">
    <aside className="team-directory-nav" aria-label="组织架构">
      <div className="team-directory-nav-header">
        <span><ApartmentOutlined/>组织架构</span>
        {!!organizationActions.length&&<Dropdown menu={{items:organizationActions}} trigger={['click']}>
          <Button type="text" size="small" icon={<PlusOutlined/>} aria-label="新增部门或小组" title="新增部门或小组">新增</Button>
        </Dropdown>}
      </div>
      <nav className="team-directory-tree" aria-label="按部门筛选">
        {renderDepartment(choices[0],<TeamOutlined/>)}
        {!!departmentNodes.length&&<>
          <button type="button" className="team-directory-tree-toggle" aria-expanded={departmentsExpanded}
            aria-controls="team-directory-departments" onClick={()=>setDepartmentsExpanded(value=>!value)}>
            <DownOutlined aria-hidden="true"/>部门<span>{departmentNodes.length}</span>
          </button>
          <div id="team-directory-departments" className="team-directory-tree-branch" hidden={!departmentsExpanded}>
            {departmentNodes.map(choice=>renderDepartment(choice,choice.id===departmentId?<FolderOpenOutlined/>:<FolderOutlined/>))}
          </div>
        </>}
        {unassigned&&renderDepartment(unassigned,<InboxOutlined/>)}
      </nav>
      <div className="team-directory-mobile-picker">
        <Select aria-label="选择部门" value={departmentId} onChange={onDepartmentChange}
          options={choices.map(choice=>({value:choice.id,label:`${choice.name}${showBrands&&choice.brand?` · ${brandNames[choice.brand]}`:''}（${choice.count} 组）`}))}/>
      </div>
    </aside>
    <section className="team-directory-content" aria-label="小组和成员">
      <div className="team-directory-heading">
        <div className="team-directory-scope">
          <span className="team-directory-scope-icon" aria-hidden="true">{department?<FolderOpenOutlined/>:departmentId===UNASSIGNED_TEAMS?<InboxOutlined/>:<TeamOutlined/>}</span>
          <div>
            <Typography.Title level={3}>{activeChoice.name}</Typography.Title>
            {department&&<div className="team-directory-owner">
              {showBrands&&<span className="team-directory-brand">{brandNames[department.brand]}</span>}
              <span>{headName?`负责人 ${headName}`:'待设置负责人'}</span>
            </div>}
          </div>
        </div>
        <dl className="team-directory-summary">
          <div><dt>小组</dt><dd>{teams.length}</dd></div>
          <div><dt>在职 / 总人数</dt><dd>{activeMembers} / {totalMembers}</dd></div>
          <div title={retentionDescription}><dt>留存率</dt><dd>{retentionRate(activeMembers,totalMembers)}</dd></div>
        </dl>
        {onEditDepartment&&<Button className="team-directory-department-edit" icon={<EditOutlined/>}
          onClick={onEditDepartment}>编辑部门</Button>}
      </div>
      <Tabs className="team-directory-tabs" activeKey={tab} destroyOnHidden onChange={key=>onTabChange(key as DirectoryTab)}
        tabBarExtraContent={tab==='TEAMS'?<Input allowClear aria-label="搜索小组或组长" placeholder="搜索小组或组长"
          prefix={<SearchOutlined/>} value={query} onChange={event=>setSearch({departmentId,value:event.target.value})}
          className="team-directory-search"/>:null} items={[
        {key:'TEAMS',label:'小组',children:<Table<TeamRow> key={departmentId} size="small" className="team-directory-table"
            rowKey={row=>row.team.id} columns={columns} dataSource={matchingRows}
            locale={{emptyText:<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={keyword?'未找到匹配的小组':'当前部门暂无小组'}/>}}
            pagination={{pageSize:8,hideOnSinglePage:true,showSizeChanger:false,showTotal:total=>`共 ${total} 个小组`}}/>},
        {key:'MEMBERS',label:'成员',children:<>
          {memberTeam&&<section className="team-directory-group-summary" aria-label={`${memberTeam.team.name}留存概况`}>
            <strong>{memberTeam.team.name}</strong>
            <dl className="team-directory-summary">
              <div><dt>在职 / 总人数</dt><dd>{memberTeam.activeCount} / {memberTeam.totalCount}</dd></div>
              <div title={retentionDescription}><dt>留存率</dt><dd>{retentionRate(memberTeam.activeCount,memberTeam.totalCount)}</dd></div>
            </dl>
          </section>}
          {membersPanel}
        </>},
      ]}/>
    </section>
    <Drawer title={movement?`${movement.team.name} · 本月人员变动`:'本月人员变动'}
      width="min(440px, 100vw)" open={!!movement} onClose={()=>setMovementTeamId(undefined)}>
      {movement&&<Space direction="vertical" size={16} className="team-movement-drawer">
        {([{label:'入职',color:'green',people:movement.joined,date:(member:User)=>member.joinedAt},
          {label:'离职',color:'default',people:movement.left,date:(member:User)=>member.leftAt}] as const).map(group=>
          <section key={group.label}>
            <Typography.Title level={5}>{group.label} {group.people.length} 人</Typography.Title>
            {group.people.length>0?<ul>
              {group.people.map(member=><li key={member.id}>
                <div><strong>{member.name}</strong><Typography.Text type="secondary">{member.username}</Typography.Text></div>
                <Tag color={group.color}>{beijingDate.format(new Date(group.date(member)!))}</Tag>
              </li>)}
            </ul>:<Typography.Text type="secondary">本月暂无{group.label}记录</Typography.Text>}
          </section>)}
      </Space>}
    </Drawer>
  </div>;
}
