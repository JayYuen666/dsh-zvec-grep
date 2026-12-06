// 「真实执行器：stdout 上限与降级提示（索引通道）」这一组：shell-facts 的第二条腿。
//
// 为什么与 shell-facts.test.ts 分家：这三条都真**建索引**，要求本机已缓存本地 embedding 权重
// （`local/potion-code-16m-v2` 的 model2vec 产物）；缺权重时 zg index 转成联网下载，那不是本包
// 契约该背的条件。前置不满足时整份文件由 vitest.config.ts 在配置求值期移出收集面（见那里的
// excludedTestFiles 与它当场打的那行说明），用例正文里不再自报跳过。
//
// 只要真 zg、不要权重的那一组（超时规则）留在 shell-facts.test.ts；daemonReady() 只被本文件
// 用，所以一起搬过来。

import { describe, it, expect, afterAll } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { startHost, TEST_EMBEDDING, drainCleanups, makeTempDir } from "../host-stack.ts";
import type { Cleanups } from "../host-stack.ts";

/** 临时工作区（与 shell-facts.test.ts 同一形状：一份 auth.ts，按需追加文件）。 */
function workspace(cleanups: Cleanups, files: Record<string, string> = {}): string {
  const dir = makeTempDir(cleanups, "zg-exec-");
  for (const [name, body] of Object.entries({
    "auth.ts": "export function authService() { return 1; }\n",
    ...files,
  })) {
    const target = path.join(dir, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
  return dir;
}
/**
 * 这台机器上 zg 守护进程的真实就绪态。判据与 lib/server-probe.ts 同源（0.1.23）：对缺省 daemonUrl
 * 发一次 MCP initialize 握手，HTTP 200 + mcp-session-id = 就绪，401/连接失败/非 200 一律未就绪。
 * 用例跟着它给期望值，而不是替这台机器编一个答案——否则没起 daemon 的开发机上这条必红，
 * 起了 daemon 的机器上又永远通过。fetch 网络层任何失败（ECONNREFUSED 等）都归进未就绪。
 */
async function daemonReady(): Promise<boolean> {
  try {
    const res = await fetch("http://127.0.0.1:7999/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          // clientInfo（含 version）不能省：真 daemon 对缺它的 initialize 回 422，
          // 会被误读成「未就绪」。形状与 lib/server-probe.ts 的 probeServerReady 同源。
          clientInfo: { name: "shell-facts-daemon-ready", version: "0.0.0" },
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.status === 200 && res.headers.get("mcp-session-id") !== null;
  } catch {
    return false;
  }
}

/** 建一个真索引的工作区（本地 embedding，离线可建）。 */
async function indexedWorkspace(
  cleanups: Cleanups,
  files: Record<string, string>,
): Promise<string> {
  const dir = workspace(cleanups, files);
  const host = await startHost({
    config: { indexTimeoutMs: 300_000, defaultEmbedding: TEST_EMBEDDING },
  });
  try {
    const outcome = await host.call("zg_index", { confirm: true }, host.agentOf(dir));
    assert.ok(!outcome.isError, host.textOf(outcome));
  } finally {
    await host.dispose();
  }
  return dir;
}

describe("真实执行器：stdout 上限与降级提示（索引通道）", () => {
  const cleanups: Cleanups = [];

  afterAll(() => {
    drainCleanups(cleanups);
  });

  it("输出超过 stdoutMaxBytes 时截尾被打标", async () => {
    // 长文件 + --preview full + --limit 50：整段源码进 stdout，越过 stdoutMaxBytes。
    const files: Record<string, string> = {};
    for (let index = 0; index < 8; index += 1) {
      const body = Array.from(
        { length: 400 },
        (_unused, line) => `// line ${line} authService marker padding padding`,
      ).join("\n");
      files[`src/mod-${index}.ts`] = `${body}\nexport const v${index} = ${index};\n`;
    }
    const ws = await indexedWorkspace(cleanups, files);
    const host = await startHost({
      config: {
        stdoutMaxBytes: 500,
        searchTimeoutMs: 300_000,
        defaultEmbedding: TEST_EMBEDDING,
        // 断言的是 CLI 请求形态（--limit/--preview 进 argv）；auto 档 daemon 在场会走 MCP。
        transport: "cli",
      },
    });
    try {
      const outcome = await host.call(
        "zg_search",
        { query: "authService", preview: "full", limit: 50 },
        host.agentOf(ws),
      );
      assert.ok(!outcome.isError, host.textOf(outcome));

      // 截尾必须说出来（否则模型会把半份输出当完整证据）。
      expect(host.textOf(outcome)).toContain("截断");

      // 命令侧的 limit 与摘要规则一致（50 = LIMIT_MAX），上限也原样递过去。
      const call = host.shellCalls.find((row) => row.request.command.startsWith("zg --hybrid="));
      assert.ok(call !== undefined);
      assert.equal(call.spec.stdoutMaxBytes, 500);

      expect(call.spec.command).toContain("--limit 50");
      expect(call.spec.command).toContain("--preview full");
    } finally {
      await host.dispose();
    }
  }, 600_000);

  it("clientMode 钉死 direct 时 refresh=background 构造期即拒，命令根本没发出去", async () => {
    // 旧行为是让命令照发、由 zg 静默把刷新关掉、只在 stderr 留一行
    // `warning: --refresh background requires Server mode; Direct mode uses --refresh off`。
    // 退出码照旧 0、命中照旧出——唯独「后台在刷新」是假的，而那是本包该拒的那一类。
    const ws = await indexedWorkspace(cleanups, {});
    const host = await startHost({
      // transport 钉 cli：这一档考的是 CLI 通道的构造期拒绝（auto 档 daemon 在场会走
      // MCP，那条 lane 的 freshness 语义没有「direct 钉死」这回事）。
      config: { clientMode: "direct", defaultEmbedding: TEST_EMBEDDING, transport: "cli" },
    });
    try {
      const outcome = await host.call(
        "zg_search",
        { query: "authService", refresh: "background" },
        host.agentOf(ws),
      );
      assert.ok(outcome.isError, "钉死 direct 时这一档必须在发命令之前停住");
      const text = host.textOf(outcome);

      expect(text).toContain("clientMode");
      // 那句指错方向的出路不该出现：这一档不是「去起个守护进程」能解决的。
      expect(text).not.toContain("zg --server on");
      // 而 zg 自己的降级警告本就不该出现——命令压根没被 dispatch。
      expect(text).not.toContain("requires Server mode");
      expect(host.shellCalls.some((row) => row.request.command.startsWith("zg --rg"))).toBe(false);
    } finally {
      await host.dispose();
    }
  }, 600_000);

  it("clientMode=auto 时按守护进程的真实就绪态统一处理：缺席拒、就绪才下发 --refresh background", async () => {
    // 这一档的答案取决于这台机器上守护进程在不在，所以断言跟着真探测走，而不是替它编一个。
    // 两分支都是判据：缺席时必须拒（旧行为是静默降级成 off），就绪时才允许把 background 发出去。
    const ready = await daemonReady();
    // 这条 TOCTOU 是本用例的固有形状：期望值由宿主之外的一次读决定，而宿主自己还会再读一次。
    // 兜法是在调用之后重读一次并要求和第一次一致——不一致就直接点名「这台机器的就绪态在两次读之间变了」，
    // 而不是让后面那组 `命令发没发出去` 的断言替它报红。
    const ws = await indexedWorkspace(cleanups, {});
    // transport 钉 cli：两分支（缺席拒 / 就绪放行）都是 CLI 命令形态的事；auto 档就绪
    // 会走 MCP（没有 --refresh 旗标可言），那条路径归传输判定组的用例。
    const host = await startHost({
      config: { defaultEmbedding: TEST_EMBEDDING, transport: "cli" },
    });
    try {
      const outcome = await host.call(
        "zg_search",
        { query: "authService", refresh: "background" },
        host.agentOf(ws),
      );
      const text = host.textOf(outcome);
      // 索引通道主查询是 `zg --hybrid=…`（0.3.0 显式路由）；`zg --rg` 是穷举/文件发现
      // 通道，不会出现在这条检索里。旧写法找 "zg --rg" 在缺席分支永远 undefined、
      // 就绪分支从未跑到过（CLI 探测在无 daemon 机器上恒未就绪），是潜伏的错判据。
      const dispatched = host.shellCalls.find((row) =>
        row.request.command.startsWith("zg --hybrid"),
      );
      // 断言写成**无条件**的形式，期望值本身由这台机器的真实就绪态决定：分支式 expect 会让
      // 「这次跳过了哪一分支」不可见，而这条用例的价值恰恰在于两分支都被钉住。
      assert.equal(outcome.isError, !ready, "缺席就必须在发命令前停住；就绪就该放行");
      assert.equal(
        // 对 "server on" 比：文案里是 `zg --server on`（0.3.0 旗标形态），
        // 断言只核「出路指到起守护进程」这件事，不钉旗标写法。
        text.includes("server on"),
        !ready,
        "只有缺席那一条分支该给出 `zg --server on` 这条出路",
      );

      expect(text).not.toContain("requires Server mode");

      assert.equal(dispatched !== undefined, ready, "被拒的调用不该把命令发出去");
      // 发出去时命令必须带着 background 这一档（而不是被静默换成 off）；没发出去时无所谓。
      assert.equal(
        (dispatched?.request.command ?? "").includes("--refresh background"),
        ready,
        "命令与请求的那一档必须一致",
      );
      // 就绪探测 0.1.23 起是对 daemonUrl 的 HTTP initialize 握手：不经 shell，所以
      // shellCalls 里不该出现任何 `zg --server status` 形态的探测（这也是判据本身）。
      const legacyProbe = host.shellCalls.find((row) =>
        row.request.command.startsWith("zg --server status"),
      );
      assert.strictEqual(
        legacyProbe,
        undefined,
        "就绪探测走 HTTP 握手，不该再经 shell 发 `zg --server status`",
      );
      const readyAfter = await daemonReady();
      assert.equal(
        readyAfter,
        ready,
        `这台机器的守护进程就绪态在两次读之间变了（先 ${String(ready)} 后 ${String(readyAfter)}）：上面那组断言的期望值不再成立`,
      );
    } finally {
      await host.dispose();
    }
  }, 600_000);
});
