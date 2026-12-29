# 个人工作台

## 在这个 fork 中启动本机工作台

使用 Node.js 24 和 npm，在仓库根目录执行以下命令。前两条安装命令只需在首次使用或锁文件更新后运行。

```powershell
npm --prefix apps/desktop ci
npm --prefix apps/desktop/research/pdf ci
node apps/desktop/research/preview.mjs
```

打开 [个人工作台](http://127.0.0.1:5173/)。按 Ctrl+B 切换侧栏，在启动终端按 Ctrl+C 停止服务。

- **项目**。点右上「新建项目」，填写名称、类型和项目说明。可选择上级项目，保存后直接打开。项目文件位于 `.local/personal/项目`。编辑源文件时保留文件名和 study 声明，刷新页面重新加载。页面里的草稿编辑只用于预览。
- **资产 → 文献库**。点「导入 PDF」可多选，单份上限为 256 MiB。原件保留在原处，副本、题录、合集和 PDF 批注位于 `.local/personal/资产/文献库`。按文件内容查重。在「核对题录」中添加标签、关联项目。双击题录阅读，点「管理合集」归类。翻译与引文查询会在确认后把选段、题名、DOI 或 ISSN 交给相应在线服务。
- **对话**。默认使用本地模拟。选择「Codex · 临时对话」并点击「发送到 Codex」才会调用已登录的本机 Codex CLI，以只读临时模式发送当前问题、附入文字与最近三轮对话的节选。支持 Windows 的 codex.exe，可用 `WORKBENCH_CODEX_EXE` 指定路径。若没有环境代理，工作台会尝试沿用 Windows 已启用的本机回环代理。刷新后清空对话与草稿。

本机服务只监听 127.0.0.1，适合个人电脑使用。请备份整个 `.local/personal`。面板、布局、正文批注和最近阅读位置另存于当前浏览器的本地存储。工作台保留了[虚构示例](apps/desktop/research/sample/)，请勿将私人资料放入公开示例目录。

执行 `node apps/desktop/research/local.test.mjs` 可在独立测试目录和 Edge 会话中验证项目与文献管理。只有显式设置 `WB_TEST_CODEX=1` 时才会调用真实 Codex 发送一次固定测试消息。启动服务后执行 `node apps/desktop/research/preview.test.mjs` 可验证阅读与便笺恢复。执行 `npm --prefix apps/desktop run build` 生成仅含示例的静态试读页面。原 Windows 安装流程仍需单独的宿主和正式资料适配。

## 上游项目说明

这是一套个人工作台的实现参考。它把研究资料、对话和阅读位置分开维护，同一个问题可以同时出现在几条研究线上。你可以先选自己需要的部分，沿用自己的资料目录和命名。

**准备搭自己的工作台？** 把[使用说明](docs/使用说明.md)交给能读写你本地文件的 AI。它可以先盘点现有目录，在独立目录验证一篇示例研究，再把你的资料接进来。文档中有可直接复制的任务说明。

本仓库提供 0.9.0 的参考源码，完整桌面工作台需要本地适配。[设计说明](docs/设计说明.md)介绍研究对象、文件、工作区和团队对话如何配合。下文列出适配顺序和代码入口。

下面是按[使用说明](docs/使用说明.md)第 4 节启动的浏览器预览。只用了虚构的问题甲，左栏对话采用本地模拟。

![四栏试读，显示问题甲的正文与批注、基准测量卡片及两次测量之间的承接](docs/reading-demo.png)

## 从哪里读代码

| 想借用的功能 | 入口 |
| --- | --- |
| 自由分栏、标签拖动、布局恢复 | [工作区](apps/desktop/src/workspace/shell/Workspace.tsx)、[布局](apps/desktop/src/workspace/shell/layout.ts) |
| 研究目录、星图与发展脉络 | [研究视图](apps/desktop/src/workspace/research/)、[脉络](apps/desktop/src/workspace/study/timeline/) |
| 读取 Markdown、组织证据和批注 | [内容读取](apps/desktop/src/reader/)、[阅读器](apps/desktop/src/workspace/study/reading/) |
| 自建文献库和 PDF 阅读 | [文献服务](apps/desktop/research/library.mjs)、[阅读与标注](apps/desktop/research/pdf/Reader.jsx) |
| 临时对话与常驻负责人 | [临时对话](apps/desktop/research/project.mjs)、[团队会话](apps/desktop/research/team-connection.mjs) |
| 双屏、共享面板和文件更新 | [后台](apps/desktop/research/resident.mjs)、[跨窗同步](apps/desktop/research/window-hub.mjs)、[目录监听](apps/desktop/research/live-sources.mjs) |

## 最小接入顺序

1. 先看[虚构的 ABC 项目](apps/desktop/src/workspace/abc.ts)和[界面数据类型](apps/desktop/src/workspace/api.ts)。用一份临时数据把几个研究对象接到[工作区组合入口](apps/desktop/src/workspace/compose.tsx)，先跑通列表、分栏和阅读。
2. 给每个研究对象一个稳定 ID。上级关系决定目录位置，时间承接只记录有依据的前序。提议用显式状态标记，转正时沿用同一个 ID。研究材料仍由你自己的 Markdown、实验记录或文献库维护。
3. 用自己的读取方式替换下文中的本机约定。文件保存后按变动范围更新，解析不完整时保留上一份可读内容。先验证改一句正文后，两个窗口都能看到变化，原来的草稿和阅读位置仍在。
4. 最后接入对话。可以只使用临时查阅，也可以单独配置长期负责人。先用测试项目核实工作目录、写入边界和收件人。拖入材料只形成附件，确认发送再启动一轮。

## 需要按个人环境替换的部分

- **目录和读取器**。本机在 [load.mjs](apps/desktop/research/load.mjs) 中约定研究、文献、资产、工具和实验根。参考代码通过环境变量 `RESEARCH_HOME` 指向研究目录，未设置时使用当前工作目录下的 `workspace/01_research`。本机私有资料、发布清单及工具目录中的适配器不随参考源码分发。完整桌面入口还引用了 `installed/load.mjs`、`installed/enrich.mjs`、`installed/reading.jsx` 和 `installed/joint.css`。可从 [readers.mjs](apps/desktop/research/readers.mjs) 与 [app.jsx](apps/desktop/research/app.jsx) 查看输入输出，按需替换加载、反查和技术正文展示，或移除不使用的接入部分。仅修改盘符不足以载入自己的资料。
- **模型和会话**。本机示例使用 Codex App Server。项目名、工作目录和成员身份都来自使用者自己的环境。换服务时保留普通发送、流式回复、工具回执、临时会话与持久会话的区分。无需公开账号、密钥、真实对话标识或成员名册。
- **文献服务**。文献原件由本地库保管。点击翻译会将题名或选段交给翻译服务，期刊和引文查询使用 ISSN 或 DOI。可以在 [reference-tools.mjs](apps/desktop/research/reference-tools.mjs) 替换这些服务或禁用联网功能。
- **桌面外壳**。界面使用 React、TypeScript，后台使用 Node.js，Windows 宿主使用 Rust、Tauri 和 WebView2。依赖清单在 [desktop](apps/desktop/package.json)、[PDF](apps/desktop/research/pdf/package.json) 和 [宿主](apps/desktop/src-tauri/workbench-host/Cargo.toml)。若沿用安装流程，请更换应用标识、互斥锁名称、注册表项和用户配置目录，避免占用其他安装实例。

参考源码侧重构造方法。原始研究、文献、用户配置、运行记录和本机安装包均应留在使用者自己的环境中。
