# 存放已停用但暂不删除的文件

这些文件是从旧位置（~/Desktop/现场检查调度产品）搬迁时带过来的，
都不在 git 里，且引用了已经从项目中移除的依赖，留在原位会让 typecheck 失败。

- `open-next.config.ts` —— Cloudflare Workers（OpenNext）路线的配置。该路线已废弃，
  原因见 README「Cloudflare 部署说明」：Workers 上 node:fs 是虚拟的，写入不报错也不落盘，
  会造成静默数据丢失。当前部署形态是 Cloudflare Containers。
- `export-save-route-2.ts` —— 导出接口的一个旧副本（文件名原为 `route 2.ts`，
  macOS 重名后缀），使用已停更的 xlsx 库；现行实现用 ExcelJS。

确认不再需要即可整个目录删除。
