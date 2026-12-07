import {RefreshDataButton} from '../../shared/components/RefreshDataButton';
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import dayjs from 'dayjs';
import {Alert,Button,Card,Col,DatePicker,Empty,Flex,Form,Input,InputNumber,Modal,Row,Segmented,Select,Space,Statistic,Tag,Typography,message} from 'antd';
import {DeleteOutlined,SearchOutlined} from '@ant-design/icons';
import {useSearchParams} from 'react-router-dom';
import {api,downloadEvidence,uploadEvidence} from '../../api';
import type {WorkspaceData} from '../../app/useWorkspace';
import type {DailyReport,DailyAccount,MemberVacation,Role} from '../../types';
import {BoundedTable as Table} from '../../shared/components/BoundedTable';
import {NewcomerTag} from '../../shared/components/NewcomerTag';
import {newcomerInfo} from '../../newcomer';
import {submissionTiming} from '../../report-status';
import './daily-reports.css';
import {filterReviewReports,nextReviewReport,reviewStatusLabel,type ReviewFilter} from './review-queue';
const isAdminRole=(role:Role|undefined)=>role==='SUPER_ADMIN'||role==='ZHENYAN_ADMIN'||role==='YEMEI_ADMIN';
const desktopQuery='(min-width: 1024px)';
const subscribeDesktop=(listener:()=>void)=>{const query=window.matchMedia(desktopQuery);query.addEventListener('change',listener);return()=>query.removeEventListener('change',listener);};
const desktopSnapshot=()=>window.matchMedia(desktopQuery).matches;
const dailyReportSaveMessage=(error:unknown)=>{const code=error instanceof Error?error.message:'';if(code==='YESTERDAY_OR_EARLIER_REQUIRED')return '日报统一在次日填写：可选择昨天，或本月内更早的日期；每月第一天也可补写上月最后一天。';if(code==='APPROVED_REPORT_LOCKED')return '该日报已经通过核验，不能修改；如需补充请联系组长退回。';if(code==='INVALID_DAILY_REPORT_ACCOUNTS')return '账号资料不完整：请检查账号名称、主页链接、平台和私信次数。';if(code==='INVALID_DAILY_REPORT')return '账号数量或私信次数不正确，请检查后重新提交。';if(code==='FORBIDDEN')return '当前账号没有日报填写权限，请联系组长或超管检查账号状态。';if(code==='DAILY_REPORT_SAVE_UNCONFIRMED')return '服务端没有确认这次日报保存，请不要关闭页面；当前填写内容已保留，可稍后重试。';if(code.includes('请求失败'))return '系统暂时无法保存日报，请检查网络后重试；当前填写内容已保留。';return '日报暂未提交成功，请检查填写内容后重试；当前填写内容已保留。';};

export function DailyReportsPage({ data }: { data: WorkspaceData }) {
  const [searchParams,setSearchParams]=useSearchParams();
  const requestedReviewDate=searchParams.get('date');
  const requestedMemberId=searchParams.get('memberId');
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [saveError,setSaveError]=useState('');
  const [evidenceUploading,setEvidenceUploading]=useState(false);
  const [historyLoading,setHistoryLoading]=useState(false);
  const [history,setHistory]=useState<DailyReport[]>([]);
  const [entryDate,setEntryDate]=useState(()=>dayjs().subtract(1,'day').format('YYYY-MM-DD'));
  const [reviewDate,setReviewDate]=useState(()=>requestedReviewDate&&dayjs(requestedReviewDate,'YYYY-MM-DD',true).isValid()?requestedReviewDate:dayjs().subtract(1,'day').format('YYYY-MM-DD'));
  const [reviewReports,setReviewReports]=useState<DailyReport[]>([]);
  const [reviewVacations,setReviewVacations]=useState<MemberVacation[]>([]);
  const [reviewLoading,setReviewLoading]=useState(false);
  const [reviewSaving,setReviewSaving]=useState(false);
  const [reviewFilter,setReviewFilter]=useState<ReviewFilter>('PENDING');
  const [reportView,setReportView]=useState<'REVIEW'|'HISTORY'>('REVIEW');
  const [memberQuery,setMemberQuery]=useState('');const [historyQuery,setHistoryQuery]=useState('');
  const [reviewError,setReviewError]=useState('');const [historyError,setHistoryError]=useState('');
  const reviewRead=useRef<{id:number;controller?:AbortController}>({id:0});const historyRead=useRef<{id:number;controller?:AbortController}>({id:0});
  const reviewActionLock=useRef(false);const saveLock=useRef(false);
  const desktop=useSyncExternalStore(subscribeDesktop,desktopSnapshot,()=>false);
  const [editingReport,setEditingReport]=useState<DailyReport>();
  const [reviewSelection, setReviewing] = useState<DailyReport>();
  const reviewing=reviewSelection?(reviewReports.find(report=>report.id===reviewSelection.id)??history.find(report=>report.id===reviewSelection.id)??(reviewLoading||historyLoading?reviewSelection:undefined)):undefined;
  const [reviewNote, setReviewNote] = useState('');
  const manager = data.user?.role === 'MANAGER' || isAdminRole(data.user?.role);
  const mine = data.dailyReports.find((item) => item.userId === data.user?.id);
  const selectedReport=editingReport??(entryDate===dayjs().subtract(1,'day').format('YYYY-MM-DD')?mine:history.find(item=>item.userId===data.user?.id&&item.date===entryDate));
  const accounts = (Form.useWatch('accounts', form) ?? []) as DailyAccount[];
  const totalPrivateMessages = accounts.reduce((sum, item) => sum + (Number(item?.privateMessages) || 0), 0);
  const normalAccounts = accounts.filter((item) => (item?.status ?? 'NORMAL') === 'NORMAL').length;
  const loadHistory=async(fresh=false)=>{historyRead.current.controller?.abort();const controller=new AbortController(),id=++historyRead.current.id;historyRead.current.controller=controller;setHistoryLoading(true);setHistoryError('');try{const next=await api<DailyReport[]>('/daily-reports?date=all',{signal:controller.signal,...(fresh?{cache:'no-store' as const}:{})});if(!controller.signal.aborted&&id===historyRead.current.id)setHistory(next);return next;}catch(error){if(!controller.signal.aborted)setHistoryError('历史记录暂时无法读取，已显示的记录仍保留。');return undefined;}finally{if(!controller.signal.aborted&&id===historyRead.current.id)setHistoryLoading(false);}};
  const loadReviewDate=async()=>{if(!manager)return undefined;reviewRead.current.controller?.abort();const controller=new AbortController(),id=++reviewRead.current.id;reviewRead.current.controller=controller;setReviewLoading(true);setReviewError('');try{const [reports,vacations]=await Promise.all([api<DailyReport[]>(`/daily-reports?date=${reviewDate}`,{cache:'no-store',signal:controller.signal}),api<MemberVacation[]>(`/member-vacations?startDate=${reviewDate}&endDate=${reviewDate}`,{cache:'no-store',signal:controller.signal})]);if(!controller.signal.aborted&&id===reviewRead.current.id){setReviewReports(reports);setReviewVacations(vacations);}return controller.signal.aborted?undefined:reports;}catch(error){if(!controller.signal.aborted)setReviewError('该日核验记录暂时无法读取，请重试。未确认的成员不会标为未提交。');return undefined;}finally{if(!controller.signal.aborted&&id===reviewRead.current.id)setReviewLoading(false);}};
  const save = async () => {
    if(saveLock.current)return;saveLock.current=true;
    setSaveError('');
    let submitted: DailyReport;
    let submittedDate: string;
    try {
      const values = await form.validateFields();
      setSaving(true);
      submittedDate=editingReport?.date??entryDate;
      submitted=await api<DailyReport>('/daily-reports', { method: 'POST', body: JSON.stringify({ ...values, accounts: (values.accounts ?? []).map((item: DailyAccount, index: number) => ({ ...item, id: item.id || `account-${index + 1}` })) , date: submittedDate }) });
      if(submitted.date!==submittedDate||submitted.userId!==data.user?.id||submitted.accountCount!==accounts.length)throw new Error('DAILY_REPORT_SAVE_UNCONFIRMED');
      setEditingReport(undefined);
    } catch(error) {
      const validation=error as {errorFields?:Array<{name:(string|number)[]}>};
      const detail=validation.errorFields?.length?'请补齐标红的必填项目后再提交。':dailyReportSaveMessage(error);
      setSaveError(detail);
      message.error(detail);
      if(validation.errorFields?.[0])form.scrollToField(validation.errorFields[0].name,{block:'center'});
      setSaving(false);saveLock.current=false;
      return;
    }
    const persistedReport=submitted!;
    const persistedDate=submittedDate!;
    try {
      await data.reload();
      const refreshed=await loadHistory(true);
      const confirmed=refreshed?.find(item=>item.id===persistedReport.id&&item.date===persistedDate&&item.accountCount===accounts.length);
      if(!confirmed)throw new Error('DAILY_REPORT_SAVE_UNCONFIRMED');
      message.success(`${persistedDate===dayjs().subtract(1,'day').format('YYYY-MM-DD')?'昨日':'历史'}运营数据已保存：${persistedReport.accountCount} 个账号，等待组长核验`);
    } catch {
      const detail=`服务器已保存 ${persistedReport.accountCount} 个账号；页面刷新暂时失败，请稍后刷新后查看，勿重复提交。`;
      setSaveError(detail);
      message.warning(detail);
    } finally { setSaving(false);saveLock.current=false; }
  };
  const uploadDailyEvidence=async(file:File)=>{setEvidenceUploading(true);try{const result=await uploadEvidence(file);form.setFieldValue('evidenceUrl',result.url);message.success('日报证据已安全上传');}catch{message.error('证明上传失败，请检查网络或文件格式后重试；日报内容未受影响。');}finally{setEvidenceUploading(false);}};
  const review = async (status: 'APPROVED' | 'NEEDS补充',advance=false) => {
    if(!reviewing||reviewActionLock.current||!['PENDING','NEEDS补充'].includes(reviewing.status))return;
    if(reviewSelection&&reviewing.updatedAt!==reviewSelection.updatedAt){setReviewing(reviewing);message.warning('该日报刚刚更新，已显示最新内容，请重新核对后再提交核验。');return;}
    if(status==='NEEDS补充'&&!reviewNote.trim()){message.warning('退回时请写明需要补充的内容');return;}
    reviewActionLock.current=true;setReviewSaving(true);
    const selected=reviewing;let persisted=false;
    try{
      await api(`/daily-reports/${selected.id}/review`,{method:'PATCH',body:JSON.stringify({status,reviewNote})});persisted=true;
      const updated=reviewReports.map(report=>report.id===selected.id?{...report,status,reviewNote}:report);
      setReviewReports(updated);setHistory(rows=>rows.map(report=>report.id===selected.id?{...report,status,reviewNote}:report));
      const [directory,refreshed]=await Promise.allSettled([data.reload(),loadReviewDate(),loadHistory()]);
      const latest=refreshed.status==='fulfilled'&&refreshed.value?refreshed.value:updated;
      const next=advance?nextReviewReport(latest,teamOperators.map(member=>member.id),selected.userId,reviewFilter,memberQuery,memberNames):undefined;
      setReviewing(next);setReviewNote('');
      if(directory.status==='rejected'||refreshed.status==='rejected'||!refreshed.value)message.warning('核验结果已保存，列表暂未刷新，请稍后重试刷新。');
      else message.success(next?'已通过，已打开下一位待核验成员':advance?'已通过，当前筛选下已没有其他待核验成员':status==='APPROVED'?'日报已通过核验':'已退回补充，组员可重新提交');
    }catch{message.error(persisted?'核验结果已保存，页面暂未更新，请刷新查看。':'核验未保存，请重试；当前说明已保留。');}finally{reviewActionLock.current=false;setReviewSaving(false);}
  };
  useEffect(() => {
    const selected=selectedReport;const source=selected?.accountDetails?.length?selected.accountDetails:data.operatingAccounts;
    if(source.length||selected)form.setFieldsValue({accounts:source.length?source.map((item)=>({...item,status:item.status??'NORMAL',privateMessages:selected?item.privateMessages:0,contentCount:selected?item.contentCount:null})):[{account:'',profileUrl:'',platform:undefined,status:'NORMAL',privateMessages:0,contentCount:null}],evidenceUrl:selected?.evidenceUrl??'',evidenceNote:selected?.evidenceNote??''});
  }, [selectedReport?.id,entryDate,data.operatingAccounts.map((item)=>item.id).join(',')]);
  useEffect(()=>{void loadHistory();},[data.user?.id]);
  useEffect(()=>{setReviewReports([]);setReviewVacations([]);setReviewing(undefined);setReviewNote('');void loadReviewDate();},[manager,reviewDate]);
  useEffect(()=>()=>{reviewRead.current.id++;historyRead.current.id++;reviewRead.current.controller?.abort();historyRead.current.controller?.abort();},[]);
  useEffect(()=>{if(!manager)return;const timer=window.setInterval(()=>void loadReviewDate(),30_000);return()=>window.clearInterval(timer);},[manager,reviewDate]);
  useEffect(()=>{if(requestedReviewDate&&dayjs(requestedReviewDate,'YYYY-MM-DD',true).isValid()&&requestedReviewDate!==reviewDate)setReviewDate(requestedReviewDate);},[requestedReviewDate]);
  const teamOperators=data.members.filter(member=>member.active&&member.employmentStatus!=='LEFT'&&member.role==='OPERATOR'&&(isAdminRole(data.user?.role)||member.teamId===data.user?.teamId));
  const vacationMemberIds=new Set(reviewVacations.map(item=>item.memberId));
  const reviewRows:DailyReport[]=teamOperators.map(member=>reviewReports.find(report=>report.userId===member.id)??({id:`${vacationMemberIds.has(member.id)?'leave':'missing'}-${reviewDate}-${member.id}`,date:reviewDate,userId:member.id,memberName:member.name,accountCount:0,activeAccounts:0,privateMessages:0,status:vacationMemberIds.has(member.id)?'ON_LEAVE':'MISSING',createdAt:'',updatedAt:''} as unknown as DailyReport));
  const skippedReview=(record:DailyReport)=>String(record.status)==='MISSING'||String(record.status)==='ON_LEAVE';
  const reviewCounts={pending:reviewRows.filter(record=>record.status==='PENDING').length,needs:reviewRows.filter(record=>record.status==='NEEDS补充').length,approved:reviewRows.filter(record=>record.status==='APPROVED').length,missing:reviewRows.filter(record=>String(record.status)==='MISSING').length,onLeave:reviewRows.filter(record=>String(record.status)==='ON_LEAVE').length};
  const memberNames=new Map(data.members.map(member=>[member.id,`${member.name} ${member.username}`]));
  const visibleReviewRows=filterReviewReports(reviewRows,reviewFilter,memberQuery,memberNames);
  const visibleHistory=history.filter(record=>!historyQuery.trim()||`${record.memberName??''} ${memberNames.get(record.userId)??''} ${record.date}`.toLocaleLowerCase().includes(historyQuery.trim().toLocaleLowerCase()));
  useEffect(()=>{if(!manager||!desktop||reportView!=='REVIEW'||reviewLoading||reviewError)return;if(reviewing&&!visibleReviewRows.some(report=>report.id===reviewing.id))return;if(!reviewing&&visibleReviewRows.length){setReviewing(visibleReviewRows[0]);setReviewNote('');}},[manager,desktop,reportView,reviewLoading,reviewError,reviewFilter,memberQuery,reviewReports,reviewVacations]);
  useEffect(()=>{if(!manager||!requestedMemberId||reviewLoading||(requestedReviewDate&&requestedReviewDate!==reviewDate))return;const record=reviewRows.find(item=>item.userId===requestedMemberId);if(record&&String(record.status)!=='MISSING'&&record.status!=='APPROVED'){setReviewing(record);setReviewNote('');const next=new URLSearchParams(searchParams);next.delete('memberId');setSearchParams(next,{replace:true});}},[manager,requestedMemberId,requestedReviewDate,reviewLoading,reviewReports,reviewDate]);
  const requestReviewChange=(apply:()=>void)=>{if(reviewSaving)return;if(reviewNote.trim())Modal.confirm({title:'离开当前核验内容？',content:'当前未提交的核验说明将被清除。',okText:'确认切换',cancelText:'继续填写',onOk:apply});else apply();};
  const reportTiming=(record:DailyReport)=>submissionTiming(record.createdAt,record.date);
  const reportMemberLabel=(record:DailyReport)=>{const member=data.members.find(item=>item.id===record.userId);return <Space size={4}>{record.memberName??member?.name??'—'}<NewcomerTag value={member?newcomerInfo(member.joinedAt,record.date):undefined}/></Space>;};
  const yesterday=dayjs().subtract(1,'day').format('YYYY-MM-DD');
  const yesterdayMine=history.find(record=>record.userId===data.user?.id&&record.date===yesterday);
  const yesterdayTeam=history.filter(record=>record.date===yesterday&&teamOperators.some(member=>member.id===record.userId));
  const yesterdayApproved=yesterdayTeam.filter(record=>record.status==='APPROVED').length;
  const accountColumns = [
    { title: '账号', dataIndex: 'account', width: 160 },
    { title: '主页链接', dataIndex: 'profileUrl', render: (value: string) => value ? <a href={value} target="_blank" rel="noreferrer">打开主页</a> : <Typography.Text type="secondary">未填写</Typography.Text> },
    { title: '平台', dataIndex: 'platform', width: 110 },
    { title: '私信次数', dataIndex: 'privateMessages', width: 110 },
    { title: '内容条数', dataIndex: 'contentCount', width: 110, render: (value: number | null) => value ?? '—' },
    { title: '账号状态', dataIndex: 'status', width: 110, render: (value: string) => <Tag color={value === 'ABNORMAL' ? 'red' : 'green'}>{value === 'ABNORMAL' ? '异常' : '正常'}</Tag> },
  ];
  const reviewContent=reviewing&&skippedReview(reviewing)?<Empty description={String(reviewing.status)==='ON_LEAVE'?'该成员休假免填，无需核验。':'该成员尚未提交，提交后可在这里核验。'}/>:<><div className="review-modal-summary"><div><span>账号</span><b>{reviewing?.accountCount ?? 0} 个</b></div><div><span>私信</span><b>{reviewing?.privateMessages ?? 0} 次</b></div><div><span>CRM新增</span><b>{reviewing?.crmBound===false?'待绑定 CRM 员工 ID':reviewing?.crmLeads==null?'CRM 待确认':`${reviewing.crmLeads} 人`}</b></div><div><span>获客率</span><b>{reviewing?.crmBound===false?'—':reviewing?.qualityRate==null?'待确认':`${reviewing.qualityRate}%`}</b></div></div>{reviewing?.evidenceNote&&<Typography.Paragraph className="review-evidence-note"><b>组员说明：</b>{reviewing.evidenceNote}</Typography.Paragraph>}{reviewing?.evidenceUrl?<Typography.Paragraph><Button size="small" onClick={()=>void downloadEvidence(reviewing.evidenceUrl!,'日报证明')}>查看组员上传的证明</Button></Typography.Paragraph>:<Typography.Paragraph type="secondary">组员未上传证明</Typography.Paragraph>}<div className="review-modal-accounts"><Typography.Text strong>账号明细</Typography.Text>{reviewing?.accountDetails?.length?<div className="review-account-list">{reviewing.accountDetails.map((account,index)=><article className="review-account-row" key={account.id??`${account.account}-${index}`}><div><b>{account.account}</b><span>{account.platform}</span><a href={account.profileUrl} target="_blank" rel="noreferrer">打开主页</a></div><div><span>私信 <b>{account.privateMessages}</b> 次</span><span>内容 <b>{account.contentCount??'—'}</b> 条</span><Tag color={account.status==='ABNORMAL'?'red':'green'}>{account.status==='ABNORMAL'?'异常':'正常'}</Tag></div></article>)}</div>:<Typography.Text type="secondary">该员工仍使用旧版汇总填报</Typography.Text>}</div><Input.TextArea disabled={reviewSaving||reviewing?.status==='APPROVED'} rows={3} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} placeholder="核验说明；退回时请写明需要补充的内容" /></>;
  const reviewActions=reviewing&&!skippedReview(reviewing)&&reviewing.status!=='APPROVED'?<Space wrap><Button disabled={reviewSaving||reviewLoading} onClick={()=>void review('NEEDS补充')}>退回补充</Button><Button disabled={reviewLoading} loading={reviewSaving} type="primary" onClick={()=>void review('APPROVED')}>通过核验</Button>{reportView==='REVIEW'&&reviewing.date===reviewDate&&<Button disabled={reviewSaving} type="primary" ghost onClick={()=>void review('APPROVED',true)}>通过并核验下一位</Button>}</Space>:<Typography.Text type="secondary">{reviewing?.status==='APPROVED'?'该日报已通过核验':reviewing?'等待成员提交':'选择成员后开始核验'}</Typography.Text>;
  return <div className="page daily-reports-page">
    <Flex justify="space-between" align="center"><div><Typography.Title level={2}>{manager ? '每日数据核验' : '每日数据填报'}</Typography.Title><Typography.Paragraph type="secondary">逐个登记运营账号，组长可核对平台、主页、私信与内容产出；CRM获客量自动回流。</Typography.Paragraph></div>{!manager&&<Tag color={editingReport?'red':selectedReport?.status === 'APPROVED' ? 'green' : selectedReport ? 'orange' : 'default'}>{editingReport?'补充历史日报':selectedReport?.status === 'APPROVED' ? '已核验' : selectedReport ? '待核验' : '所选日期未提交'}</Tag>}</Flex>
    <Card className="panel daily-status-card"><div className="daily-status-grid"><div><Typography.Text type="secondary">数据所属日期</Typography.Text><b>{manager?dayjs(reviewDate).format('YYYY年M月D日'):dayjs(editingReport?.date??entryDate).format('YYYY年M月D日')}</b></div><div><Typography.Text type="secondary">最后提交时间</Typography.Text><b>{manager?'查看下方成员明细':selectedReport?.updatedAt?dayjs(selectedReport!.updatedAt).format('M月D日 HH:mm:ss'):'尚未提交'}</b></div><div><Typography.Text type="secondary">提交时效</Typography.Text>{!manager&&selectedReport?<Tag color={reportTiming(selectedReport!)==='LATE'?'red':'green'}>{reportTiming(selectedReport!)==='LATE'?'迟交':'正常提交'}</Tag>:<Tag>{manager?'按成员查看':'未提交'}</Tag>}</div><div><Typography.Text type="secondary">昨日是否闭环</Typography.Text>{manager?<Tag color={teamOperators.length>0&&yesterdayApproved===teamOperators.length?'green':'orange'}>{yesterdayApproved}/{teamOperators.length} 人已闭环</Tag>:<Tag color={yesterdayMine?.status==='APPROVED'?'green':'orange'}>{yesterdayMine?.status==='APPROVED'?'已闭环':yesterdayMine?.status==='NEEDS补充'?'退回待补':yesterdayMine?'待组长核验':'昨日未提交'}</Tag>}</div></div></Card>
    {!manager && <Card className="panel daily-report-form" title={`填写 ${dayjs(editingReport?.date??entryDate).format('YYYY年M月D日')} 运营账号数据`} extra={editingReport?<Button onClick={()=>{setEditingReport(undefined);setEntryDate(dayjs().subtract(1,'day').format('YYYY-MM-DD'));}}>取消补充</Button>:<Space><DatePicker allowClear={false} value={dayjs(entryDate)} format="YYYY年MM月DD日" disabledDate={value=>{const day=value.format('YYYY-MM-DD'),today=dayjs().format('YYYY-MM-DD'),yesterday=dayjs().subtract(1,'day').format('YYYY-MM-DD');return day>=today||(value.format('YYYY-MM')!==dayjs().format('YYYY-MM')&&day!==yesterday);}} onChange={value=>value&&setEntryDate(value.format('YYYY-MM-DD'))}/>{selectedReport?<Typography.Text type="secondary">最后保存：{dayjs(selectedReport.updatedAt).format('HH:mm:ss')}</Typography.Text>:<Tag>所选日期尚未提交</Tag>}</Space>}>
      {selectedReport&&<div className="daily-submit-time"><span>首次提交：{dayjs(selectedReport.createdAt).format('YYYY年M月D日 HH:mm:ss')}</span><span>最后更新：{dayjs(selectedReport.updatedAt).format('YYYY年M月D日 HH:mm:ss')}</span><b>{editingReport?'按退回意见补充后重新提交':selectedReport.status==='APPROVED'?'该日报已通过，历史数据已锁定':'可继续更新所选日期的数据'}</b></div>}
      <Typography.Paragraph type="secondary">账号资料首次填写后会自动保存；以后每天只需填写私信次数和内容条数。账号停用或受限时，将状态改为“异常”即可。</Typography.Paragraph>
      {saveError&&<Alert className="daily-save-feedback" type="error" showIcon closable onClose={()=>setSaveError('')} message="日报未提交" description={saveError}/>}
      <Form form={form} layout="vertical" initialValues={{ accounts: [{ account: '', profileUrl: '', platform: undefined, status: 'NORMAL', privateMessages: 0, contentCount: null }] }}>
        <Form.List name="accounts">
          {(fields, { add, remove }) => <>
            <div className="daily-account-scroll">{fields.map((field, index) => {const savedId=form.getFieldValue(['accounts',field.name,'id']);return <Card key={field.key} size="small" className="daily-account-card" title={`账号 ${index + 1}`} extra={savedId?<Tag color="blue">账号资料已保存</Tag>:fields.length > 1 && <Button type="text" danger icon={<DeleteOutlined />} onClick={() => remove(field.name)}>删除</Button>}>
              <Form.Item hidden name={[field.name,'id']}><Input/></Form.Item><Row gutter={12}><Col xs={24} md={4}><Form.Item {...field} label="账号" name={[field.name, 'account']} rules={[{ required: true, message: '请输入账号名称' }]}><Input placeholder="如：帧野小李" /></Form.Item></Col><Col xs={24} md={7}><Form.Item {...field} label="账号主页链接" name={[field.name, 'profileUrl']} rules={[{ required: true, message: '请填写主页链接' }, { type: 'url', message: '请输入有效链接' }]}><Input placeholder="https://..." /></Form.Item></Col><Col xs={12} md={3}><Form.Item {...field} label="平台" name={[field.name, 'platform']} rules={[{ required: true, message: '请选择平台' }]}><Select placeholder="选择平台" options={['抖音', '小红书', '闲鱼', '视频号', '其他'].map((item) => ({ label: item, value: item }))} /></Form.Item></Col><Col xs={12} md={3}><Form.Item {...field} label="私信次数" name={[field.name, 'privateMessages']} rules={[{ required: true, message: '请输入次数' }]}><InputNumber min={0} precision={0} style={{ width: '100%' }} /></Form.Item></Col><Col xs={12} md={4}><Form.Item {...field} label="内容条数（可选）" name={[field.name, 'contentCount']}><InputNumber min={0} precision={0} style={{ width: '100%' }} /></Form.Item></Col><Col xs={12} md={3}><Form.Item {...field} label="账号状态" name={[field.name, 'status']} rules={[{required:true}]}><Select options={[{value:'NORMAL',label:'正常'},{value:'ABNORMAL',label:'异常'}]}/></Form.Item></Col></Row>
            </Card>})}</div>
            <Button type="dashed" block onClick={() => add({ account: '', profileUrl: '', platform: undefined, status: 'NORMAL', privateMessages: 0, contentCount: null })}>＋ 添加账号</Button>
          </>}
        </Form.List>
        <Flex gap={24} wrap="wrap" className="daily-report-totals"><Statistic title="账号总数" value={accounts.length} suffix="个" /><Statistic title="正常账号" value={normalAccounts} suffix="个" /><Statistic title="今日私信总数" value={totalPrivateMessages} suffix="次" /></Flex>
        <Form.Item label="私信截图或证明（可选）" extra="支持图片、录音和 PDF，单个文件不超过12MB；仅本人、本组组长和超管可读取"><Space direction="vertical" style={{width:'100%'}}><input type="file" accept="image/png,image/jpeg,image/webp,audio/mpeg,audio/mp4,audio/wav,application/pdf" disabled={evidenceUploading} onChange={event=>{const file=event.target.files?.[0];if(file)void uploadDailyEvidence(file);event.currentTarget.value='';}}/><Form.Item noStyle shouldUpdate={(previous,current)=>previous.evidenceUrl!==current.evidenceUrl}>{({getFieldValue})=><Space.Compact style={{width:'100%'}}><Form.Item name="evidenceUrl" noStyle><Input readOnly placeholder={evidenceUploading?'正在上传…':'尚未上传证明'}/></Form.Item>{getFieldValue('evidenceUrl')&&<Button onClick={()=>void downloadEvidence(getFieldValue('evidenceUrl'),'日报证明')}>查看</Button>}</Space.Compact>}</Form.Item></Space></Form.Item><Form.Item label="补充说明（可选）" name="evidenceNote"><Input.TextArea rows={3} placeholder="说明账号变化、异常或截图范围" /></Form.Item><div className="daily-submit-bar"><Button type="primary" disabled={selectedReport?.status==='APPROVED'||evidenceUploading} loading={saving} onClick={() => void save()}>{selectedReport?.status==='APPROVED'?'已通过，不能修改':editingReport?'重新提交核验':selectedReport?'更新所选日期数据':'提交所选日期数据'}</Button></div>
      </Form>
    </Card>}
    {manager&&<div className="report-workspace-tabs"><Segmented disabled={reviewSaving} value={reportView} onChange={value=>requestReviewChange(()=>{setReportView(value as 'REVIEW'|'HISTORY');setReviewing(undefined);setReviewNote('');})} options={[{value:'REVIEW',label:'待处理与核验'},{value:'HISTORY',label:'历史记录'}]}/><Typography.Text type="secondary">先选成员，再核验；列表位置不会随明细展开改变。</Typography.Text></div>}
    {manager&&reportView==='REVIEW'&&<Card className="panel report-review-card" title="成员核验工作区" extra={<Space wrap><DatePicker disabled={reviewSaving} allowClear={false} value={dayjs(reviewDate)} format="YYYY年MM月DD日" disabledDate={value=>value.format('YYYY-MM-DD')>=dayjs().format('YYYY-MM-DD')} onChange={value=>{if(!value)return;requestReviewChange(()=>{setReviewDate(value.format('YYYY-MM-DD'));setReviewing(undefined);setReviewNote('');const next=new URLSearchParams(searchParams);next.delete('date');next.delete('memberId');setSearchParams(next,{replace:true});});}}/><RefreshDataButton loading={reviewLoading} onClick={()=>void loadReviewDate()}>刷新队列</RefreshDataButton></Space>}>
      <div className="report-review-toolbar"><Input disabled={reviewSaving} allowClear prefix={<SearchOutlined/>} value={memberQuery} onChange={event=>{const value=event.target.value;requestReviewChange(()=>{setMemberQuery(value);setReviewing(undefined);setReviewNote('');});}} placeholder="搜索姓名或账号" aria-label="搜索核验成员"/><div className="review-filter-buttons">{([{value:'PENDING',label:'待核验',count:reviewCounts.pending},{value:'MISSING',label:'未提交',count:reviewCounts.missing},{value:'NEEDS补充',label:'待补充',count:reviewCounts.needs},{value:'APPROVED',label:'已通过',count:reviewCounts.approved},{value:'ALL',label:'全部',count:reviewRows.length}] as const).map(item=><Button disabled={reviewSaving} key={item.value} type={reviewFilter===item.value?'primary':'default'} onClick={()=>requestReviewChange(()=>{setReviewFilter(item.value);setReviewing(undefined);setReviewNote('');})}>{item.label} {reviewLoading||reviewError?'—':item.count}</Button>)}</div></div>
      <div className="review-scope-note"><span>{dayjs(reviewDate).format('M月D日')} · {visibleReviewRows.length} 位成员{memberQuery?` · 搜索“${memberQuery}”`:''}</span><span>休假 {reviewLoading||reviewError?'—':reviewCounts.onLeave} 人免填</span></div>
      {reviewError&&<Alert type="error" showIcon message={reviewError} action={<Button onClick={()=>void loadReviewDate()}>重试</Button>}/>}
      <div className="report-review-workspace"><div className="review-member-queue" aria-label="成员核验队列" aria-busy={reviewLoading}>{reviewLoading&&!reviewReports.length?<div className="review-queue-empty">正在读取成员日报…</div>:reviewError&&!reviewReports.length?<div className="review-queue-empty">记录尚未确认，请先重试。</div>:visibleReviewRows.length?visibleReviewRows.map(record=><button className={`review-member-option ${reviewing?.id===record.id?'selected':''}`} key={record.id} type="button" disabled={reviewSaving} aria-pressed={reviewing?.id===record.id} onClick={()=>{if(reviewing?.id===record.id)return;const choose=()=>{setReviewing(record);setReviewNote('');};requestReviewChange(choose);}}><div><b>{record.memberName??data.members.find(member=>member.id===record.userId)?.name??'成员'}</b><Tag color={record.status==='APPROVED'?'green':String(record.status)==='MISSING'||record.status==='NEEDS补充'?'red':String(record.status)==='ON_LEAVE'?'default':'gold'}>{reviewStatusLabel(record.status)}</Tag></div><p>{skippedReview(record)?String(record.status)==='ON_LEAVE'?'已安排休假，无需提交':'等待组员提交日报':`${record.accountCount} 个账号 · ${record.privateMessages} 次私信`}</p><small>{skippedReview(record)?'':`最后提交 ${dayjs(record.updatedAt).format('M月D日 HH:mm')}`}</small></button>):<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={memberQuery?'未找到符合条件的成员':'当前分类暂无成员'}/>}</div>
      <section className="review-inline-panel">{reviewing?<><header><div><small>核验详情</small><h3>{reviewing.memberName??data.members.find(member=>member.id===reviewing.userId)?.name??'成员'}<span>{dayjs(reviewing.date).format('M月D日')}</span></h3></div><Tag>{reviewStatusLabel(reviewing.status)}</Tag></header><div className="review-inline-content">{reviewSelection&&reviewing.updatedAt!==reviewSelection.updatedAt&&<Alert type="info" showIcon message="组员更新了这份日报，以下为最新内容；请重新核对后再提交核验。"/>}{reviewContent}</div><footer>{reviewActions}</footer></>:<div className="review-panel-empty"><Empty description="从左侧选择一位成员"/></div>}</section></div>
    </Card>}
    {(!manager||reportView==='HISTORY')&&<Card className="panel daily-history-card" title={manager?'团队每日填报历史':'我的每日填报历史'} extra={<RefreshDataButton size="small" loading={historyLoading} onClick={()=>void loadHistory()}>刷新记录</RefreshDataButton>}><Input allowClear prefix={<SearchOutlined/>} value={historyQuery} onChange={event=>setHistoryQuery(event.target.value)} placeholder="搜索姓名、账号或日期" aria-label="搜索日报历史" style={{maxWidth:320,marginBottom:14}}/>{historyError&&<Alert type="error" message={historyError} action={<Button onClick={()=>void loadHistory()}>重试</Button>}/>}<Typography.Paragraph type="secondary">每一行对应一天；首次提交晚于数据所属日期标记为迟交，补充重提仍保留首次提交时间。</Typography.Paragraph><Table rowKey="id" loading={historyLoading} dataSource={visibleHistory} pagination={{pageSize:10,showSizeChanger:false}} scroll={{x:1260}} columns={[{title:'数据所属日期',dataIndex:'date',fixed:'left',width:140,render:(value:string)=>dayjs(value).format('YYYY年M月D日')},...(manager?[{title:'成员',dataIndex:'memberName',width:120}]:[]),{title:'账号总数',dataIndex:'accountCount',width:100},{title:'正常账号',dataIndex:'activeAccounts',width:100},{title:'私信次数',dataIndex:'privateMessages',width:110,sorter:(a:DailyReport,b:DailyReport)=>a.privateMessages-b.privateMessages},{title:'内容条数',width:100,render:(_:unknown,record:DailyReport)=>(record.accountDetails??[]).reduce((sum,item)=>sum+Number(item.contentCount??0),0)},{title:'首次提交',dataIndex:'createdAt',width:170,render:(value:string)=>dayjs(value).format('M月D日 HH:mm:ss')},{title:'最后提交',dataIndex:'updatedAt',width:170,render:(value:string)=>dayjs(value).format('M月D日 HH:mm:ss')},{title:'提交时效',width:100,render:(_:unknown,record:DailyReport)=><Tag color={reportTiming(record)==='LATE'?'red':'green'}>{reportTiming(record)==='LATE'?'迟交':'正常'}</Tag>},{title:'核验状态',dataIndex:'status',width:100,render:(value:string)=><Tag color={value==='APPROVED'?'green':value==='NEEDS补充'?'red':'orange'}>{value==='APPROVED'?'已通过':value==='NEEDS补充'?'需补充':'待核验'}</Tag>},{title:'是否闭环',width:100,render:(_:unknown,record:DailyReport)=><Tag color={record.status==='APPROVED'?'green':'orange'}>{record.status==='APPROVED'?'已闭环':'未闭环'}</Tag>},{title:'操作',fixed:'right',width:110,render:(_:unknown,record:DailyReport)=>manager?(record.status==='APPROVED'?<Tag color="green">已完成</Tag>:<Button size="small" onClick={()=>setReviewing(record)}>核验</Button>):record.status==='NEEDS补充'?<Button size="small" danger onClick={()=>{setEditingReport(record);setEntryDate(record.date);window.scrollTo({top:0,behavior:'smooth'});}}>补充重提</Button>:null}]} expandable={{expandedRowRender:(record)=><Table rowKey="id" size="small" pagination={false} columns={accountColumns} dataSource={record.accountDetails??[]}/>}}/></Card>}
    <Modal width={760} title={`核验${reviewing?.memberName??''}的${reviewing?dayjs(reviewing.date).format('M月D日'):''}数据`} open={!!reviewing&&(!desktop||reportView==='HISTORY')} onCancel={()=>{requestReviewChange(()=>{setReviewing(undefined);setReviewNote('');});}} maskClosable={!reviewSaving} closable={!reviewSaving} footer={reviewActions}>{reviewContent}</Modal>
  </div>;
}

