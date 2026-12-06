// 本包与**官方执行器**之间的事实：环境变量下发、超时规则、stdout 截尾、降级提示。
//
// 这四条都有一侧在官方件里（subprocess-local 的凭据擦除、bash-local 的 deadline 与 spill、
// 环形缓冲的消费式游标），mock shell 一个都代表不了；而它们又都是「模型看到什么」的直接组成。
//
// 这一组要真 zg（假件代表不了官方执行器的 kill 与 spill 语义），前置**不在用例体内自报**：
// 整份文件由 vitest.config.ts 在配置求值期按 zg 探针收/不收（见 excludedTestFiles 与它当场打的那行说明）。
// 要本地 embedding 权重的那一组（索引通道的 stdout 上限与降级提示）另拆在
// test/integration/index/shell-facts-index.test.ts，daemonReady() 与 indexedWorkspace() 随组搬走。

import { describe, it, expect, afterAll } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  startHost,
  installEnvDumpZg,
  installDaemonStartZg,
  drainCleanups,
  makeTempDir,
  DUMP_ENV_KEY_NAME,
  DUMP_SECRET_FIELD,
} from "./host-stack.ts";
import type { Cleanups, Host } from "./host-stack.ts";

/** 宿主进程里装凭据的那个变量名（配置里只记名字、值现读；假件读的是同一枚）。 */
const ENV_KEY_NAME = DUMP_ENV_KEY_NAME;
/** 密钥值：两条用例都从这里取，断言里不再另写字面量。 */
const FORWARDED_KEY = "sk-forwarded";

/** 临时工作区。 */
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

/** 一枚独立的 dump 文件（假 zg 往里写子进程环境）。 */
function dumpFile(cleanups: Cleanups): string {
  const dir = makeTempDir(cleanups, "zg-env-");
  return path.join(dir, "env.json");
}

/** 读回假 zg 记下的子进程环境。 */
function readEnv(file: string): Record<string, string | null> {
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, string | null>;
}

// 这一组全程用 installEnvDumpZg 的假件应答，与机器上装没装真 zg 无关 —— 它钉的是
// 「密钥必须显式转发、继承来的环境变量被官方层擦掉」这条安全事实，按真 zg 在场与否门控会让
// 干净 runner 上这两条永久不执行。
describe("真实宿主：凭据经环境变量下发到 zg 子进程", () => {
  const cleanups: Cleanups = [];

  afterAll(() => {
    // 赋值清空而不是 delete：本仓 lint 的 `typescript/no-dynamic-delete` 不许按计算键删属性。
    // 空串对本包等同「没配」——lib/zg-config.ts 只转发 trim 之后非空的那一份。
    process.env[ENV_KEY_NAME] = "";
    drainCleanups(cleanups);
  });

  it("镜像端点与密钥都到了子进程，而密钥名本身被官方层擦掉", async () => {
    const dump = dumpFile(cleanups);
    const restore = installEnvDumpZg(dump);
    process.env[ENV_KEY_NAME] = FORWARDED_KEY;
    // startHost 也可能抛（配置校验、官方件装载）。原先它在 try 之外：抛时 try 还没进，
    // restore 不执行 ⇒ PATH 永久留着这枚假 zg，后面每条用例的 `zg` 都落到 dump 脚本上。
    let host: Host | undefined;
    try {
      host = await startHost({
        config: {
          hfEndpoint: "https://mirror.example.com/models/",
          allowRemoteEmbedding: true,
          remoteEmbeddingEndpoint: "https://api.example.com/v1",
          remoteEmbeddingApiKeyFrom: ENV_KEY_NAME,
        },
      });
      const ws = workspace(cleanups);
      const outcome = await host.call("zg_status", {}, host.agentOf(ws));
      assert.ok(!outcome.isError, host.textOf(outcome));
      const env = readEnv(dump);
      // 尾斜杠被规范化掉（node-llama-cpp 自己会补）。
      assert.equal(env["HF_ENDPOINT"], "https://mirror.example.com/models");
      assert.equal(env["ZVEC_GREP_ENDPOINT"], "https://api.example.com/v1");
      // 密钥：官方层擦掉了名字命中 /KEY/ 的继承变量，只有本包显式转发的那一份到得了子进程。
      assert.equal(env[DUMP_SECRET_FIELD], null);
      assert.equal(env["ZVEC_GREP_API_KEY"], FORWARDED_KEY);
      // argv 里绝不出现密钥（进程列表/作业 label 都看得见 argv）。
      const commands = host.shellCalls.map((row) => row.request.command).join("\n");

      expect(commands).not.toContain(FORWARDED_KEY);
    } finally {
      restore();
      await host?.dispose();
    }
  }, 60_000);

  it("远程 embedding 关着（默认）时端点与密钥都不下发", async () => {
    const dump = dumpFile(cleanups);
    const restore = installEnvDumpZg(dump);
    process.env[ENV_KEY_NAME] = FORWARDED_KEY;
    let host: Host | undefined;
    try {
      host = await startHost();
      const ws = workspace(cleanups);
      const outcome = await host.call("zg_status", {}, host.agentOf(ws));
      assert.ok(!outcome.isError, host.textOf(outcome));
      const env = readEnv(dump);
      assert.equal(env["ZVEC_GREP_ENDPOINT"], null);
      assert.equal(env["ZVEC_GREP_API_KEY"], null);
    } finally {
      restore();
      await host?.dispose();
    }
  }, 60_000);
});

// 0.1.22 会话沙箱策略（issue #4）：CLI 通道 shell.resolve 的请求要带上 `sandboxPolicy`，
// 且 workspace 根随**会话 cwd** 走（否则部署默认策略把 zg 子进程圈成只读，写
// .zvec-grep/locks 直接 os error 30）。两条都在官方件全链路上钉：服务在场 → 请求里
// 看得到会话根；服务缺席 → 不带字段、行为与从前一致。同样用假 zg，与机器上装没装真 zg 无关。
describe("真实宿主：会话沙箱策略随请求下发", () => {
  const cleanups: Cleanups = [];

  afterAll(() => {
    drainCleanups(cleanups);
  });

  it("sandboxPolicy 服务在场 → 请求带策略，workspace 根等于会话 cwd", async () => {
    const dump = dumpFile(cleanups);
    const restore = installEnvDumpZg(dump);
    let host: Host | undefined;
    try {
      host = await startHost({ sandboxPolicy: true });
      const ws = workspace(cleanups);
      const outcome = await host.call("zg_status", {}, host.agentOf(ws));
      assert.ok(!outcome.isError, host.textOf(outcome));
      // 版本/就绪探测按 plan 刻意不带策略：只断真正的状态命令 `zg --status`。
      const call = host.shellCalls.find((row) => row.request.command.startsWith("zg --status"));
      assert.ok(call !== undefined, "至少要有一条 zg --status 命令");
      const policy: unknown = call.request.sandboxPolicy;
      assert.ok(typeof policy === "object" && policy !== null, "请求要带 sandboxPolicy");
      const { mode, workspaceRoot } = policy as { mode?: string; workspaceRoot?: string };
      assert.equal(mode, "workspace-write");
      assert.equal(workspaceRoot, ws);
      // 反向钉住：版本这一类**纯读探测**刻意不带策略（TTL 缓存跨会话共享，带上反而把
      // 策略钉进缓存键语义之外）——即便服务在场。就绪探测 0.1.23 起走 HTTP（不经 shell），
      // 在 shellCalls 里天生不可见，它的「不带策略」由本组 daemon 拉起用例旁证。
      const probes = host.shellCalls.filter((row) =>
        row.request.command.startsWith("zg --version"),
      );
      assert.ok(probes.length > 0, "探测命令至少出现一条");
      for (const probe of probes) {
        assert.strictEqual(probe.request.sandboxPolicy, undefined);
      }
    } finally {
      restore();
      await host?.dispose();
    }
  }, 60_000);

  it("服务缺席 → 不带字段，命令照常执行（降级不报错）", async () => {
    const dump = dumpFile(cleanups);
    const restore = installEnvDumpZg(dump);
    let host: Host | undefined;
    try {
      host = await startHost();
      const ws = workspace(cleanups);
      const outcome = await host.call("zg_status", {}, host.agentOf(ws));
      assert.ok(!outcome.isError, host.textOf(outcome));
      const call = host.shellCalls.find((row) => row.request.command.startsWith("zg --status"));
      assert.ok(call !== undefined, "至少要有一条 zg --status 命令");
      assert.strictEqual(call.request.sandboxPolicy, undefined);
    } finally {
      restore();
      await host?.dispose();
    }
  }, 60_000);

  it("daemon 拉起（zg --server on）不带策略：Landlock 进程不可逆，单例 daemon 不能被某个会话的边界圈住", async () => {
    const restore = installDaemonStartZg();
    let host: Host | undefined;
    try {
      // transport=mcp + 就绪探测恒失败（daemonUrl 指到 127.0.0.1:9，HTTP 握手吃
      // ECONNREFUSED）⇒ 索引通道检索自启 daemon（zg --server on 成功、再探仍未就绪
      // ⇒ daemonStartFailed）。工作区用手工 manifest 冒充「已建索引」
      // （indexProbe 只看 .zvec-grep/manifest.json 的 recordedPath 覆盖），免去真 zg +
      // embedding 的建索引成本。本条只断言拉起那条 resolve 请求的形状，检索结局不在断言里。
      const ws = workspace(cleanups);
      mkdirSync(path.join(ws, ".zvec-grep"), { recursive: true });
      writeFileSync(
        path.join(ws, ".zvec-grep", "manifest.json"),
        JSON.stringify({ indexVersion: 2, sourceRoot: { recordedPath: ws } }),
      );
      host = await startHost({
        sandboxPolicy: true,
        config: { transport: "mcp", daemonUrl: "http://127.0.0.1:9/mcp" },
      });
      // 检索结局（daemonStartFailed 等）不在断言里，但要等待它落定：拉起请求已在此前发生。
      const outcome = await host.call("zg_search", { query: "hi" }, host.agentOf(ws));
      void host.textOf(outcome);
      const start = host.shellCalls.find((row) => row.request.command.startsWith("zg --server on"));
      assert.ok(start !== undefined, "transport=mcp 且 daemon 缺席时要有一条 zg --server on");
      assert.strictEqual(
        start.request.sandboxPolicy,
        undefined,
        "daemon 拉起刻意不带会话策略（用户侧决策）",
      );
    } finally {
      restore();
      await host?.dispose();
    }
  }, 60_000);
});

// 这一组要真 zg（假件不行：断言落在官方执行器的 kill 语义上）。前置由配置层门控 ——
// 探针判不过时整份文件不进入收集面，见 vitest.config.ts 的 excludedTestFiles。
describe("真实执行器：超时规则", () => {
  const cleanups: Cleanups = [];

  afterAll(() => {
    drainCleanups(cleanups);
  });

  it("searchTimeoutMs=1 时官方执行器真的杀掉进程，回执说的是超时而不是退出码", async () => {
    // transport 钉在 cli：本组断言的是官方执行器的 CLI 请求形态（auto 档 + daemon 在场会
    // 走 MCP，那条 lane 没有执行器请求，见传输判定组的用例）。
    const host = await startHost({ config: { searchTimeoutMs: 1, transport: "cli" } });
    const ws = workspace(cleanups);
    try {
      const outcome = await host.call("zg_search", { query: "authService" }, host.agentOf(ws));
      assert.ok(outcome.isError);

      expect(host.textOf(outcome)).toContain("超时");

      // 断言落在官方件的 timeoutMs 上（本包把部署值原样递过去，没有自己的兜底数值）。
      const call = host.shellCalls.find((row) => row.request.command.startsWith("zg --rg"));
      assert.ok(call !== undefined);
      assert.equal(call.spec.timeoutMs, 1);
      assert.equal(call.spec.onExpiry, "kill");
    } finally {
      await host.dispose();
    }
  }, 60_000);
});
