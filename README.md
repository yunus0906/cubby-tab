# CubbyTab

CubbyTab 是一个极简、快速、Local First 的 Chrome / Chromium Edge 标签管理扩展（版本 `0.1.0`），用于快速保存当前窗口标签页、按分类整理已保存标签，并提供 Tag、自动归类规则、搜索筛选、批量操作、JSON 备份合并导入、跨窗口聚合、原生标签组与批量休眠等能力。

- 目标浏览器：Chrome / Chromium Edge **114+**（Manifest V3）
- 运行时依赖：**无**（`dependencies` 为空）
- 权限：仅 `storage`、`tabs`、`favicon`、`tabGroups`，**无 host 权限**、无 content scripts、无远程资源请求
- 数据位置：仅保存在本机 `chrome.storage.local` 的 `cubbytab:library` 键中

## 安装与构建

环境：Node.js 20+（已验证 Node v24.20.0）、npm。

```bash
npm ci
npm run check   # typecheck + lint + test + build
npm run build   # 仅构建，产物输出到 dist/
```

其他脚本：

- `npm run typecheck`：TypeScript 类型检查
- `npm run lint`：ESLint 检查
- `npm run test`：Vitest 全部测试
- `npm run dev`：监听源码并增量构建

### 在浏览器中加载

1. 执行 `npm run build`，确认 `dist/` 包含 `manifest.json`、`background/`、`popup/`、`manager/`、`icons/`。
2. Chrome 打开 `chrome://extensions`（Edge 打开 `edge://extensions`），开启“开发者模式”。
3. 点击“加载已解压的扩展程序”，选择项目下的 `dist/` 目录（或解压 `release/cubbytab-0.1.0.zip` 后的目录）。
4. 点击工具栏 CubbyTab 图标打开 Popup；在 Popup 中可打开 Manager 管理页面。

> 首次安装无需配置，后台会播种默认分类与空库状态。

## 功能概览

### 快速保存（Popup）

- 展示当前窗口全部标签页（图标、标题、域名），非法 URL 禁用并显示跳过原因（如 `chrome://`、`file://` 等）。
- 保存所选 / 保存全部 / 保存并关闭；可指定目标分类并显示各分类数量。
- 保存去重：同一分类内相同规范化 URL 只合并 Tag，不新增记录；不同分类可保存同一 URL。
- 保存并关闭遵循保护规则：活动标签、固定标签、窗口最后一个普通标签不会被关闭；关闭发生在持久化成功之后。
- 保存后 Popup 不关闭，自动刷新列表、清空选择并更新计数。

### 已保存库管理（Manager）

- 左侧导航：所有 Tab、分类、Tag、自动规则、当前窗口、所有窗口、回收站、导入/导出。
- 分类新建/重命名/删除（默认分类受保护），删除携带其中的 Tab 与相关规则进入回收站并支持恢复。
- 单条/批量移动、打开（当前窗口/新窗口/后台打开）、删除进回收站、恢复、永久删除与清空。
- 支持打开、聚焦与复用 Manager 页面，多页面通过后台广播同步状态。

### 实时窗口视图

- 当前窗口 / 所有窗口实时展示浏览器中打开的标签页、分组与非法状态，不写库、不轮询，按操作或手动刷新更新。
- 所有窗口视图支持跨窗口勾选并“保存所选到分类”（保持标签页打开，默认分类触发自动规则）。
- 支持“休眠所选”：仅释放非活动标签页内存，跳过活动/已休眠标签页，不关闭标签页、不删除保存记录、不写入保存库。

### Tag、自动规则、搜索、排序与批量（P1）

- Tag：创建（支持预设或自定义颜色）、编辑名称与颜色、删除（二次确认并级联清理活动 Tab、回收站快照与规则中的引用）、给标签页单条/批量增删、按 Tag 筛选。
- 自动规则：按域名后缀、URL 子串、标题子串匹配；可排序、启停；保存到默认分类时首条启用命中生效，可归类并追加 Tag；不回溯已有记录；手动选择非默认分类不触发。
- 搜索与筛选：标题/URL 关键字（不区分大小写）、分类、多 Tag AND 组合；区分空库与无结果；清除筛选；侧栏 Tag 预设跳转。
- 拖拽排序：分类视图支持拖拽重排、上移/下移按钮、`Alt+↑/↓` 与 `Home/End`；聚合视图与筛选激活时禁用拖拽并提示。
- 批量操作：勾选/选择全部可见项，批量打开、移动、删除、增删 Tag；仅作用于当前可见选中项并保持顺序。

### 导入导出与原生分组（P1）

- 导出 JSON 备份（`cubbytab-backup-YYYYMMDD-HHmmss.json`），包含分类、Tab、Tag、规则与回收站，不含内部 revision。
- 导入采用“预览合并 → 确认提交”流程，冲突自动映射/合并并生成逐项摘要；不提供覆盖式导入；非法备份整体拒绝、不半完成。
- 原生标签组：可将分类作为原生标签组在当前窗口打开，分组标题为分类名；实时列表展示分组标题/颜色/折叠信息，分组查询失败自动降级。

## 权限与隐私说明

| 权限 | 用途 |
| --- | --- |
| `storage` | 保存 `cubbytab:library` 本地库与设置 |
| `tabs` | 读取/创建/聚焦/关闭标签页与休眠、打开分类 |
| `favicon` | 通过浏览器本地 `_favicon` 读取网站图标，失败使用本地占位图标 |
| `tabGroups` | 查询与创建原生标签组（Chromium 114+） |

- 不申请 `host_permissions`、`downloads`、`unlimitedStorage` 或 content scripts。
- 所有数据留在本地，不发送网络请求；页面不加载远程脚本、字体或图片。
- 用户输入与导入内容一律按纯文本渲染，不拼接 HTML。

## 已知限制

- 仅支持 Chrome / Chromium Edge 114+（Manifest V3）；不支持 Firefox、Safari。
- 不支持无痕模式。
- 第一版不提供覆盖式导入；导入只能与本地数据合并。
- P2 能力（快捷键、自定义主题、自动保存当前窗口、备份恢复优化）未实现。
- `tabGroups` 与 `discard` 依赖浏览器 API；API 失败或行为差异时以错误/跳过摘要提示，不写坏保存库。
- 原生标签组与批量休眠的真实浏览器行为需按 `docs/验收记录.md` 手动确认。
- 真机 `discard` 后标签页的标题/URL 保留情况、Windows 多窗口聚焦行为以实际浏览器为准。

## 发布状态（重要）

当前版本 `0.1.0` 已完成开发与自动化检查，但**尚不满足正式发布条件**，阻塞项：

1. **正式图标素材未提供**：`public/icons/icon-{16,32,48,128}.png` 与 `placeholder.svg` 为开发占位素材，按方案仅允许用于验收环境；正式发布前需替换为用户确认的正式图标并重新构建、重新打包。
2. **T4.2 真实浏览器手动验收未执行**：本仓库执行环境无交互式 Chrome/Edge，`docs/验收记录.md` 中 39 项手动清单均未勾选。需在 Chrome 114+ 与 Chromium Edge 按清单完成后，才可视为通过发布闸门。

## 质量验证

```bash
npm run check
```

当前自动化结果（2026-12-25）：

- `tsc --noEmit` 通过
- `eslint .` 通过
- Vitest：35 个测试文件、442 个测试全部通过
- `esbuild` 构建通过，`dist/` 13 个文件
- 静态守卫（`tests/guards.test.ts`，7 用例）：仅 `src/adapters/chrome.ts` 引用 `chrome.*`、无 `innerHTML`、无定时器/`eval`、无运行时依赖、测试无 `.skip`/`.only`、Manifest 权限精确、页面无远程资源
- `npm audit --omit=dev`：0 漏洞

验收与检查文档：

- `docs/P0验收记录.md`
- `docs/P1验收记录.md`
- `docs/T4.1检查记录.md`
- `docs/验收记录.md`（含待执行的 Chrome/Edge 手动验收清单）
- `docs/项目执行方案.md`、`docs/UI设计方案.md`

## 目录结构

```text
cubby-tab/
├─ public/                  # Manifest 与图标（构建复制到 dist/）
├─ src/
│  ├─ adapters/chrome.ts    # 唯一允许访问 chrome.* 的适配层
│  ├─ background/           # Service Worker 入口与 RPC 路由
│  ├─ core/                 # 纯函数领域逻辑（校验、保存、分类、回收站、Tag、规则、搜索、导入导出、仓储）
│  ├─ services/             # 后台用例编排（library、transfer）
│  ├─ types/                # 领域类型与协议契约
│  ├─ ui/                   # DOM/对话框/反馈/图标/格式化基础
│  ├─ popup/                # Popup 页面
│  ├─ manager/              # Manager 页面与各视图
│  └─ utils/                # ID 等工具
├─ tests/                   # Vitest 单元、服务、适配器、集成与静态守卫测试
├─ docs/                    # 方案、设计与验收记录
├─ esbuild.config.ts        # 三入口构建（IIFE，chrome114）
├─ eslint.config.js
├─ tsconfig.json
├─ vitest.config.ts
└─ package.json
```

## 手动验收步骤

1. 阅读 `docs/验收记录.md` 第 2 节清单。
2. 在 Chrome 114+ 加载 `dist/`（或发布 zip 解压目录），逐项执行并勾选“执行结果”。
3. 在 Chromium Edge 完成清单中 Edge 冒烟项。
4. 发现缺陷时先记录复现步骤，修复后运行 `npm run check` 并回归相关清单项；重新执行 T4.1 检查与打包。

## 发布打包

```bash
npm ci
npm run check
# 将 dist/ 内文件打包为 release/cubbytab-0.1.0.zip（根目录即 manifest.json）
```

发布 zip 位于 `release/cubbytab-0.1.0.zip`，解压后应将**包含 `manifest.json` 的目录**作为未打包扩展加载，不要加载其上级目录。
