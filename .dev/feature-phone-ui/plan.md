# T-001 手机会话主流程

先统一 compact 视觉契约，再改连接与项目选择、单行标题和抽屉，最后改消息阅读与输入。用组件测试和 verify-pie 交互回归复核。无前置工单。

WCAG 相对亮度实算，phoneInk 对 phonePaper 14.77，对 phoneMist 13.21。phoneTint 对白底 6.14，对 phonePaper 6.04，对 phoneMist 5.40。foregroundExtraMuted 对 phonePaper 5.68，对 phoneWash 5.19。触控目标至少 44。

## 验收记录

- 对照 WT-Bot 的浅色对话与输入栏，保留 Pie 的 π 标识和命令、文件、会话入口。点击标题打开底部菜单，减少常驻导航高度。
- 390 × 844 中文和 320 × 844 英文触屏模拟覆盖新建、历史、草稿、文件预览、图片与命令，另用 320 × 392 核对有限高度下的多图草稿。流式操作用组件测试覆盖。
- 本地证据在 `.dev/audit/evidence/verify-pie-phone-ui-1224/`，查看 `preview.html` 和 `REVIEW.md`。已跑 `npm run check`、`npm run ui-walkthrough` 和 verify-pie 隔离流程。Android、iOS 验证到 JS 导出和 Hermes 字节码编译，未测真机键盘、系统选图或真实模型。
