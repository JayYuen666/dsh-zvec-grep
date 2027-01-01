// 工具执行上下文的**真实宿主**集成测试：本包插件装进官方服务栈，五个 zg_* 工具经官方
// ToolRuntime.execute 全流水线（pre-execute → guard → 调度 → render）跑，命令由官方 bash
// 执行器真 spawn 给真 zg CLI。这里断的是**跨件契约**，不是本包自己的纯函数：
//
//   - 参数表必须落在官方 JSON Schema 子集里（assertSupportedJsonSchema）；
//   - 行 config 经真实 cordis 装载期（schema 校验 + volatile 引用）落到 shell 请求上；
//   - `--check-ready` 的非零退出码被吸收，stdout 里的就绪报告不丢（真 zg 的行为）；
//   - 无索引时的自动改道、命中摘要对**真输出**的解析、root 不存在的前置归因；
//   - ignoreFiles 的存在性预检（上游会把整棵树弄坏，见 e2e 那条）。
//
// 前置（本机有没有装 zg）**不在用例体内自报**：整份文件按配置层的 zg 探针收/不收，
// 见 vitest.config.ts 的 excludedTestFiles。要本地 embedding 权重的那两段（建索引、
// transport=mcp 全回路）另拆在 test/integration/index/tools-real-index.test.ts，前置是权重缓存。
// 共用夹具（工作区、命令行读取、daemon 收尾）在 test/integration/tools-real-support.ts。

import { describe, it, expect, afterAll } from "vitest";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { assertSupportedJsonSchema } from "@deepseek-ai/dsh-tools";
import { startHost, TEST_EMBEDDING, installFakeZg, makeTempDir } from "./host-stack.ts";
import { DEFAULT_EMBEDDING } from "../../lib/embedding-catalog.ts";
import {
  INDEX_CALL_PREFIX,
  MISSING_IGNORE,
  NOT_CONFIGURED,
  firstCall,
  expectNoCommand,
  workspace as workspaceIn,
} from "./tools-real-support.ts";

const cleanups: (() => void)[] = [];

/** 本文件的工作区都登记在这枚 cleanups 里（support 模块按调用方给的名单回收）。 */
function workspace(files: Record<string, string> = {}): string {
  return workspaceIn(cleanups, files);
}

describe("真实宿主：工具执行面", () => {
  afterAll(() => {
    for (const cleanup of cleanups.splice(0).toReversed()) {
      cleanup();
    }
  });

  describe("真实宿主：工具注册与官方参数表子集", () => {
    it("五个工具经官方注册入口登记，且参数表过官方 JSON Schema 子集校验", async () => {
      const host = await startHost();
      try {
        const names = host.ctx.tools.getAll().map((row) => row.name);

        // 契约是「登记这五枚、且只有这五枚」；登记顺序不是本用例的承诺（顺序变了不该红）。
        expect(names.toSorted()).toStrictEqual([
          "zg_callees",
          "zg_callers",
          "zg_index",
          "zg_search",
          "zg_status",
        ]);

        for (const name of names) {
          const definition = host.ctx.tools.get(name);
          assert.ok(definition !== undefined, name);
          // 官方受支持子集：注册期不验 parameters，但渲染时模型那边会验。anyOf 这类关键词在这里
          // 就会炸——这正是参数表必须留在子集内的硬约束（本包注释里的实测结论）。
          assert.doesNotThrow(() => {
            assertSupportedJsonSchema(definition.parameters);
          }, `${name} parameters`);
          // 输出 schema 由官方 register() 校验过（能取到 definition 即已过），这里补钉 render 全性。
          assert.equal(typeof definition.output.render, "function", name);
        }
        // 闭集枚举与单值/多值并集都从同一份名单来：参数表里的枚举必须与取值器同源。
        const searchTool = host.ctx.tools.get("zg_search");
        assert.ok(searchTool !== undefined, "zg_search 没经官方注册面登记");
        const search = searchTool.parameters as {
          properties: Record<
            string,
            {
              description?: string;
              enum?: string[];
              items?: { enum?: string[] };
            }
          >;
        };

        expect(search.properties["preview"]?.enum).toStrictEqual([
          "none",
          "short",
          "full",
          "detail",
        ]);
        expect(search.properties["refresh"]?.enum).toStrictEqual(["background", "wait", "off"]);
        expect(search.properties["symbolTypes"]?.items?.enum).toStrictEqual([
          "alias",
          "class",
          "enum",
          "function",
          "interface",
          "module",
          "value",
        ]);
        expect(search.properties["limit"]?.description).toContain("1-50");

        for (const relationshipName of ["zg_callers", "zg_callees"] as const) {
          const relationshipTool = host.ctx.tools.get(relationshipName);
          assert.ok(relationshipTool !== undefined, `${relationshipName} 没经官方注册面登记`);

          const relationship = relationshipTool.parameters as {
            properties: { limit?: { description?: string } };
          };

          expect(relationshipTool.parameters).toMatchObject({ required: ["symbol"] });
          expect(relationship.properties.limit?.description).toContain("1-50");
        }
      } finally {
        await host.dispose();
      }
    }, 60_000);

    it("宿主缺 settings 时插件 fiber 停在 PENDING，不注册任何工具", async () => {
      // alpha.2 起 await ctx.use 对缺失的 inject 依赖抛 FiberError(PENDING)；装载器保持
      // 该 fiber 未激活，工具面不暴露，宿主其余插件照常启动。
      let failure: unknown = null;
      try {
        await startHost({ settings: false });
      } catch (error: unknown) {
        failure = error;
      }

      expect(failure).toBeInstanceOf(Error);

      const pending = failure as { code?: unknown; inject?: unknown };

      expect(pending.code).toBe("PENDING");
      expect(Array.isArray(pending.inject)).toBe(true);
      expect(pending.inject).toContain("settings");
    }, 60_000);
  });

  describe("真实宿主：行 config 经 cordis 装载期落到 shell 请求上", () => {
    it("searchTimeoutMs 从行 config 走进执行器请求，defaultLimit 不注入穷举通道", async () => {
      const host = await startHost({ config: { defaultLimit: 3, searchTimeoutMs: 4321 } });
      const ws = workspace();
      try {
        const agent = host.agentOf(ws);
        const outcome = await host.call("zg_search", { query: "authService" }, agent);
        assert.ok(!outcome.isError, host.textOf(outcome));
        // 版本探测之外的第一条前台请求就是这次检索。
        const call = firstCall(host, "zg --rg");

        expect(call.spec.command).not.toContain("--limit");
        expect(call.spec.timeoutMs).toBe(4321);
        expect(call.spec.stdoutMaxBytes).toBe(400_000);
        expect(call.spec.onExpiry).toBe("kill");
        expect(call.spec.workdir).toBe(ws);
      } finally {
        await host.dispose();
      }
    }, 60_000);
  });

  describe("真实宿主：工具的真 zg 执行", () => {
    it("zg_status 把真 zg 的原状报告原样交回", async () => {
      const host = await startHost();
      const ws = workspace();
      try {
        const outcome = await host.call("zg_status", {}, host.agentOf(ws));
        assert.ok(!outcome.isError, host.textOf(outcome));

        // 真 zg 在未建索引的工作区上打的原文。
        expect(host.textOf(outcome)).toContain(NOT_CONFIGURED);
        expect(host.textOf(outcome)).toContain(".zvec-grep/index");
      } finally {
        await host.dispose();
      }
    }, 60_000);

    it("zg_search 在没有索引时自动改道穷举词法，并显式声明改的是哪条通道", async () => {
      const host = await startHost();
      const ws = workspace();
      try {
        const outcome = await host.call("zg_search", { query: "authService" }, host.agentOf(ws));
        assert.ok(!outcome.isError, host.textOf(outcome));
        const text = host.textOf(outcome);

        expect(text).toContain("穷举词法检索");
        // 真 rg 的输出（含相对路径与带行号的源码行）必须原样到模型眼前。
        expect(text).toContain("auth.ts");

        assert.match(text, /1:\s*export function authService/u);
        // 命令侧：0.3.0 顶层 --rg 在（自动改道就是穷举通道），索引侧旗标不在。
        const call = firstCall(host, "zg --rg");

        expect(call.spec.command).toContain("'authService'");
        expect(call.spec.command).not.toContain("--preview");
        expect(call.spec.command).not.toContain("--refresh");
      } finally {
        await host.dispose();
      }
    }, 60_000);

    it("clientMode 行 config 直达真 zg（direct 的形态与 auto 不同）", async () => {
      // 守护进程是否在场因环境而异，故这里只断言命令形态；租约报错的识别由 e2e 用真的并发钉。
      const host = await startHost({
        config: { clientMode: "direct", defaultEmbedding: TEST_EMBEDDING },
      });
      const ws = workspace();
      try {
        const outcome = await host.call("zg_search", { query: "authService" }, host.agentOf(ws));
        assert.ok(!outcome.isError, host.textOf(outcome));
        // workspace() 不预建索引 ⇒ 自动改道穷举通道（0.3.0 顶层 --rg）；--mode direct 照旧透传。
        const call = firstCall(host, "zg --rg");

        expect(call.spec.command).toContain("--mode direct");
      } finally {
        await host.dispose();
      }
    }, 60_000);

    it("zg_status --check-ready 的非零退出码被吸收，stdout 的就绪报告不丢", async () => {
      const host = await startHost();
      const ws = workspace();
      try {
        const outcome = await host.call("zg_status", { checkReady: true }, host.agentOf(ws));
        assert.ok(!outcome.isError, host.textOf(outcome));
        const text = host.textOf(outcome);

        // 真 zg：未就绪时 stdout 仍是那份完整报告，退出码才表达「未就绪」。
        expect(text).toContain(NOT_CONFIGURED);

        // 本包把它翻成结论，并且保留原始失败文本（detail）供排查。
        assert.match(text, /未就绪|not ready/iu);

        // 0.3.0 的未就绪报告是四字段布局（0.2.2 的「Next: …」指引行已不存在）。
        expect(text).toContain(NOT_CONFIGURED);
      } finally {
        await host.dispose();
      }
    }, 60_000);

    it("默认 embedding 原样进命令行（不换默认、不偷偷回落）", async () => {
      // 这条要钉的是「设置默认值 → 命令行」这一截，与权重无关：真起一次 zg index 时上游会
      // 加载默认那枚模型（实测 stderr 打 `Preparing local/qwen3-embedding-0.6b`，本机有权重所以
      // 只是慢，缺权重的机器会转成一次几百 MB 下载）。故进程换成假件：仍是真 spawn、真 argv、
      // 真执行器记录，但不加载权重，也不受缓存与环境摆布。
      const fakeDir = makeTempDir(cleanups, "zg-int-fake-");
      const restoreFake = installFakeZg({ ms: 20, pidFile: path.join(fakeDir, "zg.pid") });
      const host = await startHost();
      const ws = workspace();
      try {
        const outcome = await host.call(
          "zg_index",
          { confirm: true, maxDepth: 1 },
          host.agentOf(ws),
        );
        assert.ok(!outcome.isError, host.textOf(outcome));
        // 设置卡默认值逐字出现在命令行上（不是「任一 local 模型」那种放过）。
        const call = firstCall(host, INDEX_CALL_PREFIX);

        expect(call.spec.command).toContain(`--embedding '${DEFAULT_EMBEDDING}'`);
      } finally {
        await host.dispose();
        restoreFake();
      }
    }, 60_000);

    it("root 不存在时前置归因，不把 spawn 失败说成「zg 没装」", async () => {
      const host = await startHost();
      const gone = path.join(tmpdir(), "zg-int-vanished", "nope");
      rmSync(gone, { recursive: true, force: true });
      try {
        const outcome = await host.call("zg_status", { root: gone }, host.agentOf(tmpdir()));
        assert.ok(outcome.isError);
        assert.match(host.textOf(outcome), /不存在|no such/iu);
        // 没有目录就不该发出命令：existsSync 预检在 resolve 之前。
        expectNoCommand(host, "zg status");
      } finally {
        await host.dispose();
      }
    }, 60_000);
  });

  describe("真实宿主：ignoreFiles 的存在性预检", () => {
    it("指向不存在文件的 ignoreFiles 在起进程之前就被拒，并说清代价", async () => {
      // 上游实测：一条不存在的 ignore 文件会把整棵工作区索引弄坏（ENOENT 写进索引状态，
      // 之后 index/status 都报同一个错，--reset-paths 清不掉）。本包于是在命令构造前拦下。
      const host = await startHost();
      const ws = workspace();
      try {
        const outcome = await host.call(
          "zg_index",
          { confirm: true, ignoreFiles: [MISSING_IGNORE] },
          host.agentOf(ws),
        );
        assert.ok(outcome.isError);

        expect(host.textOf(outcome)).toContain(MISSING_IGNORE);

        // 一条 zg 都不该起来（起了一次就是一次被弄坏的工作区）。
        expectNoCommand(host, INDEX_CALL_PREFIX);
      } finally {
        await host.dispose();
      }
    }, 60_000);

    it("真实存在的 ignore 文件照常放行（预检不放任成「一律拒」）", async () => {
      const host = await startHost();
      const ws = workspace({ ".zvecignore": "*.log\n" });
      try {
        const outcome = await host.call(
          "zg_index",
          { confirm: true, ignoreFiles: [".zvecignore"] },
          host.agentOf(ws),
        );
        assert.ok(!outcome.isError, host.textOf(outcome));
        const call = firstCall(host, INDEX_CALL_PREFIX);

        expect(call.spec.command).toContain("--ignore-file '.zvecignore'");
      } finally {
        await host.dispose();
      }
    }, 60_000);

    it("绝对路径的 ignore 文件按原样递过去（预检不把它改成相对 root）", async () => {
      const host = await startHost();
      const ws = workspace();
      // 目录由 mkdtemp 给（不靠 Math.random 的姓名，并行进程不会互相覆盖），
      // 且登记在写文件之前：写失败时留下的是一枚空目录，而不是没人收的孤儿文件。
      const outsideDir = makeTempDir(cleanups, "zg-ignore-");
      const outside = path.join(outsideDir, "external.ignore");
      writeFileSync(outside, "*.log\n");
      try {
        const outcome = await host.call(
          "zg_index",
          { confirm: true, ignoreFiles: [outside] },
          host.agentOf(ws),
        );
        assert.ok(!outcome.isError, host.textOf(outcome));
        const call = firstCall(host, INDEX_CALL_PREFIX);

        expect(call.spec.command).toContain(`--ignore-file '${outside}'`);
      } finally {
        await host.dispose();
      }
    }, 60_000);

    it("后台那条路（模型侧后台索引）走同一道预检", async () => {
      const host = await startHost();
      const ws = workspace();
      try {
        const outcome = await host.call(
          "zg_index",
          { confirm: true, background: true, rebuild: true, ignoreFiles: ["nope.ignore"] },
          host.agentOf(ws),
        );
        assert.ok(outcome.isError);

        expect(host.textOf(outcome)).toContain("nope.ignore");
        // 后台路径连作业都不该起（预检在 spawnIndexWrite 的命令构造之前）。
        expect(host.ctx.jobs.list()).toStrictEqual([]);
      } finally {
        await host.dispose();
      }
    }, 60_000);

    it("drop 携带索引侧参数被点名拒绝（ignoreFiles 不进 drop 命令，也不该被静默收下）", async () => {
      // buildIndexCommand 的 drop 分支只有 `zg --index <root> --drop`（0.3.0 无 --yes）。索引用不上的
      // 参数静默收下只会让模型以为过滤生效了（也就无从损坏索引），故构造期一次点名拒绝；
      // 存在性预检对 drop 整段跳过，那句"给一个真实存在的忽略文件"不会抢在前面出现。
      const host = await startHost();
      const ws = workspace();
      try {
        const outcome = await host.call(
          "zg_index",
          { confirm: true, drop: true, ignoreFiles: [MISSING_IGNORE] },
          host.agentOf(ws),
        );
        assert.ok(outcome.isError, host.textOf(outcome));

        expect(host.textOf(outcome)).toContain("drop 与这些索引侧参数互斥");
        expect(host.textOf(outcome)).toContain("ignoreFiles");
        // 绝不是那句存在性误拒（预检被 drop 跳过，没读 ignoreFiles）。
        expect(host.textOf(outcome)).not.toContain(MISSING_IGNORE);

        // 没有任何 `zg index` 命令被构造出去（版本下限的探测调用不算——它在占位之前）。
        expectNoCommand(host, INDEX_CALL_PREFIX);
      } finally {
        await host.dispose();
      }
    }, 60_000);
  });

  describe("真实宿主：退出码与失败归因", () => {
    it("显式 root 越界被授权判据拒（不是 shell 的错）", async () => {
      const host = await startHost();
      const stranger = workspace();
      const mine = workspace();
      try {
        const outcome = await host.call("zg_status", { root: stranger }, host.agentOf(mine));
        assert.ok(outcome.isError);

        expect(host.textOf(outcome)).toContain("未获授权");
      } finally {
        await host.dispose();
      }
    }, 60_000);
  });
});
