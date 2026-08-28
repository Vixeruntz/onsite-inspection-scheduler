import { describe, expect, it } from "vitest";
import { createInFlightTracker } from "./workspace-client";

/**
 * 在途去重与计数。
 *
 * 这段逻辑是「按钮点了没反应」那件事的收口：此前「正在进行 / 成功 / 失败」
 * 全靠 27 个调用点各自实现，做漏了 22 个；而 addProject / addPerson 是非幂等 POST，
 * 用户在静默窗口里点第二下就会多出一条记录。
 *
 * 最要紧的一条是「两个调用者拿到相同结果」——去重若吞掉第二次调用返回 undefined，
 * openProjectEditor(project) 这类依赖返回值的地方会直接崩。有十几处这样的调用点。
 */

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const counter = () => {
  const state = { value: 0, peak: 0 };
  return {
    state,
    onCount: (delta: number) => {
      state.value = Math.max(0, state.value + delta);
      state.peak = Math.max(state.peak, state.value);
    }
  };
};

describe("在途请求追踪", () => {
  it("在途期间计数为正，结束后归零", async () => {
    const tracker = createInFlightTracker();
    const { promise, resolve } = deferred<string>();
    const { state, onCount } = counter();

    const task = tracker.run("POST /projects", () => promise, onCount);
    expect(state.value).toBe(1);
    resolve("ok");
    await task;
    expect(state.value).toBe(0);
  });

  it("失败也要归零——卡住的话顶栏会永远显示保存中", async () => {
    const tracker = createInFlightTracker();
    const { promise, reject } = deferred<string>();
    const { state, onCount } = counter();

    const task = tracker.run("POST /projects", () => promise, onCount);
    reject(new Error("boom"));
    await expect(task).rejects.toThrow("boom");
    expect(state.value).toBe(0);
    expect(tracker.size()).toBe(0);
  });

  it("同一请求在途时只发一次，且两个调用者拿到相同结果", async () => {
    const tracker = createInFlightTracker();
    const { promise, resolve } = deferred<{ id: string }>();
    const { state, onCount } = counter();
    let calls = 0;
    const start = () => {
      calls += 1;
      return promise;
    };

    // 模拟用户双击「手动新增」
    const first = tracker.run("POST /projects", start, onCount);
    const second = tracker.run("POST /projects", start, onCount);
    expect(calls).toBe(1);
    expect(state.peak).toBe(1);

    resolve({ id: "T99" });
    // 关键：第二次调用不能拿到 undefined，否则 openProjectEditor(project) 会崩
    expect(await first).toEqual({ id: "T99" });
    expect(await second).toEqual({ id: "T99" });
  });

  it("前一次结束后同一请求可以再发——去重只在在途期间生效", async () => {
    const tracker = createInFlightTracker();
    const { onCount } = counter();
    let calls = 0;
    const start = () => {
      calls += 1;
      return Promise.resolve(calls);
    };

    await tracker.run("POST /projects", start, onCount);
    await tracker.run("POST /projects", start, onCount);
    expect(calls).toBe(2);
  });

  it("不同请求并发不去重", async () => {
    const tracker = createInFlightTracker();
    const a = deferred<string>();
    const b = deferred<string>();
    const { state, onCount } = counter();

    const first = tracker.run("POST /projects", () => a.promise, onCount);
    const second = tracker.run("POST /people", () => b.promise, onCount);
    expect(state.value).toBe(2);

    a.resolve("a");
    b.resolve("b");
    expect(await first).toBe("a");
    expect(await second).toBe("b");
    expect(state.value).toBe(0);
  });

  it("key 为 null 时不去重——文件上传两次是两件事，内容可能不一样", async () => {
    const tracker = createInFlightTracker();
    const { onCount } = counter();
    let calls = 0;
    const a = deferred<string>();
    const start = () => {
      calls += 1;
      return a.promise;
    };

    tracker.run(null, start, onCount);
    tracker.run(null, start, onCount);
    expect(calls).toBe(2);
    a.resolve("ok");
  });
});
