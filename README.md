# Robotics Notes · 机器人工程手记

基于 **Astro** 构建的个人机器人工程书架与专题手记站，采用暖纸书架风排版与 Excalidraw 手绘配图。

## 与私人知识库（`robotics-hub`）的分工

- **`robotics-hub`（Private）**：所有原始对话、私人知识图谱与纯 Markdown 源稿（统一放在 `obsidian/` 下）。日常阅读、审校与修改都在这里完成。
- **`robotics-notes`（Public，本仓库）**：只负责网页 UI、排版与已审定文章的公开展示。仓库里不混放手写 HTML，所有页面在构建时自动生成。

## 本地预览

```bash
npm install
npm run dev
```

打开浏览器访问 `http://localhost:4321`。

## 从 `robotics-hub` 单向同步新文章

在 `robotics-hub/scripts/export_to_site.py` 的 `PUBLISH_MANIFEST` 中添加审定完成的文章或手册，然后运行：

```bash
python3 ../robotics-hub/scripts/export_to_site.py
```

## 部署到 GitHub Pages

1. 在 GitHub 上创建名为 `robotics-notes` 的公开仓库并推送本目录。
2. 在仓库的 **Settings → Pages → Build and deployment** 中将 Source 设为 **GitHub Actions**。
3. 如使用子路径域名（`<user>.github.io/robotics-notes`），在 `astro.config.mjs` 中补充 `site` 与 `base: '/robotics-notes'`。
