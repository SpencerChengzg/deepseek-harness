# DSH 静态原型基线

Feature 原型入口为 `spec/prototype/index.html`，使用 `<link rel="stylesheet" href="../../../_ui/base.css">` 引用基础样式。原型采用 DSH 浅色会话视图，可用浏览器直接打开。以仓库源码为视觉依据，真实宿主截图未采集。原型使用合成数据。

- 字体、半径及浅色 token 参考 [base.css](../../packages/client/ui-theme/src/styles/base.css) 和 [design-platform.css](../../packages/client/ui-theme/src/styles/design-platform.css)。
- 左侧会话列表与主列参考 [AppFrame](../../packages/client/ui-layout/src/client/AppFrame.module.css)，居中消息列参考 [ChatView](../../packages/client/ui-chat/src/client/chat/ChatView.module.css)。
- 阻塞提示参考 [QuestionComposer](../../packages/client/ui-user-questions/src/client/QuestionComposer.module.css)。沿用会话、继续、取消及权限相关术语，按任务需要组织状态。

```html
<div class="shell">
  <aside class="sidebar" aria-label="会话列表">…</aside>
  <main class="main">
    <header class="topbar">
      <h1>会话名称</h1>
      <label class="prototype">原型状态 <select id="scenario">…</select></label>
    </header>
    <div class="column">…</div>
  </main>
</div>
```

状态切换属于原型工具，放在业务内容之外。优先复用宿主交互，仅展示需要理解或操作的文字；用样例体现真实任务、边界和失败状态。
