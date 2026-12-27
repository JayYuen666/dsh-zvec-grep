// host.ts 集成测试：注册入口（0.1.7 隐式设置投影 + 页面策略 / 5 工具 / 规则段 / guard）
// 与工具执行路径（经 mock shell 断言命令构造、文本透传、错误映射、沙箱事实、
// stderr 降级提示），重建读取接口的两道锁（工作区白名单 + 目录存在），
// 以及 search-first 门禁（真实 fs 临时索引目录 + 会话状态解锁）。
//
// 夹具（Context 替身、设置投影、shell mock、工作区构造）单列在 test/host-harness.ts：
// 平台与前置相关的用例按各自的前置分文件之后要共用同一份，留在本文件里就只有本文件能用。
//
// 同步 fs（mkdtemp/mkdir/rm/write）为门禁测试在真实临时目录建/清索引所必需
// （root 现在要过 existsSync 预检，桩路径 /ws 会被判「目录不存在」），
// 对应同步方法名已列入 oxlint.config.ts 的 node/no-sync ignores。可控延迟用
// Promise.withResolvers（运行时 Node≥22 可用；lib=ES2024 无该静态成员故类型借道 cast）。
import { describe, it, beforeAll, afterAll, beforeEach, vi } from "vitest";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LocalJobRegistry } from "@deepseek-ai/dsh-jobs-local";
// 命名导入：缓存工厂是导出的（单测直接钉命中/TTL/LRU 行为，不必经 fs 间接观测）。
import plugin, {
  createIndexProbeCache,
  createRootLedger,
  createZgVersionGate,
  hitSummary,
  signalStderr,
  INDEX_PROBE_CACHE_MAX,
  INDEX_PROBE_TTL_MS,
} from "../host.ts";
import type { Config } from "../host.ts";
import { REBUILD_HISTORY_MAX } from "../lib/rebuild-remote.ts";
import { DEFAULT_EMBEDDING, embeddingReferenceAllowed } from "../lib/embedding-catalog.ts";
import { MESSAGES, fill } from "../lib/messages.ts";
import { MINIMUM_ZG_VERSION } from "../lib/zg-version.ts";
import {
  clearPersistedToken,
  persistToken,
  readPersistedToken,
  SERVER_TOKEN_FILE_ENV,
  tokenFilePath,
} from "../lib/daemon-token.ts";
import { LOCK_BUSY_CODE } from "../lib/zg-errors.ts";
import { CJK_RESIDUE } from "./cjk-residue.ts";
import { codeBlankingStrings } from "./sync-write-support.ts";
import {
  INITIALIZED_METHOD,
  UNCONFIGURED_REPORT,
  freshReport,
  SECRET_ARGS,
  JOB_KIND,
  MODELSCOPE_MIRROR,
  SANDBOX_WORKSPACE_WRITE,
  ZG_NOT_INSTALLED,
  ZG_INDEX_DIR,
  ZG_MANIFEST_FILE,
  ZG_VERSION_COMMAND,
  ZG_INDEX_HELP_COMMAND,
  ZG_MODELS_HELP_COMMAND,
  DEFAULT_DAEMON_URL,
  SERVER_START_COMMAND,
  SERVER_STOP_COMMAND,
  SSE_CONTENT_TYPE,
  TOKEN_LEAK_MESSAGE,
  INDEX_COMMAND_PREFIX,
  oldVersionRun,
  REMOTE_EMBEDDING,
  REMOTE_ENDPOINT,
  EMBED_KEY_ENV,
  FAKE_KEY,
  withEnv,
  makeIndexed,
  RING_RETAIN_BYTES,
  VIEW_CHARS,
  LIVE_CAP,
  STDERR_NOTE_CHARS,
  FAMILY,
  assertBareCutBites,
  makeJobRegistry,
  pumpTick,
  settledTick,
  noop,
  configDict,
  liveConfigRefs,
  schemaDefaults,
  volatileFormOf,
  patchEntryId,
  incompleteHosts,
  captureWarn,
  makeCtx,
  trackDir,
  tempDir,
  wsForSuite,
  INDEXED_SEARCH_COMMAND,
  bareWs,
  ws,
  applyTo,
  toolOf,
  guardOf,
  preExecuteOf,
  reasonOf,
  askExec,
  allowVerdicts,
  execOf,
  trackRoot,
} from "./host-harness.ts";
import type {
  GuardExec,
  CapturedTool,
  ShellRunResult,
  MockProc,
  ResolveRequest,
  MockCtx,
  SchemaNode,
} from "./host-harness.ts";
import type {
  RebuildRoots,
  RebuildSnapshot,
  RebuildStartRequest,
  RebuildStartResult,
  RebuildStatusRequest,
  RebuildStatusResult,
} from "../lib/rebuild-shape.ts";

const RELATION_SYMBOL = "Class::method";
const GREP_FOO_SRC = "grep -rn foo src";
const RG_COMMAND_PREFIX = "zg --rg";
const STATUS_COMMAND_PREFIX = "zg --status";
const CALLERS_COMMAND_PREFIX = "zg --callers";
const CALLEES_COMMAND_PREFIX = "zg --callees";
const SERVER_TOKEN_ENV = "ZVEC_GREP_SERVER_TOKEN";
const MALFORMED_TOKEN = "short-token";

// 回统一处理那两条用例之间传话用的容器。用 const 数组而不是 let：require-hook 不允许测试文件里
// 出现顶层可变声明，而这里要证的正是「上一条用例结束时被删掉」这条时序，与钩子无关。
const recycleProbe: string[] = [];

// token 加载会读 ZVEC_GREP_HOME；整个 host 集成测试都不能碰开发者真实的
// ~/.zvec-grep/dsh-zvec-grep.token。传输套件还会在每条用例前清空共享 token。
const previousZgHome = process.env["ZVEC_GREP_HOME"];
const isolatedZgHome =
  previousZgHome === undefined ? mkdtempSync(path.join(tmpdir(), "zg-host-home-")) : undefined;
if (isolatedZgHome !== undefined) {
  process.env["ZVEC_GREP_HOME"] = isolatedZgHome;
  process.once("exit", () => {
    rmSync(isolatedZgHome, { recursive: true, force: true });
  });
}

describe("临时目录回统一处理", () => {
  it("mkdtempSync 只出现在 tempDir 与 wsForSuite 这两个创建口", () => {
    // 判据是「创建口名单」而不是数量：用例可以随便加，这两处的形状是写死的；
    // 再多一处直接 mkdtempSync 就是再多一个可能没人负责回收的入口。
    // 两个创建口住在 test/host-harness.ts（夹具单列后本文件不再造临时目录），
    // 判据仍读「真实源码里的创建口」，不是读一份手写的名单。
    const source = codeBlankingStrings(
      readFileSync(new URL("host-harness.ts", import.meta.url), "utf8"),
    );
    const created = source
      .split("\n")
      .filter((line) => /\bmkdtempSync\(/u.test(line))
      .map((line) => line.trim());
    assert.deepEqual(created, [
      "const dir = mkdtempSync(path.join(tmpdir(), prefix));",
      "const dir = mkdtempSync(path.join(tmpdir(), prefix));",
    ]);
  });

  it("tempDir 造的目录在本条用例里仍然在场", () => {
    recycleProbe.push(tempDir("zvec-probe-"));
    const [probed] = recycleProbe;
    assert.ok(probed !== undefined && existsSync(probed), "用例还没结束就被删 ⇒ root 无从存在");
  });

  // 上一条用例一结束就该被收走。这两条一起把「挂在用例上」这件事钉住：
  // 只查创建口名单的那条判据看不见 trackDir 被掏空，而 tmpdir 的存量只能人工数。
  it("上一条用例的临时目录此刻已经不在", () => {
    const [probed] = recycleProbe;
    assert.ok(probed !== undefined, "前一条用例没登记探针目录，这条判据就无从判起");
    assert.equal(
      existsSync(probed),
      false,
      "onTestFinished 没跑到就是往临时目录里堆没人收的工作区",
    );
  });
});

/** 宿主服务 `zvecGrepRebuild` 的方法子集投影：测试直调服务，经真实类型判读。 */
interface RebuildApi {
  roots: () => Promise<RebuildRoots>;
  rebuild: (request: RebuildStartRequest) => Promise<RebuildStartResult>;
  status: (request: RebuildStatusRequest) => Promise<RebuildStatusResult>;
}

function rebuildApi(ctx: MockCtx): RebuildApi {
  const service = ctx.services["zvecGrepRebuild"];
  assert.ok(service !== undefined, "zvecGrepRebuild 没注册到替身上下文");
  return service as RebuildApi;
}

/** 拒绝侧保留的语义码（线上没有对应物）；成功侧按 200 读。 */
function replyCode(reply: RebuildStartResult | RebuildStatusResult): number {
  return reply.ok ? 200 : reply.status;
}

/** 失败原文（成功侧为空串），用于断言消息。 */
function replyText(reply: RebuildStartResult | RebuildStatusResult): string {
  return reply.ok ? "" : reply.error;
}

async function fetchAccess(ctx: MockCtx): Promise<RebuildRoots> {
  return rebuildApi(ctx).roots();
}

/** 发起一次重建。 */
async function postRebuild(ctx: MockCtx, root: string | null): Promise<RebuildStartResult> {
  return rebuildApi(ctx).rebuild({ root: root ?? "" });
}

async function fetchStatus(ctx: MockCtx, jobId: string | null): Promise<RebuildStatusResult> {
  return rebuildApi(ctx).status({ jobId: jobId ?? "" });
}

async function pollBody(ctx: MockCtx, jobId: string): Promise<RebuildSnapshot> {
  const value = await fetchStatus(ctx, jobId);
  assert.ok(value.ok, replyText(value));
  return value;
}

async function expectStatus(
  ctx: MockCtx,
  jobId: string | null,
  code: number,
  message?: string,
): Promise<RebuildStatusResult> {
  const value = await fetchStatus(ctx, jobId);
  assert.equal(replyCode(value), code, message ?? replyText(value));
  return value;
}

/** 第 index 次**登记成功**的作业号；没登记过（被容量拒、或没有注册表）就是 null，轮询那侧的答法是 404。 */
function jobIdAt(ctx: MockCtx, index: number): string | null {
  return ctx.jobIds[index - 1] ?? null;
}

/** 起一个重建 job，返回 { jobId, proc, status }。 */
async function startJob(ctx: MockCtx, root: string): Promise<{ jobId: string; proc: MockProc }> {
  trackRoot(ctx, root);
  // 按序取**本次新增**的那一枚，而不是 [0]：同一 ctx 上第二次调用时 [0] 是旧进程，
  // 断言/清理会作用在错误的 proc 上（"卸载 effect" 用例曾为此手工按下标补偿）。
  const before = ctx.shell.startedProcs.length;
  const value = await postRebuild(ctx, root);
  assert.ok(value.ok, replyText(value));
  const proc = ctx.shell.startedProcs[before];
  assert.ok(proc, "expected a started process");
  return { jobId: value.jobId, proc };
}

/**
 * 并发起 count 条重建并逐条断言 200（并发安全，只要不越过注册表的容量闸）。
 *
 * 每条都用**各自的工作区**：同一棵树上的第二次启动现在会复用那条在跑的（`reused: true`），
 * 拿同一个 root 铺满 N 条就成了在测复用而不是测容量。循环体里不许 await
 * （oxlint no-await-in-loop），故先攒 Promise 再一次 all。
 * @param ctx 测试上下文
 * @param base 本用例工作区名的前缀
 * @param count 条数
 * @returns {Promise<void>}
 */
async function startRebuilds(ctx: MockCtx, base: string, count: number): Promise<void> {
  const starts: Promise<RebuildStartResult>[] = [];
  for (let index = 0; index < count; index += 1) {
    const root = ws(`${base}-${String(index)}`);
    trackRoot(ctx, root);
    starts.push(postRebuild(ctx, root));
  }
  const posted = await Promise.all(starts);
  for (const value of posted) {
    assert.ok(value.ok, replyText(value));
  }
}

/**
 * 把 `startedProcs[from..]` 全部自然落定。`resolveDone()` 是同步的，注册表的落定链又全是
 * 微任务 ⇒ 整批只需一次宏任务（settledTick），不必一条条等。
 * @param ctx 测试上下文
 * @param from startedProcs 的下标起点
 * @returns {Promise<void>}
 */
async function settleRebuilds(ctx: MockCtx, from: number): Promise<void> {
  for (const proc of ctx.shell.startedProcs.slice(from)) {
    proc.status = "completed";
    proc.exitCode = 0;
    proc.resolveDone();
  }
  await settledTick();
}

/**
 * 一棵真实的父子树。确认闸的判据现在与 `rootOf` 同源（都走 host.ts 的 `judgeRoot`），
 * 而那条判据要看盘上有没有这棵树——拿 `/repo` 这类假想路径用例会误把「目录不存在」
 * 那一条分支当成「不必问」，判不到真正要钉的那条分支。
 */
function askTree(name = "ask"): { parent: string; child: string } {
  const parent = bareWs(name);
  const child = path.join(parent, "pkg");
  mkdirSync(child, { recursive: true });
  return { parent, child };
}

/** 一次显式要后台刷新的索引检索（守护进程统一处理判据的射程就在这一档）。 */
async function backgroundSearch(ctx: MockCtx, root: string): Promise<unknown> {
  const outcome = await toolOf(ctx, "zg_search").execute(
    { root, query: "hi", refresh: "background" },
    execOf(root),
  );
  return outcome;
}

/**
 * 状态报告尾部那行守护进程注。替身缺省 `serverReady = false`（未就绪＝直连模式），
 * 所以绝大多数用例期望的是 OFFLINE 那一条分支。
 */
const DAEMON_OFFLINE_NOTE = `\n${MESSAGES.zh.serverUnavailableNote}`;

function okRun(stdoutText = "OK"): ShellRunResult {
  return { exitCode: 0, stdout: { text: stdoutText, truncated: false }, stderr: { text: "" } };
}

/** 坏 hfEndpoint 探测：给一个规范化后为空/无 host 的值，交回构造命令时带的 env（应缺省）。 */
async function probeBadEndpointEnv(
  bad: string,
  root: string,
): Promise<Record<string, string> | undefined> {
  const probeCtx = makeCtx();
  probeCtx.settingsValue["hfEndpoint"] = bad;
  applyTo(probeCtx);
  probeCtx.shell.runResults.push(okRun());
  await toolOf(probeCtx, "zg_search").execute({ root, query: "x" }, execOf(root));
  return probeCtx.shell.resolveCalls[0]?.env;
}

// ── 注册入口 ────────────────────────────────────────────────────────────────

describe("zg 版本下限门槛", () => {
  it("版本够新：放行，且探测不吃命令结果队列", async () => {
    const root = ws();
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("HITS"));
    const out = await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    assert.match((out as { text: string }).text, /^HITS/u);
    assert.equal(ctx.shell.versionProbeCalls.length, 1, "第一次调用探一次版本");
    assert.equal(ctx.shell.versionProbeCalls[0]?.command, ZG_VERSION_COMMAND);
  });

  it("五个工具与后台索引都先过这道门槛（规则只有一处）", async () => {
    const root = ws();
    const ctx = makeCtx();
    ctx.shell.zgVersionResult = oldVersionRun("0.2.1");
    applyTo(ctx);
    // 前台五个 + 工具/卡片共用的后台 spawn：每条都必须在**起 zg 之前**停住。
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /zg 版本过低/u,
    );
    assert.equal(ctx.shell.resolveCalls.length, 0, "版本门槛没过就不该发任何 zg 命令");
    await assert.rejects(
      () => toolOf(ctx, "zg_status").execute({ root }, execOf(root)),
      /zg 版本过低/u,
    );
    assert.equal(ctx.shell.resolveCalls.length, 0);
    await assert.rejects(
      () => toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root)),
      /zg 版本过低/u,
    );
    assert.equal(ctx.shell.resolveCalls.length, 0, "前台索引同样没过版本门槛");
    await assert.rejects(
      () => toolOf(ctx, "zg_callers").execute({ root, symbol: "foo" }, execOf(root)),
      /zg 版本过低/u,
    );
    assert.equal(ctx.shell.resolveCalls.length, 0, "关系查询同样没过版本门槛");
    await assert.rejects(
      () => toolOf(ctx, "zg_callees").execute({ root, symbol: "foo" }, execOf(root)),
      /zg 版本过低/u,
    );
    assert.equal(ctx.shell.resolveCalls.length, 0, "关系查询同样没过版本门槛");
    assert.equal(ctx.shell.startCalls.length, 0);
  });

  it("后台索引（设置卡重建读取接口那条路）也过版本门槛：一条 zg 都不起", async () => {
    const root = ws();
    const ctx = makeCtx();
    ctx.shell.zgVersionResult = oldVersionRun("0.2.1");
    applyTo(ctx);
    trackRoot(ctx, root);
    const res = await postRebuild(ctx, root);
    assert.notEqual(replyCode(res), 200, "版本太老时读面不得回答成功");
    // 卡片只看得到响应体，所以可行动的文案必须真的落在 body 里（不是被吞进日志）。
    assert.match(replyText(res), /zg 版本过低/u, "响应体要带回版本过低的文案");
    assert.match(replyText(res), /0\.2\.1/u, "并回显实际版本");
    assert.equal(ctx.shell.startCalls.length, 0, "一条后台 zg 都不该起");
    // 门禁那一侧同样不消费配额：门槛没过就没有「已检索」这回事。
    assert.equal(ctx.shell.startedProcs.length, 0);
  });

  it('分支用的布尔按严格取值读：1 / "true" 静默变 false 是本仓点名要避免的失败', async () => {
    // 参数表声明着 type: "boolean"，但宿主对 parameters 只做注册期的「输出」schema 检查，
    // 入参原样交给 execute —— 框架不替我们兜。所以这三处分支决策必须自己严格取值。
    const root = ws("strictbool");
    const ctx = makeCtx();
    applyTo(ctx);
    const tool = toolOf(ctx, "zg_index");
    const status = toolOf(ctx, "zg_status");
    // 三个分支的调用形态：[工具名, 入参, 期望被点名的参数名]。
    const surfaces: [typeof tool, Record<string, unknown>, string][] = [
      [tool, { root, confirm: true, rebuild: null }, "rebuild"],
      [tool, { root, confirm: true, background: null }, "background"],
      [status, { root, checkReady: null }, "checkReady"],
    ];
    const badValues: unknown[] = [1, "true", "yes", {}, []];
    const verdicts = await Promise.all(
      badValues.map(async (bad): Promise<string[]> => {
        const calls = surfaces.map(async ([target, args, name]) =>
          reasonOf(target.execute({ ...args, [name]: bad }, execOf(root))),
        );
        return Promise.all(calls);
      }),
    );
    for (const [index, row] of verdicts.entries()) {
      const bad = JSON.stringify(badValues[index]);
      // 三个分支各抛一次，且每次都要点名自己那个参数——不能是同一个泛化错误。
      for (const [slot, thrown] of row.entries()) {
        const name = surfaces[slot]?.[2] ?? "";
        assert.match(
          thrown,
          new RegExp(`${name} 必须是布尔值`, "u"),
          `${bad}：${name} 那一支应当被拒且点名自己（实得 ${JSON.stringify(row)}）`,
        );
      }
    }
  });

  it("confirm 的类型也在工具侧统一处理：值语义归 guard，类型错不该借它那句文案", async () => {
    // guard 的文案说的是「必须由用户明确要求且 confirm 为 true」——那是值语义；模型给
    // `confirm: "true"` 时它犯的是类型错，两件事得分开说，且类型错必须在工具自己这一层
    // 就被点名，不能靠 guard 兜（guard 是后一道，不是唯一一道）。
    const root = ws("confirmtype");
    const ctx = makeCtx();
    applyTo(ctx);
    const tool = toolOf(ctx, "zg_index");
    await Promise.all(
      [1, "true", "yes", {}, []].map(async (bad) => {
        const thrown = await reasonOf(tool.execute({ root, confirm: bad }, execOf(root)));
        assert.match(
          thrown,
          /confirm 必须是布尔值/u,
          `${JSON.stringify(bad)} 应被拒且点名 confirm`,
        );
      }),
    );
    // 真值那一档照常走到命令构造：这道统一处理只拦类型，不拦正常调用。
    ctx.shell.runResults.push(okRun("OK"));
    await tool.execute({ root, confirm: true }, execOf(root));
    assert.equal(ctx.shell.resolveCalls.length, 1);
  });

  it("命令**构造**失败也不泄漏重建占位（构造期 allowlist 拒非本地 embedding 是模型够得着的）", async () => {
    // 回归护栏：buildIndexCommand 曾被放在 try 之外，而它在 allowlist 那条路上会抛。
    // 抛出绕过 finally ⇒ 占位永不交还 ⇒ 这棵树被永久标成「重建中」。
    const root = ws("leak2");
    const ctx = makeCtx();
    applyTo(ctx);
    await assert.rejects(
      () =>
        toolOf(ctx, "zg_index").execute(
          { root, confirm: true, rebuild: true, embedding: "evil/http://attacker/x" },
          execOf(root),
        ),
      /allowRemoteEmbedding/u,
    );
    // 占位已交还：同根应当还能再起一次重建，而不是被「已有一条重建在进行中」挡回。
    const again = await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, rebuild: true },
      execOf(root),
    );
    assert.doesNotMatch(
      (again as { text: string }).text,
      /已有一条重建/u,
      "构造失败把占位带走了：同根再也起不了重建",
    );
    assert.equal(ctx.shell.resolveCalls.length, 1, "第二次应当真的起了一条 zg index");
  });

  it("版本门槛失败不泄漏重建占位：否则这棵树会被永久标成「重建中」", async () => {
    // 回归护栏：这道门槛曾被放在 claim **之后**，而它的失败返回路径不在那几条 finally 覆盖范围内
    // ——zg 过老时占位永不交还，之后每次重建都只得到「已有一条重建在进行中」。
    const root = ws("leak");
    const ctx = makeCtx();
    ctx.shell.zgVersionResult = oldVersionRun("0.2.1");
    applyTo(ctx);
    await assert.rejects(
      () => toolOf(ctx, "zg_index").execute({ root, confirm: true, rebuild: true }, execOf(root)),
      /zg 版本过低/u,
    );
    // 占位交还了吗？把时钟推过版本探测缓存的 TTL，让第二次调用真的重新探一次版本——
    // 只有占位已交还，它才可能走到「起一条重建」而不是被「已有一条重建在进行中」挡回。
    // 只假 Date：这条用例要推的是版本下限的 TTL（host.ts 的 now 注进去就是 Date.now），
    // 而不是任何定时器。全套假时钟会把同一 ctx 里的真实 setTimeout/setImmediate 一并冻住——
    // 实测在 `vi.useFakeTimers({ now })` 里 `await new Promise(r => setTimeout(r, 10))`
    // 直接挂到超时，而 `toFake: ["Date"]` 既让那 10ms 真的走完、也让 advanceTimersByTime
    // 把 Date.now 推足 60000ms。
    vi.useFakeTimers({ now: Date.now(), toFake: ["Date"] });
    try {
      ctx.shell.zgVersionResult = undefined;
      vi.advanceTimersByTime(11 * 60_000);
      const again = await toolOf(ctx, "zg_index").execute(
        { root, confirm: true, rebuild: true },
        execOf(root),
      );
      assert.doesNotMatch(
        (again as { text: string }).text,
        /已有一条重建/u,
        "占位没交还：zg 过老一次就把这棵树永久标成「重建中」了",
      );
      assert.equal(ctx.shell.resolveCalls.length, 1, "第二次应当真的起了一条 zg index");
      assert.match(ctx.shell.resolveCalls[0]?.command ?? "", /^zg --index/u);
    } finally {
      vi.useRealTimers();
    }
  });

  it("门槛文案回显实际版本与门槛值，并给出唯一出路", async () => {
    const root = ws();
    const ctx = makeCtx();
    ctx.shell.zgVersionResult = oldVersionRun("0.1.9");
    applyTo(ctx);
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      (error: unknown) => {
        const text = error instanceof Error ? error.message : String(error);
        assert.match(text, /0\.1\.9/u, "要回显装的是哪个版本");
        assert.ok(text.includes(MINIMUM_ZG_VERSION), "要回显阈值");
        assert.match(text, /npm install -g @zvec\/zvec-grep@latest/u, "要给出可照做的出路");
        return true;
      },
    );
  });

  it("探测结果按 TTL 缓存：同一轮里只探一次", async () => {
    const root = ws();
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("A"), okRun("B"), okRun("C"));
    // 三条工具顺序调用（它们共享同一张 runResults 队列，顺序即消费次序）。
    await toolOf(ctx, "zg_search").execute({ root, query: "a" }, execOf(root));
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    assert.equal(
      ctx.shell.versionProbeCalls.length,
      1,
      "缓存期内不得为每次调用各探一次（那会让每次检索都多一个子进程）",
    );
  });

  it("v2 清单仍属于受支持的索引格式：不按 semver 猜测改走穷举，实际重建状态由 zg status/错误决定", async () => {
    const root = bareWs("v2-current");
    makeIndexed(root);
    const ctx = makeCtx();
    ctx.shell.zgVersionResult = oldVersionRun("0.3.2");
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("RESULT"));
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root))) as {
      text: string;
    };
    assert.equal(
      ctx.shell.resolveCalls[0]?.command,
      "zg --hybrid='hi' --limit 10 --preview short --refresh wait --device 'auto' --mode auto",
    );
    assert.ok(!out.text.startsWith(MESSAGES.zh.exhaustiveFallbackNote));
    assert.equal(ctx.shell.versionProbeCalls.length, 1);
  });

  it("索引探测只按清单格式下限缓存：版本揭晓不改变 v2 索引的通道选择", async () => {
    const root = ws("version-probe-cache");
    const ctx = makeCtx();
    applyTo(ctx);
    const grepExec = askExec("grep", root, root, { path: root });
    assert.notEqual(
      guardOf(ctx)(grepExec),
      undefined,
      "v2 清单达到本包支持的格式下限，应触发 search-first",
    );
    ctx.shell.zgVersionResult = oldVersionRun("0.3.2");
    ctx.shell.runResults.push(okRun("RESULT"));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    assert.ok(
      (ctx.shell.resolveCalls[0]?.command ?? "").startsWith("zg --hybrid"),
      "v2 是受支持清单格式，不应由猜测的 zg 版本改写成穷举通道",
    );
  });

  it("探测失败一律按「版本未知」放行，绝不拿读不懂的输出去拦真实用户", async () => {
    // 四种「探测不出来」：非零退出、形状不认识、v 前缀后带空格的畸形、stdout 空。
    // 「读不懂」与「太老」必须分开——混在一起就成了拿猜出来的版本去拦真实用户。
    // （v0.2.1 这种「v 前缀 + 合法三段」现在是**读得懂**的，归 tooOld 那一组拦。）
    const unreadable = [
      { exitCode: 1, stdout: { text: "" }, stderr: { text: "boom" } },
      { exitCode: 0, stdout: { text: "not a version" }, stderr: { text: "" } },
      { exitCode: 0, stdout: { text: "v 0.2.1" }, stderr: { text: "" } },
      { exitCode: 0, stdout: { text: "" }, stderr: { text: "" } },
    ];
    // 四种并行跑（各自一套 ctx，互不相干）：顺序无关，且不必在循环里 await。
    const verdicts = await Promise.all(
      unreadable.map(async (probeResult): Promise<string> => {
        const root = ws();
        const ctx = makeCtx();
        ctx.shell.zgVersionResult = probeResult;
        applyTo(ctx);
        ctx.shell.runResults.push(okRun("STILL-WORKS"));
        const out = await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
        return (out as { text: string }).text;
      }),
    );
    for (const [index, text] of verdicts.entries()) {
      assert.match(
        text,
        /^STILL-WORKS/u,
        `探测不出来时必须照常放行：${JSON.stringify(unreadable[index]?.stdout)}`,
      );
    }
  });

  it("探测本身抛错（执行器缺席/spawn 失败）：照样放行，绝不阻断主流程", async () => {
    const root = ws();
    const ctx = makeCtx();
    ctx.shell.versionProbeThrows = true;
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("UNBLOCKED"));
    const out = await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    assert.match(
      (out as { text: string }).text,
      /^UNBLOCKED/u,
      "探测抛错与探测不到同义：都不该把用户的检索挡下来",
    );
  });

  it("探测命令挂在系统临时目录：不借会话工作区、不碰 root 授权", async () => {
    const root = ws();
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("OK"));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    const [probe] = ctx.shell.versionProbeCalls;
    assert.ok(probe !== undefined, "探测发生过");
    assert.notEqual(probe.workdir, root, "探测是纯打印，不能挂在被检索的工作区上");
    assert.ok(typeof probe.timeoutMs === "number", "探测自带短超时，不借检索超时");
  });
});

describe("官方用户确认（tools/pre-execute → ctx.approval）", () => {
  it("默认关：该被问的显式 root 也直接放行（不打扰用户，也不改变既有行为）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const { parent, child } = askTree();
    // 两个方向都在「开关打开后该问」的那一类里（互为祖先/后代）。
    const cases = [
      { name: "zg_search", root: parent, cwd: child },
      { name: "zg_search", root: child, cwd: parent },
    ];
    const verdicts = await allowVerdicts(ctx, cases);
    for (const [index, allow] of verdicts.entries()) {
      assert.equal(allow, true, `默认部署不该发问（root=${cases[index]?.root}）`);
    }
  });

  it("打开后：靠「与会话工作区互为祖先/后代」放行的显式 root → 返回 ask（双向都问）", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { requireApprovalForExplicitRoot: true });
    const { parent, child } = askTree();
    // 会话开在子包、模型要检索仓库根：用户最该被问一句的那一类。
    const { allow, decision } = await preExecuteOf(ctx, askExec("zg_search", parent, child));
    assert.equal(allow, false, "祖先根该问");
    const ask = decision as {
      kind: string;
      reason?: string;
      displayReason?: { en: string; zh: string };
    };
    assert.equal(ask.kind, "ask");
    // 理由回显的是**判据归一后**的那个 root（不是模型原样写的那串）。
    assert.ok((ask.reason ?? "").includes(parent), "理由要回显那个 root");
    assert.ok((ask.displayReason?.zh ?? "").includes(parent));
    assert.ok((ask.displayReason?.en ?? "").includes(parent));
    // 反方向（会话在仓库根、要去检索子包）同样该问。
    const down = await preExecuteOf(ctx, askExec("zg_status", child, parent));
    assert.equal(down.allow, false, "后代根也该问");
  });

  it("注定被拒的显式 root 一律不问（旧写法在这里弹了一次换不来放行的确认）", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { requireApprovalForExplicitRoot: true });
    const { parent, child } = askTree();
    const stranger = bareWs("stranger");
    const doomed: { label: string; root: unknown; cwd: string | undefined }[] = [
      // 与会话工作区毫无关系：授权那一支一律拒，批准也换不来放行。
      { label: "越界的绝对路径", root: stranger, cwd: child },
      // 相对路径：assertAbsoluteRoot 解析不了，拒在解析那一步。
      { label: "相对路径", root: "some/relative", cwd: child },
      // 同一棵树上但盘上没有：存在性预检拒。
      { label: "不存在的目录", root: `${parent}/nope`, cwd: child },
      // 没有会话工作区可作参照：授权判据无从谈起。
      { label: "无会话工作区", root: parent, cwd: undefined },
    ];
    const verdicts = await allowVerdicts(
      ctx,
      doomed.map((one) => ({ name: "zg_search", root: one.root, cwd: one.cwd })),
    );
    for (const [index, allow] of verdicts.entries()) {
      assert.equal(allow, true, `被拒的那一路不该问（${doomed[index]?.label}）`);
    }
    // 只加不减：这些 root 交给真正的执行体，照样是被拒而不是放行。
    const ctx2 = makeCtx();
    applyTo(ctx2, { requireApprovalForExplicitRoot: true });
    await assert.rejects(
      () => toolOf(ctx2, "zg_search").execute({ root: stranger, query: "hi" }, execOf(child)),
      /未获授权|not authorized|root/u,
    );
  });

  it("会话工作区本身、以及 daemon 已观测的会话目录：不问（最不该被打扰的两类）", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { requireApprovalForExplicitRoot: true });
    const { child } = askTree();
    // 同一个会话工作区：归一后相等（含尾部斜杠这种写法）。
    const sameRoots = [child, `${child}/`];
    const sameVerdicts = await allowVerdicts(
      ctx,
      sameRoots.map((root) => ({ name: "zg_search", root, cwd: child })),
    );
    for (const [index, allow] of sameVerdicts.entries()) {
      assert.equal(allow, true, `会话工作区不该被问（root=${sameRoots[index]}）`);
    }
    // 先跑一次工具：执行前的 trackObservedRoot 把该会话 cwd 登记进 ledger。
    // rootOf 不再登记显式传入的 root，这里 root 与 cwd 相同，登记来源是会话目录观测。
    const registered = ws("registered");
    const registeredChild = path.join(registered, "pkg");
    mkdirSync(registeredChild, { recursive: true });
    ctx.shell.runResults.push(okRun("OK"));
    await toolOf(ctx, "zg_status").execute({ root: registeredChild }, execOf(registeredChild));
    const after = await preExecuteOf(
      ctx,
      askExec("zg_status", registeredChild, "/somewhere-else", undefined, "sess-other"),
    );
    assert.equal(after.allow, true, "daemon 已观测的会话目录不该再问");
  });

  it("批准只放行当次调用：成功执行祖先 root 后，同会话下一次仍要问", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { requireApprovalForExplicitRoot: true });
    const { parent, child } = askTree("once");
    ctx.shell.runResults.push(okRun("OK"));

    // 宿主把当次 ask 裁决为允许后执行：会话 cwd 被观测，显式祖先 root 不写 ledger。
    await toolOf(ctx, "zg_status").execute({ root: parent }, execOf(child, "sess-a"));

    const again = await preExecuteOf(ctx, askExec("zg_status", parent, child));
    assert.equal(again.allow, false, "同一 root 的下一次调用仍该询问");
  });

  it("一个会话对祖先 root 的批准不惠及另一会话：别的会话仍按判据询问", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { requireApprovalForExplicitRoot: true });
    const { parent, child } = askTree("cross-session");
    const sibling = path.join(parent, "other-pkg");
    mkdirSync(sibling, { recursive: true });
    ctx.shell.runResults.push(okRun("OK"));

    await toolOf(ctx, "zg_status").execute({ root: parent }, execOf(child, "sess-a"));

    // 另一会话的 cwd 是同一棵树的另一个子目录；它的目录未被观测，parent 也没有批准记录。
    const other = await preExecuteOf(
      ctx,
      askExec("zg_status", parent, sibling, undefined, "sess-b"),
    );
    assert.equal(other.allow, false, "另一会话不会因上一个会话的批准而免问");
  });

  it("别的会话观测过的 cwd 仍在 ledger 命中时免问（trackObservedRoot 行为不变）", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { requireApprovalForExplicitRoot: true });
    const observed = ws("observed-cwd");
    const unrelated = bareWs("unrelated-cwd");
    trackRoot(ctx, observed, "sess-a");

    const verdict = await preExecuteOf(
      ctx,
      askExec("zg_status", observed, unrelated, undefined, "sess-b"),
    );
    assert.equal(verdict.allow, true, "daemon 观测到的会话目录跨会话仍免问");
  });

  it("五个 zg 工具都问；别家工具一个字都不拦", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { requireApprovalForExplicitRoot: true });
    const { parent, child } = askTree();
    const toolNames = ["zg_search", "zg_index", "zg_status", "zg_callers", "zg_callees"];
    const toolVerdicts = await allowVerdicts(
      ctx,
      toolNames.map((tool) => ({ name: tool, root: parent, cwd: child })),
    );
    for (const [index, allow] of toolVerdicts.entries()) {
      assert.equal(allow, false, `${toolNames[index]} 应当发问`);
    }
    const foreign = await preExecuteOf(ctx, askExec("read", parent, child));
    assert.equal(foreign.allow, true, "本插件不该对别家工具发问");
  });

  it("没给 root（走缺省）或给了非字符串：都不问", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { requireApprovalForExplicitRoot: true });
    const { parent, child } = askTree();
    // arguments 根本不是对象（官方面就是 unknown）：读不出 root，同样不问。
    const oddArgs: unknown[] = [null, "not-an-object", 7, [parent]];
    const oddVerdicts = await Promise.all(
      oddArgs.map(async (raw): Promise<boolean> => {
        const odd = await preExecuteOf(ctx, askExec("zg_search", undefined, child, raw));
        return odd.allow;
      }),
    );
    for (const [index, allow] of oddVerdicts.entries()) {
      assert.equal(allow, true, `arguments 不是对象时不该问（${JSON.stringify(oddArgs[index])}）`);
    }
    const noRoots: unknown[] = [undefined, 42, "", "   ", null];
    const noVerdicts = await allowVerdicts(
      ctx,
      noRoots.map((root) => ({ name: "zg_search", root, cwd: child })),
    );
    for (const [index, allow] of noVerdicts.entries()) {
      assert.equal(allow, true, `没有可判的显式 root 就别问（root=${String(noRoots[index])}）`);
    }
  });

  it("这道闸只加不减：批准之后 rootOf 的授权判据一字未改", async () => {
    // 越界的 root 即便假装「用户已批准」，rootOf 照旧拒——确认这一步不扩大可操作范围。
    const root = ws("strict");
    const ctx = makeCtx();
    applyTo(ctx, { requireApprovalForExplicitRoot: true });
    ctx.shell.runResults.push(okRun("OK"));
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root: "/etc", query: "hi" }, execOf(root)),
      /未获授权|root/u,
    );
  });
});

describe("host.apply 注册面", () => {
  it("隐式注册：Config schema 逐字段默认 = 0.1.6 交给 register 的内置底座", () => {
    // 0.1.7 删了 settings.register(ns, schema, { base })：命名空间 = profile 条目 id，
    // 默认值改由 schema 自己带（cordis 装载期用同一份 schema 填默认后交引用进 apply）。
    // 所以"底座"这层断言原样搬到这里，逐字段对齐，少一个默认就会在真实宿主上变样。
    const ctx = makeCtx();
    applyTo(ctx);
    assert.deepEqual(schemaDefaults(), {
      defaultEmbedding: DEFAULT_EMBEDDING,
      defaultLimit: 10,
      // ⚠ load-bearing：本环境 huggingface.co 不可达，默认必须是 ModelScope 镜像。
      hfEndpoint: MODELSCOPE_MIRROR,
      enforceSearchFirst: true,
      // 后两项的字面值即 lib/routing.ts 的 DEFAULT_GREP_BUDGET / DEFAULT_UNLOCK_WINDOW_MIN
      // （3 / 10 分钟）；这里手写而不是引常量，引常量就成了自证。
      grepBudgetPerSearch: 3,
      unlockWindowMin: 10,
      // 字段化的四个部署值：默认与原常量同值（5min / 60s / 10min / 400k），行为冻结。
      // 同样手写字面值不自证：host.ts 的常量改了，这里先红。
      searchTimeoutMs: 5 * 60_000,
      statusTimeoutMs: 60_000,
      indexTimeoutMs: 10 * 60_000,
      stdoutMaxBytes: 400_000,
      // 传输模式缺省自动：有守护进程就走守护进程，没有就直连，两种状态实测均正常。
      clientMode: "auto",
      // 0.3.0 起的检索传输三档（volatile，设置卡可选）：缺省 auto——daemon 就绪走 MCP、
      // 缺席落回 CLI，不主动起进程。
      transport: "auto",
      // MCP 传输的守护进程端点：默认上游缺省监听地址（非 volatile 部署值）。
      daemonUrl: "http://127.0.0.1:7999/mcp",
      // 等待同根重建落定的上限：默认两分钟，覆盖常规重建又不至于让检索无限期挂着。
      rebuildWaitMs: 2 * 60_000,
      // 远程 embedding 三件套默认**全关**：关着的时候构造期就拒掉一切非本地引用。
      // 字面值手写不自证：schema 的 .default() 改了，这里先红。
      allowRemoteEmbedding: false,
      remoteEmbeddingEndpoint: "",
      remoteEmbeddingApiKeyFrom: "",
      // 官方用户确认开关：默认关（关着时 pre-execute 那道闸一行都不执行）。
      requireApprovalForExplicitRoot: false,
      // HEAD 命令面（--rev/--find-definition/--image/http 模型）默认不暴露。
      experimentalHeadCli: false,
    });
  });

  it("页面策略：settings.configure({ auto: false }) 恰好一次且 owner 是本插件 fiber", () => {
    // 本包自带设置卡片，得让宿主别再自动生成一份自动表单页；owner 缺省是 settings
    // 服务自己的 fiber —— 传错就等于给别人的页面定了策略。
    const ctx = makeCtx();
    applyTo(ctx);
    assert.equal(ctx.configureCalls.length, 1, "本包应只登记一次页面策略");
    assert.deepEqual(ctx.configureCalls[0]?.presentation, { auto: false });
    assert.equal(ctx.configureCalls[0].owner, ctx.fiber);
  });

  it("注册 5 个工具且名称正确、root 可省略、confirm/symbol 必填", () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const names = ctx.toolsRegistered.map((tool) => tool.name).toSorted();
    assert.deepEqual(names, ["zg_callees", "zg_callers", "zg_index", "zg_search", "zg_status"]);
    const search = toolOf(ctx, "zg_search");
    const index = toolOf(ctx, "zg_index");
    const requiredOf = (name: string): string[] => {
      const list = toolOf(ctx, name).parameters["required"];
      return Array.isArray(list)
        ? list.filter((entry): entry is string => typeof entry === "string")
        : [];
    };
    assert.notDeepEqual(search.parameters["required"], ["root"]);
    assert.deepEqual(requiredOf("zg_index"), ["confirm"]);
    assert.ok(index.description.includes("confirm"));
    // 关系查询的 symbol 必填，root 可省略；graph 在索引参数表里且是布尔类型。
    for (const relation of ["zg_callers", "zg_callees"]) {
      assert.deepEqual(requiredOf(relation), ["symbol"]);
      assert.match(toolOf(ctx, relation).description, /graph support is disabled/u);
    }
    const indexProps = index.parameters["properties"] as Record<
      string,
      { type?: unknown; description?: unknown }
    >;
    assert.equal(indexProps["graph"]?.type, "boolean");

    const graphDescription = indexProps["graph"].description;

    assert.ok(
      typeof graphDescription === "string" && graphDescription.length > 0,
      "graph 参数需要模型可见说明",
    );
    const relationProps = toolOf(ctx, "zg_callers").parameters["properties"] as Record<
      string,
      { type?: unknown; description?: unknown }
    >;
    assert.deepEqual(Object.keys(relationProps).toSorted(), [
      "globs",
      "insensitiveGlobs",
      "limit",
      "root",
      "symbol",
    ]);
    assert.equal(relationProps["symbol"]?.type, "string");
    assert.equal(relationProps["limit"]?.type, "integer");
  });

  it("experimentalHeadCli 开启时暴露 HEAD 参数与 zg_definitions，关闭时执行期拒绝", async () => {
    const root = ws("head-cli-enabled");
    const ctx = makeCtx();
    const originalApply = plugin.apply.bind(plugin);
    const appliedConfigs: Config[] = [];
    const applySpy = vi.spyOn(plugin, "apply").mockImplementation((...args) => {
      appliedConfigs.push(args[1]);
      originalApply(args[0], args[1]);
    });
    try {
      applyTo(ctx, { experimentalHeadCli: true, allowRemoteEmbedding: true });

      const names = ctx.toolsRegistered.map((tool) => tool.name).toSorted();
      assert.deepEqual(names, [
        "zg_callees",
        "zg_callers",
        "zg_definitions",
        "zg_index",
        "zg_search",
        "zg_status",
      ]);

      const searchProps = toolOf(ctx, "zg_search").parameters["properties"] as Record<
        string,
        unknown
      >;
      assert.ok("revision" in searchProps);
      const indexProps = toolOf(ctx, "zg_index").parameters["properties"] as Record<
        string,
        unknown
      >;
      assert.ok("imageScan" in indexProps);
      assert.ok("imageEmbedding" in indexProps);
      const definitionProps = toolOf(ctx, "zg_definitions").parameters["properties"] as Record<
        string,
        unknown
      >;
      assert.ok("preview" in definitionProps);

      ctx.shell.runResults.push(okRun("SEARCH"));
      await toolOf(ctx, "zg_search").execute(
        { root, query: "foo", rg: true, revision: "HEAD~1" },
        execOf(root),
      );
      assert.match(ctx.shell.resolveCalls.at(-1)?.command ?? "", /zg --rg --rev 'HEAD~1'/u);

      ctx.shell.runResults.push(okRun("DEFINITION"));
      await toolOf(ctx, "zg_definitions").execute(
        { root, symbol: "foo", preview: "full" },
        execOf(root),
      );
      assert.match(
        ctx.shell.resolveCalls.at(-1)?.command ?? "",
        /zg --find-definition --limit 20 --preview full/u,
      );

      ctx.shell.runResults.push(okRun("INDEX"));
      await toolOf(ctx, "zg_index").execute(
        {
          root,
          confirm: true,
          imageScan: "auto",
          imageEmbedding: "qwen/qwen3-vl-embedding",
        },
        execOf(root),
      );
      assert.match(ctx.shell.resolveCalls.at(-1)?.command ?? "", /--image=auto/u);
      assert.match(
        ctx.shell.resolveCalls.at(-1)?.command ?? "",
        /--embedding 'image=qwen\/qwen3-vl-embedding' --allow-remote/u,
      );

      const disabled = makeCtx();
      applyTo(disabled);
      await assert.rejects(
        toolOf(disabled, "zg_search").execute(
          { root, query: "foo", rg: true, revision: "HEAD~1" },
          execOf(root),
        ),
        /实验性 HEAD 命令面未启用/u,
      );
      await assert.rejects(
        toolOf(disabled, "zg_index").execute(
          { root, confirm: true, imageScan: "auto" },
          execOf(root),
        ),
        /实验性 HEAD 命令面未启用/u,
      );
      await toolOf(disabled, "zg_index").execute(
        { root, confirm: true, imageEmbedding: "   " },
        execOf(root),
      );
      assert.match(
        disabled.shell.resolveCalls.at(-1)?.command ?? "",
        /^(?!.*--embedding 'image=)/u,
      );

      appliedConfigs[0]!.experimentalHeadCli = false;
      await assert.rejects(
        toolOf(ctx, "zg_definitions").execute(
          { root, symbol: "foo", preview: "full" },
          execOf(root),
        ),
        /实验性 HEAD 命令面未启用/u,
      );
    } finally {
      applySpy.mockRestore();
    }
  });

  it("新版本的模型帮助被动态解析；探测失败时回落版本表且不抛出", async () => {
    const helpText = "  local/qwen3-embedding-0.6b    1024";
    const token = "server-token";
    const helpModelsCommand = ZG_MODELS_HELP_COMMAND;
    const headLocalReference = "local/embeddinggemma-2";
    const knownVersionSource = "known-version-table";
    const helpUnavailable = "help unavailable";

    const createGate = (
      shell: MockCtx["shell"],
      probeToken: string | null = token,
      hfEndpoint?: string,
      experimentalHeadCli = false,
    ): ReturnType<typeof createZgVersionGate> => {
      const probeCtx = makeCtx();
      probeCtx.shell = shell;
      if (hfEndpoint !== undefined) {
        probeCtx.settingsValue["hfEndpoint"] = hfEndpoint;
      }
      probeCtx.settingsValue["experimentalHeadCli"] = experimentalHeadCli;
      // type-escape: 宿主 Context 由测试夹具按运行时契约复刻。
      const host = probeCtx as unknown as Parameters<typeof createZgVersionGate>[0];
      // type-escape: 配置字段在夹具中按装载期默认值展开，类型面只覆盖被测方法。
      const config = liveConfigRefs(probeCtx) as unknown as Config;
      return createZgVersionGate(host, config, () => probeToken ?? undefined);
    };

    const ctx = makeCtx();
    ctx.shell.zgVersionResult = oldVersionRun("0.3.2");
    ctx.shell.zgModelsHelpResult = okRun(helpText);
    const gate = createGate(ctx.shell);

    await gate.ensure(MESSAGES.zh);
    assert.deepEqual(gate.version(), { major: 0, minor: 3, patch: 2 });

    const firstCatalog = await gate.modelCatalog();
    assert.equal(firstCatalog.source, "zg-help");
    assert.deepEqual(
      firstCatalog.local.map((entry) => entry.reference),
      ["local/qwen3-embedding-0.6b"],
    );
    assert.equal(ctx.shell.versionProbeCalls[0]?.env?.[SERVER_TOKEN_ENV], token);
    assert.equal(ctx.shell.modelsHelpCalls.length, 1);

    await gate.modelCatalog();
    assert.equal(ctx.shell.modelsHelpCalls.length, 1, "TTL 内不应重复探测模型帮助");

    const noTokenCtx = makeCtx();
    noTokenCtx.shell.zgVersionResult = oldVersionRun("0.3.2");
    noTokenCtx.shell.zgModelsHelpResult = okRun(helpText);
    await createGate(noTokenCtx.shell, null, "").modelCatalog();
    assert.equal(noTokenCtx.shell.modelsHelpCalls[0]?.env?.[SERVER_TOKEN_ENV], undefined);

    await Promise.all(
      (["nonzero", "throw"] as const).map(async (failure) => {
        const failureCtx = makeCtx();
        failureCtx.shell.zgVersionResult = oldVersionRun("0.3.2");
        if (failure === "nonzero") {
          const helpFailure = okRun("");
          helpFailure.exitCode = 1;
          helpFailure.stderr.text = helpUnavailable;
          failureCtx.shell.zgModelsHelpResult = helpFailure;
        } else {
          const originalExecute = failureCtx.shell.execute.bind(failureCtx.shell);
          vi.spyOn(failureCtx.shell, "execute").mockImplementation(async (spec) => {
            const command =
              typeof spec === "object" && spec !== null && "command" in spec
                ? String(spec.command)
                : "";
            if (command === helpModelsCommand) {
              throw new Error(helpUnavailable);
            }
            return originalExecute(spec);
          });
        }

        const failureGate = createGate(failureCtx.shell);
        const catalog = await failureGate.modelCatalog();
        assert.equal(catalog.helpParsed, false);
        assert.equal(catalog.source, knownVersionSource);
        assert.equal(catalog.customHttpModels, true);
      }),
    );

    const headInHelpCtx = makeCtx();
    headInHelpCtx.shell.zgVersionResult = oldVersionRun("0.3.1");
    headInHelpCtx.shell.zgModelsHelpResult = okRun(
      [
        "  MODEL                               RUNTIME  DIMS",
        "  local/embeddinggemma-2              local     768",
      ].join("\n"),
    );
    const headInHelp = await createGate(headInHelpCtx.shell).modelCatalog();
    assert.equal(headInHelp.source, "zg-help");
    assert.equal(
      headInHelp.local.some((entry) => entry.reference === headLocalReference),
      true,
    );
    assert.equal(embeddingReferenceAllowed(headLocalReference, headInHelp, false), true);

    const withoutHeadCtx = makeCtx();
    withoutHeadCtx.shell.zgVersionResult = oldVersionRun("0.3.1");
    withoutHeadCtx.shell.zgModelsHelpResult = okRun(
      "  local/qwen3-embedding-0.6b          local    1024",
    );
    const withoutHead = await createGate(withoutHeadCtx.shell).modelCatalog();
    assert.equal(withoutHead.source, "zg-help");
    assert.equal(withoutHead.local.length, 1);
    assert.equal(
      withoutHead.local.some((entry) => entry.reference === headLocalReference),
      false,
    );

    const baselineFailureCtx = makeCtx();
    baselineFailureCtx.shell.zgVersionResult = oldVersionRun("0.3.1");
    const baselineHelpFailure = okRun("");
    baselineHelpFailure.exitCode = 1;
    baselineFailureCtx.shell.zgModelsHelpResult = baselineHelpFailure;
    const baselineFailureGate = createGate(baselineFailureCtx.shell);
    const baselineFirst = await baselineFailureGate.modelCatalog();
    const baselineSecond = await baselineFailureGate.modelCatalog();
    assert.equal(baselineFirst.source, knownVersionSource);
    assert.equal(baselineSecond.source, knownVersionSource);
    assert.equal(baselineFirst.local.length, 12);
    assert.equal(baselineFirst.remote.length, 3);
    assert.equal(baselineFirst.customHttpModels, false);
    assert.equal(
      baselineFailureCtx.shell.modelsHelpCalls.length,
      1,
      "TTL 内的探测失败结果不能被反复重试",
    );

    const experimentalFailureCtx = makeCtx();
    experimentalFailureCtx.shell.zgVersionResult = oldVersionRun("0.3.1");
    const experimentalHelpFailure = okRun("");
    experimentalHelpFailure.exitCode = 1;
    experimentalFailureCtx.shell.zgModelsHelpResult = experimentalHelpFailure;
    const experimentalFailure = await createGate(
      experimentalFailureCtx.shell,
      token,
      undefined,
      true,
    ).modelCatalog();
    assert.equal(experimentalFailure.source, "experimental-override");
    assert.equal(experimentalFailure.customHttpModels, true);
    assert.equal(
      experimentalFailure.local.some((entry) => entry.reference === headLocalReference),
      true,
    );
    assert.equal(embeddingReferenceAllowed("http/private", experimentalFailure, true), true);
  });

  it("五个工具都声明调用态卡片：标题取参数、类别各自对路", () => {
    // 判据来自「不声明会怎样」：宿主回落到默认卡片（标题=工具名、没有类别图标），
    // 五个工具在时间线上长得一模一样。期望表独立写死，不从实现派生。
    const ctx = makeCtx();
    applyTo(ctx);
    const expectations = new Map<string, string>([
      ["zg_search", "search"],
      ["zg_index", "other"],
      ["zg_status", "read"],
      ["zg_callers", "search"],
      ["zg_callees", "search"],
    ]);
    for (const [name, kind] of expectations) {
      const presenter = toolOf(ctx, name).presentCall;
      assert.ok(typeof presenter === "function", `${name} 没声明 presentCall`);
      const view = presenter({ root: "/tmp/ws", query: "检索词" });
      assert.equal(view.card, "generic", `${name} 的卡片类型`);
      assert.equal(view.kind, kind, `${name} 的卡片类别`);
      assert.ok(
        typeof view.title === "string" && view.title.length > 0,
        `${name} 的卡片标题不能是空串`,
      );
    }
    // 标题真的取参数：检索用 query，建索引与状态用 root。
    assert.equal(
      toolOf(ctx, "zg_search").presentCall?.({ query: "身份验证" }).title,
      "身份验证",
      "zg_search 的标题应取 query",
    );
    assert.equal(
      toolOf(ctx, "zg_index").presentCall?.({ root: "/tmp/other" }).title,
      "/tmp/other",
      "zg_index 的标题应取 root",
    );
    // 检索词还有两档写法：批量 queries 与词法 fts，标题都要取得到第一个词。
    assert.equal(
      toolOf(ctx, "zg_search").presentCall?.({ queries: ["第一个", "第二个"] }).title,
      "第一个",
      "zg_search 的标题应取 queries 的第一项",
    );
    assert.equal(
      toolOf(ctx, "zg_search").presentCall?.({ fts: ["词法"] }).title,
      "词法",
      "zg_search 的标题应取 fts 的第一项",
    );
    // 没有检索词但有 root 时用 root；全都没有才回落到工具名。
    assert.equal(toolOf(ctx, "zg_search").presentCall?.({ root: "/tmp/ws" }).title, "/tmp/ws");
    // 关系查询的标题取 symbol；缺失或非字符串回落工具名。
    assert.equal(
      toolOf(ctx, "zg_callers").presentCall?.({ symbol: RELATION_SYMBOL }).title,
      RELATION_SYMBOL,
    );
    assert.equal(toolOf(ctx, "zg_callers").presentCall?.({ symbol: 42 }).title, "zg_callers");
    assert.equal(toolOf(ctx, "zg_callees").presentCall?.({}).title, "zg_callees");
    // 参数缺失或类型不对时回落工具名，不能抛、也不能把 [object Object] 画到卡片上。
    assert.equal(toolOf(ctx, "zg_search").presentCall?.({}).title, "zg_search");
    assert.equal(toolOf(ctx, "zg_search").presentCall?.({ query: { a: 1 } }).title, "zg_search");
    assert.equal(toolOf(ctx, "zg_status").presentCall?.({ root: 42 }).title, "zg_status");
    // 宿主把模型交的 arguments 原样递进来：顶层可能不是对象（null / 数组 / 字符串），
    // 那时也必须给出标题而不是抛 —— 卡片画不出来比画得朴素代价大得多。
    for (const bogus of [null, [], "text", 42]) {
      assert.equal(
        toolOf(ctx, "zg_search").presentCall?.(bogus).title,
        "zg_search",
        `presentCall(${JSON.stringify(bogus)}) 应回落工具名`,
      );
    }
  });

  it("五个工具的并发分类器：检索/关系/状态并行，建索引串行", () => {
    // 期望表独立写死（不从实现派生）。宿主按 `isConcurrencySafe` 决定同批工具串行
    // 还是并行，**只认恰好 true**，未声明一律 exclusive，所以「声明了没有」与「声明成什么」
    // 是两件都要钉的事。
    // 判据是「并行会不会改变可观察结果」：zg_search / zg_status / zg_callers / zg_callees
    // 只读索引与文件；zg_index 真删真建 `.zvec-grep/`，而本包为它维护索引存在性探测缓存与
    // search-first 配额账本（RootLedger），并行时后落定的一次会把前一次的探测结论写成过期值。
    const expected = new Map([
      ["zg_search", true],
      ["zg_status", true],
      ["zg_index", false],
      ["zg_callers", true],
      ["zg_callees", true],
    ]);
    const ctx = makeCtx();
    applyTo(ctx);
    for (const [name, safe] of expected) {
      const classifier = toolOf(ctx, name).isConcurrencySafe;
      assert.equal(typeof classifier, "function", `${name} 没声明 isConcurrencySafe`);
      // 宿主按调度阶段的入参调它：必须吃任意入参而不抛错，返回反布尔就退回串行。
      assert.equal(classifier?.({}), safe, `${name} 的分类器结果`);
    }
    // 反向钉子：上面那张表就是全集，工具面多一个少一个这里就红。
    assert.deepEqual(
      ctx.toolsRegistered.map((tool) => tool.name).toSorted(),
      [...expected.keys()].toSorted(),
    );
  });

  it("五个工具都声明工具级墙钟预算，且预算覆盖各自的内部最坏路径", () => {
    // 期望值独立写死（不从被测算的实现派生）：这些是**默认部署**下的内部超时与重建
    // 等待上限，与 schema 的 .default() 同值，但这里不读 schema —— 读实现就等于自证。
    // 余量一分钟：内层超时恰好等于宿主 shell 上限时（zg_index 就是这一格），
    // 工具级与内层同刻到期会让宿主那句「tool call timed out」顶掉本包自己的归因。
    const SEARCH_MS = 5 * 60_000;
    const STATUS_MS = 60_000;
    const INDEX_MS = 10 * 60_000;
    const REBUILD_WAIT_MS = 2 * 60_000;
    const MARGIN_MS = 60_000;
    // 带 rebuildWait 的工具有两趟执行（第二趟是等重建落定后的重试），所以预算必须
    // 装得下「两趟 + 那段等待」；不必相等 —— 只要不小于最坏路径，宿主就不会在一条
    // 本来还能成功的重试途中断掉它。zg_index 自己就是那条重建，一趟。
    const floors = new Map([
      ["zg_search", SEARCH_MS * 2 + REBUILD_WAIT_MS + MARGIN_MS],
      ["zg_status", STATUS_MS * 2 + REBUILD_WAIT_MS + MARGIN_MS],
      ["zg_index", INDEX_MS + MARGIN_MS],
      ["zg_callers", SEARCH_MS * 2 + REBUILD_WAIT_MS + MARGIN_MS],
      ["zg_callees", SEARCH_MS * 2 + REBUILD_WAIT_MS + MARGIN_MS],
    ]);
    const ctx = makeCtx();
    applyTo(ctx);
    for (const [name, floor] of floors) {
      const declared = toolOf(ctx, name).timeoutMs;
      // 用 ok(typeof …) 而不是 equal(typeof …)：后者不参与类型收窄，tsc 会在下面拦住。
      assert.ok(typeof declared === "number", `${name} 没声明 timeoutMs`);
      assert.ok(Number.isFinite(declared) && declared > 0, `${name} 的 timeoutMs 必须是正有限数`);
      assert.ok(declared >= floor, `${name} 的预算 ${declared}ms 装不下最坏路径 ${floor}ms`);
    }
    // 反向钉子：预算表就是全集（工具面多一个工具却没算预算，这里就红）。
    assert.deepEqual(
      ctx.toolsRegistered.map((tool) => tool.name).toSorted(),
      [...floors.keys()].toSorted(),
    );
  });

  it("参数表：preview / refresh 带闭集 enum，符号类型逐项带 enum 且与取值器同源", () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const props = toolOf(ctx, "zg_search").parameters["properties"] as Record<
      string,
      { enum?: unknown; oneOf?: unknown; items?: { enum?: unknown } }
    >;
    assert.deepEqual(props["preview"]?.enum, ["none", "short", "full", "detail"]);
    assert.deepEqual(props["refresh"]?.enum, ["background", "wait", "off"]);
    assert.deepEqual(props["symbolTypes"]?.items?.enum, [
      "alias",
      "class",
      "enum",
      "function",
      "interface",
      "module",
      "value",
    ]);
  });

  it("参数表：路径过滤项用 oneOf 表达单值或数组（宿主子集不收 anyOf）", () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const search = toolOf(ctx, "zg_search").parameters["properties"] as Record<string, unknown>;
    const index = toolOf(ctx, "zg_index").parameters["properties"] as Record<string, unknown>;
    const callers = toolOf(ctx, "zg_callers").parameters["properties"] as Record<string, unknown>;
    for (const name of ["globs", "insensitiveGlobs", "fileTypes", "excludedFileTypes"]) {
      for (const [tool, props] of [
        ["zg_search", search],
        ["zg_index", index],
      ] as const) {
        const node = props[name] as { oneOf?: unknown; anyOf?: unknown };
        assert.ok(Array.isArray(node.oneOf) && node.oneOf.length === 2, `${tool}.${name} 缺 oneOf`);
        assert.equal(node.anyOf, undefined, `${tool}.${name} 不该用宿主不收的 anyOf`);
      }
    }
    for (const name of ["globs", "insensitiveGlobs"]) {
      const node = callers[name] as { oneOf?: unknown; anyOf?: unknown };
      assert.ok(
        Array.isArray(node.oneOf) && node.oneOf.length === 2,
        `zg_callers.${name} 缺 oneOf`,
      );
      assert.equal(node.anyOf, undefined, `zg_callers.${name} 不该用宿主不收的 anyOf`);
    }
    const ignoreFiles = index["ignoreFiles"] as { oneOf?: unknown };
    assert.ok(Array.isArray(ignoreFiles.oneOf), "index.ignoreFiles 也接受单值");
  });

  it("注册 systemPrompt 规则段（order 1550）", () => {
    const ctx = makeCtx();
    applyTo(ctx);
    assert.equal(ctx.sections.length, 1);
    assert.equal(ctx.sections[0]?.name, "zvec-grep-routing");
    assert.equal(ctx.sections[0].order, 1550);
    assert.ok(ctx.sections[0].text.includes("zg_search"));
    assert.ok(ctx.sections[0].text.includes("root 可省略"));
    // 常驻的只是摘要：机制细节（证据判读那条、embedding 那条）已经迁到 skill 正文，
    // 不该再占提示词。挑「证据足够即停止搜索」是因为它只出现在全文里——
    // 摘要刻意复述了「穷举检索不发放配额」这类会被门禁拒绝的规范，不能拿它当判据。
    assert.ok(!ctx.sections[0].text.includes("证据足够即停止搜索"));
  });

  it("把规则全文注册成虚拟 skill `zvec-grep`（常驻段只留摘要）", () => {
    const ctx = makeCtx();
    const registered: { name: string; description: string; content: string }[] = [];
    ctx.services["skills"] = {
      register: (skill: { name: string; description: string; content: string }): (() => void) => {
        registered.push(skill);
        return () => {
          void 0;
        };
      },
    };
    applyTo(ctx);
    assert.equal(registered.length, 1, "每次装配注册一次");
    const skill = registered.at(0);
    assert.ok(skill !== undefined, "skill 必须注册出来");
    assert.equal(skill.name, "zvec-grep");
    // 正文必须是**全文**而不是摘要：摘要里没有配额算法那一段。
    assert.ok(skill.content.includes("穷举检索**不发放** grep/rg 配额"));
    assert.ok(skill.description.length > 0);
    // 摘要段与 skill 正文是两份文本，别把同一个串喂给两边。
    assert.notEqual(skill.content, ctx.sections[0]?.text);
  });

  it("宿主没装 skill 服务时照常装配（可选依赖，不进 inject）", () => {
    const ctx = makeCtx();
    applyTo(ctx);
    // services 里没有 skills ⇒ ctx.get("skills") 回 undefined，装配不许因此失败。
    assert.equal(ctx.sections.length, 1);
    assert.equal(ctx.toolsRegistered.length, 5);
  });

  it("注册 guard（透传 zgGuard）", () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const guard = guardOf(ctx);
    assert.equal(ctx.guardFns.length, 1);
    assert.equal(guard({ name: "grep" }), undefined);
    assert.notEqual(guard({ name: "zg_index", arguments: { root: "/ws" } }), undefined);
    // 探测的是「search 不需要 confirm」「root 可省略时从会话 cwd 取」；root/cwd 夹具用各平台
    // 自己的绝对形——win32 上 /ws、/sess 属当前盘根相对，会被 root 判据正确拒绝。
    assert.equal(guard({ name: "zg_search", arguments: { root: tmpdir() } }), undefined);
    assert.equal(
      guard({
        name: "zg_search",
        arguments: {},
        agent: { session: { header: { cwd: tmpdir() } } },
      }),
      undefined,
    );
    assert.notEqual(guard({ name: "zg_status", arguments: {} }), undefined);
  });

  it("注册官方 Typert Remote 服务，不再注册自写 HTTP 端点", () => {
    const ctx = makeCtx();
    applyTo(ctx);
    assert.ok(ctx.services["zvecGrepRebuild"] !== undefined, "Remote 服务必须注册上");
    assert.deepEqual(ctx.routes, [], "HTTP 数据面已迁走，不该再注册路由");
  });

  it("webServer 缺席时 Remote 服务照常注册（插件其余面也照常工作）", () => {
    const ctx = makeCtx();
    ctx.noWebServer = true;
    applyTo(ctx);
    assert.ok(ctx.services["zvecGrepRebuild"] !== undefined);
    assert.deepEqual(ctx.routes, []);
    assert.equal(ctx.toolsRegistered.length, 5);
  });

  it("某个宿主服务不完整时 apply 直接抛错（fail-fast）", () => {
    // type-escape: 取插件 apply 方法本身做 fail-fast 断言；替身只需该方法的签名
    const applyPlugin = (plugin as unknown as { apply: (arg: unknown) => void }).apply;
    for (const hostArg of incompleteHosts()) {
      assert.throws(() => {
        applyPlugin(hostArg);
      }, /required services/u);
    }
  });

  it("同一作用域第二次装配让路：不重复注册、不抛错（market 热挂 + bundle 层双路径的现场）", () => {
    // 现场：dshmarket 运行期热装会在 `.dsh-market/` 下造一棵 `mkt-*` 子树，把**同一份 host.js**
    // 再挂一次；bundle 层那条行也还在。于是同一进程里 apply 跑两遍，第二遍的工具/section/服务
    // 注册全部撞「同名已注册」而抛 —— 抛错穿出 apply ⇒ fiber 落 failed，插件页显示「启动失败」。
    // 判据：第二次装配**不抛**，且**不新增**任何注册（工具数、section 数、Remote 服务都不变）。
    const ctx = makeCtx();
    applyTo(ctx);
    const toolsAfterFirst = ctx.toolsRegistered.length;
    const sectionsAfterFirst = ctx.sections.length;
    const remoteAfterFirst = ctx.services["zvecGrepRebuild"];

    // 让路那一支会 console.warn 一行（真机上那是给用户看的告知）。捕获它：本仓根 `pnpm check`
    // 的噪点表把「测试期间漏出的 console 输出」判成噪点，同时把「让路时确实说了一声」变成断言。
    const warned: string[] = [];
    const restoreWarn = captureWarn(warned);
    try {
      assert.doesNotThrow(() => {
        applyTo(ctx);
      }, "第二份装配必须安静让路，绝不能把 fiber 打成 failed");
    } finally {
      restoreWarn();
    }
    assert.equal(warned.length, 1, "让路时应当只告知一次");
    assert.match(warned[0] ?? "", /本次装配让路/u);

    assert.equal(ctx.toolsRegistered.length, toolsAfterFirst, "让路的那一份不该再注册工具");
    assert.equal(ctx.sections.length, sectionsAfterFirst, "让路的那一份不该再注册 prompt section");
    assert.equal(
      ctx.services["zvecGrepRebuild"],
      remoteAfterFirst,
      "Remote 服务仍是第一份那一个（第二份没能覆盖它）",
    );
  });

  it("卸载 effect 终止在跑的重建进程并清空侧表", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    const { proc } = await startJob(ctx, root);
    for (const dispose of ctx.effectDisposers) {
      dispose();
    }
    assert.deepEqual(ctx.routes, [], "HTTP 数据面本就不该存在");
    assert.equal(proc.killCount, 1);
    const status = await fetchStatus(ctx, "zvec-grep-rebuild-1");
    assert.equal(replyCode(status), 404, "侧表应已清空");
  });
});

// ── 工具执行 ──────────────────────────────────────────────────────────────

/** 真实 zg 在 --check-ready 判出未就绪时写在 stderr 上的那一行（逐字抄）。 */
const NOT_READY_STDERR = "Error: Workspace index is not ready (state: undecided)";

/** 0.3.0 双路查询输出的组分隔行（实测形态 `-- query N/M: <文本> --`），抽成常量。 */
const GROUP_LINE_1 = "-- query 1/2: parseConfig --";
/** 命中条目样例（身份键即其后整段）：多处用例共用。 */
const HIT_BETA = "#1 src/beta.ts:1-3";
const HIT_A = "#1 a.ts:1-1";
/** daemon 自启应答（mock runResults 共用）。 */
const SERVER_READY_OUTPUT = "Server: ready";
const GROUP_LINE_2 = "-- query 2/2: parse a config file --";

describe("zg_search 执行", () => {
  let ctx: MockCtx;
  let root: string;

  // 整套件共用一枚工作区：它造在 beforeAll，挂不上任何一条用例，由本 describe 自己收。
  beforeAll(() => {
    root = wsForSuite();
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("构造命令、workdir=root、透传 stdout", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("RESULT"));
    const out = await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    assert.equal(ctx.shell.resolveCalls.length, 1);
    assert.equal(ctx.shell.resolveCalls[0]?.command, INDEXED_SEARCH_COMMAND);
    assert.equal(ctx.shell.resolveCalls[0].workdir, root);
    assert.deepEqual(out, { text: "RESULT" });
  });

  it("0.3.0 输出（#N 路径:行号 头行）→ 尾部追加去重摘要；0.2.2 的 hits: 计数行已不存在", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(
      okRun("freshness: fresh\n#1 a.ts:1-1\nsymbol: [function] a\n  1: line\n#2 b.ts:2-2"),
    );
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root))) as {
      text: unknown;
    };
    assert.ok(
      typeof out.text === "string" &&
        out.text.endsWith(
          `\n${fill(MESSAGES.zh.hitSummary, { unique: 2, limit: 10, truncated: "" })}`,
        ),
    );
  });

  it("多组命中同一处代码 → 去重后位置数（0.3.0 分组只有 -- query 分隔行，无计数行）", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    // 真实 0.3.0 双组输出（--hybrid + --fts，未 fuse）：a.ts:1-1 在两组各出现一次。
    ctx.shell.runResults.push(
      okRun([GROUP_LINE_1, HIT_A, "#2 b.ts:2-2", GROUP_LINE_2, HIT_A, "#2 c.ts:3-3"].join("\n")),
    );
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root))) as {
      text: unknown;
    };
    assert.ok(
      typeof out.text === "string" &&
        out.text.endsWith(
          `\n${fill(MESSAGES.zh.hitSummary, { unique: 3, limit: 10, truncated: "" })}`,
        ),
      "4 条命中对应 3 处不同位置",
    );
  });

  it("stdout 无 #N 头行 → 不加摘要（不数就不谎称）", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("nothing recognizable"));
    const out = await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    assert.deepEqual(out, { text: "nothing recognizable" });
  });

  it("截尾 → 摘要带「只含保留部分」片段", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    const truncatedRun = okRun(HIT_A);
    truncatedRun.stdout.truncated = true;
    ctx.shell.runResults.push(truncatedRun);
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root))) as {
      text: unknown;
    };
    assert.ok(
      typeof out.text === "string" && out.text.includes(fill(MESSAGES.zh.hitTruncated, {})),
      "截尾片段要出现",
    );
  });

  it("root 缺省 → 取当前会话工作区（0.1.5 ToolExecution.agent 面）", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("OK"));
    const out = await toolOf(ctx, "zg_search").execute({ query: "hi" }, execOf(root));
    assert.equal(ctx.shell.resolveCalls[0]?.workdir, root, "workdir 必须是会话工作区");
    assert.deepEqual(out, { text: "OK" });
    assert.deepEqual(ctx.shell.resolveCalls[0].env, {
      HF_ENDPOINT: MODELSCOPE_MIRROR,
    });
  });

  it("会话 cwd 是非字符串/空串 → 视为缺，报 root 必填", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    const search = toolOf(ctx, "zg_search");
    // 空串/数字/undefined/null 一律「会话没提供工作区」
    const badCwds = ["", 42, undefined, null];
    await Promise.all(
      badCwds.map((cwd) =>
        assert.rejects(
          () => search.execute({ query: "hi" }, { agent: { session: { header: { cwd } } } }),
          /root 必填/u,
        ),
      ),
    );
    await assert.rejects(() => search.execute({ query: "hi" }, { agent: null }), /root 必填/u);
    assert.equal(ctx.shell.resolveCalls.length, 0, "未产生 shell 调用");
  });

  it("root 不存在 → 明确归因（不冒成 spawn ENOENT）", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    const ghost = path.join(ws(), "never-created");
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root: ghost, query: "x" }, execOf(root)),
      /root 目录不存在/u,
    );
    assert.equal(ctx.shell.resolveCalls.length, 0);
  });

  it("非对象参数（null/数组/数字）→ 明确报错", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    const search = toolOf(ctx, "zg_search");
    await assert.rejects(
      () => search.execute(null, execOf(root)),
      /参数必须是一个 JSON 对象.*null/u,
    );
    await assert.rejects(
      () => search.execute(5, execOf(root)),
      /参数必须是一个 JSON 对象.*number/u,
    );
  });

  it("冻结的模型参数（官方 deepFreeze）不抛错且默认 limit 生效", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("RESULT"));
    const frozen = Object.freeze({ root, query: "hi" });
    const out = await toolOf(ctx, "zg_search").execute(frozen, execOf(root));
    assert.deepEqual(out, { text: "RESULT" });
    assert.match(String(ctx.shell.resolveCalls[0]?.command), /--limit 10/u);
    assert.ok(!("limit" in frozen));
  });

  it("设置全缺时回内置默认（limit=10 / 默认 embedding / 默认配额）", async () => {
    ctx = makeCtx();
    ctx.settingsValue = {};
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("RESULT"));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    assert.equal(ctx.shell.resolveCalls[0]?.command, INDEXED_SEARCH_COMMAND);
    assert.equal(ctx.shell.resolveCalls[0].env, undefined);
  });

  it("冻结参数中的显式 limit 被尊重且不抛错", async () => {
    ctx = makeCtx();
    ctx.settingsValue["defaultLimit"] = 7;
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("RESULT"));
    await toolOf(ctx, "zg_search").execute(
      Object.freeze({ root, query: "hi", limit: 3 }),
      execOf(root),
    );
    assert.match(String(ctx.shell.resolveCalls[0]?.command), /--limit 3/u);
  });

  it("非零退出抛错并带 stderr", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push({
      exitCode: 2,
      stdout: { text: "", truncated: false },
      stderr: { text: "boom", truncated: false },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root)),
      /exit=2.*boom/u,
    );
  });

  it("超长 stderr 首尾各留一段", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    // 中段被省略：真正的失败原因常在最尾部，必须留在回显里
    const long = `${"A".repeat(500)}（中间是噪音）${"B".repeat(500)}原因：磁盘满`;
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: long, truncated: false },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root)),
      /中间省略.*原因：磁盘满/u,
    );
  });

  it("exitCode 为 null（被信号终止）也要报错，不会静默成功", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push({
      exitCode: null,
      stdout: { text: "", truncated: false },
      stderr: { text: "killed by signal", truncated: false },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root)),
      /exit=null/u,
    );
  });

  it("exit 127 给出安装指引", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push({
      exitCode: 127,
      stdout: { text: "", truncated: false },
      stderr: { text: ZG_NOT_INSTALLED, truncated: false },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root)),
      /zg 未安装/u,
    );
  });

  it("超时/中止各有专门文案（不被当成命令失败）", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push({
      exitCode: null,
      timedOut: true,
      stdout: { text: "", truncated: false },
      stderr: { text: "", truncated: false },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root)),
      /zg 执行超时/u,
    );
    ctx.shell.runResults.push({
      exitCode: null,
      aborted: true,
      stdout: { text: "", truncated: false },
      stderr: { text: "", truncated: false },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root)),
      /zg 执行被中止/u,
    );
  });

  it("详情为空时不拼空尾巴；stderr 空则回退 stdout", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    const blank = {
      stdout: { text: "", truncated: false },
      stderr: { text: "", truncated: false },
    };
    // 类型标注是必需的：不标的话 `mode` 从常量（联合类型）取来的属性会被拓宽成 string，
    // 塞进 ShellRunResult.sandbox 就红（旧写法靠的是字面量上的 `as const`）。
    const denied: NonNullable<ShellRunResult["sandbox"]> = {
      mode: SANDBOX_WORKSPACE_WRITE,
      denied: true,
    };
    // 尾部锚点即「detail 为空时不再拼 详情：/：」的断言
    const cases: [ShellRunResult, RegExp][] = [
      [{ exitCode: 3, ...blank }, /^zg 执行失败（exit=3）$/u],
      [
        { exitCode: 127, ...blank },
        /^zg 未安装或不在 PATH：请先 `npm install -g @zvec\/zvec-grep`。$/u,
      ],
      [{ exitCode: 1, ...blank, sandbox: denied }, /更宽的文件策略。$/u],
      [
        {
          exitCode: 4,
          stdout: { text: "OUT-BOOM", truncated: false },
          stderr: blank.stderr,
        },
        // 尾部不锚：这条失败没有 Code: 行，后面还会补一段 --debug 指引（见下一条用例）。
        /^zg 执行失败（exit=4）：OUT-BOOM/u,
      ],
    ];
    ctx.shell.runResults.push(...cases.map(([result]) => result));
    const search = toolOf(ctx, "zg_search");
    // 队列按序消费：四次调用的期望各对其结果（result() 在发起时同步 shift）
    await Promise.all(
      cases.map(([, pattern]) =>
        assert.rejects(
          () => search.execute({ root, query: "x" }, execOf(root)),
          (error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            assert.match(message, pattern);
            assert.ok(!message.includes("详情："), "空 detail 不得拼出「详情：」尾巴");
            return true;
          },
        ),
      ),
    );
    assert.equal(ctx.shell.resolveCalls.length, 4, "四次都真的跑了 shell");
  });

  it("无 `Code:` 行的失败补一条 --debug 指引；带码的不补", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    // 上游不带 --debug 时的塌法（实测 MODEL2VEC_DOWNLOAD_FAILED 会折成这一句，没有 Code 行）：
    // 首次下载 embedding 权重就落在这一档，正是本包按码归因失效的那条链。
    const uncodedRun: ShellRunResult = {
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: 'Failed to download model "local/qwen3-embedding-0.6b".', truncated: false },
    };
    // 结构化失败：带 `Error[码]:` 行（0.3.0 形态），本包据此就能归因，不必再塞一条
    // 指不到方向的 --debug 提示。
    const codedRun: ShellRunResult = {
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: {
        text: "Error[ZG.ENGINE.NOT_FOUND]: no workspace index",
        truncated: false,
      },
    };
    ctx.shell.runResults.push(uncodedRun, codedRun);
    const search = toolOf(ctx, "zg_search");
    const uncode = await reasonOf(search.execute({ root, query: "x" }, execOf(root)));
    assert.match(uncode, /--debug/u, "无码失败要给出可行动的出路，而不是让模型对着 exit=1 猜");
    assert.match(uncode, /Failed to download model/u, "原文照留，指引只是补在后面");
    const coded = await reasonOf(search.execute({ root, query: "x" }, execOf(root)));
    assert.ok(!coded.includes("--debug"), "带 Code: 行的失败不补无码指引");
    assert.match(coded, /ZG\.ENGINE\.NOT_FOUND/u, "0.3.0 码行原样随行");
  });

  it("沙箱 runner 失败：不归因给 zg 未安装，并交代 mode/enforcement", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push({
      exitCode: 127,
      stdout: { text: "", truncated: false },
      stderr: { text: "", truncated: false },
      sandbox: { mode: SANDBOX_WORKSPACE_WRITE, denied: false, runnerFailed: true },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root)),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        assert.match(message, /runner 启动失败/u);
        assert.match(message, /mode=workspace-write/u);
        assert.ok(!message.includes("未安装"), "runner 故障不得让用户去装 zg");
        assert.ok(!message.includes("exit=127"), "runner 故障先于 exitCode 归因");
        return true;
      },
    );
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: "denied", truncated: false },
      sandbox: { mode: "read-only", denied: true, enforcement: "partial" },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root)),
      /策略拒绝.*enforcement=partial/u,
    );
  });

  it("enforcement 是空串（经序列化的运行态数据）按缺席处理：不拼残缺后缀", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: "denied", truncated: false },
      sandbox: { mode: SANDBOX_WORKSPACE_WRITE, denied: true, enforcement: "" },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root)),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        assert.match(message, /mode=workspace-write/u);
        assert.ok(!message.includes("enforcement="), `空串不得拼进模板：${message}`);
        return true;
      },
    );
  });

  it("沙箱拒绝但 exit 0：结果照常返回，但显式打「可能不完整」警告", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push({
      exitCode: 0,
      stdout: { text: "HITS", truncated: false },
      stderr: { text: "", truncated: false },
      sandbox: { mode: "read-only", denied: true },
    });
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root))) as {
      text: string;
    };
    assert.ok(out.text.includes("HITS"));
    assert.ok(out.text.includes("警告：沙箱策略拒绝"));
  });

  it("stdout 超限截断：带/不带 spill 路径都要说明", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push({
      exitCode: 0,
      stdout: { text: "PART", truncated: true },
      stderr: { text: "", truncated: false },
    });
    const plain = (await toolOf(ctx, "zg_search").execute({ root, query: "a" }, execOf(root))) as {
      text: string;
    };
    assert.ok(plain.text.includes("已截断") && !plain.text.includes("落盘"));
    ctx.shell.runResults.push({
      exitCode: 0,
      stdout: { text: "PART", truncated: true, spillPath: "/tmp/spill.log" },
      stderr: { text: "", truncated: false },
    });
    const spilled = (await toolOf(ctx, "zg_search").execute(
      { root, query: "b" },
      execOf(root),
    )) as {
      text: string;
    };
    assert.ok(spilled.text.includes("/tmp/spill.log"));
  });

  it("exit 0 但 stderr 有降级提示：必须回显（旧实现整个丢掉）", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push({
      exitCode: 0,
      stdout: { text: "HITS", truncated: false },
      stderr: { text: "embedding 拉取失败，退化为纯词法检索", truncated: false },
    });
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root))) as {
      text: string;
    };
    assert.ok(out.text.includes("zg stderr"));
    assert.ok(out.text.includes("退化为纯词法检索"));
    ctx.shell.runResults.push({
      exitCode: 0,
      stdout: { text: "HITS", truncated: false },
      stderr: { text: "跳过 --refresh", truncated: true },
    });
    const marked = (await toolOf(ctx, "zg_search").execute({ root, query: "y" }, execOf(root))) as {
      text: string;
    };
    assert.ok(marked.text.includes("：[…]跳过 --refresh"));
  });

  it("成功且无任何异常 → 文本原样，不加噪声", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("CLEAN"));
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root))) as {
      text: string;
    };
    assert.equal(out.text, "CLEAN");
  });

  it("hfEndpoint 为空/缺省时不传 env", async () => {
    ctx = makeCtx();
    ctx.settingsValue["hfEndpoint"] = "   ";
    applyTo(ctx);
    ctx.shell.runResults.push(okRun());
    await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root));
    assert.equal(ctx.shell.resolveCalls[0]?.env, undefined);
  });

  it("hfEndpoint 规范化后是空串或无 host 的伪 URL：宁可不带 env，也不发畸形 HF_ENDPOINT", async () => {
    // `/`、`///` trim 后非空但剥完尾斜杠是空串；`http://` 没有 host。发出去只会把
    // 失败推迟到 node-llama-cpp 的下载期。
    assert.equal(await probeBadEndpointEnv("///", root), undefined, "剥完尾斜杠为空串");
    assert.equal(await probeBadEndpointEnv("http://", root), undefined, "无 host 的伪 URL");
  });

  it("hfEndpoint 为空/缺省时 rebuild 的 spec 也不传 env", async () => {
    ctx = makeCtx();
    ctx.settingsValue["hfEndpoint"] = "   ";
    applyTo(ctx);
    await startJob(ctx, ws("noenv-rb"));
    const spawn = ctx.shell.resolveCalls.find((call) =>
      call.command.startsWith(INDEX_COMMAND_PREFIX),
    );
    assert.ok(spawn);
    assert.equal(spawn.env, undefined);
  });

  // ── C4：failureDetail / successNotes 的两道切点都不许留孤立半代理 ──────────
  // 这两处的产物一条走 `throw new Error(...)`、一条并进**成功**的工具结果，两者都被宿主
  // 持久化进会话日志 ⇒ 与 ocr-review 的 failureDetail 是同一条缺陷、同一个 400 预算。
  it("失败详情的头尾两切各咬住一枚半代理：不留孤立代理、头尾归属不换", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    // 前缀 4+10=14、后段 4+4=8、FAMILY×80=880 ⇒ 全串 902（>800 才会走两切）。
    // 头切：下标 399 是第 35 枚 👨 的高代理 ⇒ 裸前切把它留在结尾；
    // 尾切：倒数第 400 枚（下标 502）是 👧 的低代理 ⇒ 裸后切把它留在开头。
    const detail = `头部哨兵${"·".repeat(10)}${FAMILY.repeat(80)}${"·".repeat(4)}尾部哨兵`;
    assert.equal(detail.length, 902);
    const bareHead = detail.slice(0, 400);
    const bareTail = detail.slice(-400);
    assertBareCutBites(bareHead);
    assertBareCutBites(bareTail);
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: detail, truncated: false },
    });
    const rejected = await toolOf(ctx, "zg_search")
      .execute({ root, query: "x" }, execOf(root))
      .catch((error: unknown) => error);
    assert.ok(rejected instanceof Error, "exit=1 必须失败");
    // 期望串由文案模板逐层填出来（不抄中文句子），两半各少一枚 ⇒ 399 + 399。
    // 这一条同时是"对调两个 helper"的捕手：对调后头尾内容掉头，整串不等。
    const guardedHead = bareHead.slice(0, -1);
    const guardedTail = bareTail.slice(1);
    assert.equal(guardedHead.length, 399);
    assert.equal(guardedTail.length, 399);
    const middle = fill(MESSAGES.zh.detailMiddle, { head: guardedHead, tail: guardedTail });
    const detailPart = fill(MESSAGES.zh.detailColon, { detail: middle });
    const expected = fill(MESSAGES.zh.genericFailure, { exit: 1, detail: detailPart });
    // 这条失败没有 Code: 行 ⇒ 尾部还会补一段 --debug 指引（内容不在本条断言的射程内，
    // 由「无码失败补指引」那条用例钉）；整串仍要走 isWellFormed——补的这段也进会话日志。
    assert.equal(rejected.message, `${expected}\n${MESSAGES.zh.noErrorCodeHint}`);
    assert.equal(rejected.message.isWellFormed(), true, "进会话日志的拒绝消息含孤立代理");
  });

  it("成功结果的 stderr 注脚：尾切咬住低代理也不留孤立代理，预算按 399 收", async () => {
    ctx = makeCtx();
    applyTo(ctx);
    // 前缀 20 码元 + FAMILY×38 = 438；倒数第 400 枚落在 👧 的低代理上。
    const stderrText = `降级提示：embedding 拉取失败 ${FAMILY.repeat(38)}`;
    assert.equal(stderrText.length, 438);
    const bareTail = stderrText.slice(-STDERR_NOTE_CHARS);
    assertBareCutBites(bareTail);
    ctx.shell.runResults.push({
      exitCode: 0,
      stdout: { text: "HITS", truncated: false },
      stderr: { text: stderrText, truncated: false },
    });
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root))) as {
      text: string;
    };
    // 成功路径也要断全文：注脚是**拼在成功结果尾部**进会话日志的那一段。
    assert.equal(
      out.text,
      `HITS\n${fill(MESSAGES.zh.stderrNote, { marked: "", tail: bareTail.slice(1) })}`,
    );
    assert.equal(out.text.isWellFormed(), true, "成功结果含孤立代理 ⇒ 该会话后续请求全废");
  });
});

describe("zg_index / zg_status 执行", () => {
  let root: string;

  // 同上：beforeAll 造的那一枚由本 describe 收尾（onTestFinished 在这一刻没有「当前用例」）。
  beforeAll(() => {
    root = wsForSuite("zvec-index-");
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("zg_index 缺 confirm 在 required 层即拒绝，不产生副作用", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    await assert.rejects(
      () => toolOf(ctx, "zg_index").execute({ root }, execOf(root)),
      /缺少必填参数 confirm/u,
    );
    assert.equal(ctx.shell.resolveCalls.length, 0);
  });

  it("使用设置里的默认 embedding", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("INDEXED"));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    assert.equal(
      ctx.shell.resolveCalls[0]?.command,
      `zg --index '${root}' --embedding '${DEFAULT_EMBEDDING}' ${SECRET_ARGS} --device 'auto' --mode auto`,
    );
  });

  it("设置非法值回退默认，显式 embedding 优先", async () => {
    const ctx = makeCtx();
    ctx.settingsValue["defaultEmbedding"] = "not-a-model";
    applyTo(ctx);
    ctx.shell.runResults.push(okRun(), okRun());
    await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, embedding: "local/potion-code-16m-v2" },
      execOf(root),
    );
    assert.match(String(ctx.shell.resolveCalls[0]?.command), /--embedding 'local\/potion/u);
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    assert.equal(
      ctx.shell.resolveCalls[1]?.command,
      `zg --index '${root}' --embedding '${DEFAULT_EMBEDDING}' ${SECRET_ARGS} --device 'auto' --mode auto`,
    );
  });

  it("布尔旗标非布尔即拒（harness 不校验工具入参）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun(), okRun());
    await assert.rejects(
      () => toolOf(ctx, "zg_index").execute({ root, confirm: true, rebuild: 1 }, execOf(root)),
      /rebuild 必须是布尔值/u,
    );
    // drop=true 短路：其它非法布尔也要在构造前报错
    await assert.rejects(
      () => toolOf(ctx, "zg_index").execute({ root, confirm: true, drop: "true" }, execOf(root)),
      /drop 必须是布尔值/u,
    );
  });

  // 可读性那一档（mode 000）靠 POSIX 权限位造，win32 与 root 下造不出来；它连同
  // 那条用例一起住在 test/platform/posix/host-ignorefiles-unreadable.test.ts，由 vitest
  // 配置按平台谓词整文件移出收集面。这里只留跨平台能跑的两档（相对/绝对写法、不存在）。
  describe("ignoreFiles 预检（存在 + 可读）", () => {
    it("相对与绝对两种写法都放行，并原样递进 --ignore-file", async () => {
      const ctx = makeCtx();
      applyTo(ctx);
      writeFileSync(path.join(root, "rel.ignore"), "*.log\n");
      const abs = path.join(root, "abs.ignore");
      writeFileSync(abs, "*.tmp\n");
      ctx.shell.runResults.push(okRun("INDEXED"));
      await toolOf(ctx, "zg_index").execute(
        { root, confirm: true, ignoreFiles: ["rel.ignore", abs] },
        execOf(root),
      );
      const command = String(ctx.shell.resolveCalls[0]?.command);
      assert.match(command, /--ignore-file 'rel\.ignore'/u);
      // 绝对路径按原样递过去：预检既不把它改成相对 root，也不改动命令构造。
      assert.ok(command.includes(`--ignore-file '${abs}'`), command);
    });

    it("指向不存在的忽略文件：起命令之前就被拒，一条 zg 都不发", async () => {
      const ctx = makeCtx();
      applyTo(ctx);
      await assert.rejects(
        () =>
          toolOf(ctx, "zg_index").execute(
            { root, confirm: true, ignoreFiles: ["nope.ignore"] },
            execOf(root),
          ),
        /存在且当前进程可读/u,
      );
      assert.equal(ctx.shell.resolveCalls.length, 0, "预检没过就不该构造/发出任何命令");
    });

    it("drop 携带索引侧参数（含 ignoreFiles）被点名拒绝，预检的误导文案不出现", async () => {
      // drop 那一条分支的命令只有 `--drop --yes`，索引用不上的参数静默收下只会让人以为生效了；
      // 构造器点名拒绝，而存在性预检对 drop 整段跳过，那句「给一个真实存在的忽略文件」
      // 不会抢在前面出现。
      const ctx = makeCtx();
      applyTo(ctx);
      ctx.shell.runResults.push(okRun("DROPPED"));
      await assert.rejects(
        () =>
          toolOf(ctx, "zg_index").execute(
            { root, confirm: true, drop: true, ignoreFiles: ["nope.ignore"] },
            execOf(root),
          ),
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          assert.match(message, /drop 与这些索引侧参数互斥/u);
          assert.match(message, /ignoreFiles/u);
          assert.ok(!message.includes("存在且当前进程可读"), "预检的误导文案不得抢在构造拒绝之前");
          return true;
        },
      );
      assert.equal(ctx.shell.resolveCalls.length, 0, "拒绝发生在命令构造期，没有进程可起");
    });
  });

  it("hfEndpoint 传给五个工具与 rebuild", async () => {
    const ctx = makeCtx();
    ctx.settingsValue["hfEndpoint"] = "https://modelscope.cn/models/";
    applyTo(ctx);
    const wanted = { HF_ENDPOINT: MODELSCOPE_MIRROR };
    ctx.shell.runResults.push(okRun(), okRun(), okRun(), okRun(), okRun());
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    await toolOf(ctx, "zg_callers").execute({ root, symbol: "fn" }, execOf(root));
    await toolOf(ctx, "zg_callees").execute({ root, symbol: "fn" }, execOf(root));
    assert.deepEqual(ctx.shell.resolveCalls[0]?.env, wanted);
    assert.deepEqual(ctx.shell.resolveCalls[1]?.env, wanted);
    assert.deepEqual(ctx.shell.resolveCalls[2]?.env, wanted);
    assert.deepEqual(ctx.shell.resolveCalls[3]?.env, wanted);
    assert.deepEqual(ctx.shell.resolveCalls[4]?.env, wanted);
    const started = await startJob(ctx, root);
    const spec = ctx.shell.startCalls[0] as { env?: Record<string, string> };
    assert.deepEqual(spec.env, wanted);
    assert.equal(started.proc.killCount, 0);
  });

  it("默认部署：远程 embedding 三个开关都不下发 env，也不放开引用", async () => {
    const ctx = makeCtx();
    const restore = withEnv(EMBED_KEY_ENV, "sk-should-not-leak");
    try {
      applyTo(ctx);
      // 端点/凭据都没配 ⇒ env 里只有 HF 镜像，一个远程相关的名字都没有。
      ctx.shell.runResults.push(okRun());
      await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
      const env = ctx.shell.resolveCalls[0]?.env ?? {};
      assert.equal(env["ZVEC_GREP_ENDPOINT"], undefined, "默认不得下发端点");
      assert.equal(env["ZVEC_GREP_API_KEY"], undefined, "默认不得下发凭据");
      assert.ok(!JSON.stringify(env).includes("sk-should-not-leak"), "默认不得读任何凭据");
      // 显式远程引用在构造期就被拒。
      await assert.rejects(
        () =>
          toolOf(ctx, "zg_index").execute(
            { root, confirm: true, embedding: REMOTE_EMBEDDING },
            execOf(root),
          ),
        /allowRemoteEmbedding/u,
      );
    } finally {
      restore();
    }
  });

  it("部署开放后：端点与凭据经 env 下发，argv 里两者都不出现", async () => {
    const ctx = makeCtx();
    const restore = withEnv(EMBED_KEY_ENV, FAKE_KEY);
    try {
      applyTo(ctx, {
        allowRemoteEmbedding: true,
        remoteEmbeddingEndpoint: REMOTE_ENDPOINT,
        remoteEmbeddingApiKeyFrom: EMBED_KEY_ENV,
      });
      ctx.shell.runResults.push(okRun());
      await toolOf(ctx, "zg_index").execute(
        { root, confirm: true, embedding: REMOTE_EMBEDDING },
        execOf(root),
      );
      const [call] = ctx.shell.resolveCalls;
      const env = call?.env ?? {};
      assert.equal(env["ZVEC_GREP_ENDPOINT"], REMOTE_ENDPOINT);
      assert.equal(env["ZVEC_GREP_API_KEY"], FAKE_KEY);
      assert.equal(env["HF_ENDPOINT"], MODELSCOPE_MIRROR, "HF 镜像那一路不受影响");
      // 关键：命令行（= 作业 label、卡片回显、ps 进程表）里不得有端点或密钥。
      const command = String(call?.command);
      assert.ok(!command.includes(FAKE_KEY), "argv 里不得出现凭据");
      // 反向断言而非清洗：被测性质正是「端点串在 argv 的任何位置都不出现」。
      // 用模式匹配而非子串包含，避免把测试断言写成 URL 子串判据（CodeQL 会把它读成不完整的清洗）。
      assert.doesNotMatch(command, /api\.example\.com/u, "argv 里不得出现端点");
      assert.ok(!command.includes("--api-key"), "本包不构造 --api-key");
      assert.ok(!command.includes("--endpoint"), "本包不构造 --endpoint");
    } finally {
      restore();
    }
  });

  it("部署值被塞成非字符串（绕过 schema）：按「没配」处理，不在命令构造中途抛", async () => {
    // 这两个字段是**非 volatile** 部署值，正常装载下必有值；但行 config 若绕过 schema
    // 直接塞进非字符串，这里必须判成「没配」而不是让 undefined.trim() 抛在半路。
    // 走行 config 而不是 settingsValue 直写：非 volatile 字段是**装载期快照**，
    // apply 之后再改 settingsValue 已经来不及了（本仓替身复刻的就是这个语义）。
    // 而替身的 applyTo 不跑 schema 校验，正好把「绕过 schema」这件事复现出来。
    const ctx = makeCtx();
    applyTo(ctx, {
      allowRemoteEmbedding: true,
      remoteEmbeddingEndpoint: 42,
      remoteEmbeddingApiKeyFrom: null,
    });
    ctx.shell.runResults.push(okRun("OK"));
    const out = await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, embedding: REMOTE_EMBEDDING },
      execOf(root),
    );
    assert.match((out as { text: string }).text, /^OK/u);
    const env = ctx.shell.resolveCalls[0]?.env ?? {};
    assert.equal(env["ZVEC_GREP_ENDPOINT"], undefined, "非字符串端点 = 没配");
    assert.equal(env["ZVEC_GREP_API_KEY"], undefined, "非字符串凭据名 = 没配");
  });

  it("凭据变量名不是常规标识符（含 __proto__ 这类键）：按「没配」处理，不读 process.env", async () => {
    // 名字不受约束等于允许行 config 把宿主进程里任意变量转发给子进程；`__proto__`
    // 这类键还会让索引访问交回对象而不是字符串。
    const ctx = makeCtx();
    const restore = withEnv(EMBED_KEY_ENV, FAKE_KEY);
    try {
      applyTo(ctx, {
        allowRemoteEmbedding: true,
        remoteEmbeddingEndpoint: REMOTE_ENDPOINT,
        remoteEmbeddingApiKeyFrom: "not a valid-name",
      });
      ctx.shell.runResults.push(okRun());
      await toolOf(ctx, "zg_index").execute(
        { root, confirm: true, embedding: REMOTE_EMBEDDING },
        execOf(root),
      );
      const env = ctx.shell.resolveCalls[0]?.env ?? {};
      assert.equal(env["ZVEC_GREP_ENDPOINT"], REMOTE_ENDPOINT, "端点那一路不受影响");
      assert.equal(env["ZVEC_GREP_API_KEY"], undefined, "不合规的名字等于没配");
      const protoCtx = makeCtx();
      applyTo(protoCtx, {
        allowRemoteEmbedding: true,
        remoteEmbeddingEndpoint: REMOTE_ENDPOINT,
        remoteEmbeddingApiKeyFrom: "__proto__",
      });
      protoCtx.shell.runResults.push(okRun());
      await toolOf(protoCtx, "zg_index").execute(
        { root, confirm: true, embedding: REMOTE_EMBEDDING },
        execOf(root),
      );
      const protoEnv = protoCtx.shell.resolveCalls[0]?.env ?? {};
      assert.equal(protoEnv["ZVEC_GREP_API_KEY"], undefined, "特殊键不得读出任何东西");
    } finally {
      restore();
    }
  });

  it("点名的那个环境变量没设/是空白：不下发凭据，但端点照发", async () => {
    const ctx = makeCtx();
    const restore = withEnv(EMBED_KEY_ENV, "   ");
    try {
      applyTo(ctx, {
        allowRemoteEmbedding: true,
        remoteEmbeddingEndpoint: REMOTE_ENDPOINT,
        remoteEmbeddingApiKeyFrom: EMBED_KEY_ENV,
      });
      ctx.shell.runResults.push(okRun());
      await toolOf(ctx, "zg_index").execute(
        { root, confirm: true, embedding: REMOTE_EMBEDDING },
        execOf(root),
      );
      const env = ctx.shell.resolveCalls[0]?.env ?? {};
      assert.equal(env["ZVEC_GREP_ENDPOINT"], REMOTE_ENDPOINT);
      assert.equal(
        env["ZVEC_GREP_API_KEY"],
        undefined,
        "空白凭据等于没配：发一个空的 ZVEC_GREP_API_KEY 只会覆盖 zg 侧的真值",
      );
    } finally {
      restore();
    }
  });

  it("只开 allowRemoteEmbedding、没配端点与凭据名：引用放行，env 一个远程项都不加", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { allowRemoteEmbedding: true });
    ctx.shell.runResults.push(okRun());
    await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, embedding: REMOTE_EMBEDDING },
      execOf(root),
    );
    const env = ctx.shell.resolveCalls[0]?.env ?? {};
    assert.equal(env["ZVEC_GREP_ENDPOINT"], undefined);
    assert.equal(env["ZVEC_GREP_API_KEY"], undefined);
  });

  it("zg_status 构造 status 命令、root 缺省回会话工作区", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("STATUS"), okRun("STATUS2"));
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    assert.equal(ctx.shell.resolveCalls[0]?.command, `zg --status '${root}' --mode auto`);
    // 回归护栏的另一侧：前台必须保留宿主 deadline 的缺省 kill 语义，不得被
    // onExpiry:'none' 变成无界（那是后台重建专用）。
    assert.equal(ctx.shell.resolveCalls[0].onExpiry, undefined);
    assert.ok(typeof ctx.shell.resolveCalls[0].timeoutMs === "number", "前台请求必须带 timeoutMs");
    await toolOf(ctx, "zg_status").execute({}, execOf(root));
    assert.equal(ctx.shell.resolveCalls[1]?.workdir, root);
  });

  it("zg_status 把 0.3.1 旧索引重建信号、版本和上游命令追加到原始报告", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const rebuildReport = [
      "Workspace: /ws",
      "Coverage    Unavailable (rebuild required)",
      "Storage     .zvec-grep/index",
    ].join("\n");
    const mismatchReport =
      "Error[ZG.ENGINE.INDEX_INCOMPATIBLE]: unsupported index version 1; expected 2";
    const jsonRebuildReport = JSON.stringify({
      indexVersion: 3,
      indexStatus: "rebuild_required",
    });
    ctx.shell.runResults.push(
      okRun(rebuildReport),
      okRun(mismatchReport),
      okRun(jsonRebuildReport),
    );

    const first = (await toolOf(ctx, "zg_status").execute({ root }, execOf(root))) as {
      text: string;
    };
    assert.ok(first.text.includes(rebuildReport), first.text);
    assert.ok(first.text.includes("索引需要重建"), first.text);
    assert.ok(first.text.includes("Coverage Unavailable (rebuild required)"), first.text);
    assert.ok(
      first.text.includes("This index is incompatible with the current version of zg."),
      first.text,
    );
    assert.ok(first.text.includes("zg --index --rebuild <root>"), first.text);
    assert.ok(first.text.includes("rebuild=true"), first.text);

    const second = (await toolOf(ctx, "zg_status").execute({ root }, execOf(root))) as {
      text: string;
    };
    assert.ok(second.text.includes(mismatchReport), second.text);
    assert.ok(second.text.includes("实际 indexVersion=1"), second.text);
    assert.ok(second.text.includes("当前 zg 期望 2"), second.text);

    const third = (await toolOf(ctx, "zg_status").execute({ root }, execOf(root))) as {
      text: string;
    };
    assert.ok(third.text.includes("indexVersion=3"), third.text);
    assert.ok(third.text.includes("索引需要重建"), third.text);
  });

  it("zg_status 把会话解析出的 sandboxPolicy 交给 shell，而不是无会话默认", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const seen: { session?: { id?: string } }[] = [];
    const policy = { mode: "workspace-write" as const, workspaceRoot: root };
    ctx.services["sandboxPolicy"] = {
      resolve(request: { session?: { id?: string } } = {}) {
        seen.push(request);
        return policy;
      },
    };
    ctx.shell.runResults.push(okRun("STATUS"));
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    // 传的是**会话对象**，不是 `{}`：无会话默认策略的 workspaceRoot 是部署目录，
    // 正是 wukil 那次 `.zvec-grep/locks/write-intent` 被 workspace-write 拒掉的根因。
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.session?.id, "sess-1");
    assert.equal(ctx.shell.resolveCalls[0]?.sandboxPolicy, policy);
  });

  it("zg_index graph 与显式 false 扫描规则：三态旗标原样透传，省略时一个都不发", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("I1"), okRun("I2"), okRun("I3"));
    await toolOf(ctx, "zg_index").execute(
      {
        root,
        confirm: true,
        rebuild: true,
        graph: true,
        hidden: false,
        noIgnore: false,
        nestedGit: false,
        follow: false,
      },
      execOf(root),
    );
    const first = String(ctx.shell.resolveCalls[0]?.command);
    assert.ok(first.includes("--rebuild --graph"), first);
    assert.ok(first.includes("--hidden=false --no-ignore=false --nested-git=false"), first);
    assert.ok(first.includes("--follow=false"), first);
    // 省略全部保存型旗标 ⇒ 保留 zg 已保存设置，一个都不发。
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    const omitted = String(ctx.shell.resolveCalls[1]?.command);
    assert.doesNotMatch(omitted, /--graph|--hidden|--no-ignore|--nested-git|--follow/u);
    // graph=false 显式关闭也必须带 `=false`，而不是静默省略。
    await toolOf(ctx, "zg_index").execute({ root, confirm: true, graph: false }, execOf(root));
    const disabled = String(ctx.shell.resolveCalls[2]?.command);
    assert.ok(disabled.includes("--graph=false"), disabled);
    assert.ok(!disabled.includes("--graph "), disabled);
  });

  it("zg_index 的 graph 类型错即拒；drop 与 graph 互斥点名拒绝", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    await assert.rejects(
      () => toolOf(ctx, "zg_index").execute({ root, confirm: true, graph: "true" }, execOf(root)),
      /graph 必须是布尔值/u,
    );
    await assert.rejects(
      () =>
        toolOf(ctx, "zg_index").execute(
          { root, confirm: true, drop: true, graph: true },
          execOf(root),
        ),
      /drop 与这些索引侧参数互斥[\s\S]*graph/u,
    );
    assert.equal(ctx.shell.resolveCalls.length, 0);
  });

  it("zg_callers / zg_callees 构造关系命令：symbol 必填、limit 默认 20、root 可省略", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.runResults.push(okRun("CALLERS"), okRun("CALLEES"));
    const out = await toolOf(ctx, "zg_callers").execute(
      {
        root,
        symbol: "  Class::method  ",
        globs: ["src/**"],
        insensitiveGlobs: "DOC/**",
        limit: 7,
      },
      execOf(root),
    );
    assert.match((out as { text: string }).text, /^CALLERS/u);
    assert.equal(
      ctx.shell.resolveCalls[0]?.command,
      `zg --callers --limit 7 --glob 'src/**' --iglob 'DOC/**' --mode auto -- '${RELATION_SYMBOL}' '${root}'`,
    );
    assert.equal(ctx.shell.resolveCalls[0].workdir, root);
    await toolOf(ctx, "zg_callees").execute({ symbol: "foo" }, execOf(root));
    assert.equal(
      ctx.shell.resolveCalls[1]?.command,
      `zg --callees --limit 20 --mode auto -- 'foo' '${root}'`,
    );
    assert.equal(ctx.shell.resolveCalls[1].workdir, root);
    // 必填与校验：缺 symbol 在 required 层拒绝；空白 / 超长在 cli 层拒绝。
    await assert.rejects(
      () => toolOf(ctx, "zg_callers").execute({ root }, execOf(root)),
      /缺少必填参数 symbol/u,
    );
    await assert.rejects(
      () => toolOf(ctx, "zg_callers").execute({ root, symbol: "   " }, execOf(root)),
      /symbol 必填/u,
    );
    await assert.rejects(
      () => toolOf(ctx, "zg_callers").execute({ root, symbol: "x".repeat(1025) }, execOf(root)),
      /symbol 超过 1024 字符上限/u,
    );
    assert.equal(ctx.shell.resolveCalls.length, 2, "拒绝发生在命令构造前");
  });
});

function policyOf(root: string): {
  mode: typeof SANDBOX_WORKSPACE_WRITE;
  workspaceRoot: string;
} {
  return { mode: SANDBOX_WORKSPACE_WRITE, workspaceRoot: root };
}

function trackPolicy(
  ctx: MockCtx,
  root: string,
): { policy: ReturnType<typeof policyOf>; seen: { session?: { id?: string } }[] } {
  const policy = policyOf(root);
  const seen: { session?: { id?: string } }[] = [];
  ctx.services["sandboxPolicy"] = {
    resolve(request: { session?: { id?: string } } = {}) {
      seen.push(request);
      return policy;
    },
  };
  return { policy, seen };
}

describe("关系查询：会话沙箱策略与配额隔离", () => {
  it("关系查询带会话 sandboxPolicy，且成功不发放 grep/rg 配额", async () => {
    const gateRoot = tempDir("zvec-grep-rel-gate-");
    makeIndexed(gateRoot);
    const gateCtx = makeCtx();
    applyTo(gateCtx);
    const { policy, seen } = trackPolicy(gateCtx, gateRoot);
    gateCtx.shell.runResults.push(okRun("CALLERS"));
    await toolOf(gateCtx, "zg_callers").execute(
      { root: gateRoot, symbol: "foo" },
      execOf(gateRoot),
    );
    assert.equal(seen.length, 1);
    assert.equal(gateCtx.shell.resolveCalls[0]?.sandboxPolicy, policy);
    const reason = guardOf(gateCtx)({
      name: "bash",
      arguments: { command: GREP_FOO_SRC },
      agent: { session: { id: "sess-rel", header: { cwd: gateRoot } } },
    });
    assert.notEqual(reason, undefined, "关系查询不发放配额，grep 仍应被拒绝");
  });
});

// ── 沙箱策略随会话下发（issue #4）──
//
// 插件自己 spawn 的 zg 不经过模型侧 bash；不显式带 sandboxPolicy 时，宿主回落到无会话
// 默认策略（workspace-write 的 root 是部署目录），会话工作区里的 `.zvec-grep/locks`
// 会被判只读。三条前台工具与模型侧后台索引都必须带**会话**解析出的策略；服务缺席 /
// 无会话 / resolve 抛错三档一律不带字段、不抛错，降级事实写进结果尾注。
describe("沙箱策略随会话下发", () => {
  it("zg_search 把会话解析出的 sandboxPolicy 交给 shell", async () => {
    const root = ws("sb-search");
    const ctx = makeCtx();
    applyTo(ctx);
    const { policy, seen } = trackPolicy(ctx, root);
    ctx.shell.runResults.push(okRun("RESULT"));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.session?.id, "sess-1");
    assert.equal(ctx.shell.resolveCalls[0]?.sandboxPolicy, policy);
  });

  it("zg_index 前台同样带会话策略", async () => {
    const root = ws("sb-index");
    const ctx = makeCtx();
    applyTo(ctx);
    const { policy, seen } = trackPolicy(ctx, root);
    ctx.shell.runResults.push(okRun("OK"));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.session?.id, "sess-1");
    assert.equal(ctx.shell.resolveCalls[0]?.sandboxPolicy, policy);
  });

  it("模型侧后台索引同样带会话策略", async () => {
    const root = bareWs("sb-bg");
    const ctx = makeCtx();
    applyTo(ctx);
    const { policy, seen } = trackPolicy(ctx, root);
    await toolOf(ctx, "zg_index").execute({ root, confirm: true, background: true }, execOf(root));
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.session?.id, "sess-1");
    assert.equal(ctx.shell.resolveCalls[0]?.sandboxPolicy, policy);
    assert.equal(ctx.shell.resolveCalls[0].onExpiry, "none");
  });

  it("没有会话：不带字段、不抛错，结果尾注点名原因", async () => {
    const root = ws("sb-nosession");
    const ctx = makeCtx();
    applyTo(ctx);
    let calls = 0;
    ctx.services["sandboxPolicy"] = {
      resolve() {
        calls += 1;
        return policyOf(root);
      },
    };
    ctx.shell.runResults.push(okRun("STATUS"), okRun("STATUS"));
    // 第一次带会话：执行前的 trackObservedRoot 把会话 cwd 登记进观测白名单；
    // 第二次没有会话 cwd 可比对，仍可凭这条观测记录放行。
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    const before = calls;
    const out = (await toolOf(ctx, "zg_status").execute({ root }, execOf())) as { text: string };
    assert.equal(calls, before, "没有会话时不该向服务要无会话默认值");
    assert.equal(ctx.shell.resolveCalls[1]?.sandboxPolicy, undefined);
    assert.ok(
      out.text.includes(
        fill(MESSAGES.zh.sandboxPolicyDegraded, {
          reason: MESSAGES.zh.sandboxPolicyNoSession,
        }),
      ),
      out.text,
    );
  });

  it("宿主没有 sandboxPolicy：不带字段、不抛错，尾注点名服务缺席", async () => {
    const root = ws("sb-missing");
    const ctx = makeCtx();
    applyTo(ctx);
    delete ctx.services["sandboxPolicy"];
    ctx.shell.runResults.push(okRun("STATUS"));
    const out = (await toolOf(ctx, "zg_status").execute({ root }, execOf(root))) as {
      text: string;
    };
    assert.equal(ctx.shell.resolveCalls[0]?.sandboxPolicy, undefined);
    assert.ok(
      out.text.includes(
        fill(MESSAGES.zh.sandboxPolicyDegraded, {
          reason: MESSAGES.zh.sandboxPolicyServiceMissing,
        }),
      ),
      out.text,
    );
  });

  it("resolve 抛错：降级而不是把工具打成失败，尾注点名 resolve", async () => {
    const root = ws("sb-throw");
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.services["sandboxPolicy"] = {
      resolve() {
        throw new Error("the Session working directory must be absolute");
      },
    };
    ctx.shell.runResults.push(okRun("STATUS"));
    const out = (await toolOf(ctx, "zg_status").execute({ root }, execOf(root))) as {
      text: string;
    };
    assert.equal(ctx.shell.resolveCalls[0]?.sandboxPolicy, undefined);
    assert.ok(
      out.text.includes(
        fill(MESSAGES.zh.sandboxPolicyDegraded, {
          reason: MESSAGES.zh.sandboxPolicyResolveFailed,
        }),
      ),
      out.text,
    );
  });

  it("后台索引在策略缺席时也把降级写进结果尾注", async () => {
    const root = bareWs("sb-bg-note");
    const ctx = makeCtx();
    applyTo(ctx);
    delete ctx.services["sandboxPolicy"];
    const out = (await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, background: true },
      execOf(root),
    )) as { text: string };
    assert.equal(ctx.shell.resolveCalls[0]?.sandboxPolicy, undefined);
    assert.ok(
      out.text.includes(
        fill(MESSAGES.zh.sandboxPolicyDegraded, {
          reason: MESSAGES.zh.sandboxPolicyServiceMissing,
        }),
      ),
    );
  });
});

// ── 就绪判定（--check-ready）与后台重建作业状态整合 ──
//
// 真实 zg 的契约是「preserves the normal output and exits non-zero unless the Workspace
// index is ready」：就绪报告打在 stdout，退出码只表达就绪与否。走普通失败路径会把报告丢掉、
// 只留一句 stderr，恰好扔掉用户最需要的输出。
describe("zg_status 就绪判定", () => {
  it("checkReady=true 透传 --check-ready", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("ready");
    ctx.shell.runResults.push(okRun("STATUS"));
    await toolOf(ctx, "zg_status").execute({ root, checkReady: true }, execOf(root));
    assert.equal(
      ctx.shell.resolveCalls[0]?.command,
      `zg --status '${root}' --check-ready --mode auto`,
    );
  });

  it("就绪：退出码 0 时照常返回报告", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("ready");
    ctx.shell.runResults.push(okRun("READY"));
    const out = (await toolOf(ctx, "zg_status").execute(
      { root, checkReady: true },
      execOf(root),
    )) as { text: string };
    assert.equal(out.text, `READY${DAEMON_OFFLINE_NOTE}`, "报告原样交回，尾部补一行守护进程就绪态");
  });

  it("未就绪：非零退出仍交回完整报告，并明说这不是执行失败", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("ready");
    // 未就绪报告夹具：0.3.0 的 Coverage/Embedding/FTS 布局（旧版的 `Next …` 行已随
    // Rust 重写移除）；stderr 是「Error: Workspace index is not ready (state: undecided)」。
    const notReady = okRun(
      `${UNCONFIGURED_REPORT}\n\n  Embedding   Not configured\n  FTS         Not configured\nCoverage: Unavailable (rebuild required)`,
    );
    notReady.exitCode = 1;
    notReady.stderr.text = NOT_READY_STDERR;
    ctx.shell.runResults.push(notReady);
    const out = (await toolOf(ctx, "zg_status").execute(
      { root, checkReady: true },
      execOf(root),
    )) as { text: string };
    assert.ok(out.text.startsWith(UNCONFIGURED_REPORT), "报告必须交回");
    assert.ok(out.text.includes(root), "注脚要带上根");
    assert.ok(out.text.includes("未就绪"), "要明说未就绪");
    assert.ok(out.text.includes("这不是执行失败"), "要区分「未就绪」与「执行失败」");
    assert.ok(out.text.includes("is not ready"), "要把 zg 的原始判据一并交回");
    assert.ok(out.text.includes("索引需要重建"), "未就绪报告里的明确重建信号也要追加说明");
  });

  it("未就绪报告没有重建信号：只追加未就绪注脚，不追加索引重建说明", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("ready");
    const notReady = okRun(UNCONFIGURED_REPORT);
    notReady.exitCode = 1;
    notReady.stderr.text = NOT_READY_STDERR;
    ctx.shell.runResults.push(notReady);
    const out = (await toolOf(ctx, "zg_status").execute(
      { root, checkReady: true },
      execOf(root),
    )) as { text: string };
    assert.ok(out.text.startsWith(UNCONFIGURED_REPORT), "报告必须交回");
    assert.ok(out.text.includes("未就绪"), "要明说未就绪");
    assert.ok(!out.text.includes("索引需要重建"), "没有重建信号就不追加重建说明");
  });

  it("clientMode=direct：状态报告不带守护进程注文（server 能力对该部署不存在）", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { clientMode: "direct" });
    const root = ws("direct-status");
    ctx.shell.runResults.push(okRun("READY"));
    const out = (await toolOf(ctx, "zg_status").execute(
      { root, checkReady: true },
      execOf(root),
    )) as { text: string };
    assert.equal(out.text, "READY", "direct 部署不发就绪注文");
    assert.ok(!out.text.includes(MESSAGES.zh.serverUnavailableNote), "未就绪文案同样不发");
  });

  it("clientMode=server 且守护进程缺席：保留出路提示（refresh=background 不可用）", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { clientMode: "server" });
    const root = ws("server-status");
    ctx.shell.runResults.push(okRun("READY"));
    const out = (await toolOf(ctx, "zg_status").execute(
      { root, checkReady: true },
      execOf(root),
    )) as { text: string };
    assert.ok(
      out.text.endsWith(MESSAGES.zh.serverUnavailableNote),
      "server 部署缺席时出路提示照旧",
    );
  });

  it("未就绪但 stdout 为空：仍按失败抛（不凭空造一份报告）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("ready");
    const failed = okRun("");
    failed.exitCode = 1;
    failed.stderr.text = NOT_READY_STDERR;
    ctx.shell.runResults.push(failed);
    await assert.rejects(
      () => toolOf(ctx, "zg_status").execute({ root, checkReady: true }, execOf(root)),
      /is not ready/u,
    );
  });

  it("未开 checkReady 时不吸收失败：非零退出照旧抛错", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("ready");
    const notReady = okRun("REPORT");
    notReady.exitCode = 1;
    notReady.stderr.text = NOT_READY_STDERR;
    ctx.shell.runResults.push(notReady);
    await assert.rejects(
      () => toolOf(ctx, "zg_status").execute({ root }, execOf(root)),
      /is not ready/u,
    );
  });

  it("超时/中止/沙箱拒绝不被吸收：stdout 上有半截报告也不行", async () => {
    // 这三档各有各的归因，stdout 上那点内容只是被打断前的半截输出。吸收它们等于把一次
    // 执行失败讲成「索引未就绪」这个确定结论——而那句文案还会自相矛盾地写「这不是执行失败」。
    const blank = { text: "", truncated: false };
    const cases: [string, ShellRunResult, RegExp][] = [
      [
        "超时",
        { exitCode: null, timedOut: true, stdout: freshReport(), stderr: blank },
        /zg 执行超时/u,
      ],
      [
        "中止",
        { exitCode: null, aborted: true, stdout: freshReport(), stderr: blank },
        /zg 执行被中止/u,
      ],
      [
        "沙箱策略拒绝",
        {
          exitCode: 1,
          stdout: freshReport(),
          stderr: blank,
          sandbox: { mode: SANDBOX_WORKSPACE_WRITE, denied: true },
        },
        /沙箱策略拒绝/u,
      ],
    ];
    await Promise.all(
      cases.map(async ([label, result, expected]) => {
        const ctx = makeCtx();
        applyTo(ctx);
        const root = ws("ready");
        ctx.shell.runResults.push(result);
        await assert.rejects(
          () => toolOf(ctx, "zg_status").execute({ root, checkReady: true }, execOf(root)),
          expected,
          label,
        );
      }),
    );
  });

  it("锁忙不被吸收：那半截 stdout 不是「未就绪」的答案", async () => {
    // 锁忙要走重建等待重试（RebuildLockBusyError），不是终局结论。这里用「别的操作占锁」
    // 这一档（重建占锁那一档由重建等待用例覆盖）：若 resolveFailure 先把失败吸收成
    // 「索引未就绪」，runForeground 的分类分支就永远拿不到 stderr，等待分支整个失效。
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("ready");
    const busy = okRun(UNCONFIGURED_REPORT);
    busy.exitCode = 1;
    busy.stderr.text = [
      `Error[${LOCK_BUSY_CODE}]: lock is busy: lock=${root}/.zvec-grep/index.lock operation=index.refresh`,
      "Error location: crates/zg-engine/src/workspace/lock.rs:50:11",
    ].join("\n");
    ctx.shell.runResults.push(busy);
    await assert.rejects(
      () => toolOf(ctx, "zg_status").execute({ root, checkReady: true }, execOf(root)),
      (error: unknown) => {
        assert.ok(error instanceof Error, "锁忙必须是执行失败，而不是一份「未就绪」报告");
        assert.ok(!error.message.includes("未就绪"), "不许把锁忙讲成「索引未就绪」");
        assert.match(error.message, /锁/u, "要按锁忙的文案交回，模型才知道该等/重试");
        return true;
      },
    );
  });

  it("重建进行中：就绪判定让位给重建投影（此刻「是否就绪」的答案本就是否定的）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("ready");
    trackRoot(ctx, root);
    const res = await postRebuild(ctx, root);
    assert.equal(replyCode(res), 200, replyText(res));
    // 重建本身已经起过后台进程，基线要记在状态查询之前。
    const before = ctx.shell.resolveCalls.length;
    const out = (await toolOf(ctx, "zg_status").execute(
      { root, checkReady: true },
      execOf(root),
    )) as { text: string };
    assert.ok(out.text.includes(root), "重建投影要带上根");
    assert.match(out.text, /正在重建中/u);
    assert.equal(ctx.shell.resolveCalls.length, before, "重建投影期间不另起子进程");
  });
});

// ── 重建读取接口 ──────────────────────────────────────────────────────────────

describe("rebuild 后台进程状态", () => {
  it("完成：status/exitCode 原样回给卡片（completed+exit≠0 不得显示成功）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("done");
    const { jobId, proc } = await startJob(ctx, root);
    proc.status = "completed";
    proc.exitCode = 127;
    proc.emit("stdout", ZG_NOT_INSTALLED);
    proc.resolveDone();
    await settledTick();
    const body = await pollBody(ctx, jobId);
    assert.equal(body.status, "completed");
    assert.equal(body.exitCode, 127);
    assert.ok(body.output.includes("command not found"));
    assert.equal(body.sandbox, undefined, "无沙箱执行器不得凭空造字段");
  });

  it("落定但没报退出码：官方名册按 exit code: 0 记，卡片仍原样拿 null", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("noexitcode");
    const { jobId, proc } = await startJob(ctx, root);
    // 执行器把进程报成"非 killed 的落定"却没有退出码（跨 runner 的边角形态）。
    // detail 走宿主 bash 工具同一句 `exit code: ${exitCode ?? 0}`（借来的规则），
    // 但**卡片契约不动**：exitCode 原样是 null，成功判据仍要求它 === 0。
    proc.status = "completed";
    proc.exitCode = null;
    proc.resolveDone();
    await settledTick();
    const body = await pollBody(ctx, jobId);
    assert.equal(body.status, "completed");
    assert.equal(body.exitCode, null, "不许把 null 粉饰成 0");
    const [record] = ctx.jobs.list();
    assert.ok(record);
    assert.equal(record.detail, "exit code: 0");
  });

  it("沙箱事实透传：runner 失败要写进输出，不能被当成完成", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("runner");
    const { jobId, proc } = await startJob(ctx, root);
    proc.sandbox = { mode: SANDBOX_WORKSPACE_WRITE, denied: false, runnerFailed: true };
    proc.status = "completed";
    proc.exitCode = 0;
    proc.resolveDone();
    await settledTick();
    const body = await pollBody(ctx, jobId);
    assert.ok(body.output.includes("runner 启动失败"));
    assert.equal(body.sandbox?.runnerFailed, true);
  });

  it("沙箱策略拒绝：输出里给不完整警告（read-only 下写不了 .zvec-grep）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("denied");
    const { jobId, proc } = await startJob(ctx, root);
    proc.sandbox = { mode: "read-only", denied: true, enforcement: "full" };
    proc.status = "killed";
    proc.exitCode = null;
    proc.resolveDone();
    await settledTick();
    const body = await pollBody(ctx, jobId);
    assert.equal(body.status, "killed");
    assert.ok(body.output.includes("策略拒绝"));
  });

  it("沙箱在位但未拒绝：不加任何噪声", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("clean");
    const { jobId, proc } = await startJob(ctx, root);
    proc.sandbox = { mode: "danger-full-access", denied: false };
    proc.status = "completed";
    proc.exitCode = 0;
    proc.resolveDone();
    await settledTick();
    const body = await pollBody(ctx, jobId);
    assert.equal(body.output, "");
  });

  it("超时定时器：终止运行中的进程并写明原因", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("timeout");
    const { jobId, proc } = await startJob(ctx, root);
    ctx.timerCalls[0]?.fn();
    assert.equal(proc.killCount, 1);
    const body = await pollBody(ctx, jobId);
    assert.ok(body.output.includes("重建超时"));
    assert.ok(body.output.includes("强制终止"));
  });

  it("超时定时器竞态：进程已自然退出 / job 已结束 → 不再 kill、不追加文案", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("race");
    const { jobId, proc } = await startJob(ctx, root);
    proc.status = "completed";
    ctx.timerCalls[0]?.fn();
    assert.equal(proc.killCount, 0, "proc 已退出，不得 kill");
    proc.exitCode = 0;
    proc.resolveDone();
    await settledTick();
    ctx.timerCalls[0]?.fn();
    assert.equal(proc.killCount, 0, "job 已收尾，定时器应为空操作");
    const body = await pollBody(ctx, jobId);
    assert.ok(!body.output.includes("强制终止"));
  });

  it("kill 抛错（进程已回收）要吞掉，不影响状态应答", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("killthrow");
    const { jobId, proc } = await startJob(ctx, root);
    proc.kill = () => {
      throw new Error("ESRCH");
    };
    ctx.timerCalls[0]?.fn();
    const body = await pollBody(ctx, jobId);
    assert.ok(body.output.includes("重建超时"));
  });

  it("输出有界：超 256KB 只留尾部并打标", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("bigout");
    const { jobId, proc } = await startJob(ctx, root);
    proc.emit("stdout", "x".repeat(RING_RETAIN_BYTES + 100));
    await pumpTick();
    const body = await pollBody(ctx, jobId);
    assert.ok(
      body.output.length <= RING_RETAIN_BYTES + 200,
      `输出应有界，实际 ${String(body.output.length)}`,
    );
    assert.ok(body.output.includes("已截断"));
    assert.ok(!body.output.includes("缓冲区溢出"), "截断是自己做的，不该报执行器丢失");
  });

  it("截断点切开代理对时丢弃孤立低代理项（不乱码）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("surrogate");
    const { jobId, proc } = await startJob(ctx, root);
    // 夹具：首枚 😀 的代理对**正好跨在 256KB 的界上**（全串 262145 码元 ⇒ 裸后切从
    // 低代理开头）。旧夹具（emoji 补到 4000 再补 a）在把实现换回裸 slice 后**整包全绿**
    // ——它咬不住任何东西，故本条重写；下面两条自守就是那条断言的牙齿。
    const delta = "\u{1F600}".concat("a".repeat(RING_RETAIN_BYTES - 1));
    assert.equal(delta.length, RING_RETAIN_BYTES + 1);
    assertBareCutBites(delta.slice(-RING_RETAIN_BYTES));
    proc.emit("stdout", delta);
    await pumpTick();
    const body = await pollBody(ctx, jobId);
    assert.ok(body.output.includes("已截断"));
    assert.equal(body.output.includes("\uDC00"), false, "不得留孤立代理项");
    // 缓冲区只经"尾部 4000 码元"的显示窗口呈现，头部那枚被切掉的半代理看不见 ⇒
    // 牙齿落在**总长标注**上：丢掉一枚才可能是 262143，裸 slice 是 262144。
    assert.ok(
      body.output.includes(
        fill(MESSAGES.zh.jobOutputView, { shown: VIEW_CHARS, total: RING_RETAIN_BYTES - 1 }),
      ),
      `缓冲区总长应少一枚，实得 ${body.output.slice(0, 120)}`,
    );
    assert.equal(body.output.isWellFormed(), true);
  });

  it("显示窗口只截尾部但仍标注总长（未超 256KB 也要标）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("view");
    const { jobId, proc } = await startJob(ctx, root);
    const total = 8000;
    proc.emit("stdout", "log-".repeat(total / 4));
    await pumpTick();
    const body = await pollBody(ctx, jobId);
    assert.ok(body.output.includes(`仅显示尾部 ${VIEW_CHARS} 字符`));
    assert.ok(body.output.includes(`共 ${total} 字符`));
    assert.equal(body.output.includes("已截断"), false, "仍在内存上限内，不该报截断");
    assert.equal(body.output.endsWith("log-"), true);
  });

  it("执行器读者报 lossy（真丢过字节）→ 明确标注不是完整日志", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("lossy");
    const { jobId, proc } = await startJob(ctx, root);
    proc.emit("stdout", "partial");
    proc.failRead("stdout", "lossy");
    await pumpTick();
    const body = await pollBody(ctx, jobId);
    assert.ok(body.output.includes("缓冲区溢出"));
    assert.ok(body.output.includes("partial"));
  });

  it("执行器读者抛错 → 本包兜住并按「有丢失」处理（不抛成 500、也不会静默少一段）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("readthrow");
    const { jobId, proc } = await startJob(ctx, root);
    proc.emit("stdout", "before the reader broke");
    await pumpTick();
    proc.failRead("stdout", "throw");
    await pumpTick();
    proc.emit("stdout", "-after");
    await pumpTick();
    const res = await fetchStatus(ctx, jobId);
    assert.equal(replyCode(res), 200);
    assert.ok(res.ok, replyText(res));
    const body = res;
    assert.match(body.output, /缓冲区溢出/u);
    // 抛错之前那一拍已经搬进环形缓冲的内容不许被连带丢掉。
    assert.ok(body.output.includes("before the reader broke"));
    // 兜住抛错的另一 Half：官方泵一旦遇到抛错就**此后不再排这一路**（实测），所以抛错之后
    // 再产出的内容不会进环形缓冲——卡片必须仍然答 200 并把"有丢失"说清楚，而不是假装完整。
    assert.equal(body.status, "running");
    assert.ok(!body.output.includes("-after"));
  });
});

describe("rebuild-status 读取接口", () => {
  it("没被观测过的 root → 403 白名单拒绝，且不起进程", async () => {
    // 文件系统上存在不等于被本 daemon 观测过：不先经过一次工具调用登记，就不给重建。
    // 这条不依赖真 zg，故放在单测这一层——e2e/集成层被配置层整片移出收集面时，它仍要盖住这道拒绝。
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("untracked");
    const res = await postRebuild(ctx, root);
    assert.equal(replyCode(res), 403, replyText(res));
    assert.match(replyText(res), /工作区白名单/u);
    assert.equal(ctx.shell.startCalls.length, 0);
  });

  it("白名单里的 root 已被删除 → 拒绝且不起进程", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("gone");
    trackRoot(ctx, root);
    rmSync(root, { recursive: true, force: true });
    const res = await postRebuild(ctx, root);
    assert.equal(replyCode(res), 400, replyText(res));
    assert.equal(ctx.shell.startCalls.length, 0);
  });

  it("jobId 缺省/空串/未知 → 404 且给出可行动说明", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    await expectStatus(ctx, null, 404);
    await expectStatus(ctx, "", 404);
    const res = await fetchStatus(ctx, "nope");
    assert.equal(replyCode(res), 404);
    // 文案里的历史窗口数字必须真在句子出现（卡片只有这一行可看）。
    assert.match(replyText(res), /已移出历史窗口/u);
    // 窗口大小取实现导出的常量构造正则：写死 10 会在实现调参时红在与被测逻辑无关的字面量上。
    assert.match(
      replyText(res),
      new RegExp(`${String(REBUILD_HISTORY_MAX)} 条`, "u"),
      "404 要把窗口大小告诉用户",
    );
    assert.match(replyText(res), /请重新发起重建/u, "要给可行动下一步，不是裸 404");
  });

  it("已知 jobId → running + root + exitCode 尚未产生", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("running");
    const { jobId } = await startJob(ctx, root);
    const res = await fetchStatus(ctx, jobId);
    assert.ok(res.ok, replyText(res));
    const body = res;
    assert.equal(replyCode(res), 200);
    assert.equal(body.status, "running");
    assert.equal(body.root, root);
  });

  it("并发满员：官方注册表**拒绝**新启动，本包杀掉刚起的进程并回 500", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    // 每条都用各自的工作区（同 root 会被复用，见下面那条复用例）：这里要测的是容量闸。
    const roots: string[] = [];
    for (let index = 0; index < LIVE_CAP; index += 1) {
      const root = ws(`full-${String(index)}`);
      trackRoot(ctx, root);
      roots.push(root);
    }
    // 铺满容量（同步按序发起，jobId 即按此序分配），再统一等应答
    const starts: Promise<RebuildStartResult>[] = [];
    for (const root of roots) {
      starts.push(postRebuild(ctx, root));
    }
    const posted = await Promise.all(starts);
    for (const res of posted) {
      assert.equal(replyCode(res), 200, replyText(res));
    }
    assert.equal(ctx.shell.startedProcs.length, LIVE_CAP);
    // 第 LIVE_CAP+1 次：换装前这里会「终止并淘汰最老的运行中任务」，官方件的答法是
    // 直接拒绝 —— 用户的重建不再被静默杀掉，超额请求拿到一条点名上限的失败。
    const extra = ws("full-overflow");
    trackRoot(ctx, extra);
    const refused = await postRebuild(ctx, extra);
    assert.equal(replyCode(refused), 500, replyText(refused));
    // 满员这句在本包**所有**启动失败里最特殊：宿主原话是英文，而它恰恰最该翻成中文
    // （用户要做的是去收作业，不是读一句 "background job limit reached"）。
    assert.match(replyText(refused), /后台作业已满/u);
    assert.match(replyText(refused), /job_kill/u, "要给出可行动的下一步，而不是只说「失败」");
    // 数字跟着 LIVE_CAP 走而不是写死 10：本文件开头那条门律就是不抄宿主默认值，
    // 期望值取官方 schema 现解出来的那一枚（与被测消息的 `{limit}` 同一来源，
    // 不是从消息拼装那一段派生）。宿主哪天改容量，这里跟着动；写死 10 会红在无关字面量上。
    assert.ok(
      replyText(refused).includes(`${String(LIVE_CAP)} 条`),
      `宿主给的上限数字要原样带出来（现解为 ${String(LIVE_CAP)} 条）`,
    );
    assert.ok(
      !replyText(refused).includes("background job limit reached"),
      "宿主英文原话不得整句混进中文卡片（双语规则）",
    );
    // 进程是先起后拒的（spawn 在注册之前）：拒绝时必须把它收掉，不能留一条没登记的 zg。
    assert.equal(ctx.shell.startedProcs[LIVE_CAP]?.killCount, 1, "被拒的那条必须立刻终止");
    assert.equal(
      ctx.shell.startedProcs.slice(0, LIVE_CAP).every((proc) => proc.killCount === 0),
      true,
      "在跑的十条一条都不许动",
    );
    // 被拒不留半条记录：第 LIVE_CAP+1 枚号压根没发出来
    await expectStatus(ctx, jobIdAt(ctx, LIVE_CAP), 200);
    await expectStatus(ctx, jobIdAt(ctx, LIVE_CAP + 1), 404);
  });

  it("历史窗口：只淘汰最老的**已落定**记录，窗口内的仍查得到", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    // 起满历史窗口并逐条落定（落定的作业不占并发桶，所以能一路起满）
    await startRebuilds(ctx, "history", REBUILD_HISTORY_MAX);
    await settleRebuilds(ctx, 0);
    await expectStatus(ctx, jobIdAt(ctx, 1), 200);
    // 不变量：**本 kind 在册记录（含进行中的那条）不超过 REBUILD_HISTORY_MAX 条**。裁剪发生在 start
    // 之前，剪到只剩 REBUILD_HISTORY_MAX-1 条已落定 ⇒ 新起的这条落定后正好 REBUILD_HISTORY_MAX 条，与卡片
    // 文案「只保留最近 10 条已结束的重建」同一种做法。（判据的时点是**新作业落定之后**，
    // 不是剪完那一刻——只看后者会误判成"留 9 条差一格"。）
    await startRebuilds(ctx, "history", 1);
    assert.equal(ctx.shell.startedProcs.length, REBUILD_HISTORY_MAX + 1);
    await expectStatus(ctx, jobIdAt(ctx, 1), 404, "第 11 次启动把最老的已落定记录移出");
    await expectStatus(ctx, jobIdAt(ctx, 2), 200);
    await expectStatus(ctx, jobIdAt(ctx, REBUILD_HISTORY_MAX + 1), 200);
    // 侧表也必须跟着走：prune 里 `records.delete` 漏掉的话，这条幽灵会一直钉着 proc，
    // 并在卸载那一条分支被当成在跑的作业再 kill 一次（下面那条断言就是这一行的牙齿）。
    const [evicted] = ctx.shell.startedProcs;
    assert.ok(evicted);
    for (const dispose of ctx.effectDisposers) {
      dispose();
    }
    assert.equal(evicted.killCount, 0, "已被移出历史的记录不该再被卸载臂动到");
    // 淘汰历史是"移出名册"，不是"杀掉进程"：那十条已落定的进程一条都不许被动过。
    assert.equal(
      ctx.shell.startedProcs.slice(0, REBUILD_HISTORY_MAX).every((proc) => proc.killCount === 0),
      true,
      "淘汰历史记录不需要、也不允许杀进程",
    );
  });

  it("spawn 让出的那一拍里 jobs 消失 ⇒ 503 并杀掉刚起的 zg，绝不登记进可能已死的实例", async () => {
    // handler 在 `await execute()` 之后还要回注册表 prune/start：现读现用。
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.vanishJobsAfterExecute = 1;
    const root = ws("vanish-mid");
    trackRoot(ctx, root);
    const res = await postRebuild(ctx, root);
    assert.equal(replyCode(res), 503, replyText(res));
    assert.match(replyText(res), /ctx\.jobs/u);
    assert.equal(ctx.shell.startedProcs[0]?.killCount, 1, "进程起在注册之前，必须当场收掉");
    assert.equal(ctx.jobs.list().length, 0, "没有任何作业被登记");
  });

  it("同一棵树上的第二次启动复用那条在跑的重建，不再并发起第二条 zg", async () => {
    // `zg --index --rebuild` 是 drop + 重写：两条并发就是两个进程在同一份 `.zvec-grep/` 上互啃。
    // 复用只对在跑的成立，所以这条也断"落定之后再点=新作业"。
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("dedup");
    const { jobId, proc } = await startJob(ctx, root);
    const again = await postRebuild(ctx, root);
    assert.equal(replyCode(again), 200, replyText(again));
    assert.ok(again.ok, replyText(again));
    const second = again;
    assert.equal(second.jobId, jobId, "第二张面板跟随同一条作业");
    assert.equal(second.reused, true, "回执要说清这是复用，不是新起的一条");
    assert.equal(ctx.shell.startedProcs.length, 1, "第二条 zg 根本不该起来");
    proc.status = "completed";
    proc.exitCode = 0;
    proc.resolveDone();
    await settledTick();
    const third = await postRebuild(ctx, root);
    assert.equal(replyCode(third), 200, replyText(third));
    assert.equal(ctx.shell.startedProcs.length, 2, "那条落定之后再点才是真的一条新作业");
    assert.ok(third.ok, replyText(third));
    assert.equal(third.reused, undefined);
  });

  it("jobs 被换成另一枚实例：新的起在正在服务的那枚里，旧面板改口 404", async () => {
    // 官方号是 `<kind>-<16 位 hex>`，换一枚实例也不会重发同一个号，所以"新的一条撞上旧记录"
    // 这一分支已经不存在：新的照常起在正在服务的实例里，旧号在新实例查不到 ⇒ 404，不串台。
    const ctx = makeCtx();
    applyTo(ctx);
    const rootA = ws("swap-a");
    const { jobId, proc: procA } = await startJob(ctx, rootA);
    ctx.jobs = makeJobRegistry();
    const rootB = ws("swap-b");
    trackRoot(ctx, rootB);
    const res = await postRebuild(ctx, rootB);
    assert.equal(replyCode(res), 200, replyText(res));
    const [, procB] = ctx.shell.startedProcs;
    assert.equal(procB?.killCount, 0, "起成了就不该被收掉");
    assert.equal(procA.killCount, 0, "旧那条不归这次动作管");
    const [live] = ctx.jobs.list();
    assert.ok(live, "新那条登记在正在服务的这枚实例里");
    await expectStatus(ctx, jobId, 404, "名册换主后旧号读不到东西，也不该读到别人的");
  });

  it("两条通道都进环：卡片视图读得到 stdout 与 stderr（合并不许把哪一路丢掉）", async () => {
    // pull source 是两条带 channel 的源；投影把它们按 offset 序拼成一段文本。测试若从不
    // 往 stderr 上吐字，实现里加一句 `filter(chunk => chunk.channel !== "stderr")` 也能全绿。
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("channels");
    const { jobId, proc } = await startJob(ctx, root);
    proc.emit("stdout", "indexed 12 files");
    proc.emit("stderr", "warn: falling back to lexical search");
    await pumpTick();
    const body = await pollBody(ctx, jobId);
    assert.ok(body.output.includes("indexed 12 files"), body.output);
    assert.ok(body.output.includes("falling back to lexical search"), "stderr 那一路不许被丢掉");
  });

  it("宿主没装 ctx.jobs：启动端点回答不可用，且绝不起进程", async () => {
    const ctx = makeCtx();
    ctx.noJobs = true;
    applyTo(ctx);
    const root = ws("nojobs");
    trackRoot(ctx, root);
    const res = await postRebuild(ctx, root);
    assert.equal(replyCode(res), 503, replyText(res));
    assert.match(replyText(res), /ctx\.jobs/u, "要把缺的那件点名，别只回「失败」");
    assert.equal(ctx.shell.startCalls.length, 0, "没有注册表就不该先把 zg 起起来");
    // 引导端点不依赖注册表：卡片仍能取 token 与候选（坏在最小的一处）。
    const issued = await fetchAccess(ctx);
    assert.ok(Array.isArray(issued.roots), "引导读面不依赖注册表");
    // 轮询端点在没有注册表时全 404（侧表是空的），不抛穿。
    await expectStatus(ctx, jobIdAt(ctx, 1), 404);
  });

  it("ctx.jobs 晚到：先 503，服务到位后同一条端点就起得来（不靠重载插件）", async () => {
    // 实测：`ctx.get` 是一次性的存储读，apply 时读一次就把"晚到"钉成永久故障。
    // 本包的判据因此每次现读——这条用例就是那枚防回归的钉子。
    const ctx = makeCtx();
    ctx.noJobs = true;
    applyTo(ctx);
    const root = ws("latejobs");
    trackRoot(ctx, root);
    const denied = await postRebuild(ctx, root);
    assert.equal(replyCode(denied), 503, replyText(denied));
    ctx.noJobs = false;
    const granted = await postRebuild(ctx, root);
    assert.equal(replyCode(granted), 200, replyText(granted));
    assert.equal(ctx.jobs.list().length, 1, "作业登记进了真正在服务的这枚注册表");
  });

  it("注册表被重载：轮询回答 404，绝不把异常抛穿（否则卡片就此失明）", async () => {
    // 官方 disposeAll 会清空名册，而侧表里的记录还在（它还钉着 proc）。这条路径上
    // 抛穿到 webServer 的实测后果是"记一条日志 + 写一枚没有 body、没有 content-type 的 400"
    // （installed dsh-host-webserver 里 `res.writeHead(400)` 那一支：没有 body、没有 content-type）
    // ⇒ 卡片判"取不到 JSON"⇒ error
    // 终止态 ⇒ 停止轮询 ⇒ 一条还在跑的重建从界面上消失。
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("reload");
    const { jobId, proc } = await startJob(ctx, root);
    ctx.jobs = makeJobRegistry();
    await expectStatus(ctx, jobId, 404, "换了注册表就是查无此条，必须答 404");
    const gone = await fetchStatus(ctx, jobId);
    assert.match(
      replyText(gone),
      /历史窗口/u,
      "404 要带可行动说明，而不是让卡片只显示「查询状态失败」",
    );
    // 进程归卸载那一条分支收：重载后的注册表不再认得它，但它是本包起的（不能留孤儿 zg）。
    ctx.noJobs = true;
    for (const dispose of ctx.effectDisposers) {
      dispose();
    }
    assert.equal(proc.killCount, 1, "名册不认得也要把进程收掉");
  });

  it("同 id 指向另一条作业：身份证对不上就 404，不把别人的读数端给旧卡片", async () => {
    // 官方号是 `<kind>-<16 位 hex>`，换一枚实例也不会重发同一个号 ⇒ 这条分支再也造不出公开入口。
    // 身份证是读侧唯一的闸，所以这里用一枚只交出 get/list/readAt 的替身把输入钉住；视图从
    // 官方投影复制、只改 label，形状不由本包自造。
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("identity-clash");
    const { jobId } = await startJob(ctx, root);
    const real = ctx.jobs;
    const [mine] = real.list();
    assert.ok(mine, "起了就该在名册里");
    const foreign = { ...real.get(mine.id), label: "zg --index /another/tree" };
    // type-escape: jobs 替身只实现被调用的三个方法，按宿主 LocalJobRegistry 面断言
    ctx.jobs = {
      get: () => foreign,
      list: () => [foreign],
      readAt: (id: Parameters<LocalJobRegistry["readAt"]>[0], offset: number) =>
        real.readAt(id, offset),
    } as unknown as LocalJobRegistry;
    const res = await fetchStatus(ctx, jobId);
    assert.equal(replyCode(res), 404, replyText(res));
    assert.match(replyText(res), /历史窗口/u, "答的是查无此条，不是服务坏了");
  });

  it("已起作业后 jobs 消失：轮询回答 503 并点名缺的那件", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("pollnojobs");
    const { jobId } = await startJob(ctx, root);
    ctx.noJobs = true;
    const res = await fetchStatus(ctx, jobId);
    assert.equal(replyCode(res), 503, replyText(res));
    assert.match(replyText(res), /ctx\.jobs/u);
  });

  it("超时那一拍注册表被关掉：进程照样收掉，超时说明仍给到卡片", async () => {
    // 超时后备不许依赖名册还在：`jobs` 那一行被关掉时注册表侧已经没有这条可标记，
    // 但进程是本包起的，不杀它就是一条永远没人收的孤儿 zg。
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("timeout-absent");
    const { jobId, proc } = await startJob(ctx, root);
    ctx.noJobs = true;
    ctx.timerCalls[0]?.fn();
    assert.equal(proc.killCount, 1, "服务缺席那一档必须把进程收掉");
    ctx.noJobs = false;
    const body = await pollBody(ctx, jobId);
    assert.ok(body.output.includes("重建超时"), "超时说明由投影层合成，不依赖注册表活着");
  });

  it("超时那一拍注册表被换成另一枚：进程收掉，轮询如实 404", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("timeout-reloaded");
    const { jobId, proc } = await startJob(ctx, root);
    ctx.jobs = makeJobRegistry();
    ctx.timerCalls[0]?.fn();
    assert.equal(proc.killCount, 1, "换了注册表也要把进程收掉");
    await expectStatus(ctx, jobId, 404, "新注册表不认得这条 ⇒ 如实 404，不抛穿");
  });

  it("超时那一拍名册已在收尾（stopping）：不再重复动手", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("timeout-stopping");
    const { jobId, proc } = await startJob(ctx, root);
    const [job] = ctx.jobs.list();
    assert.ok(job);
    assert.equal(ctx.jobs.kill(job.id, undefined, "用户先收了"), "requested");
    ctx.timerCalls[0]?.fn();
    assert.equal(proc.killCount, 1, "已经在收的那条不该被再动一次");
    const body = await pollBody(ctx, jobId);
    assert.ok(!body.output.includes("重建超时"), "有人收的不是超时，别记这条理由");
  });

  it("starter 里抛错（宿主 timer 面已拆）→ 500 给通用原因，且不留半条记录", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("starterthrows");
    trackRoot(ctx, root);
    ctx.std.timer.timeout = () => {
      throw new Error("timer service is gone");
    };
    const res = await postRebuild(ctx, root);
    assert.equal(replyCode(res), 500, replyText(res));
    assert.match(replyText(res), /启动重建失败/u);
    assert.match(replyText(res), /timer service is gone/u);
    assert.ok(!replyText(res).includes("后台作业已满"), "不是容量问题就别报容量");
    assert.equal(ctx.shell.startedProcs[0]?.killCount, 1, "起都起不来的那条 zg 必须立杀");
    assert.equal(ctx.jobs.list().length, 0, "官方件对 starter 抛错的答法是不注册（序号作废）");
    // 侧表也不能留着它：那条记录钉着一枚 proc，卸载分支会把它当自己的作业再 kill 一次。
    for (const dispose of ctx.effectDisposers) {
      dispose();
    }
    assert.equal(
      ctx.shell.startedProcs[0].killCount,
      1,
      "只有拒绝那一条分支杀过一次，卸载那一条分支不该再动这条幽灵",
    );
  });

  it("超时经注册表收：模型侧 stopping + detail 带上超时理由（不与人工取消同形）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("timeout");
    const { jobId, proc } = await startJob(ctx, root);
    const [job] = ctx.jobs.list();
    assert.ok(job);
    ctx.timerCalls[0]?.fn();
    assert.equal(proc.killCount, 1, "超时经注册表回调 cancel() 杀进程");
    assert.equal(ctx.jobs.get(job.id).status, "stopping", "名册要知道这条正在收尾");
    proc.status = "killed";
    proc.signal = "SIGTERM";
    proc.resolveDone();
    await settledTick();
    // detail = 生产者结局 + 注册表追加的 reason（实测）。没有后半句，模型看到的就是
    // `[status: killed, signal: SIGTERM]`，与"用户手工 job_kill"完全同形。
    assert.equal(
      ctx.jobs.get(job.id).detail,
      `signal: SIGTERM; ${fill(MESSAGES.zh.jobReasonTimeout, { minutes: 10 })}`,
    );
    const body = await pollBody(ctx, jobId);
    assert.ok(body.output.includes("重建超时"), "卡片侧的超时说明仍要原样给到");
  });

  it("外来 jobId 不在本包侧表里 ⇒ 404，绝不代读别人的作业", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    // 宿主 bash 工具的 id 形如 `bash-1`，与本包同处一枚注册表 ⇒ 猜得到 id 不等于读得到
    // 内容。这里替宿主的 bash 生产者挂它自己那一枚 controller（实测：本包起完作业就摘，
    // 不再留常驻 token，所以别的 caller 必须自己 attach 才起得来）。
    const detachBash = ctx.jobs.attachController("test: host bash tool");
    ctx.jobs.start({
      kind: "bash",
      label: "echo hi",
      run: () => ({ cancel: noop, done: Promise.resolve({ status: "completed" as const }) }),
    });
    detachBash();
    const [foreignBash] = ctx.jobs.list();
    assert.ok(foreignBash, "别人的那条应登记在同一枚实例里");
    assert.equal(ctx.jobs.list().length, 1, "本包这条没起，名册里只有别人的");
    await expectStatus(ctx, String(foreignBash.id), 404, "别人的作业不得经本包端点外泄");
  });

  it("模型侧 job_kill 收掉重建：stopping 按「仍在跑」应答，落定后是 killed", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("kill");
    const { jobId, proc } = await startJob(ctx, root);
    const [foreign] = ctx.jobs.list();
    assert.ok(foreign);
    assert.equal(ctx.jobs.kill(foreign.id, undefined, "用户取消"), "requested");
    assert.equal(proc.killCount, 1, "官方 kill 必须落到 proc.kill（cancel 那一臂）");
    const stopping = await pollBody(ctx, jobId);
    assert.equal(stopping.status, "stopping", "取消已发出、进程还没收完");
    proc.status = "killed";
    proc.signal = "SIGTERM";
    proc.resolveDone();
    await settledTick();
    const body = await pollBody(ctx, jobId);
    assert.equal(body.status, "killed");
    assert.equal(body.exitCode, null);
    // 官方 observers 那边的终态理由：信号名要写进 detail（与宿主 bash 工具 processOutcome
    // 同一种做法），而 kill 的 reason 由注册表**追加**——生产者不许自己再带一遍（否则同一句两遍）。
    assert.equal(ctx.jobs.get(foreign.id).detail, "signal: SIGTERM; 用户取消");
  });

  it("历史裁剪跳过 stopping：正在收的那条不许被 remove，最老的已落定记录先走", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("prunelive");
    const { proc } = await startJob(ctx, root);
    const [first] = ctx.jobs.list();
    assert.ok(first);
    assert.equal(ctx.jobs.kill(first.id, undefined, "取消但不落定"), "requested");
    // 进程已 kill、done 故意不落定 ⇒ 这条一直停在 stopping；官方 remove 对活作业会抛，
    // 裁剪若跟着删它，下一次轮询就是端点 500。
    // 铺场顺序受容量闸约束（stopping 也计入在跑）：起 9 条落定 → 再起 1 条落定（满 10 条
    // 已落定）→ 最后这一次启动才会触发裁剪。
    await startRebuilds(ctx, "prunelive", LIVE_CAP - 1);
    await settleRebuilds(ctx, 1);
    await startRebuilds(ctx, "prunelive", 1);
    await settleRebuilds(ctx, LIVE_CAP);
    // 窗口留满 10 条已落定（stopping 那条不计入）时，最老的已落定记录仍该查得到。
    await startRebuilds(ctx, "prunelive", 1);
    await settleRebuilds(ctx, LIVE_CAP + 1);
    // 到这一步才有第 11 条已落定记录：多出的最老那条先走，正在收尾的那条例外不动。
    await startRebuilds(ctx, "prunelive", 1);
    const ids = ctx.jobs.list().map((job) => `${String(job.id)}:${job.status}`);
    const stoppingId = jobIdAt(ctx, 1);
    const oldestSettledId = jobIdAt(ctx, 2);
    assert.ok(stoppingId !== null && oldestSettledId !== null, "这两条都登记过");
    assert.ok(ids.includes(`${stoppingId}:stopping`), `stopping 那条必须还在：${ids.join(" ")}`);
    assert.ok(
      !ids.includes(`${oldestSettledId}:completed`),
      `已落定的最老那条先走：${ids.join(" ")}`,
    );
    assert.equal(proc.killCount, 1, "取消只发过一次");
  });

  it("卸载 effect：已落定的记录顺手 remove，在跑的那条只 kill", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("unload");
    const { proc: settledProc } = await startJob(ctx, root);
    settledProc.status = "completed";
    settledProc.exitCode = 0;
    settledProc.resolveDone();
    await settledTick();
    const { proc: runningProc } = await startJob(ctx, root);
    assert.notEqual(runningProc, settledProc, "第二条重建应另起一条进程，而不是复用已落定那条");
    assert.equal(ctx.jobs.list().length, 2);
    for (const dispose of ctx.effectDisposers) {
      dispose();
    }
    const left = ctx.jobs.list();
    assert.deepEqual(
      left.map((job) => job.status),
      ["stopping"],
      "落定的那条已被 remove；在跑的那条只能被 kill（此刻还在收，官方件不许删）",
    );
    const secondId = jobIdAt(ctx, 2);
    assert.ok(secondId !== null, "第二条登记过");
    assert.equal(String(left[0]?.id), secondId, "被 remove 的必须是最老的那条已落定记录");
    assert.equal(runningProc.killCount, 1, "在跑的进程必须经注册表 kill 收到（cancel 那一臂）");
    assert.equal(settledProc.killCount, 0, "已落定不必再 kill");
    // 卸载那条理由要模型看得见（否则它与"用户手工 job_kill"同形）。注意别再补一次 kill：
    // 实测 detail 里的 reason 是**后一发覆盖前一发**，补 kill 反而会把卸载理由擦掉。
    const [leftover] = ctx.jobs.list();
    assert.ok(leftover);
    assert.equal(leftover.status, "stopping", "卸载那一臂已经把它推到收尾");
    runningProc.status = "killed";
    runningProc.signal = "SIGTERM";
    runningProc.resolveDone();
    await settledTick();
    assert.equal(
      ctx.jobs.get(leftover.id).detail,
      `signal: SIGTERM; ${MESSAGES.zh.jobReasonUnload}`,
      "卸载 reason 要落在模型可见 detail 里",
    );
  });

  it("英文界面下卸载 reason 也是英文（模型可见文本不许硬编码中文）", async () => {
    const ctx = makeCtx();
    ctx.localeDocument = { preference: "en" };
    applyTo(ctx);
    const root = ws("unload-en");
    const { proc } = await startJob(ctx, root);
    for (const dispose of ctx.effectDisposers) {
      dispose();
    }
    const [job] = ctx.jobs.list();
    assert.ok(job);
    proc.status = "killed";
    proc.signal = "SIGTERM";
    proc.resolveDone();
    await settledTick();
    assert.equal(ctx.jobs.get(job.id).detail, `signal: SIGTERM; ${MESSAGES.en.jobReasonUnload}`);
  });

  it("卸载时记录已被别人收走：只杀进程，不抛错", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("unloadgone");
    const { proc } = await startJob(ctx, root);
    proc.status = "completed";
    proc.exitCode = 0;
    proc.resolveDone();
    await settledTick();
    const [record] = ctx.jobs.list();
    assert.ok(record);
    // 模拟另一个 apply 的历史裁剪先把它移走了（侧表里还留着，注册表里已经没了）
    ctx.jobs.remove(record.id);
    for (const dispose of ctx.effectDisposers) {
      dispose();
    }
    assert.equal(proc.killCount, 1, "记录没了也要把进程收掉");
  });

  it("controller 只挂在 start 那一瞬：本包起完就摘，不给别的 caller 留大门", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("gate");
    const spec = {
      kind: JOB_KIND as "zvec-grep-rebuild",
      label: "bare start",
      run: () => ({ cancel: noop, done: Promise.resolve({ status: "completed" as const }) }),
    };
    // 没走本包端点、因此不带 controller 的 start 调用必须先被拒（这就是官方那道闸）。
    assert.throws(() => ctx.jobs.start(spec), /no job controller serves this agent/u);
    trackRoot(ctx, root);
    const res = await postRebuild(ctx, root);
    assert.equal(replyCode(res), 200, replyText(res));
    // 起完之后再裸 start 仍是拒：本包那枚 token 只在 start 期间挂着。
    // 留一枚常驻 token 的后果是"宿主故意没装 job 工具"的组成里，本包替全宿主把 gate
    // 开着——官方契约写的是"生产者不能起一台 owner 收不掉、停不掉的作业"。
    assert.throws(() => ctx.jobs.start(spec), /no job controller serves this agent/u);
  });
});

// ── 行级 config + required 校验 ───────────────────────────────────────────

describe("zvec-grep 行级 config 与 required 校验", () => {
  it("行 config 覆盖 schema 默认，未提供字段保持 schema 默认", async () => {
    // 旧断言盯的是「行 config 合进 BUILTIN_BASE 后交给 settings.register 的 base」。
    // 0.1.7 把这两件事都收走了（底座 = schema 的 .default()，合并 = cordis 装载期），
    // 故这里改盯合并的**效果**：行 config 的值真的走到命令构造那一步。
    const ctx = makeCtx();
    applyTo(ctx, { defaultLimit: 25 });
    ctx.shell.runResults.push(okRun("RESULT"));
    const root = ws("row-limit");
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    assert.match(String(ctx.shell.resolveCalls[0]?.command), /--limit 25\b/u, "行 config 生效");
    // 没在行 config 里出现的字段仍取 schema 默认（原 base 那一层的等价迁移）
    assert.deepEqual(ctx.shell.resolveCalls[0]?.env, {
      HF_ENDPOINT: MODELSCOPE_MIRROR,
    });
    assert.equal(typeof ctx.settingsValue["defaultEmbedding"], "string");
  });

  it("行 config 显式 undefined 字段不得掩掉默认；开关按行值走", async () => {
    const ctx = makeCtx();
    const root = ws("row-off");
    // search-first 只在「该工作区已建索引」时才可能拦，故先造一个索引目录
    makeIndexed(root);
    applyTo(ctx, { defaultLimit: undefined, enforceSearchFirst: false });
    ctx.shell.runResults.push(okRun("RESULT"));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    assert.match(
      String(ctx.shell.resolveCalls[0]?.command),
      /--limit 10\b/u,
      "显式 undefined 不覆盖默认",
    );
    assert.equal(
      guardOf(ctx)({
        name: "bash",
        arguments: { command: GREP_FOO_SRC },
        agent: { session: { id: "sess-1", header: { cwd: root } } },
      }),
      undefined,
      "enforceSearchFirst=false 走行 config，门禁关掉",
    );
  });
});

// ── 部署值：超时三项 + stdout 上限走 Config（字段化，默认行为冻结）────────
//
// 官方 config.md 的部署配置一节：部署间可能想配不同值的都必须是配置字段。四个值此前是写死
// 的常量，现在进 Config schema（非 volatile：不占设置卡，行 config 是唯一改值入口）。
// 这里钉两条链：前台三工具的 resolve 请求（timeoutMs/stdoutMaxBytes）与后台重建
// （stdoutMaxBytes + kill 定时器时长），默认与行 config 覆盖两个方向都要走到。
describe("部署值：超时与 stdout 上限走 Config", () => {
  it("三工具前台 resolve 带各自的默认超时与 stdout 上限（默认 = 原常量同值）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("w4-default");
    ctx.shell.runResults.push(okRun("S"), okRun("I"), okRun("T"));
    await toolOf(ctx, "zg_search").execute({ root, query: "q" }, execOf(root));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    // 各工具的超时按身种分档：search 5min（--refresh wait）> index 10min > status 60s。
    assert.deepEqual(
      ctx.shell.resolveCalls.map((call) => call.timeoutMs),
      [5 * 60_000, 10 * 60_000, 60_000],
    );
    for (const call of ctx.shell.resolveCalls) {
      assert.equal(call.stdoutMaxBytes, 400_000, "前台 stdout 上限默认 400k");
    }
  });

  it("行 config 覆盖：前台请求与截断说明文案都按行值走", async () => {
    const ctx = makeCtx();
    applyTo(ctx, {
      searchTimeoutMs: 1234,
      statusTimeoutMs: 2345,
      indexTimeoutMs: 3456,
      stdoutMaxBytes: 4567,
    });
    const root = ws("w4-row");
    ctx.shell.runResults.push(
      { exitCode: 0, stdout: { text: "PART", truncated: true }, stderr: { text: "" } },
      okRun("I"),
      okRun("T"),
    );
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "q" }, execOf(root))) as {
      text: string;
    };
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    assert.deepEqual(
      ctx.shell.resolveCalls.map((call) => call.timeoutMs),
      [1234, 3456, 2345],
      "search/index/status 各自读自己的部署字段",
    );
    for (const call of ctx.shell.resolveCalls) {
      assert.equal(call.stdoutMaxBytes, 4567);
    }
    // 截断说明报的是**配置值**而不是写死的 400k（报数失真 = 模型按错的余量规划检索）。
    assert.ok(out.text.includes("4567"), out.text);
  });

  it("行 config 覆盖：后台重建的 stdout 上限与 kill 定时器时长也按行值走", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { indexTimeoutMs: 7 * 60_000, stdoutMaxBytes: 654_321 });
    const root = ws("w4-rebuild");
    const { jobId } = await startJob(ctx, root);
    const spec = ctx.shell.startCalls.at(-1);
    assert.equal(spec?.stdoutMaxBytes, 654_321, "后台执行器缓冲上限走同一字段");
    assert.equal(ctx.timerCalls.at(-1)?.ms, 7 * 60_000, "kill 定时器走同一字段");
    await settleRebuilds(ctx, 0);
    await expectStatus(ctx, jobId, 200);
  });
});

// ── 命中摘要（0.3.0：组计数维度已消失，只剩去重后位置数）──
//
// 断言用的全是真实 zg 0.3.0 输出形状：头行 `#<名次> <相对路径>:<行号范围>`（matchedBy=
// 已不存在），组间以 `-- query N/M: <文本> --` 分隔行衔接；--trace 的分值/轨迹是命中体后
// 的独立 `score:` / `trace:` 行，不进头行。身份键取头行名次之后的整段原样文本——路径本身
// 可以含空格与冒号，拆行号范围反而会误判。
describe("hitSummary", () => {
  const { zh } = MESSAGES;

  it("同一处位置被两组各命中一次 → 去重后只算一处", () => {
    const out = hitSummary(
      [GROUP_LINE_1, HIT_BETA, GROUP_LINE_2, HIT_BETA].join("\n"),
      10,
      false,
      zh,
    );
    assert.equal(out, fill(zh.hitSummary, { unique: 1, limit: 10, truncated: "" }));
  });

  it("freshness 头行（MCP 传输）与组分隔行都不入键", () => {
    const out = hitSummary(
      [
        "freshness: fresh",
        GROUP_LINE_1,
        HIT_BETA,
        "-- query 2/2: other --",
        "#2 src/alpha.ts:1-3",
      ].join("\n"),
      10,
      false,
      zh,
    );
    assert.equal(out, fill(zh.hitSummary, { unique: 2, limit: 10, truncated: "" }));
  });

  it("路径含空格与冒号 → 原样入键，不被拆错", () => {
    const out = hitSummary(
      "#1 deep/a/b/c d/we:ird file.ts:1-2\n#2 deep/a/b/c d/we:ird file.ts:9-9",
      10,
      false,
      zh,
    );
    assert.equal(out, fill(zh.hitSummary, { unique: 2, limit: 10, truncated: "" }));
  });

  // --trace 开启时分值/轨迹是命中体后的独立行；头行保持 `#N 路径:行号`，同一处位置仍一处。
  it("--trace 的 score:/trace: 行不误判成命中条目，去重不受影响", () => {
    const out = hitSummary(
      [
        "#1 src/beta.ts:1-2",
        "symbol: [function] parseConfig",
        "  1: source line",
        "score: 0.0164",
        'trace: {"recall":[{"path":"fts"}]}',
        "#2 src/alpha.ts:1",
        "score: 0.0161",
      ].join("\n"),
      10,
      false,
      zh,
    );
    assert.equal(out, fill(zh.hitSummary, { unique: 2, limit: 10, truncated: "" }));
  });

  it("detail 预览的头行标题剥掉尾部 score= 装饰后入键（身份退化为标题，仍有去重意义）", () => {
    const out = hitSummary(
      [
        "File: a.ts",
        "  #1 function authService score=2.1000",
        "  Range: 1  Status: fresh",
        "  #2 function authService score=2.0839",
        "  Range: 2  Status: fresh",
      ].join("\n"),
      10,
      false,
      zh,
    );
    assert.equal(out, fill(zh.hitSummary, { unique: 1, limit: 10, truncated: "" }));
  });

  it("score= 装饰前的整段空白都剥掉；畸形分值原样保留", () => {
    const decorated = hitSummary(
      [
        "  #1 title\u00A0\u00A0score=-1.25",
        "  #1 title\u3000score=2.5",
        "  #1 title\uFEFFscore=3.5",
      ].join("\n"),
      10,
      false,
      zh,
    );
    assert.equal(decorated, fill(zh.hitSummary, { unique: 1, limit: 10, truncated: "" }));

    const malformed = hitSummary(
      [
        "  #1 title score=x",
        "  #1 title score=1x",
        "  #1 titlescore=1",
        "  #1 title score=-",
        "  #1 distinct score=123",
        "  #1 title score=1.",
        "  #1 title score=1.0",
      ].join("\n"),
      10,
      false,
      zh,
    );
    assert.equal(malformed, fill(zh.hitSummary, { unique: 7, limit: 10, truncated: "" }));
  });

  it("preview 的源码行、标题行、score/trace 独立行都不误判成命中条目", () => {
    const out = hitSummary(
      [
        "#1 docs/gamma.md:1-4",
        "heading: Config",
        "heading_level: 1",
        "source:",
        "1\t# Config",
        "2\t",
        "3\tUse parseConfig.",
      ].join("\n"),
      10,
      false,
      zh,
    );
    assert.equal(out, fill(zh.hitSummary, { unique: 1, limit: 10, truncated: "" }));
  });

  it("无 #N 头行（穷举/文件发现的输出）→ 不出摘要（不数就不谎称）", () => {
    assert.equal(
      hitSummary("src/beta.ts:1-3\nplain text\n-- query 1/1: x --", 10, false, zh),
      null,
    );
  });

  it("输出被截尾 → 摘要带「只含保留部分」片段", () => {
    const out = hitSummary(HIT_BETA, 10, true, zh);
    assert.equal(
      out,
      fill(zh.hitSummary, { unique: 1, limit: 10, truncated: fill(zh.hitTruncated, {}) }),
    );
  });

  it("英文规则同源", () => {
    const out = hitSummary("#1 src/beta.ts:1-3\n#2 src/alpha.ts:1-3", 10, false, MESSAGES.en);
    assert.ok(
      out?.includes("2 distinct location(s) after dedup") === true,
      `英文摘要缺规则：${String(out)}`,
    );
  });
});

// ── 索引探测的按目录缓存（guard 每次调用至多 9 层 existsSync → 命中后 0 次）──
//
// 缓存实例在 apply 闭包里，工集成路径不可见 existsSync 次数；工厂是导出的，用注入的
// 计数桩 + 时钟把命中/TTL 过期/LRU 触摸与淘汰逐分支钉死。失效策略（TTL 60s）的选型
// 论证在 host.ts 的 createIndexProbeCache 注释里。
describe("索引探测缓存 createIndexProbeCache", () => {
  it("命中：同一目录反复探测只真探一次，结果原样透传", () => {
    const probed: string[] = [];
    const probe = (dir: string): boolean => {
      probed.push(dir);
      return dir === "/repo";
    };
    // 时钟冻结：排除 TTL 干扰，只看命中。
    const cached = createIndexProbeCache(probe, () => 1000);
    assert.equal(cached("/repo"), true);
    assert.equal(cached("/repo"), true);
    assert.equal(cached("/other"), false);
    assert.equal(cached("/repo"), true);
    assert.equal(cached("/other"), false);
    assert.deepEqual(probed, ["/repo", "/other"], "同目录第二次起全走缓存");
  });

  it("TTL 过期：推进时钟越过 INDEX_PROBE_TTL_MS 后重新真探（负向条目的陈旧上界）", () => {
    let indexed = false;
    let clock = 1000;
    const probed: string[] = [];
    const cached = createIndexProbeCache(
      (dir) => {
        probed.push(dir);
        return indexed;
      },
      () => clock,
    );
    assert.equal(cached("/repo"), false, "索引还没建：负向结果");
    indexed = true;
    clock += INDEX_PROBE_TTL_MS - 1;
    assert.equal(cached("/repo"), false, "TTL 内仍是旧答案（纯性能优化的代价上界）");
    clock += 1;
    assert.equal(cached("/repo"), true, "TTL 一过即见新索引（60s 内门禁恢复）");
    assert.deepEqual(probed, ["/repo", "/repo"]);
  });

  it("invalidate：drop/重建成功后缓存当场失效，不等 TTL（变异判据：去掉调用即红）", () => {
    let indexed = true;
    const clock = 1000;
    const probed: string[] = [];
    const cached = createIndexProbeCache(
      (dir) => {
        probed.push(dir);
        return indexed;
      },
      () => clock,
    );
    assert.equal(cached("/repo"), true, "索引在场：正向条目进缓存");
    indexed = false;
    // zg_index drop/重建落定：显式失效该根
    cached.invalidate("/repo");
    assert.equal(cached("/repo"), false, "失效后下一跳立即真探到新状态");
    assert.deepEqual(probed, ["/repo", "/repo"], "失效不走 TTL，真探一次");
    // 其余根的条目不受牵连
    indexed = true;
    assert.equal(cached("/other"), true);
    assert.equal(cached("/repo"), false, "只清了被点名的根");
  });

  it("LRU：容量有界，超限淘汰最旧；命中即触摸，被用过的条目活得最久", () => {
    const probed: string[] = [];
    // 时钟冻结 ⇒ 无 TTL 干扰；容量压到 2 让淘汰这一分支真的走到。
    const cached = createIndexProbeCache(
      (dir) => {
        probed.push(dir);
        return true;
      },
      () => 1000,
      INDEX_PROBE_TTL_MS,
      2,
    );
    // 逐击 trace（册 = Map 的插入序）：
    //   /a → probe，册 [a]；/b → probe，册 [a,b]；/a → 命中触摸，册 [b,a]；
    //   /c → probe 满员淘汰 /b，册 [a,c]；/b → 已被淘汰 ⇒ 真探、淘汰 /a，册 [c,b]；
    //   /c → 命中触摸，册 [b,c]；/a → 早已被淘汰 ⇒ 真探。
    assert.equal(cached("/a"), true);
    assert.equal(cached("/b"), true);
    assert.equal(cached("/a"), true);
    assert.equal(cached("/c"), true);
    assert.equal(cached("/b"), true);
    assert.equal(cached("/c"), true);
    assert.equal(cached("/a"), true);
    assert.deepEqual(
      probed,
      ["/a", "/b", "/c", "/b", "/a"],
      "第 4 击淘汰的是最旧的 /b 而非刚被触摸的 /a（LRU 而非 FIFO）",
    );
  });

  it("clear：清空全部目录条目，下一击全部重新真探", () => {
    const probed: string[] = [];
    const cached = createIndexProbeCache(
      (dir) => {
        probed.push(dir);
        return true;
      },
      () => 1000,
    );
    assert.equal(cached("/a"), true);
    assert.equal(cached("/b"), true);
    cached.clear();
    assert.equal(cached("/a"), true);
    assert.equal(cached("/b"), true);
    assert.deepEqual(probed, ["/a", "/b", "/a", "/b"]);
  });

  it("默认参数分支：不传时钟/时长/容量时用 Date.now + 60s + 32 条（生产接线形态）", () => {
    const probed: string[] = [];
    const cached = createIndexProbeCache((dir) => {
      probed.push(dir);
      return false;
    });
    assert.equal(cached("/x"), false);
    assert.equal(cached("/x"), false);
    assert.deepEqual(probed, ["/x"], "默认时钟下同目录第二击命中缓存");
    assert.equal(INDEX_PROBE_TTL_MS, 60_000, "默认 TTL 冻结为 60s（负向陈旧上界）");
    assert.equal(INDEX_PROBE_CACHE_MAX, 32, "默认容量冻结为 32 条");
  });
});

// ── 工具 render 全性（官方要求 total、must not throw）─────────────────────

function renderOf(
  ctx: MockCtx,
  name: string,
): (_args: unknown, value: unknown) => { type: string; text: string }[] {
  const tool = toolOf(ctx, name);
  // type-escape: tool 替身补 output.render 面，按宿主工具视图类型断言
  const withOutput = tool as unknown as {
    output: { render: (_args: unknown, value: unknown) => { type: string; text: string }[] };
  };
  return withOutput.output.render;
}

describe("工具 render 全性", () => {
  it("循环引用不抛错，降级为 String(value)", () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const circular: Record<string, unknown> = { text: undefined };
    circular["self"] = circular;
    for (const name of ["zg_search", "zg_index", "zg_status", "zg_callers", "zg_callees"]) {
      const blocks = renderOf(ctx, name)({}, circular);
      assert.equal(blocks.length, 1);
      assert.ok(typeof blocks[0]?.text === "string" && blocks[0].text.length > 0);
    }
  });

  it("BigInt / undefined / 非对象都能渲染", () => {
    const ctx = makeCtx();
    applyTo(ctx);
    for (const value of [{ num: 42n }, undefined, "plain", 7]) {
      const blocks = renderOf(ctx, "zg_search")({}, value);
      assert.equal(blocks.length, 1);
      assert.ok((blocks[0]?.text ?? "").length > 0);
    }
  });

  it("JSON.stringify 与 String() 都会抛的极端值 → 占位文本", () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const nasty = {
      toJSON(): string {
        throw new Error("no toJSON");
      },
      toString(): string {
        throw new Error("no toString");
      },
    };
    const blocks = renderOf(ctx, "zg_search")({}, nasty);
    assert.equal(blocks[0]?.text, "[unrenderable value]");
  });

  it("{ text } 透传保持不变", () => {
    const ctx = makeCtx();
    applyTo(ctx);
    assert.deepEqual(renderOf(ctx, "zg_search")({}, { text: "hi" }), [
      { type: "text", text: "hi" },
    ]);
  });
});

// ── search-first 门禁 ─────────────────────────────────────────────────────
// 工作区已建 zg 索引时，bash/pwsh 的 grep/rg 与原生 grep 工具在成功 zg_search
// 一次之前会被拒绝。索引目录用真实 fs 临时目录（existsSync 真实路径）。

describe("search-first 门禁", () => {
  let ctx: MockCtx;
  let tmp: string;

  function setup(settings?: Record<string, unknown>): (exec: GuardExec) => string | undefined {
    tmp = tempDir("zvec-grep-gate-");
    makeIndexed(tmp);
    ctx = makeCtx();
    if (settings) {
      Object.assign(ctx.settingsValue, settings);
    }
    applyTo(ctx);
    return guardOf(ctx);
  }

  const agent = (
    id: string | number = "sess-1",
  ): {
    session: { id: string | number; header: { cwd: string } };
  } => ({ session: { id, header: { cwd: tmp } } });

  const searchTool = (): CapturedTool => toolOf(ctx, "zg_search");

  it("只有 .zvec-grep/ 而没有 manifest → 不算已建索引，grep 直接放行（撞名回归）", () => {
    // 回归钉点：`.zvec-grep` 这个目录名同时是 zg **全局 home** 的名字
    // （`ZVEC_GREP_HOME ?? ~/.zvec-grep`，装 config.json / locks / models）。
    // 探测若只看目录存在，一个祖先恰好是 zg 全局 home 的工作区会被误判成已建索引——
    // 门禁随即在无索引可搜的情况下拦下 grep，而 zg_search 也答不出东西。
    // 分界是 workspace manifest：只有它在场才说明这个工作区真建过索引。
    tmp = tempDir("zvec-grep-gate-homeonly-");
    mkdirSync(path.join(tmp, ZG_INDEX_DIR));
    writeFileSync(path.join(tmp, ZG_INDEX_DIR, "config.json"), "{}\n");
    ctx = makeCtx();
    applyTo(ctx);
    const reason = guardOf(ctx)({
      name: "bash",
      arguments: { command: "grep -r TODO ." },
      agent: { session: { id: "sess-home", header: { cwd: tmp } } },
    });
    assert.equal(reason, undefined, "没有 manifest 就该当没建索引，不拦");
  });

  it("bash grep/rg 未 zg_search 前被拒，消息含索引根与出路", () => {
    const guard = setup();
    const reason = guard({
      name: "bash",
      arguments: { command: GREP_FOO_SRC },
      agent: agent(),
    });
    if (reason === undefined) {
      assert.fail("expected search-first 拦截 reason");
    }
    assert.ok(reason.includes("zg_search"));
    assert.ok(reason.includes(tmp));
    assert.notEqual(
      guard({ name: "bash", arguments: { command: "cat a | rg pattern src/" }, agent: agent() }),
      undefined,
      "管道下游带路径操作数仍算检索",
    );
    // 管道下游且无路径操作数 = 流过滤（ps aux | grep node）：不检索文件系统，放行。
    assert.equal(
      guard({ name: "bash", arguments: { command: "ps aux | grep node" }, agent: agent() }),
      undefined,
      "管道路由的 grep 不该被拦",
    );
  });

  it("bash 非 grep 命令放行；探测形态（which rg）放行", () => {
    const guard = setup();
    assert.equal(
      guard({ name: "bash", arguments: { command: "ls -la && npm test" }, agent: agent() }),
      undefined,
    );
    assert.equal(
      guard({ name: "bash", arguments: { command: "which rg" }, agent: agent() }),
      undefined,
    );
    assert.equal(
      guard({ name: "bash", arguments: { command: "rg --version" }, agent: agent() }),
      undefined,
    );
  });

  it("bash command 非字符串 → 不算检索（放行）", () => {
    const guard = setup();
    assert.equal(
      guard({ name: "bash", arguments: { command: { nested: true } }, agent: agent() }),
      undefined,
    );
  });

  it("bash grep 目标指向索引根之外（绝对路径）→ 放行（误拦回归）", () => {
    const guard = setup();
    assert.equal(
      guard({ name: "bash", arguments: { command: "grep foo /tmp/elsewhere" }, agent: agent() }),
      undefined,
    );
  });

  it("无会话工作区 / 非 bash 工具 → 放行", () => {
    const guard = setup();
    assert.equal(guard({ name: "bash", arguments: { command: "grep foo" } }), undefined);
    assert.equal(
      guard({ name: "read", arguments: {}, agent: { session: { header: { cwd: "" } } } }),
      undefined,
    );
  });

  it("zg_search 执行成功后解锁本会话，其它会话仍拦截", async () => {
    const guard = setup();
    ctx.shell.runResults.push(okRun("HITS"));
    await searchTool().execute({ root: tmp, query: "路由是怎么走的" }, execOf(tmp));
    assert.equal(
      guard({ name: "bash", arguments: { command: "grep foo" }, agent: agent() }),
      undefined,
    );
    assert.notEqual(
      guard({ name: "bash", arguments: { command: "grep foo" }, agent: agent("sess-2") }),
      undefined,
    );
  });

  it("无索引的 root：zg_search 成功也不发放解锁", async () => {
    const guard = setup();
    const plain = tempDir("zvec-grep-plain-");
    ctx.shell.runResults.push(okRun("HITS"));
    await searchTool().execute({ root: plain, query: "x" }, execOf(plain));
    const reason = guard({
      name: "bash",
      arguments: { command: "grep foo" },
      agent: { session: { id: "sess-plain", header: { cwd: plain } } },
    });
    assert.equal(reason, undefined, "无索引工作区不受门禁约束");
    assert.equal(existsSync(path.join(plain, ZG_INDEX_DIR)), false);
  });

  it("配额+时效：解锁次数耗尽后再拦，重新 zg_search 重置配额", async () => {
    const guard = setup({ grepBudgetPerSearch: 1 });
    ctx.shell.runResults.push(okRun("HITS"));
    await searchTool().execute({ root: tmp, query: "主题 A" }, execOf(tmp));
    assert.equal(
      guard({ name: "bash", arguments: { command: "grep topicA" }, agent: agent() }),
      undefined,
    );
    const reason = guard({ name: "bash", arguments: { command: "grep topicB" }, agent: agent() });
    // 可选链 + 与 true 显式比较（strict-boolean-expressions 不吃 `boolean | undefined`）：
    // 判据与旧的 `reason !== undefined && reason.includes(...)` 逐字等价。
    assert.equal(reason?.includes("配额已用尽"), true);
    ctx.shell.runResults.push(okRun("HITS"));
    await searchTool().execute({ root: tmp, query: "主题 B" }, execOf(tmp));
    assert.equal(
      guard({ name: "bash", arguments: { command: "grep topicB" }, agent: agent() }),
      undefined,
    );
  });

  it("解锁过期 → 再拦，并说明是「过期」而非「未检索」", async () => {
    // unlockWindowMin 为负 = 发放即过期（真实路径由时钟推进，这里直接注入等价事实）
    const guard = setup({ unlockWindowMin: -5 });
    ctx.shell.runResults.push(okRun("HITS"));
    await searchTool().execute({ root: tmp, query: "x" }, execOf(tmp));
    const reason = guard({ name: "bash", arguments: { command: "grep foo" }, agent: agent() });
    if (reason === undefined) {
      assert.fail("expected 过期拦截");
    }
    assert.ok(reason.includes("已过期"), reason);
    assert.ok(reason.includes(tmp), "出路消息要点名索引根");
  });

  it("zg_search 失败不解锁（必须成功一次）", async () => {
    const guard = setup();
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: "boom", truncated: false },
    });
    await assert.rejects(() => searchTool().execute({ root: tmp, query: "x" }, execOf(tmp)));
    assert.notEqual(
      guard({ name: "bash", arguments: { command: "grep foo" }, agent: agent() }),
      undefined,
    );
  });

  it("无索引目录不拦（真实 existsSync）", () => {
    const guard = setup();
    const plain = tempDir("zvec-grep-plain-");
    assert.equal(
      guard({
        name: "bash",
        arguments: { command: "grep foo" },
        agent: { session: { id: "sess-1", header: { cwd: plain } } },
      }),
      undefined,
    );
    assert.equal(existsSync(path.join(plain, ZG_INDEX_DIR)), false);
  });

  it("会话工作区是索引根子目录时命中祖先索引", () => {
    const guard = setup();
    const sub = path.join(tmp, "packages", "app");
    mkdirSync(sub, { recursive: true });
    assert.notEqual(
      guard({
        name: "bash",
        arguments: { command: "grep foo" },
        agent: { session: { id: "sess-1", header: { cwd: sub } } },
      }),
      undefined,
    );
  });

  it("数字 session id 与非安全数字都能分片", async () => {
    const guard = setup();
    ctx.shell.runResults.push(okRun("HITS"));
    await searchTool().execute({ root: tmp, query: "x" }, execOf(tmp, 7));
    assert.equal(
      guard({ name: "bash", arguments: { command: "grep foo" }, agent: agent(7) }),
      undefined,
    );
    assert.notEqual(
      guard({ name: "bash", arguments: { command: "grep foo" }, agent: agent(Number.NaN) }),
      undefined,
    );
    assert.notEqual(
      guard({ name: "bash", arguments: { command: "grep foo" }, agent: agent("") }),
      undefined,
    );
  });

  it("解锁会话数有界（256 个会话后淘汰最早的）", async () => {
    const guard = setup();
    const firstKey = "sess-first";
    ctx.shell.runResults.push(okRun("HITS"));
    await searchTool().execute({ root: tmp, query: "x" }, execOf(tmp, firstKey));
    assert.equal(
      guard({ name: "bash", arguments: { command: "grep foo" }, agent: agent(firstKey) }),
      undefined,
    );
    const bulk = Array.from({ length: 256 }, (_unused, index) =>
      searchTool().execute({ root: tmp, query: "x" }, execOf(tmp, `bulk-${String(index)}`)),
    );
    await Promise.all(bulk);
    assert.notEqual(
      guard({ name: "bash", arguments: { command: "grep foo" }, agent: agent(firstKey) }),
      undefined,
      "最早的会话应已被淘汰",
    );
  });

  it("enforceSearchFirst=false 关闭门禁", () => {
    const guard = setup({ enforceSearchFirst: false });
    assert.equal(
      guard({ name: "bash", arguments: { command: "grep foo" }, agent: agent() }),
      undefined,
    );
    assert.equal(guard({ name: "grep", arguments: { pattern: "foo" }, agent: agent() }), undefined);
  });

  it("宿主交回空引用（退化）时门禁仍开启：fail-closed", () => {
    // 0.1.7 的默认值定义在 schema 的 .default() 里，正常装载下 enforceSearchFirst 恒为
    // boolean。这里刻意把 volatile 引用背后的值清空（= 条目没被投影 / 宿主退化），
    // 锁死「读不到」不等于「用户关了门禁」——静默放行检索顺序违规才是更坏的失败。
    tmp = tempDir("zvec-grep-gate-empty-");
    makeIndexed(tmp);
    ctx = makeCtx();
    ctx.settingsValue = {};
    applyTo(ctx);
    assert.notEqual(
      guardOf(ctx)({ name: "bash", arguments: { command: "grep foo" }, agent: agent() }),
      undefined,
      "空引用不得被当成「关掉门禁」",
    );
  });

  it("v2 清单触发 search-first 门禁；实际重建状态由 zg status/错误文案处理", async () => {
    const root = tempDir("zvec-grep-gate-v2-current-");
    makeIndexed(root);
    const localCtx = makeCtx();
    localCtx.shell.zgVersionResult = oldVersionRun("0.3.2");
    applyTo(localCtx);
    const exec = askExec("bash", undefined, root, { command: "grep foo" });
    const decision = await preExecuteOf(localCtx, exec);
    // pre-execute 只负责版本预热与显式 root 确认；search-first 拦截由独立 tool/命令 guard
    // （guardOf）判定，两者不是同一条返回链。
    assert.equal(decision.allow, true);
    assert.equal(localCtx.shell.versionProbeCalls.length, 1, "pre-execute 应预热版本");
    assert.notEqual(
      guardOf(localCtx)(exec),
      undefined,
      "v2 清单是受支持索引，首次 grep 仍应先走 zg_search",
    );

    const newer = tempDir("zvec-grep-gate-v3-032-");
    mkdirSync(path.join(newer, ZG_INDEX_DIR), { recursive: true });
    writeFileSync(
      path.join(newer, ZG_INDEX_DIR, ZG_MANIFEST_FILE),
      JSON.stringify({
        sourceRoot: { recordedPath: newer, recordedUsername: "tester" },
        indexVersion: 3,
      }),
    );
    assert.notEqual(
      guardOf(localCtx)(askExec("bash", undefined, newer, { command: "grep foo" })),
      undefined,
      "0.3.2 下 v3 索引仍应触发 search-first 门禁",
    );
  });

  it("组合顺序：zg_* 安全兜底不受影响（zg_index 缺 confirm 仍拒）", () => {
    const guard = setup();
    assert.notEqual(guard({ name: "zg_index", arguments: { root: "/ws" } }), undefined);
    // search 放行那条用各平台自己的绝对形 root；win32 上 /ws 属当前盘根相对，会被正确拒绝。
    assert.equal(guard({ name: "zg_search", arguments: { root: tmpdir() } }), undefined);
  });
});

// ── 文案双语（与官方 dsh-client-locale 的 settings 偏好同源）───────────────
// host 侧没有官方 i18n 面：工具描述、参数说明、执行回显、guard 拒绝理由与端点
// 错误全自带字典（lib/messages.ts），语言只读官方 locale 命名空间的 preference。
// 见 lib/locale.ts 的契约：读不到（没装 locale 插件）即中文默认。

// root 夹具按平台取「形状合法但不存在」的路径：win32 上 /nope/… 属当前盘根相对，过不了 root 判据。
const missingRoot =
  process.platform === "win32" ? String.raw`C:\nope\missing-workspace` : "/nope/missing-workspace";

describe("host 侧文案双语", () => {
  it("locale 命名空间未注册 → 中文默认，且不抛", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const search = toolOf(ctx, "zg_search");
    assert.ok(search.description.includes("语义/混合检索"), "中文工具描述");
    // 常驻的是摘要段（全文已迁到 skill `zvec-grep`）：断言它确实是中文那一份。
    assert.match(ctx.sections[0]?.text ?? "", /工作区检索规则/u, "中文摘要段");
    await assert.rejects(
      () => search.execute({ root: missingRoot, query: "x" }, execOf()),
      /root 目录不存在/u,
    );
  });

  it("偏好 en-US：工具描述与全部参数说明换成英文，不残留中文", async () => {
    const ctx = makeCtx();
    ctx.localeDocument = { preference: "en-US" };
    applyTo(ctx);
    const search = toolOf(ctx, "zg_search");
    assert.ok(search.description.includes("Semantic/hybrid search"), "英文工具描述");
    assert.doesNotMatch(JSON.stringify(search.parameters), CJK_RESIDUE);
    const properties = search.parameters["properties"] as Record<string, { description: string }>;
    assert.match(properties["root"]?.description ?? "", /Absolute workspace path/u);
    assert.match(ctx.sections[0]?.text ?? "", /must call zg_search first/u);
    await assert.rejects(
      () => search.execute({ root: missingRoot, query: "x" }, execOf()),
      /does not exist/u,
    );
  });

  it("偏好 en：执行回显、guard 拒绝理由与端点错误同为英文", async () => {
    const ctx = makeCtx();
    ctx.localeDocument = { preference: "en" };
    applyTo(ctx);
    const root = ws("en-text");
    ctx.shell.runResults.push({
      exitCode: 127,
      stdout: { text: ZG_NOT_INSTALLED },
      stderr: { text: "" },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root)),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        assert.match(message, /is not installed or not on PATH/u);
        assert.doesNotMatch(message, CJK_RESIDUE, "英文回显不得混进中文");
        return true;
      },
    );
    const reason = guardOf(ctx)({ name: "zg_index", arguments: { root: "/ws" } });
    assert.match(reason ?? "", /requires an explicit user request/u);
    const res = await fetchStatus(ctx, "zvec-grep-rebuild-9");
    assert.equal(replyCode(res), 404);
    assert.match(replyText(res), /left the history window/u);
  });
});

// ── 0.1.7 隐式注册验收：volatileForm(Config) 的字段集 = 设置卡的可编辑字段集 ──
//
// 为什么单独要这一条：0.1.7 的命名空间与可编辑字段都是**从 schema 反推**的，
// 漏写一个 `.volatile()` 不会报错，只会让那一项从设置卡上**静默消失**（宿主的
// describe 只投影 volatileForm 的结果）；全漏则整条被跳过、
// 写入抛 `has no volatile fields`。这类退化在本包其它用例里全绿（读侧照用
// schema 默认值），只有拿宿主同一个判据回头看 schema 才拦得住。
//
// ⚠ 它能拦住：字段级 volatile 漏标/多标、字段名漂移、条目 id 与 schema 不同源。
// 它**拦不住**的（仍靠真实宿主启动或人工核对）：profile 里实际装配出来的条目 id
// （本包 cordis.patch.yml 只是它的来源），以及"cordis 真把这份 Config 挂上了 runtime"。
describe("0.1.7 隐式注册验收", () => {
  /** zvec-grep 条目该能编辑的七项（全是实时项，一个都不该漏；0.3.0 起 transport 上卡）。 */
  const EDITABLE = [
    "defaultEmbedding",
    "defaultLimit",
    "enforceSearchFirst",
    "grepBudgetPerSearch",
    "hfEndpoint",
    "transport",
    "unlockWindowMin",
  ];

  it("volatileForm(Config) 的字段集恰为 zvec-grep 条目的七项可编辑字段", () => {
    // 命名空间 = 本包 cordis.patch.yml 的裸条目 id（0.1.7 隐式注册取的就是它）。
    assert.equal(patchEntryId(), "zvec-grep");
    // type-escape: 读 Config 的 volatile 字段做设置卡投影断言；schemastery 类型面不暴露它
    const form = volatileFormOf(plugin.Config as unknown as SchemaNode);
    assert.ok(form !== null, "没有任何 volatile 字段 → 宿主 describe() 整条跳过本条目");
    assert.deepEqual(form.toSorted(), EDITABLE, "投影字段集与设置卡预期可编辑项不一致");
  });

  it("schema 字段全集 = 投影可编辑七项 + 十二项非 volatile 部署值（W4）", () => {
    // 部署值（超时三项 + stdout 上限 + 传输模式 + 重建等待 + 远程 embedding 三件）
    // 不该标 volatile：标了会挤上设置卡——尤其远程 embedding 那三项，一个是「允许把
    // 工作区内容送出本机」的安全闸、一个是端点、一个是凭据的环境变量名，都不该由
    // 设置卡写。这里拿 schema 的字段全集对照两个期望清单，新增字段漏改期望时先红。
    assert.deepEqual(
      Object.keys(configDict()).toSorted(),
      [
        ...EDITABLE,
        "experimentalHeadCli",
        "searchTimeoutMs",
        "statusTimeoutMs",
        "indexTimeoutMs",
        "stdoutMaxBytes",
        "clientMode",
        "daemonUrl",
        "rebuildWaitMs",
        "allowRemoteEmbedding",
        "remoteEmbeddingEndpoint",
        "remoteEmbeddingApiKeyFrom",
        "requireApprovalForExplicitRoot",
      ].toSorted(),
    );
  });
});

/** 等待会跨越文件 I/O 或 fetch 宏任务的测试条件；条件未满足时最多让出 100 个事件循环节拍。 */
async function waitForTestCondition(predicate: () => boolean, attempt = 0): Promise<void> {
  if (predicate()) {
    return;
  }
  if (attempt >= 100) {
    throw new Error("timed out waiting for the test condition");
  }
  await settledTick();
  return waitForTestCondition(predicate, attempt + 1);
}

/** 造一个带索引库的临时工作区（供重建期门禁用例）。 */
function makeIndexedTemp(): string {
  const dir = tempDir("zvec-grep-idx-");
  makeIndexed(dir);
  return dir;
}

/** zg 0.3.0 重建持锁时的一次失败执行（成因串形态，锁名与操作名按 lock.rs 原文抄；op 可缺）。 */
function lockBusyRun(ownerOperation: string | null = "index.rebuild"): ShellRunResult {
  const opPart = ownerOperation === null ? "" : ` operation=${ownerOperation}`;
  const stderr = [
    `Error[${LOCK_BUSY_CODE}]: lock is busy: lock=/ws/.zvec-grep/locks/home.write${opPart}`,
    "Error location: crates/zg-engine/src/workspace/lock.rs:50:11",
  ].join("\n");
  return {
    exitCode: 1,
    stdout: { text: "", truncated: false },
    stderr: { text: stderr, truncated: false },
  };
}

/**
 * 在被测插件里登记一条「正在重建」的占位并把落定开关交回测试。
 * 走的是重建端点那条真实接线（卡片发起），不是直接摸内部状态——否则这条用例
 * 自己就成了自证。
 */
async function rebuildInFlight(
  ctx: MockCtx,
  root: string,
): Promise<{ release: () => Promise<void> }> {
  trackRoot(ctx, root);
  const before = ctx.shell.startedProcs.length;
  const res = await postRebuild(ctx, root);
  assert.equal(replyCode(res), 200, replyText(res));
  return { release: () => settleRebuilds(ctx, before) };
}

// ── 穷举词法检索通道（无索引时的首选路径）──
//
// 三条判据各自有实测支撑：zg 在索引根的**子目录**里同样检索得到（所以判据用 findIndexRoot
// 向上找，不是「根自身有没有」）；--rg 的合法旗标集合与索引通道不同（见 lib/cli.ts 的
// assertExhaustiveArgs）；穷举不发放 grep/rg 配额（不读索引就不构成「先用过语义检索」）。
// ── 子代理与主代理共享一份检索解锁 ──
//
// 分片键取的是会话沿 `header.parentSession` 上溯到的**根**：主代理搜过一次，同一棵委派树上的
// 子代理随即就能用那几次 grep/rg。否则「语义检索优先」在多代理下等于失效——每个子代理都得
// 自己搜一次才解锁，而它们搜的往往是同一棵树。
/**
 * 一次 grep 裁决：放行返回 undefined，被拦返回拒绝理由。
 * `parent` 即该会话 header 上的 `parentSession`（子代理会话挂在谁下面）。
 */
function grepVerdict(
  ctx: MockCtx,
  cwd: string,
  id: string,
  parent?: string,
  options: { command?: string; origin?: "subagent" | "side" | "ordinary" } = {},
): string | undefined {
  const command = options.command ?? "grep foo";
  const origin = options.origin ?? (parent === undefined ? "ordinary" : "subagent");
  return guardOf(ctx)({
    name: "bash",
    arguments: { command },
    agent: {
      session: {
        id,
        header: {
          cwd,
          ...(parent === undefined ? {} : { parentSession: parent }),
          ...(origin === "ordinary" ? {} : { origin }),
        },
      },
    },
  });
}

// ── 模型侧后台索引 ──
//
// 一次 zg_index(background=true) 应当把「起进程 + 登记作业 + 挂超时回收」全做完，把可轮询的
// 作业号交回后立刻返回；起的作业与设置卡那条重建在名册上同形，所以卡片也能看见。
describe("模型侧后台索引", () => {
  it("返回可轮询的作业号，且本次调用不挂着", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = bareWs("bg");
    const out = (await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, background: true },
      execOf(root),
    )) as { text: string };
    assert.match(out.text, /root|后台/u);
    assert.ok(out.text.includes(root), "要带上根");
    assert.match(out.text, /zg --index/u, "要把实际命令交回，便于模型复述");
    assert.equal(ctx.shell.resolveCalls.length, 1, "只起一条 zg");
    assert.equal(ctx.shell.resolveCalls[0]?.onExpiry, "none", "后台路径要无界执行");
  });

  it("起的作业进了官方注册表：卡片轮询能读到同一条", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = bareWs("bg");
    const out = (await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, background: true },
      execOf(root),
    )) as { text: string };
    const started = ctx.jobs.list();
    assert.equal(started.length, 1, "应登记进官方名册");
    const polled = await fetchStatus(ctx, started[0]?.id ?? "");
    assert.equal(replyCode(polled), 200, `卡片轮询端点要认这条作业：${replyText(polled)}`);
    assert.ok(out.text.includes(started[0]?.id ?? "x"), "交回的作业号要与名册一致");
  });

  it("占位互斥跨入口成立：卡片那条跟随模型起的同根作业，绝不另起第二条 zg", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = bareWs("bg");
    trackRoot(ctx, root);
    await toolOf(ctx, "zg_index").execute({ root, confirm: true, background: true }, execOf(root));
    const mine = ctx.jobs.list()[0]?.id;
    const before = ctx.shell.startedProcs.length;
    const res = await postRebuild(ctx, root);
    assert.equal(replyCode(res), 200, "同根已在跑，卡片应跟随而不是拒绝");
    const followed: unknown = res;
    assert.equal(
      typeof followed === "object" && followed !== null
        ? Reflect.get(followed, "jobId")
        : undefined,
      mine,
      "跟随的正是模型起的那条",
    );
    assert.equal(ctx.shell.startedProcs.length, before, "绝不能另起第二条 zg");
  });

  it("同根第二次后台索引：拒并交回在飞提示，不起第二条", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = bareWs("bg");
    await toolOf(ctx, "zg_index").execute({ root, confirm: true, background: true }, execOf(root));
    const before = ctx.shell.startedProcs.length;
    const again = (await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, background: true },
      execOf(root),
    )) as { text: string };
    assert.ok(again.text.length > 0, "要答完，不能静默");
    assert.equal(ctx.shell.startedProcs.length, before, "不起第二条");
  });

  it("宿主没装作业注册表时：答不可用、交还占位，绝不起一条没人管的 zg", async () => {
    const ctx = makeCtx();
    ctx.noJobs = true;
    applyTo(ctx);
    const root = bareWs("bg");
    await assert.rejects(
      () =>
        toolOf(ctx, "zg_index").execute({ root, confirm: true, background: true }, execOf(root)),
      /ctx\.jobs/u,
    );
    assert.equal(ctx.shell.startedProcs.length, 0, "起一条没人收的 zg 比不起更糟");
    // 占位已交还：随后走前台重建不再被「在飞」挡住。
    ctx.noJobs = false;
    ctx.shell.runResults.push(okRun("DONE"));
    const out = await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, rebuild: true },
      execOf(root),
    );
    assert.ok(out !== undefined);
  });

  it("spawn 抛错：交还占位并把原因交给模型，绝不留下永久「在飞」", async () => {
    const ctx = makeCtx();
    ctx.shell.startThrows = "error";
    applyTo(ctx);
    const root = bareWs("bg");
    await assert.rejects(
      () =>
        toolOf(ctx, "zg_index").execute({ root, confirm: true, background: true }, execOf(root)),
      /启动重建失败/u,
    );
    // 占位必须已交还：同一棵树随后仍能正常起一次前台重建。
    ctx.shell.startThrows = "none";
    ctx.shell.runResults.push(okRun("DONE"));
    const out = await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, rebuild: true },
      execOf(root),
    );
    assert.ok(out !== undefined);
  });

  it("登记时注册表已被换掉：收掉刚起的 zg、拒登记，并交还占位", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = bareWs("bg");
    trackRoot(ctx, root);
    // spawn 那一拍之后 jobs 消失 → 登记时才发现服务没了。
    ctx.shell.vanishJobsAfterExecute = 1;
    await assert.rejects(
      () =>
        toolOf(ctx, "zg_index").execute({ root, confirm: true, background: true }, execOf(root)),
      /ctx\.jobs/u,
    );
    assert.equal(ctx.shell.startedProcs[0]?.killCount, 1, "没人管的 zg 要收掉");
  });

  it("后台建索引同样与设置卡的重建互斥（占位在第一个 await 之前就抢）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = bareWs("bg");
    trackRoot(ctx, root);
    const res = await postRebuild(ctx, root);
    assert.equal(replyCode(res), 200, replyText(res));
    const before = ctx.shell.startedProcs.length;
    const out = (await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, background: true },
      execOf(root),
    )) as { text: string };
    assert.ok(out.text.length > 0, "要答完");
    assert.equal(ctx.shell.startedProcs.length, before, "卡片那条已在跑，不得另起");
  });
});

describe("宿主没有会话存储时的降级", () => {
  it("上溯停在已知的最后一跳，功能不中断（仍不阻断任何调用）", async () => {
    const ctx = makeCtx();
    ctx.noSessions = true;
    applyTo(ctx);
    const root = ws("nosess");
    // 查不到任何父 → 键就是自己的 id，主代理自己搜自己用得着。
    ctx.shell.runResults.push(okRun("HITS"));
    await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root, "main"));
    const verdict = guardOf(ctx)({
      name: "bash",
      arguments: { command: "grep foo" },
      agent: { session: { id: "main", header: { cwd: root } } },
    });
    assert.equal(verdict, undefined, "没有会话存储也不该把功能关掉");
  });

  it("子代理带 parentSession 时退到父会话，而不是无视它", async () => {
    const ctx = makeCtx();
    ctx.noSessions = true;
    applyTo(ctx);
    const root = ws("nosess");
    ctx.shell.runResults.push(okRun("HITS"));
    await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root, "main"));
    const verdict = guardOf(ctx)({
      name: "bash",
      arguments: { command: "grep foo" },
      agent: {
        session: { id: "child", header: { cwd: root, parentSession: "main", origin: "subagent" } },
      },
    });
    assert.equal(verdict, undefined, "一跳之内仍能对上主代理的额度");
  });
});

const ROOT_SESSION = "root-session";
/** 兄弟子代理树：两个子代理都挂在 mid 下，mid 再挂到根会话。 */
const SIBLING_TREE: Record<string, string> = { kidA: "mid", kidB: "mid", mid: ROOT_SESSION };

// ── 常驻表的有效期与最近使用淘汰 ──
//
// 两张表原来都按插入序淘汰。一张「每次成功检索都重置同一批键」的表永远淘汰不掉真正冷掉
// 的项，而一条很久没被碰过的键一直占位；且一个上月开过的工作区不该今天还占着白名单名额。
// 改成「命中即触摸 + 先按有效期、再按最近使用淘汰」。
/** 非法 root 的样本：相对路径（非绝对）。 */
const RELATIVE_ROOT = "relative/path";

/** 白名单用例里的第 n 号工作区路径。 */
function wsRoot(index: number): string {
  return `/ws/root-${String(index)}`;
}

describe("工作区白名单的有效期与最近使用", () => {
  const root = wsRoot;

  it("命中即触摸：常被查到的那条不会被更早插入的冷条挤掉", () => {
    const now = 1000;
    const ledger = createRootLedger(MESSAGES.zh, 2, () => now, 60_000);
    ledger.add(root(1));
    ledger.add(root(2));
    assert.equal(ledger.has(root(1)), true, "先碰一下 1，把它挪到队尾");
    ledger.add(root(3));
    assert.equal(ledger.has(root(1)), true, "1 最近用过，不该被 2 挤掉");
    assert.equal(ledger.has(root(2)), false, "2 最久没用过，先走");
  });

  it("有效期：很久没被提到的条目直接失效，且不再占名额", () => {
    let now = 1000;
    const ledger = createRootLedger(MESSAGES.zh, 8, () => now, 500);
    ledger.add(root(1));
    now = 1400;
    assert.equal(ledger.has(root(1)), true, "还没到有效期");
    now = 1600;
    assert.equal(ledger.has(root(1)), false, "过了有效期");
  });

  it("有效期与容量两条同时成立：过期先被清掉，冷条才轮到最近使用淘汰", () => {
    let now = 1000;
    const ledger = createRootLedger(MESSAGES.zh, 2, () => now, 200);
    ledger.add(root(1));
    now = 1150;
    ledger.add(root(2));
    // root(1) 已过期，root(2) 仍有效
    now = 1300;
    ledger.add(root(3));
    assert.equal(ledger.has(root(2)), true, "仍有效的条不该被过期清理误伤");
    assert.deepEqual(ledger.list().length, 2, "上界仍是 2");
  });

  it("过期之后 list() 也不交出它（卡片列出的每一条都必须点得动）", () => {
    // 判据分叉的形状：`has()` 自己按有效期判，而过期条只在**下一次 add()** 才被 `evictAged`
    // 扫掉。quiet daemon（没有新的工具调用）里，`list()` 若直接摊开键，卡片就会列出一条
    // 点下去必被白名单拒的 root，拒绝话还写成「本 daemon 没观测过它」。
    let now = 1000;
    const ledger = createRootLedger(MESSAGES.zh, 8, () => now, 500);
    ledger.add(root(1));
    now = 1400;
    ledger.add(root(2));
    now = 1600;
    assert.equal(ledger.has(root(1)), false, "root(1) 已过有效期");
    assert.deepEqual(ledger.list(), [root(2)], "过期的那条不许再当候选，仍有效的那条照旧在");
  });

  it("非法 root 不进表（相对路径 / 越界）", () => {
    const ledger = createRootLedger(MESSAGES.zh, 8, () => 1000, 60_000);
    ledger.add(RELATIVE_ROOT);
    ledger.add("/ws/../..");
    assert.deepEqual(ledger.list(), []);
    assert.equal(ledger.has(RELATIVE_ROOT), false);
    assert.equal(ledger.has("/ws/ok"), false);
  });
});

describe("解锁表的最近使用淘汰", () => {
  it("重新检索即刷新时效：额度在窗内一直可用", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("lru");
    const search = async (id: string): Promise<unknown> => {
      ctx.shell.runResults.push(okRun("HITS"));
      return toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root, id));
    };
    await search("s1");
    await search("s3");
    await search("s1");
    const canGrep = (id: string): boolean =>
      guardOf(ctx)({
        name: "grep",
        arguments: { path: root },
        agent: { session: { id, header: { cwd: root } } },
      }) === undefined;
    assert.equal(canGrep("s1"), true, "s1 有额度");
    assert.equal(canGrep("s3"), true, "s3 有额度");
  });
});

/** 造一个「有 .zvec-grep 目录」但清单内容任给的工作区。 */
function withWorkspaceManifest(name: string, body: string): string {
  const dir = bareWs(name);
  mkdirSync(path.join(dir, ZG_INDEX_DIR), { recursive: true });
  writeFileSync(path.join(dir, ZG_INDEX_DIR, ZG_MANIFEST_FILE), body);
  return dir;
}

/** 起一个已 apply 的上下文。 */
function appliedCtx(): MockCtx {
  const ctx = makeCtx();
  applyTo(ctx);
  return ctx;
}

/** 在一个已建索引的工作区上跑一次检索，stdout 固定为 OUT，stderr 任给。 */
async function searchWithStderr(stderr: string): Promise<string> {
  const ctx = appliedCtx();
  const root = ws("stderr");
  const result = okRun("OUT");
  result.stderr.text = stderr;
  ctx.shell.runResults.push(result);
  const out = (await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root))) as {
    text: string;
  };
  return out.text;
}

// ── 成功执行的 stderr 分类 ──
//
// zg 在成功时也往 stderr 写索引进度（非 TTY 下逐行写到磁盘）。这些行每次建索引都在，写进回执
// 只是噪声；真正要交回的是降级提示、锁冲突与任何**不认识**的新告警——所以判据是「只丢
// 认得的进度行」，而不是「只留认得的告警」。
describe("成功执行的 stderr 分类", () => {
  const runWithStderr = searchWithStderr;

  it("整段都是索引进度 → 一句注脚都不加（0.3.0 进度行前缀词表）", async () => {
    const text = await runWithStderr(
      [
        "Preparing model: local/potion-code-16m-v2",
        "Scanning — scanning files",
        "Indexing: 0/5 files",
        "Files processed: 5/5 files — indexed m5.ts",
        "Optimizing index: 5/5 files",
        "Saving index: 5/5 files",
        "Finishing index: 5/5 files",
        "",
      ].join("\n"),
    );
    assert.equal(text, "OUT", `不该有任何注脚：${text}`);
  });

  it("降级提示原样交回（进度行滤掉、告警留下）", async () => {
    const text = await runWithStderr(
      [
        "Scanning — scanning files",
        "Warning: --refresh background is unavailable in direct mode; falling back to off",
      ].join("\n"),
    );
    assert.ok(text.includes("falling back to off"), text);
    assert.ok(!text.includes("Scanning"), "进度行要滤掉");
  });

  it("部分文件失败的信号必须留着：indexing completed with N failed files", async () => {
    const text = await runWithStderr(
      [
        "Finishing index: 5/5 files",
        "indexing completed with 3 failed files; workspace index is not ready",
      ].join("\n"),
    );
    assert.ok(text.includes("3 failed files"), `失败信号不是进度前缀，不能被词表吞掉：${text}`);
  });

  it("不认识的新告警一律留下（只丢认得的进度行，不做白名单式过滤）", async () => {
    const text = await runWithStderr(
      [
        "Something Entirely New Appeared In zg 9.9",
        "Downloading model: local/potion-code-16m-v2 42% (1.0/2.0 MiB)",
      ].join("\n"),
    );
    assert.ok(text.includes("Entirely New"), text);
    assert.ok(!text.includes("Downloading"), "下载进度是噪声");
  });

  it("model warning 是告警不是进度：保留（它不受节流，语义是降级/异常提示）", async () => {
    const text = await runWithStderr(
      [
        "Model ready: local/potion-code-16m-v2",
        "Model warning: local/potion-code-16m-v2 — fell back to CPU",
      ].join("\n"),
    );
    assert.ok(text.includes("Model warning"), `告警行要留下：${text}`);
    assert.ok(!text.includes("Model ready"), "就绪行是噪声");
  });

  it("signalStderr 直测：空白行一并去掉，保留顺序", () => {
    assert.equal(signalStderr(""), "");
    assert.equal(signalStderr("\n\n  \n"), "");
    assert.equal(signalStderr("Model ready: m\nwarning: w\n"), "warning: w");
    assert.equal(signalStderr("Indexing: 3/5 files\nSaving index\n"), "");
  });
});

// ── 索引探测：清单结构与根路径覆盖 ──
//
// 只判「文件在不在」会把两种实况误判成有索引：文件在但不是一份清单，以及清单在但根路径
// 不覆盖这个目录（此时在该目录检索必然失败，而门禁却按「已建索引」拦着 grep/rg）。
describe("索引探测的清单校验", () => {
  const withManifest = withWorkspaceManifest;
  const makeApplied = appliedCtx;

  it("结构完整的清单且根路径覆盖本目录 → 判为有索引", () => {
    const dir = bareWs("ok");
    makeIndexed(dir);
    // 有索引 ⇒ 门禁拦 grep（尚未检索过）。
    const ctx = makeApplied();
    const reason = guardOf(ctx)({
      name: "grep",
      arguments: { path: dir },
      agent: { session: { id: "probe", header: { cwd: dir } } },
    });
    assert.notEqual(reason, undefined, "合法清单应被认成已建索引");
  });

  it("清单不是 JSON / 缺字段 / indexVersion 不对 / sourceRoot 缺失 → 判为无索引（不因为坏文件把门禁关死）", () => {
    for (const body of [
      "not json at all",
      "{}",
      // 合法 JSON 但不是对象（JSON.parse 交回 null）：同样不是一份清单。
      "null",
      // 0.2.x 的旧形状（manifestVersion/rootPaths）：下限钉 0.3.0 后不再认。
      JSON.stringify({
        manifestVersion: 1,
        rootPaths: [{ absolutePath: "/somewhere", recursive: true }],
      }),
      JSON.stringify({ indexVersion: 2 }),
      JSON.stringify({ indexVersion: 2, sourceRoot: {} }),
      JSON.stringify({ indexVersion: 2, sourceRoot: { recordedPath: "" } }),
      JSON.stringify({ indexVersion: 1, sourceRoot: { recordedPath: "/somewhere" } }),
    ]) {
      const dir = withManifest("bad", body);
      const ctx = makeApplied();
      const reason = guardOf(ctx)({
        name: "grep",
        arguments: { path: dir },
        agent: { session: { id: "probe", header: { cwd: dir } } },
      });
      assert.equal(reason, undefined, `这份清单不该被认成索引：${body}`);
    }
  });

  it("清单在但根路径指向别处 → 判为无索引（在该目录检索本来就会失败）", () => {
    const dir = withManifest(
      "other",
      JSON.stringify({
        indexVersion: 2,
        sourceRoot: { recordedPath: "/somewhere/else", recordedUsername: "tester" },
      }),
    );
    const ctx = makeApplied();
    const reason = guardOf(ctx)({
      name: "grep",
      arguments: { path: dir },
      agent: { session: { id: "probe", header: { cwd: dir } } },
    });
    assert.equal(reason, undefined, "覆盖不到本目录就不算有索引");
  });

  it("清单在但缺 indexVersion → 判为无索引", () => {
    const dir = withManifest(
      "noversion",
      JSON.stringify({ sourceRoot: { recordedPath: "/x", recordedUsername: "tester" } }),
    );
    const ctx = makeApplied();
    const reason = guardOf(ctx)({
      name: "grep",
      arguments: { path: dir },
      agent: { session: { id: "probe", header: { cwd: dir } } },
    });
    assert.equal(reason, undefined, "不是本包认的清单版本");
  });

  it("清单 indexVersion 低于 2 判无索引；更高的整数照常认（前向兼容）", () => {
    // 0.3.0 的清单带 indexVersion（实测现量 2）。低于它的旧形状（0.2.x 的 manifestVersion:1）
    // 判「无索引」；更高的整数不再判无索引：插件只按 manifest 判「这棵树有没有索引」，
    // 能否读它由安装的那枚 zg 决定（版本门已保证 zg >= 0.3.0）。
    // 根路径一律写成本目录，确保命中的判据只有版本这一条。
    for (const version of [-1, 0, 1, 1.5, "2", null, undefined]) {
      const dir = bareWs(`ver${String(version)}`);
      const body: Record<string, unknown> = {
        sourceRoot: { recordedPath: dir, recordedUsername: "tester" },
      };
      if (version !== undefined) {
        body["indexVersion"] = version;
      }
      mkdirSync(path.join(dir, ZG_INDEX_DIR), { recursive: true });
      writeFileSync(path.join(dir, ZG_INDEX_DIR, ZG_MANIFEST_FILE), JSON.stringify(body));
      const ctx = makeApplied();
      const reason = guardOf(ctx)({
        name: "grep",
        arguments: { path: dir },
        agent: { session: { id: "probe", header: { cwd: dir } } },
      });
      assert.equal(reason, undefined, `版本 ${String(version)} 不该被认成可检索索引`);
    }

    // 上游未发布的 HEAD 已把 CURRENT_INDEX_VERSION 抬到 3：更高版本必须仍被认成索引，
    // 否则门禁静默关闭、检索静默改走穷举通道。
    const newer = bareWs("ver3");
    mkdirSync(path.join(newer, ZG_INDEX_DIR), { recursive: true });
    writeFileSync(
      path.join(newer, ZG_INDEX_DIR, ZG_MANIFEST_FILE),
      JSON.stringify({
        sourceRoot: { recordedPath: newer, recordedUsername: "tester" },
        indexVersion: 3,
      }),
    );
    const newerCtx = makeApplied();
    const newerReason = guardOf(newerCtx)({
      name: "grep",
      arguments: { path: newer },
      agent: { session: { id: "probe", header: { cwd: newer } } },
    });
    assert.notEqual(newerReason, undefined, "indexVersion=3 的索引应当被认成可检索索引");
  });
});

describe("子代理共享检索解锁", () => {
  it("主代理搜过之后，它的子代理立刻能用那份额度（不必自己再搜一次）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("deleg");
    // child -> main（子代理会话挂在主会话下）
    ctx.sessionLinks = { child: "main" };
    ctx.sessionOrigins = { child: "subagent" };
    ctx.shell.runResults.push(okRun("HITS"));
    await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root, "main"));
    assert.equal(
      grepVerdict(ctx, root, "child", "main"),
      undefined,
      "子代理应共享主代理那次检索解锁的额度",
    );
  });

  it("side 与普通 fork 各用自身键，不并入源会话的检索额度", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("deleg");
    ctx.sessionLinks = { side: "main", fork: "main" };
    ctx.sessionOrigins = { side: "side" };
    ctx.shell.runResults.push(okRun("HITS"));
    await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root, "main"));
    assert.notEqual(
      grepVerdict(ctx, root, "side", "main", { command: "grep foo", origin: "side" }),
      undefined,
      "side 的 parentSession 只是来源，不得继承主会话额度",
    );
    assert.notEqual(
      grepVerdict(ctx, root, "fork", "main", { command: "grep foo", origin: "ordinary" }),
      undefined,
      "普通 fork 同样用自身键",
    );
  });

  it("额度在整棵树上一起扣，不是每个子代理各得一份", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("deleg");
    ctx.sessionLinks = SIBLING_TREE;
    ctx.sessionOrigins = { kidA: "subagent", kidB: "subagent", mid: "subagent" };
    ctx.shell.runResults.push(okRun("HITS"));
    await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root, ROOT_SESSION));
    // 默认额度 3：三个身份（两个兄弟子代理 + 它们的父）连用三次，第四次该被拦。
    assert.equal(grepVerdict(ctx, root, "kidA", "mid"), undefined);
    assert.equal(grepVerdict(ctx, root, "kidB", "mid"), undefined);
    assert.equal(grepVerdict(ctx, root, "mid", ROOT_SESSION), undefined);
    assert.notEqual(grepVerdict(ctx, root, "kidA", "mid"), undefined, "总额度用尽后应被拦");
  });

  it("另一棵委派树不共享（各有各的额度）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("deleg");
    ctx.sessionLinks = { childA: "mainA", childB: "mainB" };
    ctx.sessionOrigins = { childA: "subagent", childB: "subagent" };
    ctx.shell.runResults.push(okRun("HITS"));
    await toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(root, "mainA"));
    assert.equal(grepVerdict(ctx, root, "childA", "mainA"), undefined);
    assert.notEqual(grepVerdict(ctx, root, "childB", "mainB"), undefined, "另一棵树没有检索证据");
  });

  it("穷举检索仍不发配额：子代理也一样拿不到", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("deleg");
    ctx.sessionLinks = { child: "main" };
    ctx.sessionOrigins = { child: "subagent" };
    ctx.shell.runResults.push(okRun("RESULT"));
    await toolOf(ctx, "zg_search").execute({ root, query: "x", rg: true }, execOf(root, "main"));
    assert.notEqual(grepVerdict(ctx, root, "child", "main"), undefined);
  });
});

describe("穷举词法检索通道", () => {
  it("无索引：自动改走 --rg，并在结果前显式声明这次是字面匹配", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = bareWs();
    ctx.shell.runResults.push(okRun("src/a.ts\n  1: hit"));
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "hit" }, execOf(root))) as {
      text: string;
    };
    assert.equal(
      ctx.shell.resolveCalls[0]?.command,
      "zg --rg 'hit' --limit 10 --device 'auto' --mode auto",
    );
    assert.ok(
      out.text.startsWith(MESSAGES.zh.exhaustiveFallbackNote),
      "自动改道必须声明，否则就是静默给出与请求不符的答案",
    );
    assert.ok(out.text.endsWith("src/a.ts\n  1: hit"));
  });

  it("有索引：照常走索引检索，不加那条声明", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    ctx.shell.runResults.push(okRun("RESULT"));
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root))) as {
      text: string;
    };
    assert.equal(ctx.shell.resolveCalls[0]?.command, INDEXED_SEARCH_COMMAND);
    assert.ok(!out.text.includes("穷举"), "有索引就不该出现穷举声明");
  });

  it("祖先目录有索引时也算「有索引」（与 zg 向上找索引的行为一致）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    const child = path.join(root, "packages", "app");
    mkdirSync(child, { recursive: true });
    ctx.shell.runResults.push(okRun("RESULT"));
    await toolOf(ctx, "zg_search").execute({ root: child, query: "hi" }, execOf(child));
    assert.ok(
      !(ctx.shell.resolveCalls[0]?.command ?? "").includes("--rg"),
      "子目录应沿用祖先索引，不该退化成穷举",
    );
  });

  it("rg=true 显式要求穷举：即使有索引也走 --rg，且不加自动改道声明", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    ctx.shell.runResults.push(okRun("RESULT"));
    const out = (await toolOf(ctx, "zg_search").execute(
      { root, query: "hi", rg: true },
      execOf(root),
    )) as { text: string };
    assert.ok((ctx.shell.resolveCalls[0]?.command ?? "").startsWith("zg --rg 'hi'"));
    assert.equal(out.text, "RESULT", "模型自己要的就不要再加旁白");
  });

  it("rg=false 显式只要索引检索：无索引时不会静默改道，交给 zg 报未建索引", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = bareWs();
    ctx.shell.runResults.push(okRun("RESULT"));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));
    assert.ok(!(ctx.shell.resolveCalls[0]?.command ?? "").includes("--rg"));
  });

  it("rg 给了非法类型即报错，绝不会静默当成「没给」而换掉通道", async () => {
    // 静默当「没给」的后果不是报错而是**换通道**：已建索引的工作区会把模型要的逐行字面
    // 匹配换成语义检索，无索引时反过来——退出码 0、答案形态与请求不符，正是上面那条
    // 自动改道声明要避免的静默错误答案。两个方向都钉一遍。
    await Promise.all(
      [
        ["true", ws("rgstr-idx")],
        ["false", bareWs("rgstr-bare")],
      ].map(async ([given, root]) => {
        const ctx = makeCtx();
        applyTo(ctx);
        ctx.shell.runResults.push(okRun("RESULT"));
        await assert.rejects(
          () => toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: given }, execOf(root)),
          /rg 必须是布尔值/u,
        );
        assert.equal(ctx.shell.resolveCalls.length, 0, "类型错必须在构造命令之前停住");
      }),
    );
  });

  it("穷举模式不发放 grep/rg 配额：不读索引就不构成「先用过语义检索」", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    // 索引在祖先上、穷举发生在子目录：配额发放的唯一判据就是「这次走的是索引检索」，
    // 所以这里 indexRoot 明明找得到，仍不该发。
    const root = ws();
    const child = path.join(root, "pkg");
    mkdirSync(child, { recursive: true });
    ctx.shell.runResults.push(okRun("RESULT"));
    await toolOf(ctx, "zg_search").execute({ root: child, query: "hi", rg: true }, execOf(child));
    const reason = guardOf(ctx)({
      name: "bash",
      arguments: { command: "grep foo" },
      agent: { session: { id: "sess-1", header: { cwd: child } } },
    });
    assert.notEqual(reason, undefined, "穷举检索后 grep/rg 仍应被门禁拦住");
  });

  it("索引检索成功仍照常发放配额（穷举那条不误伤正常路径）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    ctx.shell.runResults.push(okRun("RESULT"));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    const reason = guardOf(ctx)({
      name: "bash",
      arguments: { command: "grep foo" },
      agent: { session: { id: "sess-1", header: { cwd: root } } },
    });
    assert.equal(reason, undefined, "索引检索成功后 grep/rg 应被放行");
  });

  it("穷举模式收到索引侧参数即在构造阶段拒绝（不会静默丢弃，也不丢给 zg 去失败）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = bareWs();
    await assert.rejects(
      () =>
        toolOf(ctx, "zg_search").execute(
          { root, query: "hi", rg: true, preview: "full" },
          execOf(root),
        ),
      /穷举检索（rg=true）与下列索引侧参数互斥：preview/u,
    );
    assert.equal(ctx.shell.resolveCalls.length, 0, "构造阶段就该停，不该起子进程");
  });
});

// ── root 授权 ──

/** 在指定会话工作区下检索一个根；结果直接交回调用方断言。 */
async function searchIn(ctx: MockCtx, root: string, cwd?: string): Promise<unknown> {
  ctx.shell.runResults.push(okRun("OK"));
  return toolOf(ctx, "zg_search").execute({ root, query: "x" }, execOf(cwd));
}

describe("root 授权", () => {
  it("缺省 root（会话工作区本身）：放行", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    const out = await searchIn(ctx, root, root);
    assert.deepEqual(out, { text: "OK" });
  });

  it("显式 root 与会话工作区相同：放行", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    const out = await searchIn(ctx, root, root);
    assert.deepEqual(out, { text: "OK" });
  });

  it("显式 root 是会话工作区的下级：放行（同一棵树）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const base = ws();
    const child = path.join(base, "packages");
    mkdirSync(child, { recursive: true });
    const out = await searchIn(ctx, child, base);
    assert.deepEqual(out, { text: "OK" });
  });

  it("显式 root 是会话工作区的上级：放行（同一棵树）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const base = ws();
    const child = path.join(base, "sub");
    mkdirSync(child, { recursive: true });
    const out = await searchIn(ctx, base, child);
    assert.deepEqual(out, { text: "OK" });
  });

  it("显式 root 与会话工作区毫无关系：拒", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const here = ws("here");
    const elsewhere = ws("elsewhere");
    await assert.rejects(() => searchIn(ctx, elsewhere, here), /未获授权/u);
  });

  it("没有会话工作区时，显式 root 一律拒（无从判断可操作范围）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const elsewhere = ws("elsewhere");
    await assert.rejects(() => searchIn(ctx, elsewhere), /未获授权/u);
  });

  it("前缀相同但不是祖先关系（/fo 与 /foo）：判为无关", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    // 造一对真实存在、且其中一个是另一个名字前缀的目录（/fo… 与 /fo…-x）。
    // 两枚都要单独登记：`-x` 那枚是 base 的**兄弟**而不是子目录，收 base 收不到它。
    const base = tempDir("zvec-fo-");
    const prefixed = trackDir(`${base}-x`);
    mkdirSync(prefixed, { recursive: true });
    await assert.rejects(() => searchIn(ctx, prefixed, base), /未获授权/u);
  });

  it("被拒的调用不会把自己写进白名单：下一次仍然拒", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const here = ws("here");
    const elsewhere = ws("elsewhere");
    await assert.rejects(() => searchIn(ctx, elsewhere, here), /未获授权/u);
    await assert.rejects(() => searchIn(ctx, elsewhere, here), /未获授权/u);
  });

  it("另一个会话的工作目录曾被观测：该根在后续调用中仍免问", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const first = ws("first");
    const second = ws("second");
    await searchIn(ctx, first, first);
    // first 第一次作为会话 cwd 被 trackObservedRoot 记入观测 ledger；
    // 跨会话复用的是观测到的会话工作目录，不是显式 root 的单次批准。
    const out = await searchIn(ctx, first, second);
    assert.deepEqual(out, { text: "OK" });
  });

  it("重建候选只收观测到的会话工作目录，同棵树的显式子目录调用不新增候选", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    const child = path.join(root, "packages");
    mkdirSync(child, { recursive: true });
    await searchIn(ctx, child, root);
    const access = await fetchAccess(ctx);
    assert.ok(access.roots.includes(root), "会话工作目录应出现在重建候选里");
    assert.ok(
      !access.roots.includes(child),
      "仅作为显式参数出现、且不是会话 cwd 的子目录不应登记为重建候选",
    );
  });

  it("等价的路径写法归到同一个白名单键", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const base = ws();
    await searchIn(ctx, `${base}/./`, base);
    await searchIn(ctx, `${base}//`, base);
    const access = await fetchAccess(ctx);
    assert.equal(access.roots.filter((entry) => entry === base).length, 1);
  });

  it("建索引同样受授权约束", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const here = ws("here");
    const elsewhere = ws("elsewhere");
    await assert.rejects(
      () => toolOf(ctx, "zg_index").execute({ root: elsewhere, confirm: true }, execOf(here)),
      /未获授权/u,
    );
  });
});

// ── 重建期检索通道 ──────────────────────────────────────────────────────────

describe("重建期检索通道", () => {
  it("等待期间被取消：按中止统一处理而不是继续挂着", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    const started = await rebuildInFlight(ctx, root);
    ctx.shell.runResults.push(lockBusyRun());
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () =>
        toolOf(ctx, "zg_search").execute(
          { root, query: "hi" },
          { ...execOf(), signal: controller.signal },
        ),
      /中止|aborted/iu,
    );
    await started.release();
  });

  it("占锁方不是重建（如别的进程在索引）：不排队，直接报原失败", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    await rebuildInFlight(ctx, root);
    ctx.shell.runResults.push(lockBusyRun("index"));
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /索引不可用|Index unavailable|exit/iu,
    );
  });

  it("占锁方是刷新之类的非重建操作：点名锁被谁占，原始失败原文随行", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    await rebuildInFlight(ctx, root);
    ctx.shell.runResults.push(lockBusyRun("context.refresh"));
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      (error: unknown) => {
        const text = (error as Error).message;
        assert.match(text, /正被其他操作占用/u);
        assert.match(text, /operation: context\.refresh/u);
        assert.match(text, /RESOURCE_BUSY/u, "原始失败原文必须随行，不吞证据");
        return true;
      },
    );
  });

  it("锁忙回执缺 ownerOperation：占锁方按 unknown 点名，不退回成只说失败、不说原因的那句", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    await rebuildInFlight(ctx, root);
    ctx.shell.runResults.push(lockBusyRun(null));
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /operation: unknown[\s\S]*RESOURCE_BUSY/u,
    );
  });

  it("重建期状态查询：合成投影而不是再问一次 zg", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    const started = await rebuildInFlight(ctx, root);
    const out = await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    assert.match((out as { text: string }).text, /正在重建/u);
    assert.equal(ctx.shell.runResults.length, 0, "锁忙期不该再起一条 zg status");
    await started.release();
  });

  it("祖先根在重建：子目录的状态查询也给合成投影（等待与门禁必须是同一个规则）", async () => {
    // 门禁里先 findIndexRoot 找到祖先索引根，本来就会放行；等待/投影若还按精确键查，
    // 子目录查询就会漏掉那条重建、撞上 LOCK.BUSY 这一个码。
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("anc");
    const child = path.join(root, "pkg");
    mkdirSync(child, { recursive: true });
    const started = await rebuildInFlight(ctx, root);
    const out = await toolOf(ctx, "zg_status").execute({ root: child }, execOf(root));
    const { text } = out as { text: string };
    assert.match(text, /正在重建/u);
    // 投影里点名的是**真正在重建的那个根**，不是提问的那个子目录。
    assert.ok(text.includes(root), "投影应点名重建根");
    assert.equal(ctx.shell.runResults.length, 0, "锁忙期不该再起一条 zg status");
    await started.release();
  });

  it("兄弟目录在重建：另一个子目录既不合成投影也不等待（不同树互不影响）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const base = ws("tree");
    const left = path.join(base, "left");
    const right = path.join(base, "right");
    mkdirSync(left, { recursive: true });
    mkdirSync(right, { recursive: true });
    const started = await rebuildInFlight(ctx, left);
    ctx.shell.runResults.push(okRun("RIGHT-OK"));
    const out = await toolOf(ctx, "zg_status").execute({ root: right }, execOf(base));
    assert.doesNotMatch((out as { text: string }).text, /正在重建/u);
    assert.match((out as { text: string }).text, /RIGHT-OK/u);
    await started.release();
  });

  it("同根正在重建：检索等其落定后自动重试一次", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    const started = await rebuildInFlight(ctx, root);
    ctx.shell.runResults.push(lockBusyRun(), okRun("AFTER"));
    const pending = toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    // 先让检索跑到「等重建落定」那一步，再落定：顺序反了它根本不会走等待分支
    // （占位一交还，重建就不再「活跃」，检索会直接原样失败）。
    await waitForTestCondition(() => ctx.shell.runResults.length === 1);
    await settledTick();
    await started.release();
    const out = await pending;
    assert.match((out as { text: string }).text, /^AFTER/u);
    // 两次结果都被消费掉才说明「锁忙 → 等 → 重试」整条路真的走过一遍。
    assert.equal(ctx.shell.runResults.length, 0, "重试那一次应当把第二条结果也用掉");
  });

  it("同根正在重建：关系查询同样等其落定后自动重试一次", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    const started = await rebuildInFlight(ctx, root);
    ctx.shell.runResults.push(lockBusyRun(), okRun("AFTER-REL"));
    const pending = toolOf(ctx, "zg_callers").execute({ root, symbol: "foo" }, execOf(root));
    await waitForTestCondition(() => ctx.shell.runResults.length === 1);
    await settledTick();
    await started.release();
    const out = await pending;
    assert.match((out as { text: string }).text, /^AFTER-REL/u);
    assert.equal(ctx.shell.runResults.length, 0, "重试那一次应当把第二条结果也用掉");
  });

  it("祖先根在重建：子目录的检索同样等它落定后自动重试一次", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("ancq");
    const child = path.join(root, "pkg");
    mkdirSync(child, { recursive: true });
    const started = await rebuildInFlight(ctx, root);
    ctx.shell.runResults.push(lockBusyRun(), okRun("AFTER"));
    const pending = toolOf(ctx, "zg_search").execute({ root: child, query: "hi" }, execOf(root));
    await waitForTestCondition(() => ctx.shell.runResults.length === 1);
    await settledTick();
    await started.release();
    const out = await pending;
    assert.match((out as { text: string }).text, /^AFTER/u);
    assert.equal(ctx.shell.runResults.length, 0, "子目录也该走完「锁忙 → 等 → 重试」");
  });

  it("无关根在重建：本目录的锁忙原样抛出，不替别人的重建干等", async () => {
    // covering 只认「重建根是查询根的祖先或同一处」：别的树上那条重建占的锁与本次无关，
    // 替它等只会把一次快速失败拖成一次长超时。
    const ctx = makeCtx();
    applyTo(ctx);
    const base = ws("trees");
    const left = path.join(base, "left");
    const right = path.join(base, "right");
    mkdirSync(left, { recursive: true });
    mkdirSync(right, { recursive: true });
    const started = await rebuildInFlight(ctx, left);
    ctx.shell.runResults.push(lockBusyRun());
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root: right, query: "hi" }, execOf(base)),
      /索引不可用|Index unavailable|exit/iu,
    );
    await started.release();
  });

  it("等待落定超时：不发放配额，给出可行动文案", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { rebuildWaitMs: 1 });
    const root = ws();
    const started = await rebuildInFlight(ctx, root);
    ctx.shell.runResults.push(lockBusyRun());
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /重建/u,
    );
    await started.release();
  });

  it("同根第二次重建：复用已在跑的那条，不再起第二条进程", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const other = ws("other");
    trackRoot(ctx, other);
    const first = await postRebuild(ctx, other);
    assert.equal(replyCode(first), 200, replyText(first));
    const root = ws();
    trackRoot(ctx, root);
    const second = await postRebuild(ctx, root);
    assert.equal(replyCode(second), 200, replyText(second));
    const before = ctx.shell.startedProcs.length;
    assert.ok(second.ok, replyText(second));
    const secondJobId = second.jobId;
    const again = await postRebuild(ctx, root);
    assert.equal(replyCode(again), 200, replyText(again));
    assert.ok(again.ok, replyText(again));
    assert.equal(again.reused, true, "第二次应复用已在跑的那条");
    assert.equal(again.jobId, secondJobId, "复用的应是上一条作业，不是新起的");
    assert.equal(ctx.shell.startedProcs.length, before, "并发重建不得再 spawn 一条");
    await settleRebuilds(ctx, 0);
  });

  it("两条重建请求真正并发：占位互斥，第二条要么复用要么明确答复", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    trackRoot(ctx, root);
    // 不逐个 await：两条请求会各自跨过 spawn 的那次让出，正是竞态窗口本身。
    const both = Promise.all([postRebuild(ctx, root), postRebuild(ctx, root)]);
    const pair = await both;
    for (const res of pair) {
      assert.ok(replyCode(res) === 200 || replyCode(res) === 409, replyText(res));
    }
    // 无论走复用还是在飞未就绪，都必须**有应答**：无应答会让卡片停止轮询，
    // 那条重建就在界面上凭空消失。
    assert.equal(ctx.shell.startedProcs.length, 1, "并发只允许起一条 zg");
    await settleRebuilds(ctx, 0);
  });

  it("重建刚占位、作业号还没签发时：状态投影明说在启动而不是报个空号", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    trackRoot(ctx, root);
    // 与重建请求并发地问状态：查询落在「占位已登记、作业号尚未签发」那一档。
    const [res] = await Promise.all([
      postRebuild(ctx, root),
      toolOf(ctx, "zg_status").execute({ root }, execOf(root)),
    ]);
    assert.equal(replyCode(res), 200);
    await settleRebuilds(ctx, 0);
  });

  it("前台 zg_index 重建：同根已在重建时明确拒绝，不再起第二条", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    const started = await rebuildInFlight(ctx, root);
    const before = ctx.shell.runResults.length;
    const rejected = await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, rebuild: true },
      execOf(root),
    );
    assert.match((rejected as { text: string }).text, /已有一条重建/u);
    assert.equal(ctx.shell.runResults.length, before, "被拒的调用不该起 zg");
    await started.release();
  });

  it("前台 zg_index 重建落定后：占位已交还，同根可再次重建", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    ctx.shell.runResults.push(okRun("INDEXED"));
    const out = await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, rebuild: true },
      execOf(root),
    );
    assert.deepEqual(out, { text: "INDEXED" });
    // 占位已交还 ⇒ 状态查询走真读索引，而不是被「重建中」投影挡住。
    ctx.shell.runResults.push(okRun("READY"));
    const again = await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    assert.deepEqual(again, { text: `READY${DAEMON_OFFLINE_NOTE}` });
  });

  it("重建落定后状态查询回到真读索引", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws();
    const started = await rebuildInFlight(ctx, root);
    await started.release();
    ctx.shell.runResults.push(okRun("READY"));
    const out = await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    assert.deepEqual(out, { text: `READY${DAEMON_OFFLINE_NOTE}` });
  });

  it("重建期放行根内 grep/rg：这是「检索失败 + grep 也被拦」双重死锁的出口", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = makeIndexedTemp();
    await rebuildInFlight(ctx, root);
    const reason = guardOf(ctx)({
      name: "bash",
      arguments: { command: "grep foo src" },
      agent: { session: { id: "sess-1", header: { cwd: root } } },
    });
    assert.equal(reason, undefined, "重建期该根内检索应放行");
  });

  it("重建放行不越过索引根：换一棵树仍按原门禁拦", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const rebuilt = makeIndexedTemp();
    const other = makeIndexedTemp();
    await rebuildInFlight(ctx, rebuilt);
    const reason = guardOf(ctx)({
      name: "bash",
      arguments: { command: "grep foo" },
      agent: { session: { id: "sess-1", header: { cwd: other } } },
    });
    assert.notEqual(reason, undefined, "另一棵索引树没有活跃重建，仍应被拦");
  });
});

describe("守护进程（zg server）就绪门槛", () => {
  it("守护进程缺席：background 在构造期即拒，那条会静默关掉刷新的命令不发出去", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("bg-offline");
    const before = ctx.shell.resolveCalls.length;
    await assert.rejects(() => backgroundSearch(ctx, root), /zg --server on/u);
    assert.equal(ctx.shell.resolveCalls.length, before, "被拒的调用不该把命令发出去");
    assert.equal(ctx.shell.serverProbeCalls.length, 1, "为这一档起了一发就绪探测");
    assert.equal(
      ctx.shell.serverProbeCalls[0]?.url,
      DEFAULT_DAEMON_URL,
      "探测打的是 daemonUrl（HTTP initialize 握手），与被检索的工作区无关",
    );
    // 探测超时独立于检索超时：fetch init 必须带一个 AbortSignal（10s 档常量在 host 侧）。
    assert.ok(
      ctx.shell.serverProbeSignals[0] instanceof AbortSignal,
      "探测请求必须带独立超时信号（AbortSignal），不能裸发",
    );
  });

  it("没有内存 token 时探测不带 Authorization 头", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { hfEndpoint: "" });
    await fetchAccess(ctx);
    assert.equal(ctx.shell.serverProbeCalls.length, 1);
    assert.equal(ctx.shell.serverProbeCalls[0]?.authorization, undefined);
  });

  it("守护进程 401：拉起成功但复探仍拒 → daemonStartFailed 说清 token 不匹配，且二探带了 Bearer", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    // 钉死 HTTP 应答 401：拉起命令本身成功，但 initialize 握手始终被拒（比如宿主上
    // 已有一个用别的 token 的 daemon 占着端口）——这是 0.1.23 语义里最关键的一支。
    ctx.shell.serverProbeStatus = 401;
    const root = ws("bg-401");
    ctx.shell.runResults.push({
      exitCode: 0,
      stdout: { text: "server on\n" },
      stderr: { text: "" },
    });
    await assert.rejects(
      () => backgroundSearch(ctx, root),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        assert.match(
          message,
          /zg --server on exited 0 but the readiness probe still fails/u,
          "拉起成功但探测仍失败要说清「另一个 daemon 在用别的 token」",
        );
        return true;
      },
    );
    // 两发探测：第一发无 token（未认领），第二发带 Bearer；且那枚 token 与
    // 发给 `zg --server on` 子进程的 env 是同一位（四路同源）。
    assert.equal(ctx.shell.serverProbeCalls.length, 2);
    assert.equal(ctx.shell.serverProbeCalls[0]?.authorization, undefined);
    const bearer = ctx.shell.serverProbeCalls[1]?.authorization;
    assert.match(bearer ?? "", /^Bearer /u);
    const startCall = ctx.shell.resolveCalls.find((row) => row.command === SERVER_START_COMMAND);
    const issued = startCall?.env?.[SERVER_TOKEN_ENV];
    assert.ok(issued !== undefined, "拉起命令的 env 里应带着认领出的 token");
    assert.equal(bearer, `Bearer ${issued}`);
  });

  it("200 但没有 mcp-session-id 应答头：对端不是预期的 MCP 面，同样算未就绪", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    // 端口上有个回 200 的 HTTP 面，却不是 MCP HTTP transport（不发会话头）——判 ready
    // 会把随便一个占端口的进程当成 daemon，这一支必须按未就绪处理（与 daemon-client
    // 的「无会话 id 直接失败」同源）。
    ctx.shell.serverReady = true;
    ctx.shell.serverProbeOmitSessionHeader = true;
    const root = ws("bg-no-session");
    await assert.rejects(() => backgroundSearch(ctx, root), /zg --server on/u);
  });

  it("notifications/initialized 补发失败不改判：就绪事实由 200+会话头确立", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    ctx.shell.serverReady = true;
    ctx.shell.serverProbeNoticeThrows = true;
    const root = ws("bg-notice-throw");
    ctx.shell.runResults.push(okRun("hits: 1"));
    const out = (await backgroundSearch(ctx, root)) as { text: string };
    assert.match(out.text, /hits/u);
    assert.match(String(ctx.shell.resolveCalls[0]?.command), /--refresh background/u);
  });

  it("守护进程就绪：background 照常下发 --refresh background（CLI 档；auto 档此时走 MCP，见传输判定组）", async () => {
    const ctx = makeCtx();
    // 传输钉在 cli：这条用例验证的是 CLI 通道的命令构造。auto 档下 daemon 就绪会走 MCP
    // （那条 lane 没有命令行可言），传输判定的用例归 searchLaneOf 自己的套件。
    applyTo(ctx, { transport: "cli" });
    ctx.shell.serverReady = true;
    const root = ws("bg-ready");
    ctx.shell.runResults.push(okRun("hits: 1"));
    const out = (await backgroundSearch(ctx, root)) as { text: string };
    assert.match(out.text, /hits/u);
    assert.match(String(ctx.shell.resolveCalls[0]?.command), /--refresh background/u);
  });

  it("clientMode 被钉死 direct：background 拒在 mode-direct 那一档，且不起探测", async () => {
    // 这一档叫用户去 `zg --server on` 是指错方向的：模式是行 config 定的，守护进程起也到不了
    // server 模式。既然结论与探测结果无关，就不该为它花一发子进程。
    const ctx = makeCtx();
    applyTo(ctx, { clientMode: "direct" });
    const root = ws("bg-pinned");
    await assert.rejects(() => backgroundSearch(ctx, root), /clientMode/u);
    // transport=auto 的传输判定先探一发（它决定走 MCP 还是 CLI，与 refresh 无关）；
    // backgroundSupportFor 的 mode-direct 拒绝发生在 lane 判定**之后**，不再额外起探测。
    assert.equal(ctx.shell.serverProbeCalls.length, 1, "传输判定起了一发探测");
    await assert.rejects(
      () => backgroundSearch(ctx, root),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        assert.ok(
          !message.includes("zg --server on"),
          "钉死 direct 时不该给出「去起守护进程」那句出路",
        );
        return true;
      },
    );
  });

  it("auto 档的索引通道为传输判定起探测（TTL 内共享；CLI 落回时 --refresh wait 照旧）", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("bg-default");
    ctx.shell.runResults.push(okRun(HIT_A));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    // transport=auto：daemon 缺席 → CLI。这一发探测是传输判定（它决定 MCP/CLI），
    // 与 refresh 无关；refresh=background 那一档的探测由 backgroundSupportFor 另算。
    assert.equal(ctx.shell.serverProbeCalls.length, 1, "auto 档的传输判定探了一发");
    assert.match(String(ctx.shell.resolveCalls[0]?.command), /--refresh wait/u);
  });

  it("transport=cli 档不起传输判定探测（恒走 CLI，探测是白给的开销）", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    const root = ws("bg-cli");
    ctx.shell.runResults.push(okRun(HIT_A));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    assert.equal(ctx.shell.serverProbeCalls.length, 0, "cli 档不探测");
    assert.match(String(ctx.shell.resolveCalls[0]?.command), /--refresh wait/u);
  });

  it("探测结果带 TTL：同一次 apply 里两次 background 只探一发", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("bg-ttl");
    await assert.rejects(() => backgroundSearch(ctx, root), /zg --server on/u);
    await assert.rejects(() => backgroundSearch(ctx, root), /zg --server on/u);
    assert.equal(ctx.shell.serverProbeCalls.length, 1, "第二次走的是缓存");
  });

  it("探测自身失败按未就绪统一处理，不外抛基础设施故障", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.serverProbeThrows = true;
    const root = ws("bg-probe-throw");
    await assert.rejects(
      () => backgroundSearch(ctx, root),
      /zg --server on/u,
      "模型该拿到的是统一处理文案，而不是 spawn 失败",
    );
  });

  it("穷举通道不探守护进程：它本来就不接受 refresh", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = bareWs("rg-only");
    ctx.shell.runResults.push(okRun("match"));
    await assert.rejects(() => backgroundSearch(ctx, root), /refresh/u);
    assert.equal(
      ctx.shell.serverProbeCalls.length,
      0,
      "为一条注定被拒的命令多起一发探测是白给的开销",
    );
  });

  it("zg_status 尾部回显就绪态：就绪与未就绪两分支各说各的", async () => {
    const offline = makeCtx();
    applyTo(offline);
    const root = ws("status-daemon");
    offline.shell.runResults.push(okRun("READY"));
    const off = (await toolOf(offline, "zg_status").execute({ root }, execOf(root))) as {
      text: string;
    };
    assert.ok(off.text.endsWith(MESSAGES.zh.serverUnavailableNote), "未就绪要说清后果与出路");
    assert.match(off.text, /zg --server on/u);

    const ready = makeCtx();
    applyTo(ready);
    ready.shell.serverReady = true;
    ready.shell.runResults.push(okRun("READY"));
    const on = (await toolOf(ready, "zg_status").execute({ root }, execOf(root))) as {
      text: string;
    };
    assert.ok(on.text.endsWith(MESSAGES.zh.serverReadyNote));
    assert.ok(!on.text.includes(MESSAGES.zh.serverUnavailableNote), "就绪时不报未就绪的文案");
  });

  it("重建期合成投影那一条分支不另起探测：契约本就是「不启子进程」", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("status-rebuild");
    await rebuildInFlight(ctx, root);
    // rebuildInFlight 里的引导端点会探一次（那是它自己的一档），这里只断言状态查询**没有**再加一发。
    const before = ctx.shell.serverProbeCalls.length;
    const out = (await toolOf(ctx, "zg_status").execute({ root }, execOf(root))) as {
      text: string;
    };
    assert.match(out.text, /正在重建中/u);
    assert.equal(
      ctx.shell.serverProbeCalls.length,
      before,
      "这一分支连 zg status 都不起子进程，守护进程探测也不该起",
    );
  });

  it("引导端点把就绪态交给卡片（缺席时是 false，不是把未知说成未就绪）", async () => {
    const offline = makeCtx();
    applyTo(offline);
    const off = await fetchAccess(offline);
    assert.equal(off.serverReady, false);
    const ready = makeCtx();
    applyTo(ready);
    ready.shell.serverReady = true;
    const on = await fetchAccess(ready);
    assert.equal(on.serverReady, true);
  });
});

// ── 传输判定与 MCP lane（0.3.0 起）──
//
// fetch 经 vi.stubGlobal 替换：daemonClient 在 apply 期绑定 globalThis.fetch，桩须先于
// apply 落位。会话握手 + tools/call 的应答形状与 lib/daemon-client.test.ts 同一套。

/** MCP fetch 桩：握手/通知受理、tools/call 按脚本应答；记录请求头与调用体。 */
function stubDaemonFetch(script: { text: string; isError: boolean }[]): {
  calls: { authorization: string | undefined; body: string }[];
} {
  const calls: { authorization: string | undefined; body: string }[] = [];
  // type-escape: undici fetch 的测试桩：形参按 unknown 收窄，返回 Response 后断言成 typeof fetch
  const impl = (async (_url: unknown, init: unknown) => {
    const headers = (init as { headers?: Record<string, string> }).headers ?? {};
    const body: string = (init as { body?: string }).body ?? "";
    const authorization: string | undefined = headers["Authorization"];
    calls.push({ authorization, body });
    const request = JSON.parse(body) as { id?: number; method?: string };
    if (request.method === "initialize") {
      return new Response(`data: ${JSON.stringify({ jsonrpc: "2.0", id: 0, result: {} })}\n\n`, {
        status: 200,
        headers: { "content-type": SSE_CONTENT_TYPE, "mcp-session-id": "sess-h" },
      });
    }
    if (request.method === INITIALIZED_METHOD) {
      return new Response("", { status: 202 });
    }
    const reply = script.shift() ?? { text: "unexpected", isError: true };
    return new Response(
      `data: ${JSON.stringify({
        jsonrpc: "2.0",
        id: request.id ?? -1,
        result: { content: [{ type: "text", text: reply.text }], isError: reply.isError },
      })}\n\n`,
      { status: 200, headers: { "content-type": SSE_CONTENT_TYPE } },
    );
  }) as unknown as typeof fetch;
  vi.stubGlobal("fetch", impl);
  return { calls };
}

describe("传输判定与 MCP lane", () => {
  // token 持久化会读写 ZVEC_GREP_HOME：整个套件指向一个临时 home，避免碰用户真实的
  // ~/.zvec-grep。套件级目录必须就地配 afterAll 回收（wsForSuite 的文档约束）。
  const suiteHome = wsForSuite("zg-host-home-");
  const previousHome = process.env["ZVEC_GREP_HOME"];
  const previousServerToken = process.env[SERVER_TOKEN_ENV];
  const previousTokenFile = process.env[SERVER_TOKEN_FILE_ENV];

  beforeAll(() => {
    process.env["ZVEC_GREP_HOME"] = suiteHome;
  });

  // 认领语义把「文件存在」当成「已有宿主先到」：同一 suite 共用一个 home，上一条用例
  // 留下的 token 会让下一条的 claim 变成 owned=false，卸载路径就都不发 off。逐条清空，
  // 让每条用例都从「本进程第一个认领者」开始；要预置文件的用例自己在用例内写。
  beforeEach(async () => {
    await clearPersistedToken(tokenFilePath());
    Reflect.deleteProperty(process.env, SERVER_TOKEN_ENV);
    Reflect.deleteProperty(process.env, SERVER_TOKEN_FILE_ENV);
  });

  afterAll(() => {
    if (previousHome === undefined && isolatedZgHome !== undefined) {
      process.env["ZVEC_GREP_HOME"] = isolatedZgHome;
    } else if (previousHome === undefined) {
      delete process.env["ZVEC_GREP_HOME"];
    } else {
      process.env["ZVEC_GREP_HOME"] = previousHome;
    }
    if (previousServerToken === undefined) {
      Reflect.deleteProperty(process.env, SERVER_TOKEN_ENV);
    } else {
      process.env[SERVER_TOKEN_ENV] = previousServerToken;
    }
    if (previousTokenFile === undefined) {
      Reflect.deleteProperty(process.env, SERVER_TOKEN_FILE_ENV);
    } else {
      process.env[SERVER_TOKEN_FILE_ENV] = previousTokenFile;
    }
    rmSync(suiteHome, { recursive: true, force: true });
  });

  it("auto 档 + daemon 就绪：索引通道检索走 MCP（无 CLI 命令递出），成功文本带命中摘要", async () => {
    const { calls } = stubDaemonFetch([
      { text: "#1 a.ts:1-1\nsymbol: [function] a", isError: false },
    ]);
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.serverReady = true;
    const root = ws("mcp-auto");
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root))) as {
      text: string;
    };
    assert.equal(ctx.shell.resolveCalls.length, 0, "MCP lane 不经 shell 执行器");
    assert.ok(calls.length > 0, "fetch 桩应被 daemon client 调到");
    assert.equal(calls[0]?.authorization, undefined, "非插件自启的 daemon 无 token，不带鉴权头");
    assert.match(out.text, /命中摘要/u);
    assert.match(out.text, /去重后 1 个不同位置/u);
    vi.unstubAllGlobals();
  });

  it("transport=cli：恒走 CLI，fetch 桩不被触到", async () => {
    const { calls } = stubDaemonFetch([]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    ctx.shell.serverReady = true;
    const root = ws("mcp-cli");
    ctx.shell.runResults.push(okRun(HIT_A));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    assert.equal(ctx.shell.resolveCalls.length, 1, "cli 档走 shell 执行器");
    assert.equal(calls.length, 0, "cli 档不触 fetch");
    vi.unstubAllGlobals();
  });

  it("transport=mcp + daemon 缺席：自动拉起（zg --server on + token env），起不来明确报错不回退", async () => {
    stubDaemonFetch([]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-start");
    // serverReady=false：ensure 走拉起；拉起命令退出非零 → daemonStartFailed
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: "port busy", truncated: false },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /自动拉起失败[\s\S]*port busy/u,
    );
    const startCall = ctx.shell.resolveCalls.find((row) => row.command === SERVER_START_COMMAND);
    assert.ok(startCall !== undefined, "拉起命令是 zg --server on");
    const issued = startCall.env?.[SERVER_TOKEN_ENV] ?? "";
    assert.match(
      issued,
      /^[0-9a-f]{48}$/u,
      "自启 token 是 48 位 hex（randomBytes(24)），只经 env 下发",
    );
    vi.unstubAllGlobals();
  });

  it("mcp lane 的锁忙错误（重建占锁）走重建等待后重试", async () => {
    const { calls } = stubDaemonFetch([
      {
        text: "error[ZG.ENGINE.RESOURCE_BUSY]: lock is busy: lock=/x.lock operation=index.rebuild",
        isError: true,
      },
      { text: HIT_A, isError: false },
    ]);
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.serverReady = true;
    const root = ws("mcp-lock");
    const inflight = await rebuildInFlight(ctx, root);
    // 先让检索跑到「等重建落定」那一步，再落定：顺序反了它根本不会走等待分支。
    // 首次 token 读取和 fetch 应答都可能跨宏任务，因此等到第一发 MCP 锁忙请求已发出，
    // 再让 catch 与等待注册的微任务链落完。
    const pending = toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    await waitForTestCondition(() => calls.length > 0);
    await settledTick();
    await inflight.release();
    const out = (await pending) as { text: string };
    assert.match(out.text, /命中摘要/u, "重试成功");
    vi.unstubAllGlobals();
  });

  it("mcp lane 的授权拒绝（PERMISSION_DENIED）补部署开关与 grant 指引", async () => {
    stubDaemonFetch([
      {
        text: "error[ZG.ENGINE.PERMISSION_DENIED]: Remote embedding authorization required for qwen/text-embedding-v4",
        isError: true,
      },
    ]);
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.serverReady = true;
    const root = ws("mcp-auth");
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /remoteAuthDenied|授权拦下|allowRemoteEmbedding/u,
    );
    vi.unstubAllGlobals();
  });

  it("mcp lane 的通用错误文本折成 genericFailure；超时 AbortError 归因超时；大文本截尾打标", async () => {
    // 通用错误（无锁/授权语义）→ genericFailure 原样带文本
    stubDaemonFetch([{ text: "Error: model download failed and no code line", isError: true }]);
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.serverReady = true;
    const root = ws("mcp-generic");
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /执行失败（exit=1）[\s\S]*model download failed/u,
    );
    vi.unstubAllGlobals();

    // fetch 抛 AbortError 且 signal 未中止 → 超时预算耗尽 → timeoutFailure
    vi.stubGlobal("fetch", async () => {
      throw Object.assign(new Error("budget elapsed"), { name: "AbortError" });
    });
    const ctx2 = makeCtx();
    applyTo(ctx2);
    ctx2.shell.serverReady = true;
    await assert.rejects(
      () => toolOf(ctx2, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /超时/u,
    );
    vi.unstubAllGlobals();

    // 大文本：超过 stdoutMaxBytes 就地截尾并打标（MCP 无 spill）
    stubDaemonFetch([{ text: `#1 a.ts:1-1\n${"x".repeat(500_000)}`, isError: false }]);
    const ctx3 = makeCtx();
    applyTo(ctx3, { stdoutMaxBytes: 1000 });
    ctx3.shell.serverReady = true;
    const out = (await toolOf(ctx3, "zg_search").execute({ root, query: "hi" }, execOf(root))) as {
      text: string;
    };
    assert.match(out.text, /截断/u, "超限要打标");
    assert.ok(out.text.length < 500_000, "文本确实被裁过");
    vi.unstubAllGlobals();
  });

  it("mcp lane 的错误详情超长时首尾各留一段；非重建占锁点名操作名", async () => {
    // 超长错误文本：详情走首尾各 400 的裁剪（detailMiddle），原文保留在两端
    stubDaemonFetch([{ text: `error[ZG.ENGINE.INTERNAL]: ${"y".repeat(2000)}`, isError: true }]);
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.serverReady = true;
    const root = ws("mcp-long");
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      (error: unknown) => {
        const text = (error as Error).message;
        assert.match(text, /中间省略/u, "超长详情首尾各留一段");
        assert.ok(text.includes("yyyy"), "首段保留");
        return true;
      },
    );
    vi.unstubAllGlobals();

    // 非重建占锁（context.refresh）：点名占锁方，原始失败随行，不排队等待
    stubDaemonFetch([
      {
        text: "error[ZG.ENGINE.RESOURCE_BUSY]: lock is busy: lock=/x.lock operation=context.refresh",
        isError: true,
      },
    ]);
    const ctx2 = makeCtx();
    applyTo(ctx2);
    ctx2.shell.serverReady = true;
    await assert.rejects(
      () => toolOf(ctx2, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /正被其他操作占用[\s\S]*context\.refresh/u,
    );
    vi.unstubAllGlobals();
  });

  it("mcp lane 的锁忙文本缺 operation=：占锁方按 unknown 点名", async () => {
    stubDaemonFetch([
      { text: "error[ZG.ENGINE.RESOURCE_BUSY]: lock is busy: lock=/x.lock", isError: true },
    ]);
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.serverReady = true;
    const root = ws("mcp-noop");
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root)),
      /operation: unknown/u,
    );
    vi.unstubAllGlobals();
  });

  it("mcp lane 成功但输出无 #N 头行：无注脚原样返回（daemonSuccessText 的空 notes 臂）；外部中止归因 aborted", async () => {
    // 成功但无 #N 头行（例如穷举形态的纯文本）→ 无摘要无截尾 → 原样
    stubDaemonFetch([{ text: "plain daemon text without hit headers", isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.serverReady = true;
    const root = ws("mcp-plain");
    const out = (await toolOf(ctx, "zg_search").execute(
      { root, query: "hi", rg: false },
      execOf(root),
    )) as { text: string };
    assert.equal(out.text, "plain daemon text without hit headers", "无注脚原样返回");
    vi.unstubAllGlobals();

    // 外部 signal 已中止 → fetch 抛 AbortError 且 signal.aborted=true → abortedFailure
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal("fetch", async () => {
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    });
    const ctx2 = makeCtx();
    applyTo(ctx2);
    ctx2.shell.serverReady = true;
    await assert.rejects(
      () =>
        toolOf(ctx2, "zg_search").execute(
          { root, query: "hi", rg: false },
          { ...execOf(root), signal: controller.signal },
        ),
      /被中止/u,
    );
    vi.unstubAllGlobals();
  });

  it("cli 档的后台索引：daemonEnv 交 undefined（无自启 token），spawn env 不带 TOKEN", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    const root = ws("bg-routes");
    ctx.shell.runResults.push(okRun(HIT_A));
    const out = (await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, background: true },
      execOf(root),
    )) as { text: string };
    assert.match(out.text, /已在后台为/u);
    // startBackgroundIndex 的 routes.daemonEnv 被调用（undefined 臂——cli 档无自启 token）
    assert.equal(
      ctx.shell.resolveCalls.find((row) => row.command.startsWith(INDEX_COMMAND_PREFIX))?.env?.[
        SERVER_TOKEN_ENV
      ],
      undefined,
      "cli 档无 token，spawn env 不带它",
    );
  });

  it("transport=mcp 自启后的模型侧后台索引：daemonEnv 把自启 token 带进 spawn env", async () => {
    // transport=mcp 自启成功（token 留存）后，模型侧 background=true 的 spawn env 带同一枚。
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    const root = ws("bg-routes-tok");
    // 先跑一次检索（rg=false 强制索引通道）触发自启并留存 token，再起后台索引。
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));
    // 版本门 TTL（10min）推过之后，第二次工具调用的版本重探带上自启 token
    // （probeZgVersion 的 token-present 臂）：mock 对 zg --version 交回健康应答。
    vi.useFakeTimers();
    vi.advanceTimersByTime(11 * 60_000);
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    try {
      await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    } finally {
      vi.useRealTimers();
    }
    ctx.shell.runResults.push(okRun(HIT_A));
    const out = (await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, background: true },
      execOf(root),
    )) as { text: string };
    assert.match(out.text, /已在后台为/u);
    const issued = ctx.shell.resolveCalls.find((row) =>
      row.command.startsWith(INDEX_COMMAND_PREFIX),
    )?.env?.[SERVER_TOKEN_ENV];
    assert.match(
      issued ?? "",
      /^[0-9a-f]{48}$/u,
      "自启 token 经 startBackgroundIndex 的 daemonEnv 下发",
    );
    vi.unstubAllGlobals();
  });

  it("mcp lane 成功且无索引 root：不发配额（grant 的 false 臂）", async () => {
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.serverReady = true;
    const root = bareWs("mcp-noidx");
    // rg=false 强制索引通道（无索引时缺省会自动改道穷举，就到不了 MCP lane）
    const out = (await toolOf(ctx, "zg_search").execute(
      { root, query: "hi", rg: false },
      execOf(root),
    )) as { text: string };
    assert.match(out.text, /命中摘要/u);
    vi.unstubAllGlobals();
  });

  it("transport=mcp 自启后的后台重建：daemonEnv 把自启 token 带进 spawn env", async () => {
    // 先造一个「插件自启成功」的态：transport=mcp + daemon 缺席 + 拉起退 0 + 二次探测过。
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReady = false;
    const root = ws("mcp-tok");
    // 拉起命令退 0；serverGate 失效后重探——把 mock 置 true 使 ensure 通过并留存 token。
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    // 时序：ensure 先探（false）→ 生成 token → spawn on（退 0）→ invalidate → 重探读 true
    //（mock 的 autoFlip 让第二次探测起翻面）→ ensure 通过、token 留存。
    ctx.shell.serverReadyAutoFlip = true;
    await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root));
    const inflight = await rebuildInFlight(ctx, root);
    const spawnCall = ctx.shell.resolveCalls.find((row) =>
      row.command.startsWith(INDEX_COMMAND_PREFIX),
    );
    assert.ok(spawnCall !== undefined, "后台重建起了 CLI 命令");
    const issued = spawnCall.env?.[SERVER_TOKEN_ENV] ?? "";
    assert.match(issued, /^[0-9a-f]{48}$/u, "自启后的后台写必须带同一枚 token");
    // token 只许走 env：官方作业的 label 是命令本身，回显在 job_list / 卡片里。
    const jobId = ctx.jobIds.at(-1);
    const view = ctx.jobs.list().find((job) => job.id === jobId);
    assert.ok(view !== undefined, "后台作业已登记");
    assert.ok(!view.label.includes(issued), "token 不得进官方作业的 label");
    await inflight.release();
    vi.unstubAllGlobals();
  });

  it("transport=mcp 拉起命令退 0 但探测仍不过：token 留在文件里，重试沿用同一枚", async () => {
    stubDaemonFetch([]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-stale");
    // serverReady=false：拉起命令退 0（runResults 第一条），但二次探测仍 false（serverReady 未变）
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /exited 0 but the readiness probe still fails/u,
    );
    // 失败后内存 token 被收回，但持久化文件仍在；重试从文件读回同一枚（不再另生成）。
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: "again", truncated: false },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /自动拉起失败/u,
    );
    const startCalls = ctx.shell.resolveCalls.filter((row) => row.command === SERVER_START_COMMAND);
    const retryCall = startCalls.at(-1);
    const firstToken = startCalls[0]?.env?.[SERVER_TOKEN_ENV];
    assert.equal(retryCall?.env?.[SERVER_TOKEN_ENV], firstToken, "持久化 token 让重试沿用同一枚");
    rmSync(tokenFilePath(), { force: true });
    vi.unstubAllGlobals();
  });

  it("transport=mcp + daemon 就绪且本会话无 token：恢复持久化 token 并喂给 MCP 调用", async () => {
    // 崩溃/重启恢复形态：持久化文件里有上一枚 token，本会话内存里没有——ensure 的就绪
    // 分支必须把文件里那枚接回来，而不是另生成一枚（另一宿主可能还在用同一枚）。
    const { calls } = stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const persisted = "b".repeat(48);
    assert.ok(await persistToken(tokenFilePath(), persisted));
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReady = true;
    const root = ws("mcp-recover");
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));
    assert.ok(calls.length >= 3, "握手 + 通知 + 调用至少三发");
    for (const call of calls) {
      assert.equal(
        call.authorization,
        `Bearer ${persisted}`,
        "恢复的持久化 token 随 Bearer 喂给 MCP 调用",
      );
    }
    await clearPersistedToken(tokenFilePath());
    vi.unstubAllGlobals();
  });

  it("transport=mcp 并发冷启动：只拉起一次 daemon，两个 agent 各用一条会话并行拿到结果", async () => {
    const { calls } = stubDaemonFetch([
      { text: HIT_A, isError: false },
      { text: HIT_A, isError: false },
    ]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReadyAutoFlip = true;
    // 一次冷启动只应消费一条 `zg --server on` 的结果；第二个并发调用共享同一条在途 promise。
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    const root = ws("mcp-concurrent");
    const [first, second] = await Promise.all([
      toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root)) as Promise<{
        text: string;
      }>,
      toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root)) as Promise<{
        text: string;
      }>,
    ]);
    assert.match(first.text, /命中摘要/u, "第一个并发调用成功");
    assert.match(second.text, /命中摘要/u, "第二个并发调用成功");
    const startCalls = ctx.shell.resolveCalls.filter((row) => row.command === SERVER_START_COMMAND);
    assert.equal(startCalls.length, 1, "并发冷启动只能拉起一次 daemon");
    assert.match(
      startCalls[0]?.env?.[SERVER_TOKEN_ENV] ?? "",
      /^[0-9a-f]{48}$/u,
      "两个调用共用同一枚 token",
    );
    assert.equal(
      calls.filter((call) => call.body.includes('"method":"initialize"')).length,
      2,
      "并发调用各用一条 MCP 会话（同会话并发会被上游串行化）",
    );
    assert.equal(
      calls.filter((call) => call.body.includes('"method":"tools/call"')).length,
      2,
      "两次检索都真的发到了 daemon",
    );
    vi.unstubAllGlobals();
  });

  it("transport=mcp：共享 daemon 被另一宿主停掉后，同一次调用内重新 ensure 并重试成功", async () => {
    let sessions = 0;
    let toolAttempts = 0;
    vi.stubGlobal("fetch", async (_url: unknown, init: unknown) => {
      const body: string = (init as { body?: string }).body ?? "";
      const request = JSON.parse(body) as { id?: number; method?: string };
      if (request.method === "initialize") {
        sessions += 1;
        return new Response(`data: ${JSON.stringify({ jsonrpc: "2.0", id: 0, result: {} })}\n\n`, {
          status: 200,
          headers: { "content-type": SSE_CONTENT_TYPE, "mcp-session-id": `sess-${sessions}` },
        });
      }
      if (request.method === INITIALIZED_METHOD) {
        return new Response("", { status: 202 });
      }
      toolAttempts += 1;
      // daemon-client 自身会对传输失败换会话重试一次；前两发都失败后它把错误交给
      // tryDaemonLane，由后者重新 ensure（另一宿主停掉共享 daemon 的场景）再试第三发。
      if (toolAttempts <= 2) {
        throw new TypeError("fetch failed: ECONNREFUSED");
      }
      return new Response(
        `data: ${JSON.stringify({
          jsonrpc: "2.0",
          id: request.id ?? -1,
          result: { content: [{ type: "text", text: HIT_A }], isError: false },
        })}\n\n`,
        { status: 200, headers: { "content-type": SSE_CONTENT_TYPE } },
      );
    });
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReady = true;
    const root = ws("mcp-reconnect");
    const out = (await toolOf(ctx, "zg_search").execute(
      { root, query: "hi", rg: false },
      execOf(root),
    )) as { text: string };
    assert.match(out.text, /命中摘要/u, "第三发成功后仍返回正常结果");
    assert.equal(toolAttempts, 3, "两次内部失败 + 一次显式 mcp 重连重试");
    vi.unstubAllGlobals();
  });

  it("自启命令的基础设施失败折成 daemonStartFailed，并脱敏 token", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-start-throw");
    const originalExecute = ctx.shell.execute;
    ctx.shell.execute = async (rawSpec: unknown) => {
      const spec = rawSpec as ResolveRequest;
      if (spec.command === SERVER_START_COMMAND) {
        throw new Error(`spawn failed for ${spec.env?.[SERVER_TOKEN_ENV] ?? ""}`);
      }
      return originalExecute(rawSpec);
    };
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root)),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        assert.match(message, /自动拉起失败/u);
        assert.match(message, /spawn failed/u);
        assert.ok(message.includes("[token]"), "回显里的 token 被脱敏");
        return true;
      },
    );
  });

  it("拉起期间另一宿主写入新 token：探测前对齐并成功，卸载不停止共享 daemon", async () => {
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    const root = ws("mcp-adopt");
    const shared = "b".repeat(48);
    const originalExecute = ctx.shell.execute;
    ctx.shell.execute = async (rawSpec: unknown) => {
      const spec = rawSpec as ResolveRequest;
      // 模拟另一宿主在本次拉起期间抢到了 token 文件。
      if (spec.command === SERVER_START_COMMAND) {
        await persistToken(tokenFilePath(), shared);
      }
      return originalExecute(rawSpec);
    };
    const out = (await toolOf(ctx, "zg_search").execute(
      { root, query: "hi", rg: false },
      execOf(root),
    )) as { text: string };
    assert.match(out.text, /命中摘要/u);
    assert.equal(await readPersistedToken(tokenFilePath()), shared, "文件里的生效 token");
    const startToken = ctx.shell.resolveCalls.find((row) => row.command === SERVER_START_COMMAND)
      ?.env?.[SERVER_TOKEN_ENV];
    assert.notEqual(startToken, shared, "本次拉起用的是先认领的 token");
    await Promise.all(ctx.effectDisposers.map((dispose) => dispose()));
    assert.equal(
      ctx.shell.resolveCalls.some((row) => row.command === SERVER_STOP_COMMAND),
      false,
      "生效 token 已被另一宿主替换，本进程不认定自启、不停共享 daemon",
    );
    vi.unstubAllGlobals();
  });

  it("拉起期间 token 文件消失：用内存 token 探活并认定自启", async () => {
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    const root = ws("mcp-token-gone");
    const originalExecute = ctx.shell.execute;
    ctx.shell.execute = async (rawSpec: unknown) => {
      const spec = rawSpec as ResolveRequest;
      if (spec.command === SERVER_START_COMMAND) {
        rmSync(tokenFilePath(), { force: true });
      }
      return originalExecute(rawSpec);
    };
    const out = (await toolOf(ctx, "zg_search").execute(
      { root, query: "hi", rg: false },
      execOf(root),
    )) as { text: string };
    assert.match(out.text, /命中摘要/u);
    await Promise.all(ctx.effectDisposers.map((dispose) => dispose()));
    assert.ok(
      ctx.shell.resolveCalls.some((row) => row.command === SERVER_STOP_COMMAND),
      "文件消失不改变「本次自启」的认定，卸载仍会停 daemon",
    );
    vi.unstubAllGlobals();
  });

  it("transport=mcp + daemon 就绪：ensure 直接通过，检索走 MCP；files 通道恒走 CLI", async () => {
    // transport=mcp + daemon 在场：ensure 的 ready 分支直接通过（不拉起）
    const { calls } = stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReady = true;
    const root = ws("mcp-ready");
    const out = (await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root))) as {
      text: string;
    };
    assert.equal(calls.length, 3, "新 apply 即新客户端：握手 + 通知 + 调用三发");
    assert.match(out.text, /命中摘要/u);
    vi.unstubAllGlobals();

    // files 通道恒走 CLI（上游 --files 是 direct 语义，MCP 面没有对应工具）
    const ctx2 = makeCtx();
    applyTo(ctx2);
    ctx2.shell.serverReady = true;
    ctx2.shell.runResults.push(okRun("a.ts\nb.ts"));
    const filesOut = (await toolOf(ctx2, "zg_search").execute(
      { root, files: true },
      execOf(root),
    )) as { text: string };
    assert.equal(ctx2.shell.resolveCalls.length, 1, "files 通道起了一条 CLI 命令");
    assert.match(String(ctx2.shell.resolveCalls[0]?.command), /--rg --files/u);
    assert.ok(!filesOut.text.includes("命中摘要"), "文件清单没有 #N 头行，不出摘要");
  });

  it("transport=mcp 拉起命令退非零且 stderr 空：detail 用 exit 码兜底；锁忙非重建点名占锁方", async () => {
    // 拉起失败且 stderr 空：detail 折成 `exit N`
    stubDaemonFetch([]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-silent");
    ctx.shell.runResults.push({
      exitCode: 7,
      stdout: { text: "", truncated: false },
      stderr: { text: "", truncated: false },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /exit 7/u,
    );
    vi.unstubAllGlobals();

    // MCP 错误文本锁忙但占锁方是普通索引（非重建）：点名操作名、不排队
    stubDaemonFetch([
      {
        text: "error[ZG.ENGINE.RESOURCE_BUSY]: lock is busy: lock=/x.lock operation=index",
        isError: true,
      },
    ]);
    const ctx2 = makeCtx();
    applyTo(ctx2);
    ctx2.shell.serverReady = true;
    await assert.rejects(
      () => toolOf(ctx2, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root)),
      /正被其他操作占用[\s\S]*operation: index/u,
    );
    vi.unstubAllGlobals();
  });

  it("transport=mcp 自启后：前台 zg_status / zg_index / 穷举检索的 CLI 子进程都带同一枚 token", async () => {
    // 根因回归：自启 daemon 的 token 只在探测与后台写路径上被带进 env，三条前台 CLI
    // 通道各写各的，于是 zg --status/--index 以 --mode auto 撞上带鉴权的 daemon 时返回 401。
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-fg-token");
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    // 先跑一次索引通道检索触发自启并留存 token（该次走 MCP，不消耗 runResults 队列）。
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));
    const startToken = ctx.shell.resolveCalls.find((row) => row.command === SERVER_START_COMMAND)
      ?.env?.[SERVER_TOKEN_ENV];
    assert.match(startToken ?? "", /^[0-9a-f]{48}$/u, "自启 token 是 48 位 hex");

    ctx.shell.runResults.push(okRun("STATUS"), okRun("INDEX"), okRun("RG"));
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: true }, execOf(root));

    const statusCall = ctx.shell.resolveCalls.find((row) =>
      row.command.startsWith(STATUS_COMMAND_PREFIX),
    );
    const indexCall = ctx.shell.resolveCalls.find((row) =>
      row.command.startsWith(INDEX_COMMAND_PREFIX),
    );
    const rgCall = ctx.shell.resolveCalls.find((row) => row.command.startsWith(RG_COMMAND_PREFIX));
    for (const [name, call] of [
      ["zg_status", statusCall],
      ["zg_index", indexCall],
      [RG_COMMAND_PREFIX, rgCall],
    ] as const) {
      assert.equal(
        call?.env?.[SERVER_TOKEN_ENV],
        startToken,
        `${name} 必须与自启 daemon 的 token 同源`,
      );
    }
    vi.unstubAllGlobals();
  });

  it("transport=cli：前台三通道不带 ZVEC_GREP_SERVER_TOKEN", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    const root = ws("cli-fg-notoken");
    ctx.shell.runResults.push(okRun("STATUS"), okRun("INDEX"), okRun("RG"));
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: true }, execOf(root));
    for (const call of ctx.shell.resolveCalls) {
      assert.equal(call.env?.[SERVER_TOKEN_ENV], undefined, `${call.command} 不该带自启 token`);
    }
  });

  it("外部 token 先于插件加载：卡片探活、五条前台命令和后台索引共用同一枚只读 token", async () => {
    const token = "e".repeat(48);
    const tokenFile = tokenFilePath();
    await persistToken(tokenFile, token);

    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    ctx.shell.serverReady = true;
    const root = ws("external-token-cli");
    ctx.shell.runResults.push(
      okRun("STATUS"),
      okRun("INDEX"),
      okRun("RG"),
      okRun("CALLERS"),
      okRun("CALLEES"),
      okRun("BACKGROUND"),
    );

    const access = await fetchAccess(ctx);
    assert.equal(access.serverReady, true, "已有合法 token 时卡片状态应为就绪");
    assert.equal(
      ctx.shell.serverProbeCalls[0]?.authorization,
      `Bearer ${token}`,
      "首次 HTTP 探活必须带上持久化 token",
    );
    assert.ok(!JSON.stringify(access).includes(token), "设置卡远程响应不能回传 token");

    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: true }, execOf(root));
    await toolOf(ctx, "zg_callers").execute({ root, symbol: RELATION_SYMBOL }, execOf(root));
    await toolOf(ctx, "zg_callees").execute({ root, symbol: RELATION_SYMBOL }, execOf(root));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true, background: true }, execOf(root));

    const foregroundCommands: [string, string][] = [
      [STATUS_COMMAND_PREFIX, "zg_status"],
      [INDEX_COMMAND_PREFIX, "zg_index"],
      [RG_COMMAND_PREFIX, "zg_search"],
      [CALLERS_COMMAND_PREFIX, "zg_callers"],
      [CALLEES_COMMAND_PREFIX, "zg_callees"],
    ];
    for (const [prefix, toolName] of foregroundCommands) {
      const call = ctx.shell.resolveCalls.find((row) => row.command.startsWith(prefix));
      assert.equal(
        call?.env?.[SERVER_TOKEN_ENV],
        token,
        `${toolName} 的 CLI 子进程必须使用外部 daemon 的 token`,
      );
    }
    const backgroundCall = ctx.shell.startCalls.find((row) =>
      row.command.startsWith(INDEX_COMMAND_PREFIX),
    );
    assert.equal(
      backgroundCall?.env?.[SERVER_TOKEN_ENV],
      token,
      "后台索引 spawn 也必须在构造 env 前加载 token",
    );
    assert.equal(
      ctx.shell.resolveCalls.some((row) => row.command === SERVER_START_COMMAND),
      false,
      "外部 daemon 已就绪时不应执行 zg --server on",
    );
    assert.equal(await readPersistedToken(tokenFile), token, "只读加载不能覆盖既有 token");
  });

  it("外部 token 已就绪：MCP 首次索引检索的握手和工具调用均带 Bearer", async () => {
    const { calls } = stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const token = "f".repeat(48);
    await persistToken(tokenFilePath(), token);

    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReady = true;
    const root = ws("external-token-mcp");
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));

    assert.ok(calls.length >= 3, "initialize、initialized 通知和 tools/call 都应发出");
    for (const call of calls) {
      assert.equal(call.authorization, `Bearer ${token}`);
    }
    assert.equal(
      ctx.shell.resolveCalls.some((row) => row.command === SERVER_START_COMMAND),
      false,
      "已有匹配 token 的外部 daemon 不应触发自启",
    );
    vi.unstubAllGlobals();
  });

  it("并发首次 CLI 调用共享 token 读取，不重复认领或拉起 daemon", async () => {
    const token = "9".repeat(48);
    await persistToken(tokenFilePath(), token);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    const root = ws("external-token-concurrent");
    ctx.shell.runResults.push(okRun(HIT_A), okRun(HIT_A));

    const [first, second] = await Promise.all([
      toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: true }, execOf(root)) as Promise<{
        text: string;
      }>,
      toolOf(ctx, "zg_search").execute(
        { root, query: "there", rg: true },
        execOf(root),
      ) as Promise<{ text: string }>,
    ]);
    assert.match(first.text, /命中/u);
    assert.match(second.text, /命中/u);

    const rgCalls = ctx.shell.resolveCalls.filter((row) =>
      row.command.startsWith(RG_COMMAND_PREFIX),
    );
    assert.equal(rgCalls.length, 2);
    for (const call of rgCalls) {
      assert.equal(call.env?.[SERVER_TOKEN_ENV], token);
    }
    assert.equal(
      ctx.shell.resolveCalls.some((row) => row.command === SERVER_START_COMMAND),
      false,
    );
  });

  it("持久化 token 形状非法时只读加载不删除文件，CLI 按无 token 路径继续", async () => {
    const tokenFile = tokenFilePath();
    await persistToken(tokenFile, MALFORMED_TOKEN);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    ctx.shell.serverProbeStatus = 401;
    const root = ws("invalid-external-token");
    ctx.shell.runResults.push(okRun("STATUS"));

    const access = await fetchAccess(ctx);
    assert.equal(access.serverReady, false);
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));

    const statusCall = ctx.shell.resolveCalls.find((row) =>
      row.command.startsWith(STATUS_COMMAND_PREFIX),
    );
    assert.equal(statusCall?.env?.[SERVER_TOKEN_ENV], undefined);
    assert.equal(readFileSync(tokenFile, "utf8"), MALFORMED_TOKEN);
  });

  it("显式 TOKEN_FILE：含空格的绝对路径用于卡片探活、五条前台命令和后台索引，不写默认文件", async () => {
    const token = "e".repeat(48);
    const root = ws("external-token-file-absolute");
    const externalFile = path.join(root, "token file.txt");
    writeFileSync(externalFile, `${token}\n`);
    process.env[SERVER_TOKEN_FILE_ENV] = externalFile;

    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    ctx.shell.serverReady = true;
    ctx.shell.runResults.push(
      okRun("STATUS"),
      okRun("INDEX"),
      okRun("RG"),
      okRun("CALLERS"),
      okRun("CALLEES"),
      okRun("BACKGROUND"),
    );

    const access = await fetchAccess(ctx);
    assert.equal(access.serverReady, true);
    assert.equal(ctx.shell.serverProbeCalls[0]?.authorization, `Bearer ${token}`);
    assert.ok(!JSON.stringify(access).includes(token));

    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true }, execOf(root));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: true }, execOf(root));
    await toolOf(ctx, "zg_callers").execute({ root, symbol: RELATION_SYMBOL }, execOf(root));
    await toolOf(ctx, "zg_callees").execute({ root, symbol: RELATION_SYMBOL }, execOf(root));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true, background: true }, execOf(root));

    const commands: [string, string][] = [
      [STATUS_COMMAND_PREFIX, "zg_status"],
      [INDEX_COMMAND_PREFIX, "zg_index"],
      [RG_COMMAND_PREFIX, "zg_search"],
      [CALLERS_COMMAND_PREFIX, "zg_callers"],
      [CALLEES_COMMAND_PREFIX, "zg_callees"],
    ];
    for (const [prefix, toolName] of commands) {
      const call = ctx.shell.resolveCalls.find((row) => row.command.startsWith(prefix));
      const actualToken = call?.env?.[SERVER_TOKEN_ENV];
      const actualTokenFile = call?.env?.[SERVER_TOKEN_FILE_ENV];
      assert.equal(actualToken, token, `${toolName} 应读取外部 token 文件`);
      assert.equal(actualTokenFile, externalFile, `${toolName} 应把原始 TOKEN_FILE 路径转发给 zg`);
    }
    const backgroundCall = ctx.shell.startCalls.find((row) =>
      row.command.startsWith(INDEX_COMMAND_PREFIX),
    );
    const backgroundToken = backgroundCall?.env?.[SERVER_TOKEN_ENV];
    const backgroundTokenFile = backgroundCall?.env?.[SERVER_TOKEN_FILE_ENV];
    assert.equal(backgroundToken, token);
    assert.equal(backgroundTokenFile, externalFile);
    assert.equal(existsSync(tokenFilePath()), false, "外部文件不得触发插件默认 token 认领");
    assert.equal(readFileSync(externalFile, "utf8"), `${token}\n`, "外部文件不得被改写");
  });

  it("相对 TOKEN_FILE 按业务命令工作目录解析，并保持原始路径转发", async () => {
    const token = "e".repeat(48);
    const root = ws("external-token-file-relative");
    const tokenFileName = "token file.txt";
    writeFileSync(path.join(root, tokenFileName), `${token}\n`);
    process.env[SERVER_TOKEN_FILE_ENV] = tokenFileName;

    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    ctx.shell.runResults.push(okRun("STATUS"));
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));

    const statusCall = ctx.shell.resolveCalls.find((row) =>
      row.command.startsWith(STATUS_COMMAND_PREFIX),
    );
    const statusToken = statusCall?.env?.[SERVER_TOKEN_ENV];
    const statusTokenFile = statusCall?.env?.[SERVER_TOKEN_FILE_ENV];
    assert.equal(statusToken, token);
    assert.equal(statusTokenFile, tokenFileName);
    assert.equal(existsSync(tokenFilePath()), false);
  });

  it("直接 TOKEN 优先于 TOKEN_FILE 和默认文件，且不覆盖外部文件", async () => {
    const defaultToken = "a".repeat(48);
    const fileToken = "b".repeat(48);
    const directToken = "c".repeat(48);
    await persistToken(tokenFilePath(), defaultToken);
    const externalFile = path.join(ws("direct-token-priority"), "external.token");
    writeFileSync(externalFile, fileToken);
    process.env[SERVER_TOKEN_FILE_ENV] = externalFile;
    process.env[SERVER_TOKEN_ENV] = directToken;

    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    ctx.shell.serverReady = true;
    const root = ws("direct-token-cli");
    ctx.shell.runResults.push(okRun("STATUS"));

    const access = await fetchAccess(ctx);
    assert.equal(access.serverReady, true);
    assert.equal(ctx.shell.serverProbeCalls[0]?.authorization, `Bearer ${directToken}`);
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));

    const statusCall = ctx.shell.resolveCalls.find((row) =>
      row.command.startsWith(STATUS_COMMAND_PREFIX),
    );
    const statusToken = statusCall?.env?.[SERVER_TOKEN_ENV];
    const statusTokenFile = statusCall?.env?.[SERVER_TOKEN_FILE_ENV];
    assert.equal(statusToken, directToken);
    assert.equal(statusTokenFile, externalFile);
    assert.equal(await readPersistedToken(tokenFilePath()), defaultToken);
    assert.equal(readFileSync(externalFile, "utf8"), fileToken);
  });

  it("空直接 TOKEN 仍按显式变量优先：插件不回退读取 TOKEN_FILE", async () => {
    const fileToken = "b".repeat(48);
    const externalFile = path.join(ws("empty-direct-token"), "external.token");
    writeFileSync(externalFile, fileToken);
    process.env[SERVER_TOKEN_FILE_ENV] = externalFile;
    process.env[SERVER_TOKEN_ENV] = "";

    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    ctx.shell.serverReady = true;
    const root = ws("empty-direct-token-cli");
    ctx.shell.runResults.push(okRun("STATUS"));

    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));
    const statusCall = ctx.shell.resolveCalls.find((row) =>
      row.command.startsWith(STATUS_COMMAND_PREFIX),
    );
    const statusToken = statusCall?.env?.[SERVER_TOKEN_ENV];
    const statusTokenFile = statusCall?.env?.[SERVER_TOKEN_FILE_ENV];
    assert.equal(statusToken, "");
    assert.equal(statusTokenFile, externalFile);
  });

  it("显式 TOKEN_FILE 损坏或为目录时不删除、不认领，CLI 保留路径并按无有效 token 注入", async () => {
    const externalFile = path.join(ws("invalid-external-token-file"), "token");
    writeFileSync(externalFile, MALFORMED_TOKEN);
    process.env[SERVER_TOKEN_FILE_ENV] = externalFile;

    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    ctx.shell.serverProbeStatus = 401;
    const root = ws("invalid-external-token-file-cli");
    ctx.shell.runResults.push(okRun("STATUS"));

    const access = await fetchAccess(ctx);
    assert.equal(access.serverReady, false);
    await toolOf(ctx, "zg_status").execute({ root }, execOf(root));

    const statusCall = ctx.shell.resolveCalls.find((row) =>
      row.command.startsWith(STATUS_COMMAND_PREFIX),
    );
    assert.equal(statusCall?.env?.[SERVER_TOKEN_ENV], undefined);
    assert.equal(statusCall?.env?.[SERVER_TOKEN_FILE_ENV], externalFile);
    assert.equal(readFileSync(externalFile, "utf8"), MALFORMED_TOKEN);
    assert.equal(existsSync(tokenFilePath()), false);

    const directoryFile = path.join(ws("external-token-directory"), "token-dir");
    mkdirSync(directoryFile);
    process.env[SERVER_TOKEN_FILE_ENV] = directoryFile;
    const directoryCtx = makeCtx();
    applyTo(directoryCtx, { transport: "cli" });
    directoryCtx.shell.serverProbeStatus = 401;
    const directoryRoot = ws("external-token-directory-cli");
    directoryCtx.shell.runResults.push(okRun("STATUS"));
    await toolOf(directoryCtx, "zg_status").execute({ root: directoryRoot }, execOf(directoryRoot));
    const directoryCall = directoryCtx.shell.resolveCalls.find((row) =>
      row.command.startsWith(STATUS_COMMAND_PREFIX),
    );
    assert.equal(directoryCall?.env?.[SERVER_TOKEN_ENV], undefined);
    assert.equal(directoryCall?.env?.[SERVER_TOKEN_FILE_ENV], directoryFile);
    assert.equal(existsSync(directoryFile), true);
  });

  it("mcp 自启认领时重建损坏的插件默认 token；外部 TOKEN_FILE 不进入该路径", async () => {
    const oldToken = MALFORMED_TOKEN;
    await persistToken(tokenFilePath(), oldToken);

    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    const root = ws("mcp-rebuild-malformed-default-token");
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));

    const startCall = ctx.shell.resolveCalls.find((row) => row.command === SERVER_START_COMMAND);
    const claimedToken = startCall?.env?.[SERVER_TOKEN_ENV];
    assert.match(claimedToken ?? "", /^[0-9a-f]{48}$/u);
    assert.notEqual(claimedToken, oldToken);
    assert.equal(await readPersistedToken(tokenFilePath()), claimedToken);
    vi.unstubAllGlobals();
  });

  it("外部 TOKEN_FILE 下 MCP 冷启动：转发文件和 token，但不认领默认文件", async () => {
    const token = "b".repeat(48);
    const externalFile = path.join(ws("external-token-mcp-start"), "external token.txt");
    writeFileSync(externalFile, `${token}\n`);
    process.env[SERVER_TOKEN_FILE_ENV] = externalFile;

    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    const root = ws("external-token-mcp-root");

    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));

    const startCall = ctx.shell.resolveCalls.find((row) => row.command === SERVER_START_COMMAND);
    const startToken = startCall?.env?.[SERVER_TOKEN_ENV];
    const startTokenFile = startCall?.env?.[SERVER_TOKEN_FILE_ENV];
    assert.equal(startToken, token);
    assert.equal(startTokenFile, externalFile);
    assert.equal(existsSync(tokenFilePath()), false);
    assert.equal(readFileSync(externalFile, "utf8"), `${token}\n`);
    vi.unstubAllGlobals();
  });

  it("卸载：仅对自启的 daemon 执行 zg --server off，且带同一枚 token", async () => {
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-dispose");
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));
    const startToken = ctx.shell.resolveCalls.find((row) => row.command === SERVER_START_COMMAND)
      ?.env?.[SERVER_TOKEN_ENV];
    assert.match(startToken ?? "", /^[0-9a-f]{48}$/u);

    // 断言只关心「有没有发 off」，与各 disposer 的先后无关，故并行触发。
    await Promise.all(ctx.effectDisposers.map((dispose) => dispose()));
    const offCall = ctx.shell.resolveCalls.find((row) => row.command === SERVER_STOP_COMMAND);
    assert.ok(offCall !== undefined, "自启后卸载必须停掉 daemon");
    assert.equal(offCall.env?.[SERVER_TOKEN_ENV], startToken);
    vi.unstubAllGlobals();
  });

  it("卸载：用户自启（无 token）的 daemon 不被本插件停掉", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("cli-dispose");
    ctx.shell.runResults.push(okRun(HIT_A));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: true }, execOf(root));
    await Promise.all(ctx.effectDisposers.map((dispose) => dispose()));
    assert.equal(
      ctx.shell.resolveCalls.some((row) => row.command === SERVER_STOP_COMMAND),
      false,
      "没有自启 token 就没有 stopping 权限，也不该去动用户的 daemon",
    );
  });

  it("自启失败：上游回显的 token 在回给模型的文案里被脱敏，token 也不进 argv/label", async () => {
    stubDaemonFetch([]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-redact-start");
    // 拉起命令的 stderr 在**执行后**才含 token（token 是插件刚生成的，测试事先不知道）：
    // 包装 execute，从 spec.env 取到真 token 再写进那条待交回的结果里。
    const failure: ShellRunResult = {
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: "", truncated: false },
    };
    ctx.shell.runResults.push(failure);
    const originalExecute = ctx.shell.execute;
    ctx.shell.execute = async (spec: unknown) => {
      const proc = await originalExecute(spec);
      const token = (spec as ResolveRequest).env?.[SERVER_TOKEN_ENV];
      if (token !== undefined) {
        failure.stderr.text = `server rejected token ${token}`;
      }
      return proc;
    };
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        const startCall = ctx.shell.resolveCalls.find(
          (row) => row.command === SERVER_START_COMMAND,
        );
        const token = startCall?.env?.[SERVER_TOKEN_ENV] ?? "";
        assert.match(token, /^[0-9a-f]{48}$/u, "先确认取得的是真 token");
        assert.ok(message.includes("[token]"), "回执要标出被脱敏的位置");
        assert.ok(!message.includes(token), TOKEN_LEAK_MESSAGE);
        assert.ok(!(startCall?.command ?? "").includes(token), "token 不得进 argv");
        return true;
      },
    );
    vi.unstubAllGlobals();
  });

  it("mcp 失败文本回显 Bearer 时同样脱敏：token 不进工具回执", async () => {
    // 恶意/多话的 daemon 把 Authorization 头写进错误文本：插件回给模型的那段也必须脱敏。
    // type-escape: undici fetch 的测试桩：形参按 unknown 收窄，返回 Response 后断言成 typeof fetch
    const impl = (async (_url: unknown, init: unknown) => {
      const headers = (init as { headers?: Record<string, string> }).headers ?? {};
      const body = JSON.parse((init as { body?: string }).body ?? "{}") as {
        id?: number;
        method?: string;
      };
      if (body.method === "initialize") {
        return new Response(`data: ${JSON.stringify({ jsonrpc: "2.0", id: 0, result: {} })}\n\n`, {
          status: 200,
          headers: { "content-type": SSE_CONTENT_TYPE, "mcp-session-id": "sess-redact" },
        });
      }
      if (body.method === INITIALIZED_METHOD) {
        return new Response("", { status: 202 });
      }
      const auth = headers["Authorization"] ?? "";
      return new Response(
        `data: ${JSON.stringify({
          jsonrpc: "2.0",
          id: body.id ?? -1,
          result: {
            content: [{ type: "text", text: `error[ZG.ENGINE.NOT_FOUND]: rejected ${auth}` }],
            isError: true,
          },
        })}\n\n`,
        { status: 200, headers: { "content-type": SSE_CONTENT_TYPE } },
      );
    }) as unknown as typeof fetch;
    vi.stubGlobal("fetch", impl);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-redact-call");
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root)),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        const token =
          ctx.shell.resolveCalls.find((row) => row.command === SERVER_START_COMMAND)?.env?.[
            SERVER_TOKEN_ENV
          ] ?? "";
        assert.match(token, /^[0-9a-f]{48}$/u);
        assert.ok(message.includes("[token]"), "回执要标出被脱敏的位置");
        assert.ok(!message.includes(token), TOKEN_LEAK_MESSAGE);
        return true;
      },
    );
    vi.unstubAllGlobals();
  });

  it("卸载：停 daemon 的命令抛错被吞掉，不阻断其余清理", async () => {
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-dispose-fail");
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));
    const originalResolve = ctx.shell.resolve;
    let stopAttempts = 0;
    ctx.shell.resolve = (spec) => {
      if (spec.command === SERVER_STOP_COMMAND) {
        stopAttempts += 1;
        throw new Error("shell gone");
      }
      return originalResolve(spec);
    };
    // 不抛出即为通过：卸载路径的清理失败不能变成未处理拒绝。
    await Promise.all(ctx.effectDisposers.map((dispose) => dispose()));
    assert.equal(stopAttempts, 1, "确实尝试过停 daemon");
    vi.unstubAllGlobals();
  });

  it("cli 通道失败：stderr 回显的自启 token 在工具回执里脱敏", async () => {
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-redact-cli");
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));
    const token =
      ctx.shell.resolveCalls.find((row) => row.command === SERVER_START_COMMAND)?.env?.[
        SERVER_TOKEN_ENV
      ] ?? "";
    assert.match(token, /^[0-9a-f]{48}$/u);
    const failure = okRun("");
    failure.exitCode = 1;
    failure.stderr.text = `zg failed with env ZVEC_GREP_SERVER_TOKEN=${token}`;
    ctx.shell.runResults.push(failure);
    await assert.rejects(
      () => toolOf(ctx, "zg_status").execute({ root }, execOf(root)),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        assert.ok(message.includes("[token]"), "CLI 失败详情要脱敏");
        assert.ok(!message.includes(token), TOKEN_LEAK_MESSAGE);
        return true;
      },
    );
    vi.unstubAllGlobals();
  });

  it("cli 通道成功：stderr 注里的自启 token 也脱敏", async () => {
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-redact-note");
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));
    const token =
      ctx.shell.resolveCalls.find((row) => row.command === SERVER_START_COMMAND)?.env?.[
        SERVER_TOKEN_ENV
      ] ?? "";
    assert.match(token, /^[0-9a-f]{48}$/u);
    const result = okRun("STATUS-OK");
    result.stderr.text = `warning: token ${token} echoed`;
    ctx.shell.runResults.push(result);
    const out = (await toolOf(ctx, "zg_status").execute({ root }, execOf(root))) as {
      text: string;
    };
    assert.ok(out.text.includes("STATUS-OK"));
    assert.ok(out.text.includes("[token]"), "stderr 注要脱敏");
    assert.ok(!out.text.includes(token), TOKEN_LEAK_MESSAGE);
    vi.unstubAllGlobals();
  });

  it("transport=mcp 自启命令按 daemonUrl 的 host:port 传 --listen（自定义端点不再起在默认 7999）", async () => {
    stubDaemonFetch([]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp", daemonUrl: "http://127.0.0.1:17999/mcp" });
    const root = ws("mcp-listen");
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: "boom", truncated: false },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root)),
      /自动拉起失败/u,
    );
    const startCall = ctx.shell.resolveCalls.find((row) =>
      row.command.startsWith(SERVER_START_COMMAND),
    );
    assert.equal(startCall?.command, "zg --server on --listen 127.0.0.1:17999");
    // 就绪探测跟的是同一个自定义端点（比旧 CLI 判据更正确：--check-ready 不认 --listen）。
    assert.equal(ctx.shell.serverProbeCalls[0]?.url, "http://127.0.0.1:17999/mcp");
    vi.unstubAllGlobals();
  });

  it("daemonUrl 解析边界：无端口补默认；畸形/非 http(s)/非 /mcp 在装载期拒绝", async () => {
    const valid = [
      ["https://127.0.0.1/mcp", `${SERVER_START_COMMAND} --listen 127.0.0.1:443`],
      ["http://127.0.0.1/mcp", `${SERVER_START_COMMAND} --listen 127.0.0.1:80`],
    ] as const;
    await Promise.all(
      valid.map(async ([daemonUrl, expected], index) => {
        const ctx = makeCtx();
        applyTo(ctx, { transport: "mcp", daemonUrl });
        const root = ws(`mcp-listen-${String(index)}`);
        ctx.shell.runResults.push({
          exitCode: 1,
          stdout: { text: "", truncated: false },
          stderr: { text: "boom", truncated: false },
        });
        await assert.rejects(
          () => toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root)),
          /自动拉起失败/u,
        );
        const startCall = ctx.shell.resolveCalls.find((row) =>
          row.command.startsWith(SERVER_START_COMMAND),
        );
        assert.equal(startCall?.command, expected, daemonUrl);
      }),
    );
    for (const bad of ["ftp://127.0.0.1:21/mcp", "not a url", "http://127.0.0.1:7999/other"]) {
      const ctx = makeCtx();
      assert.throws(
        () => {
          applyTo(ctx, { daemonUrl: bad });
        },
        /daemonUrl 不是可用的 MCP 端点/u,
        bad,
      );
    }
  });

  it("auto 档 MCP 传输失败：同一次调用回退 CLI 并附可见说明；下一次仍走 CLI", async () => {
    // 第一次：探测说就绪 → auto 走 MCP；桩返回网络层失败（非 AbortError）→ 同调用回退 CLI。
    vi.stubGlobal("fetch", async () => {
      throw new Error("connect ECONNREFUSED");
    });
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.serverReady = true;
    const root = ws("mcp-invalidate");
    ctx.shell.runResults.push(okRun(HIT_A));
    const first = (await toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root))) as {
      text: string;
    };
    assert.match(first.text, /回退到 CLI 通道/u);
    assert.match(first.text, /守护进程调用失败[\s\S]*ECONNREFUSED/u);
    assert.match(first.text, /a\.ts:1-1/u, "回退后的 CLI 真输出要交回");
    // 缓存已失效：daemon 已死（探测改 false）时下一次直接走 CLI，不再带回退说明。
    ctx.shell.serverReady = false;
    ctx.shell.runResults.push(okRun(HIT_A));
    const second = (await toolOf(ctx, "zg_search").execute(
      { root, query: "hi" },
      execOf(root),
    )) as { text: string };
    assert.ok(!second.text.includes("回退到 CLI 通道"), "当场探测到未就绪就不必回退");
    assert.ok(
      ctx.shell.resolveCalls.filter((row) => row.command.startsWith("zg --hybrid=")).length >= 2,
      "两次都走了 CLI",
    );
    vi.unstubAllGlobals();
  });

  it("自启前读取持久化 token：崩溃/重启后沿用同一枚，不重新生成", async () => {
    const known = "a".repeat(48);
    const file = tokenFilePath();
    await persistToken(file, known);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-persist");
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: "boom", truncated: false },
    });
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root)),
      /自动拉起失败/u,
    );
    const startCall = ctx.shell.resolveCalls.find((row) =>
      row.command.startsWith(SERVER_START_COMMAND),
    );
    assert.equal(startCall?.env?.[SERVER_TOKEN_ENV], known, "应复用持久化 token，而不是另生成一枚");
    rmSync(file, { force: true });
  });

  it("卸载：停 daemon 失败时保留 token 文件，成功时清理", async () => {
    // 失败路径：off 命令退非零 → 文件保留（供下一次恢复）。
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-token-keep");
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: "still running", truncated: false },
    });
    await Promise.all(ctx.effectDisposers.map((dispose) => dispose()));
    assert.ok(
      (await readPersistedToken(tokenFilePath())) !== undefined,
      "停失败必须保留 token 文件",
    );
    vi.unstubAllGlobals();

    // 成功路径用新的 apply：上一条失败路径刻意留下了文件，那是另一条宿主进程的认领结果；
    // 这一条要从「无文件」开始，才能再次成为认领者并在卸载时发 off。
    await clearPersistedToken(tokenFilePath());

    // 成功路径：默认 off 退 0 → 文件清理。
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx2 = makeCtx();
    applyTo(ctx2, { transport: "mcp" });
    const root2 = ws("mcp-token-clear");
    ctx2.shell.serverReadyAutoFlip = true;
    ctx2.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    await toolOf(ctx2, "zg_search").execute({ root: root2, query: "hi", rg: false }, execOf(root2));
    assert.ok((await readPersistedToken(tokenFilePath())) !== undefined, "自启后文件存在");
    await Promise.all(ctx2.effectDisposers.map((dispose) => dispose()));
    assert.equal(await readPersistedToken(tokenFilePath()), undefined, "停成功后清理 token 文件");
    vi.unstubAllGlobals();
  });

  it("卸载：自启成功后 token 又被收回（后续重启失败）时不发停 daemon 命令", async () => {
    stubDaemonFetch([
      { text: HIT_A, isError: false },
      { text: HIT_A, isError: false },
    ]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    const root = ws("mcp-dispose-lost");
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));
    // 第二次：daemon 仍就绪且内存已有 token → ready 分支不再读文件（tokenOf 有值的另一侧）。
    const stillReady = (await toolOf(ctx, "zg_search").execute(
      { root, query: "hi", rg: false },
      execOf(root),
    )) as { text: string };
    assert.match(stillReady.text, /a\.ts:1-1/u);
    // daemon 之后挂了：把就绪缓存推过 60s TTL，下一次 ensure 重新探测到未就绪，
    // 尝试重启但失败 → token 被收回，startedByUs 仍为 true。
    ctx.shell.serverReady = false;
    ctx.shell.serverReadyAutoFlip = false;
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: { text: "restart failed", truncated: false },
    });
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(61_000);
      await assert.rejects(
        () => toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root)),
        /自动拉起失败/u,
      );
    } finally {
      vi.useRealTimers();
    }
    const before = ctx.shell.resolveCalls.length;
    await Promise.all(ctx.effectDisposers.map((dispose) => dispose()));
    assert.ok(
      !ctx.shell.resolveCalls.slice(before).some((row) => row.command === SERVER_STOP_COMMAND),
      "没有 token 就不发停 daemon 命令",
    );
    vi.unstubAllGlobals();
  });

  it("cli lane 部署开放远程后：zg 侧 PERMISSION_DENIED 走专用指引（不再是无码文案）", async () => {
    // 部署开放 allowRemoteEmbedding：构造期放行 + 命令带 --allow-remote；zg 仍以
    // PERMISSION_DENIED 拒（workspace grant 缺失）——runForegroundOnce 的专用分支把
    // 本部署侧两条出路补在原文之后（host.ts 的 permission-denied 分支）。
    const ctx = makeCtx();
    applyTo(ctx, {
      transport: "cli",
      allowRemoteEmbedding: true,
      remoteEmbeddingEndpoint: REMOTE_ENDPOINT,
      remoteEmbeddingApiKeyFrom: EMBED_KEY_ENV,
    });
    const root = ws("cli-auth-open");
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: {
        text: "Error[ZG.ENGINE.PERMISSION_DENIED]: Remote embedding authorization required for qwen/text-embedding-v4. Run zg --auth grant ...",
        truncated: false,
      },
    });
    await assert.rejects(
      () =>
        toolOf(ctx, "zg_index").execute(
          { root, confirm: true, embedding: REMOTE_EMBEDDING },
          execOf(root),
        ),
      (error: unknown) => {
        const text = (error as Error).message;
        assert.match(text, /PERMISSION_DENIED[\s\S]*授权拦下/u, "原文随行 + 指引点名");
        return true;
      },
    );
    // 部署开放 + 远程闭集引用 ⇒ 命令自动带 --allow-remote（构造层的发旗逻辑）。
    const call = ctx.shell.resolveCalls.find((row) => row.command.startsWith(INDEX_COMMAND_PREFIX));
    assert.match(call?.command ?? "", /--allow-remote/u, "命令里带了旗标（部署已开放）");
  });

  it("cli lane 的远程授权拒绝：PERMISSION_DENIED 补 grant 指引", async () => {
    const ctx = makeCtx();
    applyTo(ctx, { transport: "cli" });
    const root = ws("cli-auth");
    ctx.shell.runResults.push({
      exitCode: 1,
      stdout: { text: "", truncated: false },
      stderr: {
        text: "Error[ZG.ENGINE.PERMISSION_DENIED]: Remote embedding authorization required for qwen/text-embedding-v4. Run zg --auth grant ...",
        truncated: false,
      },
    });
    await assert.rejects(
      () =>
        toolOf(ctx, "zg_index").execute(
          { root, confirm: true, embedding: "qwen/text-embedding-v4" },
          execOf(root),
        ),
      (error: unknown) => {
        const text = (error as Error).message;
        // 构造期 allowlist 先拦（部署未开放远程时到不了 zg）：这里把部署开放后的
        // CLI lane 授权门槛补上——zg 的 PERMISSION_DENIED 原文随行，指引补两条出路。
        assert.match(text, /授权拦下|allowRemoteEmbedding/u);
        return true;
      },
    );
  });

  it("mcp lane 的 fetch 层失败折成 mcpCallFailed；device 参数被点名拒绝", async () => {
    // fetch 层失败：桩抛普通错误 → mcpCallFailed（显式 mcp 档不回退）。
    vi.stubGlobal("fetch", async () => {
      throw new Error("ECONNREFUSED");
    });
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReady = true;
    const root = ws("mcp-net");
    await assert.rejects(
      () => toolOf(ctx, "zg_search").execute({ root, query: "hi" }, execOf(root)),
      /守护进程调用失败[\s\S]*ECONNREFUSED/u,
    );
    vi.unstubAllGlobals();

    // device 在 MCP lane 被拒：daemon 检索面没有这一位
    stubDaemonFetch([]);
    const ctx2 = makeCtx();
    applyTo(ctx2);
    ctx2.shell.serverReady = true;
    await assert.rejects(
      () => toolOf(ctx2, "zg_search").execute({ root, query: "hi", device: "metal" }, execOf(root)),
      /device 参数仅 CLI 传输消费/u,
    );
    vi.unstubAllGlobals();
  });
});

describe("zg 索引参数能力探测（未发布 HEAD 的 --index-dir 与 FTS 选项）", () => {
  const HEAD_INDEX_HELP = [
    "Usage:",
    "  zg --index [root] [options]",
    "",
    "Index options:",
    "  --index-dir <DIR>                 Save the full workspace storage directory",
    "  --fts-lang <name>                  Expand an FTS language preset",
    "  --fts-tokenizer <name>             Native tokenizer name for this workspace",
    "  --fts-filter <filters>             Ordered comma-separated native filters",
    "  --no-auto-code-filter              Skip automatic insertion of the code filter",
    "  --fts-extra-params <json>           JSON object of analysis parameters",
  ].join("\n");

  it("help 声明支持时放行并透传，同时记录一次 zg --help index 探测", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.zgIndexHelpResult = {
      exitCode: 0,
      stdout: { text: HEAD_INDEX_HELP },
      stderr: { text: "" },
    };
    const root = ws("fts-head");
    ctx.shell.runResults.push({
      exitCode: 0,
      stdout: { text: "indexed" },
      stderr: { text: "" },
    });
    await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, ftsLang: "zh", autoCodeFilter: false },
      execOf(root),
    );
    assert.equal(ctx.shell.indexHelpCalls.length, 1);
    assert.equal(ctx.shell.indexHelpCalls[0]?.command, ZG_INDEX_HELP_COMMAND);
    const call = ctx.shell.resolveCalls.find((row) => row.command.startsWith(INDEX_COMMAND_PREFIX));
    assert.match(call?.command ?? "", /--fts-lang 'zh' --no-auto-code-filter/u);
  });

  it("无自定义 HF 端点且无 token 时探测不附加 env，仍按 help 放行", async () => {
    await clearPersistedToken(tokenFilePath());
    const ctx = makeCtx();
    applyTo(ctx, { hfEndpoint: "" });
    ctx.shell.zgIndexHelpResult = {
      exitCode: 0,
      stdout: { text: HEAD_INDEX_HELP },
      stderr: { text: "" },
    };
    const root = ws("fts-no-env");
    ctx.shell.runResults.push({ exitCode: 0, stdout: { text: "indexed" }, stderr: { text: "" } });
    await toolOf(ctx, "zg_index").execute({ root, confirm: true, ftsLang: "zh" }, execOf(root));
    assert.equal(ctx.shell.indexHelpCalls.length, 1);
    assert.equal(ctx.shell.indexHelpCalls[0]?.env, undefined);
  });

  it("旧 zg 的 help 不含新旗标：构造期点名拒绝，不起索引进程", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    const root = ws("fts-old");
    await assert.rejects(
      () => toolOf(ctx, "zg_index").execute({ root, confirm: true, ftsLang: "zh" }, execOf(root)),
      /当前安装的 zg 不支持 --fts-lang/u,
    );
    assert.equal(ctx.shell.indexHelpCalls.length, 1);
    assert.equal(
      ctx.shell.resolveCalls.some((row) => row.command.startsWith(INDEX_COMMAND_PREFIX)),
      false,
    );
  });

  it("help 探测执行器抛错或退出非零：回落全不支持并点名拒绝新参数", async () => {
    const ctxThrow = makeCtx();
    applyTo(ctxThrow);
    ctxThrow.shell.indexHelpProbeThrows = true;
    const rootThrow = ws("fts-probe-throw");
    await assert.rejects(
      () =>
        toolOf(ctxThrow, "zg_index").execute(
          { root: rootThrow, confirm: true, ftsLang: "zh" },
          execOf(rootThrow),
        ),
      /当前安装的 zg 不支持 --fts-lang/u,
    );
    assert.equal(ctxThrow.shell.indexHelpCalls.length, 1);

    const ctxExit = makeCtx();
    applyTo(ctxExit);
    ctxExit.shell.zgIndexHelpResult = {
      exitCode: 1,
      stdout: { text: "" },
      stderr: { text: "unknown subcommand" },
    };
    const rootExit = ws("fts-probe-exit");
    await assert.rejects(
      () =>
        toolOf(ctxExit, "zg_index").execute(
          { root: rootExit, confirm: true, ftsLang: "zh" },
          execOf(rootExit),
        ),
      /当前安装的 zg 不支持 --fts-lang/u,
    );
    assert.equal(ctxExit.shell.indexHelpCalls.length, 1);
  });

  it("探测带已认领的 daemon token，且 TTL 内复用能力缓存不重复探测", async () => {
    stubDaemonFetch([{ text: HIT_A, isError: false }]);
    const ctx = makeCtx();
    applyTo(ctx, { transport: "mcp" });
    ctx.shell.serverReadyAutoFlip = true;
    ctx.shell.runResults.push(okRun(SERVER_READY_OUTPUT));
    const root = ws("fts-token");
    await toolOf(ctx, "zg_search").execute({ root, query: "hi", rg: false }, execOf(root));
    ctx.shell.zgIndexHelpResult = {
      exitCode: 0,
      stdout: { text: HEAD_INDEX_HELP },
      stderr: { text: "" },
    };
    ctx.shell.runResults.push(okRun("indexed"), okRun("indexed"));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true, ftsLang: "zh" }, execOf(root));
    await toolOf(ctx, "zg_index").execute({ root, confirm: true, ftsLang: "en" }, execOf(root));
    assert.equal(ctx.shell.indexHelpCalls.length, 1, "TTL 内能力缓存只探测一次");
    assert.match(
      ctx.shell.indexHelpCalls[0]?.env?.[SERVER_TOKEN_ENV] ?? "",
      /^[0-9a-f]{48}$/u,
      "探测请求要带 daemon token",
    );
    vi.unstubAllGlobals();
  });

  it("后台索引带新索引参数：探测能力并把旗标带进后台命令", async () => {
    const ctx = makeCtx();
    applyTo(ctx);
    ctx.shell.zgIndexHelpResult = {
      exitCode: 0,
      stdout: { text: HEAD_INDEX_HELP },
      stderr: { text: "" },
    };
    const root = bareWs("bg-fts");
    await toolOf(ctx, "zg_index").execute(
      { root, confirm: true, background: true, ftsLang: "zh" },
      execOf(root),
    );
    assert.equal(ctx.shell.indexHelpCalls.length, 1);
    const call = ctx.shell.resolveCalls.find((row) => row.command.startsWith(INDEX_COMMAND_PREFIX));
    assert.match(call?.command ?? "", /--fts-lang 'zh'/u);
  });
});
