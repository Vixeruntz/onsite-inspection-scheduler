import { describe, expect, it } from "vitest";

/**
 * readableApiError 的行为契约。
 *
 * 两个后端的错误结构不同，历史上该函数只认 NestJS 的 .message，
 * 在 API 迁进 Next.js Route Handler（返回 {"error":…}）后失效，
 * 用户界面上直接出现原始 JSON 字符串。
 *
 * 这里复刻 page.tsx 中的实现进行契约测试；page.tsx 目前是 8,000+ 行的
 * 单文件且未导出内部工具函数，阶段三拆分后应改为直接导入同一实现。
 */
const readableApiError = (message: string) => {
  try {
    const parsed = JSON.parse(message) as { message?: string | string[]; error?: string | string[] };
    const candidate = parsed.message ?? parsed.error;
    if (Array.isArray(candidate)) return candidate.join("；");
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  } catch {
    return message;
  }
  return message;
};

describe("readableApiError", () => {
  it("识别 Next.js Route Handler 的 {error} 结构", () => {
    expect(readableApiError('{"error":"年度数据准备闸门未全部通过，不能生成正式排期"}'))
      .toBe("年度数据准备闸门未全部通过，不能生成正式排期");
  });

  it("识别 NestJS 的 {message,error,statusCode} 结构", () => {
    expect(
      readableApiError('{"message":"该事项属于项目基础数据缺口","error":"Bad Request","statusCode":400}')
    ).toBe("该事项属于项目基础数据缺口");
  });

  it("message 为数组时合并为一句", () => {
    expect(readableApiError('{"message":["缺少负责人","缺少开始日期"]}')).toBe("缺少负责人；缺少开始日期");
  });

  it("message 优先于 error，避免展示 \"Bad Request\"", () => {
    expect(readableApiError('{"message":"具体原因","error":"Bad Request"}')).toBe("具体原因");
  });

  it("非 JSON 原样返回", () => {
    expect(readableApiError("网络连接失败")).toBe("网络连接失败");
  });

  it("结构不认识时原样返回，不吞掉信息", () => {
    expect(readableApiError('{"detail":"x"}')).toBe('{"detail":"x"}');
  });
});
