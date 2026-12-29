# PDF 工作台

在浏览器中合并、拆分、剪裁、压缩 PDF，或将图片转为 PDF。文件仅在本机处理，不会上传。

拖入文件，选择工具并下载结果。勾选多个文件可批量处理，结果可打包成 ZIP。刷新或关闭页面会清空工作区。默认闲置 30 分钟后也会自动清空。

## 部署

两个平台可同时使用，均在云端准备依赖并发布 `web/`，无需本地构建。

- **Cloudflare Workers**：连接仓库的 `main` 分支，Worker 名称填 `pdf-tools`，构建命令留空，部署命令填 `npx wrangler deploy`。首次部署后在 **Settings → Domains & Routes** 绑定自定义域名，默认的 `workers.dev` 地址已关闭。
- **GitHub Pages**：在 **Settings → Pages** 将 **Source** 设为 **GitHub Actions**。推送到 `main` 或手动运行 [GitHub Pages 工作流](.github/workflows/pages.yml) 即可发布。

闲置时间、临时下载链接释放时间、预览页数和图像尺寸上限可在 [app.js](web/assets/app.js) 顶部调整。
