import { describe, expect, it } from "vitest";
import { readableApiError } from "./rule-drafts.js";

/**
 * readableApiError 的行为契约。
 *
 * 两个后端的错误结构不同，历史上该函数只认 NestJS 的 .message，
 * 在 API 迁进 Next.js Route Handler（返回 {"error":…}）后失效，
 * 用户界面上直接出现原始 JSON 字符串。
 *
 * page.tsx 拆分后该函数落在 rule-drafts.ts，这里直接导入真实实现，
 * 不再复刻一份——复刻的副本改对了也不会让线上行为变对。
 */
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
