import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Col,Flex,Form,Input,InputNumber,Modal,Row,Select,Space,Switch,Tag,Typography,message} from 'antd';
import {BoundedTable as Table} from '../../shared/components/BoundedTable';
import {api} from '../../api';
import type {WorkApp,Role} from '../../types';
const roleLabel:Record<Role,string>={OPERATOR:'业务专员',MANAGER:'组长',SUPER_ADMIN:'超级管理员',ZHENYAN_ADMIN:'品牌超管',YEMEI_ADMIN:'品牌超管'};
const errorText=(error:unknown)=>error instanceof Error?(error.message==='FORBIDDEN'?'当前账号没有应用管理权限。':error.message==='NOT_FOUND'?'该应用已不存在，请刷新列表。':error.message):'请求未完成，请重试。';
export function AppsAdminPage({
  reloadWorkspace,
}: {
  reloadWorkspace: () => Promise<void>;
}) {
  const [items, setItems] = useState<WorkApp[]>([]);
  const [open, setOpen] = useState(false);
  const [deleting,setDeleting]=useState<WorkApp>();
  const [deletingBusy,setDeletingBusy]=useState(false);
  const deletingRef=useRef(false);
  const [actionError,setActionError]=useState('');
  const [refreshWarning,setRefreshWarning]=useState('');
  const [editing, setEditing] = useState<WorkApp>();
  const [form] = Form.useForm();
  const [msg, ctx] = message.useMessage();
  const load = async () => setItems(await api<WorkApp[]>("/admin/apps"));
  useEffect(() => {
    void load().catch(error=>setActionError(errorText(error)));
  }, []);
  const show = (item?: WorkApp) => {
    setEditing(item);
    form.setFieldsValue(
      item ?? {
        openMode: "EMBED",
        roles: ["OPERATOR", "MANAGER", "SUPER_ADMIN"],
        teamIds: [],
        sort: items.length + 1,
        enabled: true,
        icon: "AppstoreOutlined",
      },
    );
    setOpen(true);
  };
  const save = async () => {
    const values = await form.validateFields();
    await api(editing ? `/admin/apps/${editing.id}` : "/admin/apps", {
      method: editing ? "PATCH" : "POST",
      body: JSON.stringify(values),
    });
    msg.success(editing ? "应用已更新" : "应用已添加");
    setOpen(false);
    setEditing(undefined);
    form.resetFields();
    await load();
    await reloadWorkspace();
  };
  const toggle = async (item: WorkApp) => {
    await api(`/admin/apps/${item.id}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled: !item.enabled }),
    });
    msg.success(item.enabled ? "应用已停用" : "应用已启用");
    await load();
    await reloadWorkspace();
  };
  const confirmDelete=async()=>{
    if(!deleting||deletingRef.current)return;
    deletingRef.current=true;setDeletingBusy(true);setActionError('');setRefreshWarning('');
    try{
      await api(`/admin/apps/${encodeURIComponent(deleting.id)}`,{method:'DELETE'});
      setItems(previous=>previous.filter(item=>item.id!==deleting.id));
      setDeleting(undefined);msg.success('应用入口已删除');
      const refreshes=await Promise.allSettled([load(),reloadWorkspace()]);
      if(refreshes.some(result=>result.status==='rejected'))setRefreshWarning('应用已删除，部分列表刷新失败。请刷新页面查看，勿重复删除。');
    }catch(error){setActionError(`删除失败：${errorText(error)}`);}
    finally{deletingRef.current=false;setDeletingBusy(false);}
  };
  return (
    <div className="page">
      {ctx}
      {actionError&&!deleting&&<Alert type="error" showIcon message={actionError}/>}
      {refreshWarning&&<Alert type="warning" showIcon message={refreshWarning}/>}
      <Modal title={`删除应用“${deleting?.name??''}”？`} open={!!deleting} okText="确认删除" cancelText="取消" confirmLoading={deletingBusy} okButtonProps={{danger:true}} cancelButtonProps={{disabled:deletingBusy}} onCancel={()=>{if(!deletingBusy){setDeleting(undefined);setActionError('');}}} onOk={()=>void confirmDelete()}>
        <p>删除后所有员工将不再看到该入口，不会删除独立工具本身。</p>
        {actionError&&<Alert type="error" showIcon message={actionError}/>}
      </Modal>
      <Flex justify="space-between" align="center">
        <div>
          <Typography.Title level={2}>应用管理</Typography.Title>
          <Typography.Paragraph type="secondary">
            新增工具、设置打开方式，并按身份或团队控制可见范围。
          </Typography.Paragraph>
        </div>
        <Button type="primary" onClick={() => show()}>
          添加应用
        </Button>
      </Flex>
      <Table
        rowKey="id"
        dataSource={items}
        pagination={false}
        columns={[
          { title: "排序", dataIndex: "sort", width: 70 },
          {
            title: "应用",
            render: (_, r) => (
              <div>
                <b>{r.name}</b>
                <br />
                <Typography.Text type="secondary">{r.url}</Typography.Text>
              </div>
            ),
          },
          {
            title: "打开方式",
            dataIndex: "openMode",
            render: (v) => <Tag>{v === "EMBED" ? "工作台内" : "新标签页"}</Tag>,
          },
          {
            title: "可见身份",
            dataIndex: "roles",
            render: (v: Role[]) =>
              v.map((x) => <Tag key={x}>{roleLabel[x]}</Tag>),
          },
          {
            title: "状态",
            dataIndex: "enabled",
            render: (v) => (
              <Tag color={v ? "green" : "default"}>
                {v ? "已启用" : "已停用"}
              </Tag>
            ),
          },
          {
            title: "操作",
            render: (_, r) => (
              <Space>
                <Button onClick={() => show(r)}>编辑</Button>
                <Button danger={r.enabled} onClick={() => toggle(r)}>
                  {r.enabled ? "停用" : "启用"}
                </Button>
                <Button danger type="text" onClick={()=>{setActionError('');setDeleting(r);}}>删除</Button>
              </Space>
            ),
          },
        ]}
      />
      <Modal
        width={680}
        title={editing ? "编辑应用" : "添加应用"}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={save}
        okText="保存"
      >
        <Form form={form} layout="vertical">
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item
                label="应用名称"
                name="name"
                rules={[{ required: true, message: "请输入应用名称" }]}
              >
                <Input />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="图标" name="icon">
                <Select
                  options={[
                    "AppstoreOutlined",
                    "PictureOutlined",
                    "MessageOutlined",
                    "ThunderboltOutlined",
                  ].map((v) => ({ label: v, value: v }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            label="网页地址"
            name="url"
            rules={[
              { required: true, message: "请输入网页地址" },
              { type: "url", message: "请输入完整的 http 或 https 地址" },
            ]}
          >
            <Input placeholder="https://" />
          </Form.Item>
          <Form.Item label="简介" name="description">
            <Input.TextArea rows={2} />
          </Form.Item>
          <Row gutter={16}>
            <Col span={12}>
              <Form.Item label="打开方式" name="openMode">
                <Select
                  options={[
                    { label: "工作台内打开", value: "EMBED" },
                    { label: "新标签页", value: "NEW_TAB" },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="首页排序" name="sort">
                <InputNumber min={1} style={{ width: "100%" }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            label="可见身份"
            name="roles"
            rules={[{ required: true, message: "至少选择一种身份" }]}
          >
            <Select
              mode="multiple"
              options={Object.entries(roleLabel).map(([value, label]) => ({
                value,
                label,
              }))}
            />
          </Form.Item>
          <Form.Item label="限制团队（留空代表全部团队）" name="teamIds">
            <Select
              mode="multiple"
              options={[
                { label: "增长一组", value: "team-1" },
                { label: "增长二组", value: "team-2" },
              ]}
            />
          </Form.Item>
          <Form.Item label="立即启用" name="enabled" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
