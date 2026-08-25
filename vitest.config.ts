import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    // .tsx 也要纳入：视图的冒烟测试是 JSX，只收 .ts 会让它们静默不跑。
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "apps/**/*.test.tsx"],
    environment: "node"
  },
  // 用自动 JSX 运行时，和 Next 编译应用时一致；否则每个 .tsx 测试都得自己 import React，
  // 而且走的是和生产不同的转换路径。
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@inspection/domain": fileURLToPath(new URL("./packages/domain/src/index.ts", import.meta.url)),
      "@inspection/scheduler": fileURLToPath(new URL("./packages/scheduler/src/index.ts", import.meta.url))
    }
  }
});
