// 索引通道与 MCP 全回路的**真实宿主**集成测试（tools-real 的第二条腿）。
//
// 为什么与 tools-real.test.ts 分家：这两段真**建索引**，要求本机已缓存本地 embedding 权重
// （`local/potion-code-16m-v2` 的 model2vec 产物）；缺权重时 zg index 会转成联网下载，
// 那不是本包契约该背的条件。前置不满足时整份文件由 vitest.config.ts 在配置求值期移出收集面
// （见那里的 excludedTestFiles 与它当场打的那行说明），用例正文里不再自报跳过。
//
// 只要真 zg、不要权重的那一段留在 tools-real.test.ts；共用夹具在 tools-real-support.ts。

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { cp } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { startHost, TEST_EMBEDDING } from "../host-stack.ts";
import { readPersistedToken, tokenFilePath } from "../../../lib/daemon-token.ts";
import {
  INDEX_CALL_PREFIX,
  commandsSent,
  firstCall,
  freePort,
  stopDaemonByPid,
  workspace as workspaceIn,
  zgStatus,
} from "../tools-real-support.ts";

const cleanups: (() => void)[] = [];

/** 本文件的工作区都登记在这枚 cleanups 里（support 模块按调用方给的名单回收）。 */
function workspace(files: Record<string, string> = {}): string {
  return workspaceIn(cleanups, files);
}

describe("真实宿主：索引通道与 MCP 全回路（本机已缓存本地 embedding 权重）", () => {
  afterAll(() => {
    for (const cleanup of cleanups.splice(0).toReversed()) {
      cleanup();
    }
  });

  describe("真实宿主：索引通道（本地 embedding）", () => {
    it("zg_index 真建索引 → 新的 apply 会话走索引通道 → 命中摘要按真输出解析", async () => {
      const ws = workspace();
      const builder = await startHost({ config: { defaultEmbedding: TEST_EMBEDDING } });
      try {
        const built = await builder.call("zg_index", { confirm: true }, builder.agentOf(ws));
        assert.ok(!built.isError, builder.textOf(built));
        assert.match(builder.textOf(built), /files\s+\d+ scanned/iu);
      } finally {
        await builder.dispose();
      }

      // 索引落地后**同一个** apply 会话的探测缓存仍是 60s 内的负向条目（见下一条用例），
      // 所以这里换一台新宿主来走索引通道：缓存是进程内的，新 apply 即干净。
      const fresh = await startHost({ config: { defaultEmbedding: TEST_EMBEDDING } });
      try {
        const outcome = await fresh.call("zg_search", { query: "authService" }, fresh.agentOf(ws));
        assert.ok(!outcome.isError, fresh.textOf(outcome));
        const text = fresh.textOf(outcome);
        // 真 zg 0.3.0 的索引检索输出形状：#N 路径:行号 头行（组头与 hits 计数行已不存在）。
        assert.match(text, /#\d+ .+:\d+/u);
        assert.ok(!text.includes("matchedBy="), "0.3.0 头行没有 matchedBy=");

        // 摘要行由本包从真输出里解析出来（0.3.0 只剩去重位置数这一维）。
        expect(text).toContain("命中摘要");
        expect(text).toContain("去重后 1 个不同位置");
        // 走的是索引通道：没有改道声明，也没有 --rg。
        expect(text).not.toContain("穷举词法检索");

        const call = firstCall(fresh, "zg --hybrid=");

        expect(call.spec.command).not.toContain("--rg");
        expect(call.spec.command).toContain("--refresh wait");
      } finally {
        await fresh.dispose();
      }
    }, 300_000);

    it("建完索引后的那一次检索走索引通道（zg_index 成功即失效探测缓存，不等 60s TTL）", async () => {
      // 历史形态（已修）：探测缓存的负向条目只等 TTL 过期，"先搜（无索引）→ zg_index →
      // 再搜"会拿到过时的 `尚无 zg 索引` 声明 + rg 结果——模型被卡在既搜不到也 grep 不了
      // 的窗口里。现在 zg_index 前台落定即 invalidate 该根的缓存条目，下一次检索必须
      // 走索引通道（不再改道穷举、不再带陈旧声明）。
      const host = await startHost({ config: { defaultEmbedding: TEST_EMBEDDING } });
      const ws = workspace();
      try {
        const agent = host.agentOf(ws);
        const before = await host.call("zg_search", { query: "authService" }, agent);
        assert.ok(!before.isError, host.textOf(before));

        expect(host.textOf(before)).toContain("穷举词法检索");

        const built = await host.call("zg_index", { confirm: true }, agent);
        assert.ok(!built.isError, host.textOf(built));
        const index = firstCall(host, INDEX_CALL_PREFIX);

        expect(index.spec.command).toContain("--embedding");

        const after = await host.call("zg_search", { query: "authService" }, agent);
        assert.ok(!after.isError, host.textOf(after));

        // 索引已在盘上：不再改道穷举，陈旧的负向声明随失效一并消失。
        expect(host.textOf(after)).not.toContain("穷举词法检索");
        expect(host.textOf(after)).not.toContain("尚无 zg 索引");
      } finally {
        await host.dispose();
      }
    }, 300_000);
  });

  describe("真实宿主：transport=mcp 全回路（真 daemon + token + 卸载）", () => {
    let home: string;
    let previousHome: string | undefined;
    let daemonUrl: string;

    beforeAll(async () => {
      // 隔离 daemon 的状态目录：默认 home 里的模型缓存复制进沙箱（与 e2e 的 MCP lane 同法），
      // 这样索引、daemon 查询都用同一枚离线权重，且不碰用户真实的 ~/.zvec-grep。
      const realHome = process.env["ZVEC_GREP_HOME"] ?? path.join(homedir(), ".zvec-grep");
      home = mkdtempSync(path.join(tmpdir(), "zg-int-mcp-home-"));
      await cp(path.join(realHome, "models", "model2vec"), path.join(home, "models", "model2vec"), {
        recursive: true,
      });
      previousHome = process.env["ZVEC_GREP_HOME"];
      process.env["ZVEC_GREP_HOME"] = home;
      const port = await freePort();
      daemonUrl = `http://127.0.0.1:${port}/mcp`;
    });

    afterAll(async () => {
      // 卸载停 daemon 若失败（用例红），这里按 PID 兜底终止，绝不把进程留给下一次运行。
      await stopDaemonByPid(home);
      if (previousHome === undefined) {
        delete process.env["ZVEC_GREP_HOME"];
      } else {
        process.env["ZVEC_GREP_HOME"] = previousHome;
      }
      rmSync(home, { recursive: true, force: true });
    });

    it("检索自启 daemon（按 daemonUrl 的 --listen）→ 带 token 的 status/index 成功 → 卸载停 daemon", async () => {
      const ws = workspace();
      const host = await startHost({
        config: { defaultEmbedding: TEST_EMBEDDING, transport: "mcp", daemonUrl },
      });
      try {
        const agent = host.agentOf(ws);
        const built = await host.call("zg_index", { confirm: true }, agent);
        assert.ok(!built.isError, host.textOf(built));

        // 索引通道检索：ensure 走真自启，命令必须带上 daemonUrl 的 host:port。
        const search = await host.call("zg_search", { query: "authService" }, agent);
        assert.ok(!search.isError, host.textOf(search));

        expect(host.textOf(search)).toMatch(/#\d+ .+:\d+/u);

        const starts = commandsSent(host, "zg --server on");
        assert.equal(starts.length, 1, "自启一次");

        expect(starts[0]).toContain(`--listen ${new URL(daemonUrl).host}`);

        // 前台管理命令必须带同一枚 token：真实 daemon 在场时它们走 server 模式。
        const status = await host.call("zg_status", {}, agent);
        assert.ok(!status.isError, host.textOf(status));
        const reindex = await host.call("zg_index", { root: ws, confirm: true }, agent);
        assert.ok(!reindex.isError, host.textOf(reindex));

        // 卸载插件：卸载效应用同一枚 token 停掉自己拉起的 daemon。
        await host.unload();
        const stopped = await zgStatus(home);

        expect(stopped).toContain("stopped");
      } finally {
        await host.dispose();
      }
    }, 300_000);

    it("持久化 token：第二个实例复用同一枚，停 daemon 成功后清理文件", async () => {
      const ws = workspace();
      const config = { defaultEmbedding: TEST_EMBEDDING, transport: "mcp", daemonUrl };
      const first = await startHost({ config });
      const second = await startHost({ config });
      try {
        const built = await first.call("zg_index", { confirm: true }, first.agentOf(ws));
        assert.ok(!built.isError, first.textOf(built));
        const search = await first.call("zg_search", { query: "authService" }, first.agentOf(ws));
        assert.ok(!search.isError, first.textOf(search));
        const startCall = first.shellCalls.find((row) =>
          row.request.command.startsWith("zg --server on"),
        );
        const token = startCall?.request.env?.["ZVEC_GREP_SERVER_TOKEN"] ?? "";
        assert.match(token, /^[0-9a-f]{48}$/u);
        const tokenFile = tokenFilePath();
        assert.equal(await readPersistedToken(tokenFile), token, "自启 token 已持久化");

        // 第二个实例启动时第一个宿主尚未创建 token 文件；apply 时的异步读取无果，
        // 且失败结果不会缓存。首次检索的就绪探测会再次等待 token 加载，随后 MCP 鉴权成功。
        const reused = await second.call("zg_search", { query: "authService" }, second.agentOf(ws));
        assert.ok(!reused.isError, second.textOf(reused));

        // 由**启动方**卸载：停 daemon 成功并清理 token 文件；重启方不擅自停别人的 daemon。
        await first.unload();

        await expect(zgStatus(home)).resolves.toContain("stopped");

        assert.equal(await readPersistedToken(tokenFile), undefined, "停成功后清理 token 文件");
      } finally {
        await first.dispose();
        await second.dispose();
      }
    }, 300_000);
  });
});
