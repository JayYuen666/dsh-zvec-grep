// search-first 门禁在**真实调用序**下的放行与拦截：guards-approval 的第二条腿。
//
// 为什么与 guards-approval.test.ts 分家：这三条都真**建索引**，要求本机已缓存本地 embedding
// 权重（`local/potion-code-16m-v2` 的 model2vec 产物）；缺权重时 zg index 转成联网下载，
// 那不是本包契约该背的条件。前置不满足时整份文件由 vitest.config.ts 在配置求值期移出收集面
// （见那里的 excludedTestFiles 与它当场打的那行说明），用例正文里不再自报跳过。
//
// 只要真 zg、不建索引的那两组（安全兜底 guard、显式 root 的官方确认）留在
// guards-approval.test.ts；工作区夹具在 guard-workspace.ts。

import { describe, it, expect, afterAll } from "vitest";
import assert from "node:assert/strict";
import {
  startHost,
  registerDummyTools,
  inOrder,
  TEST_EMBEDDING,
  drainCleanups,
} from "../host-stack.ts";
import type { Cleanups } from "../host-stack.ts";
import { guardWorkspace as workspace } from "../guard-workspace.ts";

/** 门禁拦截时回给模型的动作（断言里多次出现，抽成常量）。 */
const GREP_COMMAND = "grep -rn authService .";
/** 本用例自己递给 `grepBudgetPerSearch` 的额度；轮次由它生成，不跟包里的默认值走。 */
const GREP_BUDGET = 3;

describe("真实宿主：search-first 门禁在真实调用序下放行/拦截", () => {
  const cleanups: Cleanups = [];

  afterAll(() => {
    drainCleanups(cleanups);
  });

  it("索引在时 grep 先被拦 → 成功 zg_search 发配额 → 放行 → 配额耗尽再拦", async () => {
    const host = await startHost({
      config: { defaultEmbedding: TEST_EMBEDDING, grepBudgetPerSearch: GREP_BUDGET },
    });
    registerDummyTools(host, ["bash", "grep"]);
    const ws = workspace(cleanups);
    try {
      const agent = host.agentOf(ws);
      const built = await host.call("zg_index", { confirm: true }, agent);
      assert.ok(!built.isError, host.textOf(built));

      // 建过索引 ⇒ 门禁对 bash 里的 grep 发难（配额表此刻是空的）。
      const blocked = await host.call("bash", { command: GREP_COMMAND }, agent);
      assert.ok(blocked.isError);

      expect(host.textOf(blocked)).toContain("zg_search");

      // 一次成功的语义检索发一轮配额（本轮是 GREP_BUDGET）。
      const search = await host.call("zg_search", { query: "authService" }, agent);
      assert.ok(!search.isError, host.textOf(search));

      expect(host.textOf(search)).toContain("命中摘要");

      // 额度就是上面传进去的那一枚：一次花掉一额，每额都放行，多一轮少一轮都由它生成。
      const rounds = await inOrder(
        Array.from(
          { length: GREP_BUDGET },
          () => () => host.call("bash", { command: GREP_COMMAND }, agent),
        ),
      );
      for (const allowed of rounds) {
        assert.ok(!allowed.isError, host.textOf(allowed));
      }
      const exhausted = await host.call("bash", { command: GREP_COMMAND }, agent);
      assert.ok(exhausted.isError);

      expect(host.textOf(exhausted)).toContain("zg_search");

      // 原生 grep 工具同判据（它此刻也过了配额 ⇒ 被拦）。
      const native = await host.call("grep", { path: ws, pattern: "auth" }, agent);
      assert.ok(native.isError);

      expect(host.textOf(native)).toContain("zg_search");
    } finally {
      await host.dispose();
    }
  }, 300_000);

  it("行 config 关掉门禁后 grep 不再被拦", async () => {
    const host = await startHost({
      config: { enforceSearchFirst: false, defaultEmbedding: TEST_EMBEDDING },
    });
    registerDummyTools(host, ["bash"]);
    const ws = workspace(cleanups);
    try {
      const agent = host.agentOf(ws);
      const built = await host.call("zg_index", { confirm: true }, agent);
      assert.ok(!built.isError, host.textOf(built));
      const allowed = await host.call("bash", { command: GREP_COMMAND }, agent);
      assert.ok(!allowed.isError, host.textOf(allowed));
    } finally {
      await host.dispose();
    }
  }, 300_000);

  it("重建占着这棵树时 grep 被放行（否则检索与检索两条路同时堵死）", async () => {
    const host = await startHost({
      indexTimeoutMs: 30_000,
      config: { defaultEmbedding: TEST_EMBEDDING },
    });
    registerDummyTools(host, ["bash"]);
    const ws = workspace(cleanups);
    try {
      const agent = host.agentOf(ws);
      const built = await host.call("zg_index", { confirm: true }, agent);
      assert.ok(!built.isError, host.textOf(built));
      // 后台重建：占位即刻生效（jobsOf 现读、注册表在场）。
      const background = await host.call(
        "zg_index",
        { confirm: true, background: true, rebuild: true },
        agent,
      );
      assert.ok(!background.isError, host.textOf(background));

      expect(host.textOf(background)).toContain("zvec-grep-rebuild-");

      const bypassed = await host.call("bash", { command: GREP_COMMAND }, agent);
      assert.ok(!bypassed.isError, host.textOf(bypassed));
    } finally {
      await host.dispose();
    }
  }, 300_000);
});
