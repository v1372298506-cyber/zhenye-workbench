/** All copy and placeholder entry data can be replaced without changing authentication. */
export const loginContent={
  brand:'Workspace',brandLabel:'工作空间占位品牌',heading:'欢迎回来',subtitle:'登录并进入你的工作空间',
  usernameLabel:'登录账号',usernamePlaceholder:'输入你的账号',passwordLabel:'密码',passwordPlaceholder:'输入你的密码',
  remember:'记住账号和密码',rememberHint:'仅限本人设备',submit:'登录工作空间',submitting:'正在验证…',
  divider:'其他入口',newUser:'需要新的账号？',access:'联系管理员',requiredUsername:'请先填写登录账号',requiredPassword:'请先填写密码',
  footerLinks:[{key:'help',label:'使用帮助'},{key:'privacy',label:'访问说明'},{key:'password',label:'找回密码'}],
  info:{
    password:{title:'找回访问权限',body:'请联系管理员核对账号并重置密码。此处说明为占位内容，可按实际流程替换。'},
    access:{title:'申请工作空间账号',body:'账号由管理员统一开通。请向管理员提供你的姓名与所属团队，此处为占位说明。'},
    placeholder:{title:'入口暂未开放',body:'此入口仅作页面样式占位。请使用上方账号和密码登录。'},
    help:{title:'使用帮助',body:'这里放置登录与使用帮助。当前为占位内容，可在后续替换。'},
    privacy:{title:'访问说明',body:'这里放置实际的隐私与使用说明。当前为占位内容，不代表已经发布正式政策。'},
  },
} as const;
export type LoginInfoKey=keyof typeof loginContent.info;
export const placeholderEntries=[{id:'one',label:'占位入口一',icon:'square'},{id:'two',label:'占位入口二',icon:'circle'},{id:'three',label:'占位入口三',icon:'diamond'}] as const;
