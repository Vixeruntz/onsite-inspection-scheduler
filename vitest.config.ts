import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    // .tsx 也要纳入：视图的冒烟测试是 JSX，只收 .ts 会让它们静默不跑。
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "apps/**/*.test.tsx"],
    environment: "node"
  },
  // Vite 8 起转换器换成 oxc，JSX 运行时在这里配。用自动运行时，与 Next 编译应用时一致；
  // 否则每个 .tsx 测试都得自己 import React，走的还是和生产不同的转换路径。
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: {
      "@inspection/domain": fileURLToPath(new URL("./packages/domain/src/index.ts", import.meta.url)),
      "@inspection/scheduler": fileURLToPath(new URL("./packages/scheduler/src/index.ts", import.meta.url))
    }
  }
});
