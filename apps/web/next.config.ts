import type { NextConfig } from "next";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dirname = path.dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.resolve(dirname, "../.."),
  transpilePackages: ["@inspection/domain", "@inspection/scheduler"],
  serverExternalPackages: ["exceljs"],
  async rewrites() {
    return [
      {
        source: "/dashboard",
        destination: "/"
      }
    ];
  },
  webpack(config) {
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js"]
    };
    // @nestjs/common 的 barrel 会带进 FileTypeValidator，而它在方法体里
    // require.resolve("file-type")、并用 load-esm 动态 import——两者都让 webpack
    // 报警告（前者解析不到纯 ESM 包，后者是表达式依赖无法静态分析）。
    // 我们没有用这个校验器（文件上传走的是 FileInterceptor/multer），这条路径不可达。
    // 显式置空，好让构建保持零警告——否则将来真正的警告会被这两条淹没。
    config.resolve.alias = { ...config.resolve.alias, "file-type": false, "load-esm": false };
    return config;
  }
};

export default nextConfig;
