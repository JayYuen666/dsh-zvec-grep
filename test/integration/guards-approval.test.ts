// guard 与用户确认的**真实宿主**集成测试。
//
// 与 test/host.test.ts 的分工：那边直接调本包的谓词函数（纯函数规则），这里把谓词挂回
// 官方的调用流水线上——`ctx.tools.execute()` 会依次跑 `tools/pre-execute` 瀑布（可问）与
// `tools.guard`（单调拒绝），问出来的 `ask` 由官方 dsh-tools 路由到 `ctx.approval`。
// 于是三件只有真栈能验的事在这里被钉住：
//   1. 本包 guard 的返回值确实被官方当成拒绝理由（而不是被忽略）；
//   2. pre-execute 的 `ask` 真的走了 approval，用户允许/拒绝各自的结局；
//
// 前置（本机有没有装真 zg）**不在用例体内自报**：整份文件按配置层的 zg 探针收/不收，见
// vitest.config.ts 的 excludedTestFiles（配置求值期会打一行说明）。要本地 embedding 权重的那一组
// （search-first 在真实调用序下的放行/拦截，三条都真建索引）另拆在
// test/integration/index/guards-search-first-index.test.ts；工作区夹具在 guard-workspace.ts。

import { describe, it, expect, afterAll } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { startHost, registerDummyTools, drainCleanups } from "./host-stack.ts";
import type { Cleanups } from "./host-stack.ts";
import { guardTree as tree, guardWorkspace as workspace } from "./guard-workspace.ts";

/** 被问的工具名（这组用例全部问它）。 */
const ASKED_TOOL = "zg_status";
/** 用户点了「允许一次」（每条都装一枚一自主实例）。 */
const ALLOW_ONCE = "allowed-once";

describe("真实宿主：安全兜底 guard 被官方流水线当成拒绝", () => {
  const cleanups: Cleanups = [];

  afterAll(() => {
    drainCleanups(cleanups);
  });

  it("zg_index 少 confirm=true 被拒，理由是本包那一句（不是框架的通用错）", async () => {
    const host = await startHost();
    registerDummyTools(host, ["bash"]);
    const ws = workspace(cleanups);
    try {
      const outcome = await host.call("zg_index", {}, host.agentOf(ws));
      assert.ok(outcome.isError);

      expect(host.textOf(outcome)).toContain("confirm");
      // 被 guard 拒掉 ⇒ 一条 zg 都不该起来。
      expect(
        host.shellCalls.filter((row) => row.request.command.startsWith("zg --index")),
      ).toStrictEqual([]);
    } finally {
      await host.dispose();
    }
  }, 60_000);

  it("root 非法（相对路径）同样在 guard 就被拒", async () => {
    const host = await startHost();
    registerDummyTools(host, ["bash"]);
    const ws = workspace(cleanups);
    try {
      const outcome = await host.call(ASKED_TOOL, { root: "relative/path" }, host.agentOf(ws));
      assert.ok(outcome.isError);
      assert.match(host.textOf(outcome), /绝对路径/u);
    } finally {
      await host.dispose();
    }
  }, 60_000);

  it("别的工具一律放行（guard 只拦 zg_*）", async () => {
    const host = await startHost();
    registerDummyTools(host, ["bash"]);
    const ws = workspace(cleanups);
    try {
      const outcome = await host.call("bash", { command: "ls -la" }, host.agentOf(ws));
      assert.ok(!outcome.isError, host.textOf(outcome));

      expect(host.textOf(outcome)).toBe("bash ran");
    } finally {
      await host.dispose();
    }
  }, 60_000);
});

describe("真实宿主：显式 root 的官方用户确认（pre-execute → approval）", () => {
  const cleanups: Cleanups = [];

  afterAll(() => {
    drainCleanups(cleanups);
  });

  it("开关打开时，祖先工作区要被问一次；用户允许一次即放行并照常执行", async () => {
    const { root, pkg } = tree(cleanups);
    const host = await startHost({ requireApprovalForExplicitRoot: true, approval: true });
    const asked = host.patchApproval(ALLOW_ONCE);
    try {
      const outcome = await host.call(ASKED_TOOL, { root }, host.agentOf(pkg));
      assert.ok(!outcome.isError, host.textOf(outcome));

      // 真的问过一次，问的是这个 root（不是别的调用）。
      expect(asked).toHaveLength(1);

      const [request] = asked;
      assert.ok(request !== undefined, "审批桩应记下那一次询问");

      expect(request.toolName).toBe(ASKED_TOOL);

      // 官方形状里 reason 是可选的一位（ApprovalRequestEvent），不先收窄就拿它做子串断言，
      // 红了只会得到一句 received must be a string。
      const { reason } = request;
      assert.equal(typeof reason, "string", `询问理由应是字符串，实际 ${String(reason)}`);

      expect(reason).toContain(root);
      // 执行期回显的是真 zg 的状态报告（说明放行后真的跑了命令）。
      expect(host.textOf(outcome)).toContain("index not configured");
    } finally {
      await host.dispose();
    }
  }, 60_000);

  it("允许一次只放行当次调用：同一个 root 的下一次调用仍要确认", async () => {
    const { root, pkg } = tree(cleanups);
    const host = await startHost({ requireApprovalForExplicitRoot: true, approval: true });
    const asked = host.patchApproval(ALLOW_ONCE);
    try {
      const first = await host.call(ASKED_TOOL, { root }, host.agentOf(pkg));
      assert.ok(!first.isError, host.textOf(first));
      const second = await host.call(ASKED_TOOL, { root }, host.agentOf(pkg));
      assert.ok(!second.isError, host.textOf(second));

      // 两次调用各问一次：执行成功不会把显式 root 写进观测白名单。
      // 「拒绝不登记」由下一条用例钉住，二者共同保证批准没有跨调用记忆。
      expect(asked).toHaveLength(2);
    } finally {
      await host.dispose();
    }
  }, 60_000);

  it("一个会话批准的 root 不惠及另一个会话：另一会话调用时仍会被询问", async () => {
    const { root, pkg } = tree(cleanups);
    const otherPkg = path.join(root, "other-pkg");
    mkdirSync(otherPkg, { recursive: true });
    const host = await startHost({ requireApprovalForExplicitRoot: true, approval: true });
    const asked = host.patchApproval(ALLOW_ONCE);
    try {
      const first = await host.call(ASKED_TOOL, { root }, host.agentOf(pkg, "sess-a"));
      assert.ok(!first.isError, host.textOf(first));
      const second = await host.call(ASKED_TOOL, { root }, host.agentOf(otherPkg, "sess-b"));
      assert.ok(!second.isError, host.textOf(second));

      // ledger 是进程级且只记各会话 cwd；上一个会话对祖先 root 的批准没有登记它，
      // 所以第二个会话仍走确认。
      expect(asked).toHaveLength(2);
      expect(asked[0]?.toolName).toBe(ASKED_TOOL);
      expect(asked[1]?.toolName).toBe(ASKED_TOOL);
    } finally {
      await host.dispose();
    }
  }, 60_000);

  it("用户拒绝时确定性失败，且拒绝不把那个 root 记进白名单", async () => {
    const { root, pkg } = tree(cleanups);
    const host = await startHost({ requireApprovalForExplicitRoot: true, approval: true });
    const asked = host.patchApproval("rejected");
    try {
      const outcome = await host.call(ASKED_TOOL, { root }, host.agentOf(pkg));
      assert.ok(outcome.isError);
      const second = await host.call(ASKED_TOOL, { root }, host.agentOf(pkg));
      assert.ok(second.isError);

      // 又被问一次 ⇒ 上一次的拒绝没有把 root 变成「已观测」。
      expect(asked).toHaveLength(2);
    } finally {
      await host.dispose();
    }
  }, 60_000);

  it("宿主没装 approval：ask 由官方 fail-closed 成拒绝，理由是本包那一句", async () => {
    const { root, pkg } = tree(cleanups);
    const host = await startHost({ requireApprovalForExplicitRoot: true });
    try {
      const outcome = await host.call(ASKED_TOOL, { root }, host.agentOf(pkg));
      assert.ok(outcome.isError);

      // dsh-tools 的 serviceAsk：审批服务缺席 ⇒ deny，reason 取 ask.reason。
      expect(host.textOf(outcome)).toContain("同一目录树");
    } finally {
      await host.dispose();
    }
  }, 60_000);

  it("审批通道不可用（unavailable）同样是拒绝，不是放行", async () => {
    const { root, pkg } = tree(cleanups);
    const host = await startHost({ requireApprovalForExplicitRoot: true, approval: true });
    const asked = host.patchApproval("unavailable");
    try {
      const outcome = await host.call(ASKED_TOOL, { root }, host.agentOf(pkg));
      assert.ok(outcome.isError);

      expect(host.textOf(outcome)).toContain("no approval channel is available");
      expect(asked).toHaveLength(1);
    } finally {
      await host.dispose();
    }
  }, 60_000);

  it("开关关着（默认）时不问：授权判据照旧，该放行的放行、该拒的拒", async () => {
    const { root, pkg } = tree(cleanups);
    const stranger = workspace(cleanups);
    // 装服务才谈得上「一次都没问」：没有 approval 时那份名册根本无从记录。
    const host = await startHost({ approval: true });
    const asked = host.patchApproval(ALLOW_ONCE);
    try {
      // 相关 ⇒ 直接放行，且没有被问。
      const allowed = await host.call(ASKED_TOOL, { root }, host.agentOf(pkg));
      assert.ok(!allowed.isError, host.textOf(allowed));
      // 不相关 ⇒ rootOf 拒，且没有被问（这道闸默认关）。
      const denied = await host.call(ASKED_TOOL, { root: stranger }, host.agentOf(pkg));
      assert.ok(denied.isError);

      expect(host.textOf(denied)).toContain("未获授权");
      expect(asked).toStrictEqual([]);
    } finally {
      await host.dispose();
    }
  }, 60_000);

  it("自己的会话工作区不必问（首次调用就被问会是纯打扰）", async () => {
    const ws = workspace(cleanups);
    const host = await startHost({ requireApprovalForExplicitRoot: true, approval: true });
    const asked = host.patchApproval(ALLOW_ONCE);
    try {
      const outcome = await host.call(ASKED_TOOL, { root: ws }, host.agentOf(ws));
      assert.ok(!outcome.isError, host.textOf(outcome));

      expect(asked).toStrictEqual([]);
    } finally {
      await host.dispose();
    }
  }, 60_000);
});
