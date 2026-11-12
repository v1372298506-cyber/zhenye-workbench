import {useState,type ReactNode} from 'react';
import {EllipsisOutlined,SearchOutlined} from '@ant-design/icons';
import {Button,Drawer,Dropdown,Input,Select,Space,Table,Tabs,Tag,Typography} from 'antd';
import type {TableColumnsType} from 'antd';
import type {Department,Team,User} from '../../types';

export const ALL_TEAMS='ALL';
export const UNASSIGNED_TEAMS='UNASSIGNED';
export type DirectoryTab='TEAMS'|'MEMBERS';
type DepartmentChoice={id:string;name:string;count:number;brand?:Team['brand']};
type TeamRow={team:Team;leader?:string;activeCount:number;joined:User[];left:User[]};
const brandNames={ZHENYAN:'帧颜',YEMEI:'野美'};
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
      activeCount:teamMembers.filter(member=>member.active&&member.employmentStatus!=='LEFT').length,
      joined:teamMembers.filter(member=>isThisMonth(member.joinedAt)),
      left:teamMembers.filter(member=>isThisMonth(member.leftAt)),
    };
  });
}

export function TeamDirectory({
  choices,departmentId,department,headName,teams,members,month,tab,onTabChange,onDepartmentChange,
  showBrands,onEditDepartment,onEditTeam,onDeleteTeam,onViewMembers,membersPanel,
}:{
  choices:DepartmentChoice[];departmentId:string;department?:Department;headName?:string;
  teams:Team[];members:User[];month:string;tab:DirectoryTab;onTabChange:(tab:DirectoryTab)=>void;
  onDepartmentChange:(id:string)=>void;showBrands:boolean;onEditDepartment?:()=>void;
  onEditTeam?:(team:Team)=>void;onDeleteTeam?:(team:Team)=>void;onViewMembers:(team:Team)=>void;membersPanel:ReactNode;
}){
  const [movementTeamId,setMovementTeamId]=useState<string>();
  const [search,setSearch]=useState({departmentId,value:''});
  const rows=tab==='TEAMS'||movementTeamId?teamRows(teams,members,month):[];
  const query=search.departmentId===departmentId?search.value:'';
  const keyword=query.trim().toLowerCase();
  const matchingRows=rows.filter(row=>`${row.team.name} ${row.leader??''}`.toLowerCase().includes(keyword));
  const teamIds=new Set(teams.map(team=>team.id));
  const activeMembers=members.filter(member=>member.active&&member.employmentStatus!=='LEFT'&&member.teamId&&teamIds.has(member.teamId)).length;
  const movement=rows.find(row=>row.team.id===movementTeamId);
  const activeChoice=choices.find(choice=>choice.id===departmentId)??choices[0];
  const showTeamBrand=showBrands&&!department;
  const movementButton=(row:TeamRow)=><Button type="link" size="small" className="team-movement-count"
    aria-label={`查看${row.team.name}本月入职 ${row.joined.length} 人、离职 ${row.left.length} 人`}
    onClick={()=>setMovementTeamId(row.team.id)}>
    {row.joined.length||row.left.length?<>
      <span className={row.joined.length?'team-movement-joined':undefined}>{row.joined.length}</span>
      <span aria-hidden="true">/</span>
      <span className={row.left.length?'team-movement-left':undefined}>{row.left.length}</span>
    </>:<span className="team-movement-empty">无变动</span>}
  </Button>;

  const columns:TableColumnsType<TeamRow>=[
    {title:'小组',key:'name',render:(_,row)=><div className="team-directory-name">
      <Button type="link" className="team-directory-team-link" onClick={()=>onViewMembers(row.team)}>{row.team.name}</Button>
      {showTeamBrand&&<span className="team-directory-brand">{brandNames[row.team.brand??'ZHENYAN']}</span>}
      <div className="team-directory-mobile-stats"><span>组长 {row.leader??'待设置'}</span><span>在职 {row.activeCount} 人</span>
        <span>本月 {movementButton(row)}</span></div>
    </div>},
    {title:'组长',key:'leader',responsive:['sm'],render:(_,row)=>row.leader??'待设置'},
    {title:'在职人数',key:'active',align:'center',responsive:['sm'],render:(_,row)=><b className="team-directory-number">{row.activeCount}</b>},
    {title:'本月入职 / 离职',key:'movement',align:'center',responsive:['sm'],render:(_,row)=>movementButton(row)},
  ];
  if(onEditTeam||onDeleteTeam)columns.push({
    title:'操作',key:'actions',align:'right',render:(_,row)=><Space size={2} className="team-directory-actions">
      {onEditTeam&&<Button type="link" size="small" onClick={()=>onEditTeam(row.team)}>编辑</Button>}
      {onDeleteTeam&&<Dropdown trigger={['click']} menu={{items:[{key:'delete',label:'删除小组',danger:true}],onClick:()=>onDeleteTeam(row.team)}}>
        <Button type="text" size="small" icon={<EllipsisOutlined/>} aria-label={`${row.team.name}更多操作`}/>
      </Dropdown>}
    </Space>,
  });

  return <div className="team-directory-layout">
    <aside className="team-directory-nav" aria-label="按部门筛选">
      <Typography.Text strong className="team-directory-nav-title">组织架构</Typography.Text>
      {choices.map(choice=><button key={choice.id} type="button" className="team-directory-nav-item"
        aria-pressed={choice.id===departmentId} onClick={()=>onDepartmentChange(choice.id)}>
        <span className="team-directory-nav-label">{choice.name}
          {showBrands&&choice.brand&&<small>{brandNames[choice.brand]}</small>}
        </span>
        <span className="team-directory-nav-count">{choice.count}</span>
      </button>)}
    </aside>
    <div className="team-directory-mobile-picker">
      <Select aria-label="选择部门" value={departmentId} onChange={onDepartmentChange}
        options={choices.map(choice=>({value:choice.id,label:`${choice.name}${showBrands&&choice.brand?` · ${brandNames[choice.brand]}`:''}（${choice.count} 组）`}))}/>
    </div>
    <section className="team-directory-content" aria-label="小组和成员">
      <div className="team-directory-heading">
        <div><Typography.Title level={4}>{activeChoice.name}</Typography.Title>
          <div className="team-directory-summary">
            <span>{teams.length} 个小组</span><span>{activeMembers} 人在职</span>
            {headName&&<span>负责人 {headName}</span>}
          </div>
        </div>
        {onEditDepartment&&<Button onClick={onEditDepartment}>编辑部门</Button>}
      </div>
      <Tabs className="team-directory-tabs" activeKey={tab} destroyOnHidden onChange={key=>onTabChange(key as DirectoryTab)}
        tabBarExtraContent={tab==='TEAMS'?<Input allowClear aria-label="搜索小组或组长" placeholder="搜索小组或组长"
          prefix={<SearchOutlined/>} value={query} onChange={event=>setSearch({departmentId,value:event.target.value})}
          className="team-directory-search"/>:null} items={[
        {key:'TEAMS',label:'小组',children:<Table<TeamRow> key={departmentId} size="small" className="team-directory-table"
            rowKey={row=>row.team.id} columns={columns} dataSource={matchingRows}
            locale={{emptyText:keyword?'未找到匹配的小组':'当前部门暂无小组'}}
            pagination={{pageSize:8,hideOnSinglePage:true,showSizeChanger:false,showTotal:total=>`共 ${total} 个小组`}}/>},
        {key:'MEMBERS',label:'成员',children:membersPanel},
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
