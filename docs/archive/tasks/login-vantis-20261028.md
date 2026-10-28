# #249 Vantis 参考样式替换登录页

- 已先读取参考 HTML/CSS 与截图，并向用户给出 token；不承接已取消 Cartwell 设计。
- 独占 auth.tsx 展示接入、features/auth 组件/文案/样式、Tailwind/PostCSS 配置、web 依赖与根 lock、本地预览接入。
- 保留账号密码登录、账号归一化、记住账号、令牌与错误码处理；不修改后端、CRM、权限、业务页面或上线状态。
- 使用 React + 独立前缀 Tailwind，禁用 preflight；原创 SVG 占位插图与 Logo，所有文案可在数据文件替换。
- 只做本地预览、响应式与交互核验，不部署、不 push。预览不发送真实凭证。
