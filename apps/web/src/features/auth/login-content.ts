/** Placeholder copy and visual data. Replace this file without changing authentication. */
export const loginContent = {
  brand: 'Workspace',
  brandLabel: '工作空间占位品牌',
  claim: ['探索新的方向，', '连接每一种可能。'],
  heading: '登录你的工作空间',
  usernameLabel: '登录账号',
  usernamePlaceholder: '输入你的账号',
  passwordLabel: '密码',
  passwordPlaceholder: '输入你的密码',
  remember: '记住账号和密码',
  rememberHint: '仅限本人设备',
  submit: '进入工作空间',
  submitting: '正在验证…',
  help: '忘记密码？',
  newUser: '首次访问？',
  access: '联系管理员',
  footer: '工作空间 · 使用说明 · 隐私提示',
  requiredUsername: '请先填写登录账号',
  requiredPassword: '请先填写密码',
  info: {
    password: { title: '找回访问权限', body: '请联系管理员核对账号并重置密码。此处说明为占位内容，可按实际流程替换。' },
    access: { title: '申请工作空间账号', body: '账号由管理员统一开通。请向管理员提供你的姓名与所属团队，此处为占位说明。' },
  },
} as const;

export const illustrationDots = Array.from({ length: 32 }, (_, index) => ({
  x: 24 + (index * 137 % 750), y: 38 + (index * 197 % 820),
  size: index % 3 ? 2 : 3, opacity: 0.22 + (index % 5) * 0.075,
}));
