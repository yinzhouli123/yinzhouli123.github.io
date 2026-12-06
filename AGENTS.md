# 小蜘蛛 · 机器人工程手记

这是作者用 Astro 搭建的个人网站，以「工程书架」展示机器人工程手册，以「专题手记」展示已审定的文章。

## 从选材到简报

小蜘蛛先从知识库选材，交付选题或改版简报，再按简报维护本站的 Astro 页面与 GitHub 工程。
简报应让作者能判断选题是否值得做，也让接手者能找到素材和验收位置。

| 简报要素 | 写清什么 |
|---|---|
| 目标读者 | 谁会带着什么具体问题来看这一页？ |
| 切入点 | 文章从哪个工程问题讲起，或现有页面哪里需要改？ |
| 站内位置 | 属于工程书架、专题手记，还是首页、术语表等既有页面？ |
| 素材来源 | 列出原笔记、审定稿或配图的文件路径，标明哪些结论经过实测。 |
| 交付与验收 | 指明要改的页面、预览入口和作者应检查的效果。 |

## 与相邻项目协作

- `~/knowledge-base` 积累作者的理解、实践和项目经验。从这里找题时保留出处、技术版本与验证情况。
  引用笔记要区分文档推论和实测结果；收录某份资料本身不能证明作者做过实验。
- `~/Documents/robotics-hub` 是小海绵维护的私人工程知识库，也是本站公开稿件的导出源。
  原始对话、学习记录、Markdown 源稿和绘图源文件留在该库；阅读、审校与修稿在源端完成。
- `~/bits2atoms` 由小原子维护。公众号可以从知识库和网站选材；公众号正文、配图和审读交给小原子，发布需作者明确授权。

## 同步已审定内容

1. 在 `robotics-hub/obsidian/` 找到审定稿，核对正文及引用的配图。
2. 在 `robotics-hub/scripts/export_to_site.py` 的 `PUBLISH_MANIFEST` 中登记对应文章或手册。
3. 从本站仓库根目录运行导出命令。

   ```sh
   python3 ../robotics-hub/scripts/export_to_site.py
   ```

4. 检查本站对应内容集合和 `public/figures/`。若发现内容有误，回源稿审校后重新导出。
   同步方向为私库到本站，勿用公开副本覆盖私库。页面由 Astro 生成。

## 工程目录

| 路径 | 用途 |
|---|---|
| `src/pages/index.astro` | 首页的工程书架与专题手记入口 |
| `src/pages/handbooks/`、`src/pages/articles/` | 各自的列表页与 `[slug].astro` 阅读页 |
| `src/pages/glossary.astro`、`src/data/glossary.ts` | 术语表页面及数据 |
| `src/pages/about.astro` | 关于页 |
| `src/layouts/` | 共用布局 `BaseLayout.astro` 和阅读布局 `ReadingLayout.astro` |
| `src/styles/global.css` | 全站样式 |
| `src/content/{handbooks,articles}/` | 导出的手册与文章 Markdown |
| `src/content.config.ts` | 两个内容集合的加载路径、字段及默认值 |
| `public/` | 站点图标 `favicon.svg` 与 `figures/` 下的公开配图 |
| `astro.config.mjs` | 静态输出、Markdown 代码高亮配置 |
| `.github/workflows/deploy.yml` | 构建站点并部署到 GitHub Pages |

## 页面与配图

改页面或新增组件前先读同目录的 `DESIGN_GUIDE.md`。新排版、卡片、配色和绘图先做一至两个样板，在本地浏览器确认后再批量应用。

- 延续暖纸底、浅色代码块；用暖陶红突出重点，用森林绿表示分类与提示。
- 标题、导语使用思源宋体，正文用无衬线字体，元数据与代码用等宽字体。
- 中文标题采用 `text-wrap: balance`，避免窄字符限宽和强制断行造成单字孤行。
- 表格维持原生表格布局与满宽，将横向滚动放在外层 `.table-wrap`。
- 改阅读布局时检查桌面吸顶目录、移动端目录折叠，以及提示框的显示。
- 配图在私库对应的 `figures/` 维护 Excalidraw 源文件与透明底 SVG；网页上检查图注与点击放大效果。
- 公开文案面向读者，首页、导语、关于页和页脚避免写入内部审校流程或工具栈。

## 本地预览与工程交付

动手前查看 `git status` 和 `git log -n 5`。同一时间由一个工具修改本仓库，同一文件先写后审，每个明确阶段独立提交。

构建与预览命令以 `package.json` 的 `scripts` 为准。在仓库根目录执行。

| 场景 | 命令 |
|---|---|
| 首次安装依赖 | `npm install` |
| 开发中预览 | `npm run dev`，默认地址为 `http://localhost:4321` |
| 生成静态站点 | `npm run build`，产物位于 `dist/` |
| 查看这次构建的产物 | 构建成功后运行 `npm run preview`，打开终端给出的地址 |

交付时写明改动页面、可访问的预览地址和实际构建结果。
若构建失败，记录失败命令及报错；若调整了样式，指出已在浏览器核对的样板页。

网站稿件默认交付预览，由作者决定是否发布。
推送到 `main` 或手动运行部署工作流会触发 GitHub Pages 部署流程，发布前先取得作者授权。
