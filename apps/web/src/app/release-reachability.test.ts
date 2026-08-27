import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 「后端有能力、界面够不着」这一类缺陷的防线。
 *
 * 踩过一次：POST /runs/:id/publish 从头到尾没有任何前端代码调用过，顶栏那颗
 * 「可正式发布」是个没有 onClick 的按钮。用户把一切准备好、看到它变绿，然后无事可点。
 * 而 verify:runtime 直接调 API 验完整用户故事，所以六道闸门全绿——闸门测的是
 * 界面做不到的流程。
 *
 * 这组测试逐条比对路由表与前端源码：每一条业务路由都必须能在前端找到调用痕迹，
 * 例外必须在下面写明理由。
 */

const repoRoot = path.resolve(__dirname, "../../../..");
const routesSource = fs.readFileSync(path.join(repoRoot, "apps/api/src/routes.ts"), "utf8");

const collectWebSources = (dir: string): string[] => {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectWebSources(full));
    else if (/\.tsx?$/.test(entry.name) && !entry.name.includes(".test.")) out.push(fs.readFileSync(full, "utf8"));
  }
  return out;
};

/** 界面用不到、但确有正当理由的路由。加进来必须写清楚为什么。 */
const intentionallyServerOnly: Record<string, string> = {
  "admin/workspace-state": "运维自省用，确认持久化真的在发生",
  "admin/workspace-snapshot": "Cloudflare 容器宿主取快照落盘用",
  "admin/workspace-snapshot/restore": "容器重启后宿主灌回快照用"
};

describe("后端能力必须在界面上够得着", () => {
  const webBlob = collectWebSources(path.join(repoRoot, "apps/web/src")).join("\n");
  const routePaths = [...routesSource.matchAll(/path:\s*"([^"]+)"/g)].map((match) => match[1]!);

  it("每条业务路由都能在前端找到调用，例外都写明了理由", () => {
    const unreachable = routePaths.filter((routePath) => {
      if (routePath in intentionallyServerOnly) return false;
      const segments = routePath.split("/").filter((segment) => !segment.startsWith(":"));
      // 取最后两段做特征串：整条路径里带 :id 的部分在前端是模板拼出来的，匹配不到。
      return !segments.slice(-2).some((segment) => webBlob.includes(segment));
    });
    expect(unreachable).toEqual([]);
  });

  it("路由表里不该再有 publish——生成正式排期就是发布这个动作本身", () => {
    expect(routePaths).not.toContain("runs/:id/publish");
  });
});
