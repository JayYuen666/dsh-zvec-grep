// host.test.ts 的共享夹具：插件装载替身（Context / 设置投影 / 会话 / shell）与一批
// 构造工具（裸工作区、已建索引工作区、守卫执行、命令构造）。
//
// 为什么单列：平台与前置相关的用例要按各自的前置分文件（POSIX 权限位、darwin 的 realpath
// 语义、真 zg 的集成层），而这几类都要用同一份夹具。夹具留在 host.test.ts 里就只有那个文件
// 能用；复制一份出去等于让两份夹具各自腐烂。
//
// 这里**不含任何用例**：只被 import，不进收集面（含 it/describe 的 helper 模块要登记进
// scripts/gates.mjs 的 testHelpers，本文件刻意一个用例都不写，就不必登记）。
//
// 同步 fs（mkdtemp/mkdir/rm/write）为门禁测试在真实临时目录建/清索引所必需
// （root 要过 existsSync 预检，桩路径会被判「目录不存在」），对应同步方法名已列入
// oxlint.config.ts 的 node/no-sync ignores。
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { onTestFinished, vi } from "vitest";
import { Context } from "@deepseek-ai/cordis";
import { LocalJobRegistry } from "@deepseek-ai/dsh-jobs-local";
// 命名导入以外的默认导出就是插件本体；它下面的 schema 面在 makeCtx 里被读。
import plugin from "../host.ts";
import { setServerProbeFetch } from "../lib/server-probe.ts";
import { SECRET_EXCLUDE_GLOBS } from "../lib/argv-guard.ts";
import { MINIMUM_ZG_VERSION } from "../lib/zg-version.ts";

/** JSON-RPC 初始化通知的方法名（多处桩共用，避免同一字面量重复）。 */
export const INITIALIZED_METHOD = "notifications/initialized";

/** 未配置索引时 zg 的 stdout 首句：多处用例共同引用同一份事实源。 */
export const UNCONFIGURED_REPORT = "? Workspace index is not configured";

/** 「索引未就绪」那份 stdout 报告：多档用例共用，且不捕获任何外层变量。 */
export const freshReport = (): { text: string; truncated: boolean } => ({
  text: UNCONFIGURED_REPORT,
  truncated: false,
});

// 默认密钥排除的命令行形态（由 lib/argv-guard.ts 单一来源派生，避免两处硬编码漂移）。
// 旗标是 --iglob 而非 --glob：大小写不敏感、且排在用户 iglob 之后，理由见 lib/cli.ts 的 pushIndexGlobs。
export const SECRET_ARGS = SECRET_EXCLUDE_GLOBS.map((globStr) => `--iglob '${globStr}'`).join(" ");

/** host.ts 的 REBUILD_JOB_KIND（未导出，同值抄一份：改了名下面所有 id 字面量一起失效）。 */
export const JOB_KIND = "zvec-grep-rebuild";
/**
 * 默认 HF 端点 = ModelScope 镜像（本环境 huggingface.co 不可达，是 load-bearing 的默认值）。
 * host.ts 的 schema 默认值（那条 `.default(...)`）在这里**独立**抄一份：prod 换端点，
 * 引用常量会跟着一起漂移成自证，抄一份才让下面每条断言先红。
 */
export const MODELSCOPE_MIRROR = "https://modelscope.cn/models";
/** 沙箱模式：工作区可写（denied / runnerFailed 两类降级事实都挂在这一档上）。 */
export const SANDBOX_WORKSPACE_WRITE = "workspace-write";
/** zg 未安装时 shell 的报错原文：那是**数据**，本包只透传/归类，不改写也不翻译它。 */
export const ZG_NOT_INSTALLED = "zg: command not found";
/**
 * zg 索引库目录名（<root>/.zvec-grep/）。门禁用例要在真实临时目录里**造出**这个目录，
 * 故同值在本文件独立抄一份而不是引 lib/routing.ts 的 INDEX_DIR_NAME：prod 改名之后，
 * 引常量等于「造出来的目录名跟着一起改」→ 门禁照样命中，测试就永远不会红。
 */
export const ZG_INDEX_DIR = ".zvec-grep";
/**
 * workspace manifest 文件名（<root>/.zvec-grep/manifest.json）。门禁只在**它也在场**时
 * 才认这个工作区建过索引——`.zvec-grep` 这个名字同时是 zg 全局 home 的目录名，只判目录
 * 会把祖先撞名的普通工作区误判成已建索引。同值独立抄一份，理由同上。
 */
export const ZG_MANIFEST_FILE = "manifest.json";

/** 版本下限的探测命令（字面量与 host.ts 的 probeZgVersion 同源，改一处两边都红）。 */
export const ZG_VERSION_COMMAND = "zg --version";
/** 索引参数能力探测命令（与 host.ts 的 probeZgIndexHelp 同源）。 */
export const ZG_INDEX_HELP_COMMAND = "zg --help index";
/** embedding 模型目录探测命令（与 host.ts 的 probeZgModelsHelp 同源）。 */
export const ZG_MODELS_HELP_COMMAND = "zg --help models";
/** 0.3.1 实测模型目录；默认夹具让生产路径的能力探测不挤占业务命令队列。 */
export const ZG_MODELS_HELP_OK = [
  "Supported text embedding models (one per workspace):",
  "  MODEL                               RUNTIME  INPUT       DIMS  TOKENS  BACKEND",
  "  ----------------------------------  -------  ----------  ----  ------  ---------------",
  "  local/all-minilm-l6-v2              local    text         384     256  transformers",
  "  local/bekko-256-int8                local    text         256   32768  bekko",
  "  local/bge-small-en-v1.5             local    text         384     512  transformers",
  "  local/embeddinggemma-300m           local    text         768    2048  llama-cpp",
  "  local/gte-modernbert-base           local    text         768    8192  transformers",
  "  local/jina-embeddings-v2-base-code  local    text         768    8192  transformers",
  "  local/multilingual-e5-small         local    text         384     512  transformers",
  "  local/nomic-embed-text-v1.5         local    text         768    8192  transformers",
  "  local/potion-code-16m-v2            local    text         256    1024  model2vec",
  "  local/potion-multilingual-128m      local    text         256    1024  model2vec",
  "  local/potion-retrieval-32m           local    text         512    1024  model2vec",
  "  local/qwen3-embedding-0.6b          local    text        1024    8192  llama-cpp",
  "  qwen/qwen3-vl-embedding             remote   text        2560   32000  qwen",
  "  qwen/qwen3.7-text-embedding         remote   text        1024  128000  qwen",
  "  qwen/text-embedding-v4              remote   text        1024    8192  qwen",
].join("\n");

export function modelsHelpRun(exitCode = 0): ShellRunResult {
  return {
    exitCode,
    stdout: { text: exitCode === 0 ? ZG_MODELS_HELP_OK : "" },
    stderr: { text: exitCode === 0 ? "" : "help unavailable" },
  };
}
/**
 * 就绪探测打到的端点（与 host.ts readDaemonUrl 的缺省 daemonUrl 同值独立抄一份：
 * 改了端点，这里对「探测到底打哪」的断言要先红）。0.1.23 起就绪判据是对 daemonUrl 的
 * 一次 MCP initialize 握手（HTTP 200 = 就绪），不再经 shell 发 `--check-ready`。
 */
export const DEFAULT_DAEMON_URL = "http://127.0.0.1:7999/mcp";
/** 自启/收尾命令（本包只在 transport=mcp 下发出）。 */
export const SERVER_START_COMMAND = "zg --server on";
export const SERVER_STOP_COMMAND = "zg --server off";
/** 真 daemon 应答的媒体类型（MCP 桩共用）。 */
export const SSE_CONTENT_TYPE = "text/event-stream";
/** 回执脱敏断言共用的消息（多处用例）。 */
export const TOKEN_LEAK_MESSAGE = "token 不得进工具回执";
/** 索引通道命令前缀（多条用例共用同一份字面量）。 */
export const INDEX_COMMAND_PREFIX = "zg --index";
/** 执行器缺席时替身抛的那句（三处共用：后台 spawn、就绪探测、版本探测）。 */
export const NO_EXECUTOR = "no such executor";
/** 健康的本机 zg：恰好等于下限值，故默认放行（实机 stdout 就是这一行 + 换行）。 */
export const ZG_VERSION_OK = `${MINIMUM_ZG_VERSION}\n`;

/**
 * 守护进程就绪探测的一发 HTTP 事实：打到的 URL 与随行的 Authorization 头
 * （无 token 时 undefined）。就绪判据 0.1.23 起是 HTTP initialize 握手，探测不再
 * 经 shell，所以记录的也是 HTTP 层形状（url/鉴权头），不是 ResolveRequest。
 */
export interface ServerProbeCall {
  url: string;
  authorization: string | undefined;
}

/** 一次健康的版本探测执行（stdout 只有版本号一行，实测形态）。 */
export function versionOkRun(): ShellRunResult {
  return { exitCode: 0, stdout: { text: ZG_VERSION_OK }, stderr: { text: "" } };
}

/** 一次「探到太老的 zg」的执行：退出 0、stdout 是那个旧版本号。 */
export function oldVersionRun(version: string): ShellRunResult {
  return { exitCode: 0, stdout: { text: `${version}\n` }, stderr: { text: "" } };
}

/** 本组反复用到的三个字面量：远程引用、端点、凭据所在环境变量名。 */
export const REMOTE_EMBEDDING = "qwen/text-embedding-v4";
export const REMOTE_ENDPOINT = "https://api.example.com/v1";
export const EMBED_KEY_ENV = "ZGTEST_EMBED_KEY";
/** 凭据的字面值（一次性夹具，不是任何真实凭据）。 */
export const FAKE_KEY = "sk-forwarded";

/**
 * 临时设一个环境变量，交回还原函数。
 * 还原走 Reflect.deleteProperty 而不是 `delete env[name]`：后者是动态键删除
 * （本仓 lint 明令禁止），而前者正是官方 scrubbedParentEnv 清理同名变量的写法。
 */
export function withEnv(name: string, value: string): () => void {
  // 保存原值而不是只删：进程环境里本就存在同名变量（CI 预设）时，只删会把
  // 用例结束后该变量的「原本就在」这一事实抹掉，污染后续用例。
  const original = process.env[name];
  process.env[name] = value;
  return () => {
    if (original === undefined) {
      Reflect.deleteProperty(process.env, name);
    } else {
      process.env[name] = original;
    }
  };
}

/**
 * 在 root 下造出一个「真建过索引」的索引库（目录 + 清单）。
 *
 * 清单按**真实** workspace manifest 的形状写（实测上游形状），且 `rootPaths` 真的指回这个
 * root：探测判据现在要校验清单结构与根路径覆盖，`{}` 那种占位会被判成「这不是一份索引」，
 * 于是所有依赖「已建索引」前提的用例都会掉进穷举通道。
 */
export function makeIndexed(root: string): void {
  mkdirSync(path.join(root, ZG_INDEX_DIR), { recursive: true });
  // 0.3.0 的 manifest 形状（实测现量）：indexVersion=2，根路径在
  // sourceRoot.recordedPath（0.2.x 的 manifestVersion/rootPaths 已不存在）。
  writeFileSync(
    path.join(root, ZG_INDEX_DIR, ZG_MANIFEST_FILE),
    `${JSON.stringify({
      sourceRoot: { recordedPath: root, recordedUsername: "tester" },
      scan: {
        globs: [],
        included_formats: [],
        excluded_formats: [],
        include_hidden: false,
        follow_symlinks: false,
        max_depth: null,
        max_file_size_bytes: null,
        use_default_ignores: true,
        ignore_files: [],
        nested_git: true,
      },
      indexVersion: 2,
      storageGeneration: "00000000-0000-0000-0000-000000000000",
      createdTime: 0,
      updatedTime: 0,
    })}\n`,
  );
}
/**
 * 官方环形缓冲的**字节**留存上限（宿主默认值，按官方件现解——见下面 `registryDefaults`，
 * 它在 installed `@deepseek-ai/dsh-jobs-local` 的 `DEFAULT_RETAIN_BYTES` 上取值）。
 * 换装前这里是本包自己的 `JOB_OUT_MAX_BYTES`（名义字节、实按 UTF-16 码元）；换装后
 * 裁剪归注册表，本包只在 4000 字符的尾窗那一步按码元计数，两套单位不再混用。
 */
/** 注册表配置里本文件要用到的四件默认值。 */
export interface RegistryDefaults {
  maxConcurrentJobsPerOwner: number;
  retainBytes: number;
  settledRetainBytes: number;
  pumpPollMs: number;
}

/**
 * 宿主装载期怎么解析 `LocalJobRegistry.Config`，这里就怎么取默认值：走官方件的
 * `~standard.validate`（实测 `validate({})` ⇒ `{10, 262144, 16384, 150}`，给部分覆盖会
 * 与默认合并）。为什么不在测试里照抄这些数：本文件钉的是**官方件的行为**，抄来的默认值
 * 只给我的理解作证——宿主哪天改容量或留存窗，测试仍绿而真宿主行为已经变了。
 * 这也是本仓那条门律（"不靠抄来的字面量成立"）在本包的落地。
 */
export function registryDefaults(row: Partial<RegistryDefaults> = {}): RegistryDefaults {
  // oxfmt-ignore
  const parsed = (
    // type-escape: 读插件 Config 的 schema 描述做断言；schemastery 类型面不暴露内部字段
    LocalJobRegistry.Config as unknown as {
      "~standard": {
        validate: (value: unknown) => { issues?: unknown; value: RegistryDefaults };
      };
    }
  )["~standard"].validate(row);
  assert.equal(parsed.issues, undefined, "官方默认值面应能被官方 schema 解析");
  return parsed.value;
}

export const HOST_DEFAULTS = registryDefaults();
export const RING_RETAIN_BYTES = HOST_DEFAULTS.retainBytes;
export const VIEW_CHARS = 4000;
/** 注册表容量（宿主默认，按 owner 计；本包作业一律未拥有 ⇒ 共用这一桶）。 */
export const LIVE_CAP = HOST_DEFAULTS.maxConcurrentJobsPerOwner;
/**
 * 泵拍间隔：测试里压到 25ms（宿主默认 150ms，实测）。压小不是取巧——它让**每一条**输出
 * 用例都真的走一遍注册表的周期泵，而不是只看落定前那最后一次排水。复核抓到的
 * 变异（把偏移读错一位、或每拍重灌全文）正是只有周期拍才咬得住的那种。
 */
export const PUMP_MS = 25;
/** host.ts 的 `STDERR_NOTE_CHARS`（未导出，这里同值抄一份）：上限哪天改动，下面那条
 *  注脚用例的 `assertBareCutBites` 会先红，不会静默误判通过。 */
export const STDERR_NOTE_CHARS = 400;

// ── 代理对夹具（C4：入会话日志的截断）───────────────────────────────────────
// 缺陷定义与 ocr-review 同源：宿主把工具结果持久化进会话日志，一枚孤立高/低代理会让
// 该会话之后的每次 Messages 请求整体失败。本包的输入是**仓库文件内容**（全系统 CJK 密度
// 最高的那道流），所以这不是理论路径。
//
// FAMILY = 👨‍👩‍👧‍👦，11 枚码元（4 枚代理对 + 3 枚裸 ZWJ）：周期不是 2 的幂，
// 于是"固定预算切在第几枚"是可算的，不必靠运气落在合法边界上。
export const FAMILY = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}";
/** 用例的牙齿：先证明**这一处不校正代理对的切法确实切开了代理对**，否则整条用例断的是空气
 *  （本分支已被这种误判通过夹具骗过一次，shared/test/text.test.ts 与 ocr-review 的代理
 *  用例都带同款自守）。`cut` 必须是与被测实现同一刀法、不校正代理对的 slice 结果。 */
export function assertBareCutBites(cut: string): void {
  assert.equal(
    cut.isWellFormed(),
    false,
    "裸 slice 没切开代理对 ⇒ 切点落在合法边界上，本用例对 no-op 实现也会绿",
  );
}

// ── 宿主替身 ──────────────────────────────────────────────────────────────

export interface MockExec {
  signal?: AbortSignal;
  // header 的形状与官方 SessionHeader 对齐到本包真读的那三位：cwd（会话工作区）、
  // parentSession（来源）与 origin（唯一分类依据；只有 subagent 才共享委派树配额）。
  agent?: {
    session?: {
      id?: unknown;
      header?: { cwd?: unknown; parentSession?: unknown; origin?: unknown };
    };
  } | null;
}

export interface GuardExec extends MockExec {
  name?: unknown;
  arguments?: unknown;
}

/** 宿主 webServer.register 收到的路由：这里只关心路径（断"一条路由也没注册"）。 */
export interface CapturedRoute {
  path: string;
  handler: unknown;
}

export interface CapturedTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  /** 官方 `ToolDefinition.isConcurrencySafe?(args)`：调度阶段宿主按它决定串行还是并行。 */
  isConcurrencySafe?: (args: unknown) => boolean;
  /** 官方 `ToolDefinition.timeoutMs`：宿主 timeout 策略按它给每次调用套墙钟截止。 */
  timeoutMs?: number;
  /** 官方 `ToolDefinition.presentCall?(args)`：调用态卡片，宿主在 execute 之前画。 */
  presentCall?: (args: unknown) => {
    card?: string;
    title?: string;
    kind?: string;
  };
  execute: (args: unknown, exec?: MockExec) => Promise<unknown>;
}

export interface StdoutShape {
  text: string;
  truncated?: boolean;
  spillPath?: string;
}

export interface ShellRunResult {
  exitCode: number | null;
  timedOut?: boolean;
  aborted?: boolean;
  stdout: StdoutShape;
  stderr: { text: string; truncated?: boolean };
  sandbox?: {
    mode: "read-only" | "workspace-write" | "danger-full-access";
    denied: boolean;
    /** "" 是刻意的探测：经序列化的运行态数据可能交回空串，归因层必须当「没配」。 */
    enforcement?: "full" | "partial" | "";
    runnerFailed?: boolean;
  };
}

/** 官方 SubprocessOutputReader 的本用例形状（observed 那条不被消费的路径）。 */
export interface MockReader {
  readFrom: (fromByte: number) => {
    text: string;
    nextOffset: number;
    lossy: boolean;
    spillPath?: string;
  };
}

export interface MockProc {
  status: "running" | "completed" | "killed";
  exitCode: number | null;
  /** 0.1.7 ShellProcess 的信号名（自然退出为 null）：官方作业的 detail 用它。 */
  signal: string | null;
  done: Promise<void>;
  resolveDone: () => void;
  /** 追加一段执行器已捕获的输出。observed 的读者按 **UTF-8 字节**偏移切，与官方件一致。 */
  emit: (channel: "stdout" | "stderr", text: string) => void;
  /**
   * 让某一通的读者出故障（复刻执行器侧的两种边角）：
   *  - `lossy`：请求的偏移已滑出在内存尾部 ⇒ 官方契约是交回留存尾并打 lossy；
   *  - `throw`：读者直接抛（进程已被回收一类）。官方泵对此**此后不再排这一路**（实测），
   *    所以本包的源必须自己兜住。
   */
  failRead: (channel: "stdout" | "stderr", mode: "lossy" | "throw") => void;
  /** 0.1.7 的非消费观察者接口：本包的 pull source 从这里读，与 readOutput 互不偷字节。 */
  observed: { stdout: MockReader; stderr: MockReader };
  kill: () => boolean;
  killCount: number;
  sandbox?: {
    mode: "read-only" | "workspace-write" | "danger-full-access";
    denied: boolean;
    enforcement?: "full" | "partial" | "";
    runnerFailed?: boolean;
  };
  /** 0.1.7 ShellExecution 的前台投影：后台 job 从不 await 它。 */
  result: () => Promise<ShellRunResult>;
}

/** resolve 请求的本用例视角镜像（含 0.1.7 的 deadline 策略字段与 stdout 上限）。 */
export interface ResolveRequest {
  command: string;
  workdir?: string;
  timeoutMs?: number;
  stdoutMaxBytes?: number;
  onExpiry?: string;
  /** 官方 `ShellExecRequest.sandboxPolicy`：zvec 必须把会话策略原样带过去。 */
  sandboxPolicy?: unknown;
  env?: Record<string, string>;
}

export interface ShellMock {
  resolveCalls: ResolveRequest[];
  /**
   * 版本下限探测（`zg --version`）的请求单。**刻意不排进 resolveCalls**：那是各用例断言
   * 命令形态（命令文本/workdir/env）的地方，把基础设施探测混进去会让这些断言被一次
   * 与被测行为无关的调用顶掉。单独记录下来，断言探测行为时看这里。
   */
  versionProbeCalls: ResolveRequest[];
  /** 索引参数能力探测（`zg --help index`）的请求单，同样不排进 resolveCalls。 */
  indexHelpCalls: ResolveRequest[];
  /** embedding 模型目录探测（`zg --help models`）的请求单，不排进业务命令断言。 */
  modelsHelpCalls: ResolveRequest[];
  /** 能力探测的交回结果；undefined 时按空 help（旧 zg，全部能力 false）处理。 */
  zgIndexHelpResult?: ShellRunResult;
  /** embedding 模型帮助的交回结果；undefined 时使用 0.3.1 实测目录。 */
  zgModelsHelpResult?: ShellRunResult;
  /** 能力探测执行时直接抛错（模拟执行器缺席）：按全 false 缓存不命中处理。 */
  indexHelpProbeThrows: boolean;
  /** 版本探测这一次执行要交回的结果；undefined = 健康的本机 zg（下限值本身）。 */
  zgVersionResult: ShellRunResult | undefined;
  /** 版本探测这一次执行直接抛错（模拟执行器缺席/spawn 失败）：同样必须按「读不懂」放行。 */
  versionProbeThrows: boolean;
  /**
   * 守护进程就绪探测（HTTP initialize 握手）的记录（与 versionProbeCalls 同一个理由：
   * 它是基础设施的一次自检，不该占被测命令的队列，也不该混进 resolveCalls 的断言里）。
   */
  serverProbeCalls: ServerProbeCall[];
  /** 就绪探测（initialize 握手）收到的 AbortSignal（独立超时断言用，与 calls 一一对应）。 */
  serverProbeSignals: AbortSignal[];
  /** 守护进程就绪态：缺省 false（未就绪＝直连模式），要 background 用例显式改 true。 */
  serverReady: boolean;
  /** 自启用：置 true 后第二次就绪探测起读 true（第一发仍 false）——拉起→重探的窗口
   *  从测试外部钉不住（重探紧跟 spawn），让 mock 自己翻面。 */
  serverReadyAutoFlip: boolean;
  /** 就绪探测这一发直接抛错（模拟网络层失败/abort）：按未就绪处理，绝不外抛。 */
  serverProbeThrows: boolean;
  /** 钉死应答状态码（401 用例）：置值后忽略 serverReady，一律回这个状态。 */
  serverProbeStatus: number | undefined;
  /** 回 200 但**不带** mcp-session-id 应答头：对端不是预期的 MCP 面，必须算未就绪。 */
  serverProbeOmitSessionHeader: boolean;
  /** notifications/initialized 补发这一支直接抛错：初始化通知失败不得改判就绪。 */
  serverProbeNoticeThrows: boolean;
  runResults: ShellRunResult[];
  startCalls: ResolveRequest[];
  startedProcs: MockProc[];
  startThrows: "none" | "error" | "alien";
  /**
   * N>0 ⇒ 从第 N 次后台 spawn 之后本包再也拿不到注册表（复刻"handler 在 await 里让出一拍，
   * 那期间 jobs 那一行被换掉"）。判据放在 `get` 里、按 `startCalls` 的条数算，不引新状态。
   */
  vanishJobsAfterExecute: number;
  resolve: (spec: ResolveRequest) => unknown;
  /** 0.1.7 唯一的执行入口（取代 run/start）：前台取 handle.result()，后台留 handle。 */
  execute: (spec: unknown) => Promise<MockProc>;
}

const CORDIS_SERVICES: unique symbol = Symbol.for("cordis.services") as never;

export interface MockCtx {
  /** volatile 引用背后的活值：测试改它 = 设置卡改值（宿主写进同一枚引用，读侧立刻生效）。
   *  初值即导出 Config 的逐字段 `.default()`（复刻 cordis 装载期填默认的那一步）。 */
  settingsValue: Record<string, unknown>;
  /**
   * describe() 里 `ns === 'locale'` 那一行的 value（官方 dsh-client-locale 拥有的命名空间文档）。
   * 缺省 = 该行不存在（没装官方 locale 插件 / 条目没被投影）→ 宿主按中文默认出文案。
   */
  localeDocument?: Record<string, unknown>;
  /** settings.configure 的调用记录（页面策略 + owner fiber）。 */
  configureCalls: { presentation: { auto?: boolean }; owner: unknown }[];
  /** 本插件 fiber 的替身：configure 的 owner 必须原样带回它（断言用）。 */
  fiber: { id: string };
  toolsRegistered: CapturedTool[];
  guardFns: ((exec: GuardExec) => string | undefined)[];
  sections: { name: string; order: number; text: string }[];
  routes: CapturedRoute[];
  unregistered: string[];
  effectDisposers: (() => unknown)[];
  noWebServer: boolean;
  /** webServer 替身的 `host` 成员（官方唯一可读的非回环信号，installed dsh-host-webserver
   *  d.ts `:50`）。缺省 undefined = 没声明绑到哪张网卡 ⇒ `servingNonLoopback` 恒 false；
   *  不设这一位的话，那道锁在真实接线上从没被拨开过。 */
  webServerHost?: string;
  /** true ⇒ ctx.get("jobs") 交不出注册表（宿主没装 dsh-jobs-local 的那一档）。 */
  noJobs: boolean;
  /** 官方注册表的实现本身（见 makeJobRegistry）；重建作业的真身都在它里面。 */
  jobs: LocalJobRegistry;
  /** 已登记的作业号，按登记顺序（位置语义的唯一来源，见 withJobIdSink）。 */
  jobIds: string[];
  /** 官方会话存储的活会话表：`id -> 它的父会话 id`（无父不出现在表里）。 */
  sessionLinks: Record<string, string>;
  /** 会话分类（与 sessionLinks 同键）：只有 subagent 才沿 parentSession 共享配额。 */
  sessionOrigins: Record<string, string>;
  /** true ⇒ ctx.get("sessions") 交不出会话存储（宿主没装 dsh-session 的那一档）。 */
  noSessions: boolean;
  shell: ShellMock;
  settings: {
    /** 页面策略登记：宿主用它决定要不要自动生成表单页（0.1.7 起本包唯一的 settings 写侧动作）。 */
    configure: (presentation: { auto?: boolean }, owner?: unknown) => () => void;
    /** 跨命名空间读的官方入口：本包只用它取 locale.preference（文案语言）。 */
    describe: () => { ns: string; value: unknown }[];
  };
  tools: {
    register: (def: CapturedTool) => void;
    guard: (fn: (exec: GuardExec) => string | undefined) => void;
  };
  systemPrompt: { section: (sec: { name: string; order: number; text: string }) => void };
  timerCalls: { fn: () => void; ms: number }[];
  std: { timer: { timeout: (fn: () => void, ms: number) => () => void } };
  get: (name: string) => unknown;
  /** 旧版 reflect 别名：仍与符号服务注册表指向同一份实现。 */
  reflect: { provide: (name: string, instance: unknown) => () => void };
  /** alpha.2 起 Service 构造函数写入的符号注册表。 */
  readonly [CORDIS_SERVICES]: { provide: (name: string, instance: unknown) => () => void };
  /** 经 reflect.provide 注册的服务（`ctx.get` 的兜底读取接口）。 */
  services: Record<string, unknown>;
  /** ctx.on(event, handler)：登记事件监听；替身按事件名分桶保存，供 preExecuteOf 串联瀑布。 */
  on: (
    event: string,
    handler: (exec: GuardExec, next: () => Promise<unknown>) => unknown,
  ) => () => void;
  /** 取某个事件名下的监听器（按注册顺序）：preExecuteOf 串联瀑布用。 */
  eventHandlers: (event: string) => ((exec: GuardExec, next: () => Promise<unknown>) => unknown)[];
  effect: (factory: () => (() => void) | undefined) => void;
  /** ctx.inject(deps, fn)：cordis 立即用带齐依赖的子上下文回调一次（这里就是 ctx 自己）。 */
  inject: (deps: readonly string[], attach: (child: unknown) => void) => void;
}

/** 可控延迟：借道 Promise.withResolvers（运行时 Node≥22 可用）。 */
export function deferred(): { promise: Promise<void>; resolve: () => void } {
  // type-escape: 运行时探测 Promise.withResolvers；Node 类型面未声明时按可选面读取
  const constructor = Promise as unknown as {
    withResolvers: () => { promise: Promise<void>; resolve: () => void };
  };
  return constructor.withResolvers();
}

/**
 * 官方注册表的**实现本身**，不是假件。
 *
 * 为什么不用假件：本包这次换装删掉的是自己实现过的环形缓冲、容量与淘汰，替身若按"我以为的官方
 * 语义"写，测试就是在给我的理解作证——换装类改动最典型的误判通过。直接起官方件，卡片契约
 * （status 词表、shown/total、已截断/缓冲区溢出两条打标）就被钉在真行为上；官方改了语义，
 * 这里先红。
 *
 * 默认值全部经官方 schema 现解（只把泵拍压小，理由见 PUMP_MS），构造器吃已解析 config。
 */
export function makeJobRegistry(): LocalJobRegistry {
  return new LocalJobRegistry(new Context(), registryDefaults({ pumpPollMs: PUMP_MS }));
}

/**
 * 官方发的作业号是 `<kind>-<randomUUID 前 16 位>`（不是 `<kind>-<序号>`），所以用例里任何
 * "第 n 条"的位置语义都只能来自**登记时收下的号**。这枚壳把 start 的返回值按序记进 sink，
 * 位置由发起顺序决定、与后来的淘汰无关。
 */
export function withJobIdSink(registry: LocalJobRegistry, sink: string[]): LocalJobRegistry {
  const start = registry.start.bind(registry);
  registry.start = (spec: Parameters<LocalJobRegistry["start"]>[0]) => {
    const id = start(spec);
    sink.push(String(id));
    return id;
  };
  return registry;
}

/**
 * 等过一拍注册表的周期泵。pull source 的增量是由泵搬进环形缓冲的（实测：start 里同步跑第一拍，
 * 之后每 pumpPollMs 一拍），所以"起了进程 + 进程产出了输出"与"卡片读得到输出"之间隔着
 * 至少一拍——不等这一拍就等于在测最后一次排水，那正是复核点出的盲区。
 */
export async function pumpTick(): Promise<void> {
  const gate = deferred();
  setTimeout(gate.resolve, PUMP_MS * 3);
  return gate.promise;
}

/**
 * 官方落定排在 `proc.done` 的微任务链上（producer done → 收尾排水 → settle），而本文件
 * 的 handler 是**同步**调用的：不给事件循环一次机会，投影读到的还是"在跑"。
 * setImmediate 是一次宏任务 ⇒ 之前的所有微任务（含注册表落定）都已跑完。
 */
export async function settledTick(): Promise<void> {
  const gate = deferred();
  setImmediate(gate.resolve);
  return gate.promise;
}

/** 占位方法：只需要「存在且是函数」，不需要行为。 */
export function noop(): void {
  void 0;
}

// ── 导出 Config schema 的内省工具（0.1.7 隐式注册的三条判据都从这里来）────────
//
// 为什么不照抄字段名：命名空间与可编辑字段在 0.1.7 都是宿主**从 schema 反推**的，
// 测试再照抄一份就成了第三份真相——漂移的是测试，不是代码。

/** Config schema 的字段节点（读 meta/type/dict 用，不复制 schema 结构）。 */
export interface SchemaNode {
  type?: string;
  meta?: Record<string, unknown>;
  dict?: Record<string, SchemaNode>;
}

/** 导出 Config schema 的 dict（唯一来源：字段名与元数据都从宿主实际读的那份来）。 */
export function configDict(): Record<string, SchemaNode> {
  // type-escape: 读插件 Config 的 schema dict 做键集断言；schemastery 类型面不暴露 dict
  return (plugin.Config as unknown as SchemaNode).dict ?? {};
}

/** 导出 Config schema 的字段名清单（唯一来源：不手写，漏字段就是测试的事）。 */
export const CONFIG_KEYS: string[] = Object.keys(configDict());

/** 逐字段 schema 默认 —— 等价于 0.1.6 交给 `settings.register(ns, schema, { base })`
 *  的那份底座，0.1.7 把它搬到了 schema 的 `.default()` 上（少一层「底座」）。 */
export function schemaDefaults(): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(configDict()).map(([key, field]) => [key, field.meta?.["default"]]),
  );
}

/**
 * 复刻宿主 packages/settings/settings/src/schema.ts 的 volatileForm()：
 * 「自身标了 volatile」或「是 object 且子树里有可编辑字段」的字段才进表单。
 * @returns 顶层 object 时给表单字段名清单；叶子可编辑时给 []；
 *  null = 该子树没有任何可编辑字段 → 宿主 describe() 会整条跳过本条目
 *  （settings/src/index.ts 里 `volatileForm(schema)` 空判即 `return []` 的那一处），写入则抛
 *  `has no volatile fields`（同文件的那句 throw）。
 *  （用 null 而不是 undefined 表"没有"：本仓 lint 的 consistent-return 配了
 *  `treatUndefinedAsUnspecified`，`return undefined` 记作无值返回、与 `return []` 冲突。）
 */
export function volatileFormOf(node: SchemaNode): string[] | null {
  if (node.meta?.["volatile"] === true) {
    return [];
  }
  if (node.type !== "object") {
    return null;
  }
  const kept = Object.entries(node.dict ?? {}).flatMap(([key, child]) =>
    volatileFormOf(child) === null ? [] : [key],
  );
  return kept.length === 0 ? null : kept;
}

/** cordis.patch.yml 里的裸条目 id —— 0.1.7 的 settings 命名空间就是它。
 *  读文件而不是抄常量：卡片 namespace / 端点 / 命名空间三处都按它对齐，
 *  写死会让测试与包体漂移。 */
export function patchEntryId(): string {
  const yml = readFileSync(fileURLToPath(new URL("../cordis.patch.yml", import.meta.url)), "utf8");
  const ids = Array.from(
    yml.matchAll(/^\s*-\s+id:\s*(?<id>\S+)\s*$/gmu),
    (row) => row.groups?.["id"] ?? "",
  );
  assert.ok(ids.includes("dsh-plugin-shared"), "shared 供应行必须使用固定 id");
  const id = ids.find((candidate) => candidate !== "" && candidate !== "dsh-plugin-shared");
  assert.ok(
    typeof id === "string" && id.length > 0,
    "cordis.patch.yml 里没有本包的裸 `- id:` 条目",
  );
  return id;
}

/**
 * isZvecGrepHost 的失败样本：非对象、空对象、有壳无方法、少某一位——
 * 守卫必须逐一识破，apply 才可能在错注入时硬报错而不是运行到一半崩。
 */
export function incompleteHosts(): unknown[] {
  const full = {
    settings: { describe: noop, configure: noop },
    shell: { resolve: noop, execute: noop },
    tools: { register: noop, guard: noop },
    systemPrompt: { section: noop },
    std: { timer: { timeout: noop } },
    get: noop,
    on: () => noop,
  };
  return [
    null,
    5,
    "host",
    {},
    { ...full, get: 0 },
    { ...full, std: { timer: {} } },
    { ...full, shell: { ...full.shell, execute: undefined } },
    { ...full, tools: { ...full.tools, guard: 0 } },
    { ...full, systemPrompt: { ...full.systemPrompt, section: null } },
    { ...full, settings: [] },
    // describe 是 0.1.7 跨命名空间取 locale 偏好的唯一入口：缺了它文案语言无从可查，
    // 守卫必须在 apply 当场识破，而不是让第一次工具调用去撞 undefined。
    { ...full, settings: { configure: noop } },
  ];
}

/**
 * 临时接管 `console.warn`，把每一行收进 `sink` 并交回还原函数。
 *
 * 为什么需要它：本仓根 `pnpm check` 的噪点表把「测试期间漏出的 console 输出」判成一条噪点，
 * 而「让路」那一支按设计就要 warn 一行给用户看。捕获而不是静音，顺带把「确实说了一声」
 * 变成可断言的判据（真静音会让"忘了告知"也照样绿）。
 * @param sink 收到的每一行
 * @returns 还原 `console.warn` 的函数
 */
export function captureWarn(sink: string[]): () => void {
  const spy = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]): void => {
    sink.push(args.map(String).join(" "));
  });
  return (): void => {
    spy.mockRestore();
  };
}

/**
 * 就绪探测的 HTTP 桩：形状对齐 lib/server-probe.ts 的 probeServerReady 的真实 fetch 调用面
 * （(url, init) 交回一个带 status 的 Response；200 必须带 mcp-session-id 应答头，
 * 否则 host 侧的头校验会把一切就绪用例判红）。按 shell 的开关回答：
 * serverProbeThrows → 直接抛错（网络层失败/abort 都算这一支）；
 * serverProbeStatus 钉死 → 无视 serverReady 一律回该状态码（401 用例）；
 * 其余 → serverReady 的翻面语义（serverReady / serverReadyAutoFlip）。
 * 每一发 initialize 把 url、Authorization 头与 init.signal 记进 serverProbeCalls /
 * serverProbeSignals（无 token 时 authorization 记 undefined）。就绪成立后 host 会
 * 补发 notifications/initialized——那一发是收尾不是判据，回 202、不进计数数组。
 */
export function makeServerProbeFetch(
  shell: ShellMock,
): (url: unknown, init?: unknown) => Promise<Response> {
  return async (url: unknown, init?: unknown): Promise<Response> => {
    const typedInit = init as
      | { headers?: Record<string, string>; body?: string; signal?: AbortSignal }
      | undefined;
    const authorization =
      typedInit?.headers?.["Authorization"] ?? typedInit?.headers?.["authorization"];
    if (typedInit?.body?.includes(INITIALIZED_METHOD) === true) {
      if (shell.serverProbeNoticeThrows) {
        throw new Error(NO_EXECUTOR);
      }
      return new Response("", { status: 202 });
    }
    shell.serverProbeCalls.push({
      url: String(url),
      authorization: typeof authorization === "string" ? authorization : undefined,
    });
    if (typedInit?.signal !== undefined) {
      shell.serverProbeSignals.push(typedInit.signal);
    }
    if (shell.serverProbeThrows) {
      throw new Error(NO_EXECUTOR);
    }
    let status: number;
    if (shell.serverProbeStatus !== undefined) {
      status = shell.serverProbeStatus;
    } else if (shell.serverReadyAutoFlip && shell.serverProbeCalls.length > 1) {
      status = 200;
    } else {
      status = shell.serverReady ? 200 : 503;
    }
    if (status !== 200 || shell.serverProbeOmitSessionHeader) {
      return new Response("probe stub", { status });
    }
    return new Response("probe stub", { status, headers: { "mcp-session-id": "probe-session" } });
  };
}

export function makeCtx(): MockCtx {
  /** 与 ctx.jobs 同一份数组：登记一条就追加一枚号（见 withJobIdSink）。 */
  const jobIds: string[] = [];
  /** ctx.on 登记的事件监听（按事件名分桶）：pre-execute 那道用户确认闸就落在这里。 */
  const eventListeners = new Map<
    string,
    ((exec: GuardExec, next: () => Promise<unknown>) => unknown)[]
  >();
  const shell: ShellMock = {
    resolveCalls: [],
    versionProbeCalls: [],
    indexHelpCalls: [],
    modelsHelpCalls: [],
    indexHelpProbeThrows: false,
    zgVersionResult: undefined,
    versionProbeThrows: false,
    serverProbeCalls: [],
    serverProbeSignals: [],
    serverReady: false,
    /** 自启用：置 true 后第二次就绪探测起读 true（第一发仍 false）——拉起→重探的
     *  窗口从测试外部钉不住（重探紧跟在 spawn 之后），让 mock 自己翻面。 */
    serverReadyAutoFlip: false,
    serverProbeThrows: false,
    serverProbeStatus: undefined,
    serverProbeOmitSessionHeader: false,
    serverProbeNoticeThrows: false,
    runResults: [],
    startCalls: [],
    startedProcs: [],
    startThrows: "none",
    vanishJobsAfterExecute: 0,
    resolve(spec) {
      if (spec.command === ZG_VERSION_COMMAND) {
        shell.versionProbeCalls.push(spec);
      } else if (spec.command === ZG_INDEX_HELP_COMMAND) {
        shell.indexHelpCalls.push(spec);
      } else if (spec.command === ZG_MODELS_HELP_COMMAND) {
        shell.modelsHelpCalls.push(spec);
      } else {
        shell.resolveCalls.push(spec);
      }
      return spec;
    },
    // 0.1.7：execute 是前后台唯一入口。判据沿用宿主自身的分工——runForeground 必带
    // timeoutMs（deadline），后台 rebuild 不带（shell 契约：后台不应用超时）。
    async execute(rawSpec) {
      // 官方 execute 的入参在替身上是 unknown（官方 abstract Service 的方法子集投影），
      // 这里只读两个字段，故先收成最小形状而不是断言成某个具体请求类型。
      const spec = rawSpec as { command: string; timeoutMs?: number };
      const isVersionProbe = spec.command === ZG_VERSION_COMMAND;
      const isIndexHelpProbe = spec.command === ZG_INDEX_HELP_COMMAND;
      const isModelsHelpProbe = spec.command === ZG_MODELS_HELP_COMMAND;
      const isBackground = spec.timeoutMs === undefined;
      if (isBackground) {
        if (shell.startThrows === "error") {
          throw new Error(NO_EXECUTOR);
        }
        if (shell.startThrows === "alien") {
          // 跨 realm 抛出的 Error：本域 `instanceof Error` 为 false，走 String() 兜底
          vm.runInNewContext("throw new Error('boom from another realm')");
        }
        shell.startCalls.push(rawSpec as ResolveRequest);
      }
      if (isVersionProbe && shell.versionProbeThrows) {
        throw new Error(NO_EXECUTOR);
      }
      if (isIndexHelpProbe && shell.indexHelpProbeThrows) {
        throw new Error(NO_EXECUTOR);
      }
      const dfr = deferred();
      // 两条流各自的"已捕获全文"与故障开关：形状对齐官方 SubprocessOutputReader，
      // 于是本包那条 read(fromByte) 的偏移算得对不对，是真的能被测出来的。
      const captured: Record<"stdout" | "stderr", string> = { stdout: "", stderr: "" };
      const faults: Record<"stdout" | "stderr", { lossy: boolean; throws: boolean }> = {
        stdout: { lossy: false, throws: false },
        stderr: { lossy: false, throws: false },
      };
      const reader = (channel: "stdout" | "stderr"): MockReader => ({
        readFrom: (fromByte) => {
          if (faults[channel].throws) {
            throw new Error("already reaped");
          }
          const bytes = Buffer.from(captured[channel], "utf8");
          return {
            text: bytes.subarray(Math.min(fromByte, bytes.length)).toString("utf8"),
            nextOffset: bytes.length,
            lossy: faults[channel].lossy,
          };
        },
      });
      const proc: MockProc = {
        status: "running",
        exitCode: null,
        signal: null,
        done: dfr.promise,
        resolveDone: dfr.resolve,
        emit: (channel, text) => {
          captured[channel] += text;
        },
        failRead: (channel, mode) => {
          if (mode === "lossy") {
            faults[channel].lossy = true;
            return;
          }
          faults[channel].throws = true;
        },
        observed: { stdout: reader("stdout"), stderr: reader("stderr") },
        kill: () => {
          proc.killCount += 1;
          return true;
        },
        killCount: 0,
        // 前台投影：队列按序消费（保持旧 run() 「发起时 shift」的取值次序）。
        // 版本探测**不吃这条队列**：它不是被测命令的结果，是基础设施的一次自检；
        // 混进队列会让每条断言命令结果的用例都被一次无关探测顶掉。
        // （就绪探测 0.1.23 起走 HTTP，不再到 shell，这里不再有它的分支。）
        result: async () => {
          if (isVersionProbe) {
            return shell.zgVersionResult ?? versionOkRun();
          }
          if (isIndexHelpProbe) {
            return (
              shell.zgIndexHelpResult ?? { exitCode: 0, stdout: { text: "" }, stderr: { text: "" } }
            );
          }
          if (isModelsHelpProbe) {
            return shell.zgModelsHelpResult ?? modelsHelpRun();
          }
          return (
            shell.runResults.shift() ?? {
              exitCode: 0,
              stdout: { text: "OK" },
              stderr: { text: "" },
            }
          );
        },
      };
      if (isBackground) {
        shell.startedProcs.push(proc);
      }
      return proc;
    },
  };
  // 0.1.23 起就绪探测走 HTTP（对 daemonUrl 的 initialize 握手），不再经 shell。
  // 把桩装进 lib/server-probe.ts 模块级的 setServerProbeFetch：注意它是**最近一次
  // makeCtx 生效**（gate 在探测时现读模块级变量）。本文件里 ctx2 一类用法都是顺序性的
  // （造完即用），若出现「造 ctx2 后回头用 ctx」的用例，探测会落到 ctx2 的桩上——那是
  // 用例自己的错。
  setServerProbeFetch(makeServerProbeFetch(shell));
  const services: MockCtx["services"] = {
    // 宿主常态：sandbox-policy 服务在。默认给一份能解析的策略，免得每条结果都挂
    // 「策略未下发」尾注；要验降级三档的用例各自删掉或替换这一位。
    sandboxPolicy: {
      resolve: () => ({ mode: "danger-full-access", workspaceRoot: "/tmp" }),
    },
  };
  const serviceRegistry = {
    provide(name: string, instance: unknown) {
      // 复刻真 cordis：同作用域同名再 provide 同步抛（`Service` 构造即走这里）。
      // 不去重而静默覆盖，会让「第二份装配被锁挡住」这条判据在单测里看不见。
      if (services[name] !== undefined) {
        throw new Error(`service "${name}" has been registered`);
      }
      services[name] = instance;
      return () => {
        services[name] = undefined;
      };
    },
  };
  const ctx: MockCtx = {
    services,
    // 复刻 cordis 装载期的结果：volatile 字段的活值 = Config schema 的逐字段默认。
    // 用例要改设置就改这张表（引用现读，等价于用户在设置卡上写了一次）。
    settingsValue: schemaDefaults(),
    configureCalls: [],
    fiber: { id: "zvec-grep-fiber" },
    toolsRegistered: [],
    guardFns: [],
    sections: [],
    routes: [],
    unregistered: [],
    effectDisposers: [],
    noWebServer: false,
    noJobs: false,
    jobs: withJobIdSink(makeJobRegistry(), jobIds),
    jobIds,
    sessionLinks: {},
    sessionOrigins: {},
    noSessions: false,
    shell,
    settings: {
      configure: (presentation: { auto?: boolean }, owner?: unknown) => {
        ctx.configureCalls.push({ presentation, owner });
        return (): void => {
          void 0;
        };
      },
      // 0.1.7 唯一的跨命名空间读：只投影本包用到的 ns/value 两列。
      // localeDocument 缺省 = 该行不存在（没装 client-locale）→ 中文默认。
      describe: () =>
        ctx.localeDocument === undefined ? [] : [{ ns: "locale", value: ctx.localeDocument }],
    },
    eventHandlers: (event: string) => eventListeners.get(event) ?? [],
    on(event: string, handler: (exec: GuardExec, next: () => Promise<unknown>) => unknown) {
      const bucket = eventListeners.get(event) ?? [];
      bucket.push(handler);
      eventListeners.set(event, bucket);
      return () => {
        const at = bucket.indexOf(handler);
        if (at !== -1) {
          bucket.splice(at, 1);
        }
      };
    },
    tools: {
      register(def) {
        ctx.toolsRegistered.push(def);
      },
      guard(fn) {
        ctx.guardFns.push(fn);
      },
    },
    systemPrompt: {
      section(sec) {
        ctx.sections.push(sec);
      },
    },
    timerCalls: [],
    std: {
      timer: {
        timeout(fn: () => void, ms: number) {
          ctx.timerCalls.push({ fn, ms });
          return () => {
            void 0;
          };
        },
      },
    },
    get(name: string): unknown {
      const webServer = {
        register: (route: CapturedRoute) => {
          ctx.routes.push(route);
          return () => {
            ctx.unregistered.push(route.path);
          };
        },
        // 官方那一位是 getter（`get host(): string | undefined`），替身给同形的普通成员。
        host: ctx.webServerHost,
      };
      if (name === "sessions") {
        // 复刻「宿主没装会话存储」那一档：rootSessionKeyOf 随之退化成「有父用父、无父用自己」。
        // 官方会话存储的最小替身：活会话表 `id -> header.parentSession`。默认空表
        // （等价于「没有子代理」）；要测委派树时用 ctx.sessionLinks 填。
        return ctx.noSessions
          ? undefined
          : {
              list: () =>
                Object.entries(ctx.sessionLinks).map(([id, parent]) => ({
                  id,
                  header: {
                    parentSession: parent,
                    ...(ctx.sessionOrigins[id] === undefined
                      ? {}
                      : { origin: ctx.sessionOrigins[id] }),
                  },
                })),
            };
      }
      if (name === "jobs") {
        // 官方注册表的实现本身（不是假件，理由见 makeJobRegistry）；noJobs 那一条
        // 复刻"宿主没装 dsh-jobs-local"的档，此时重建读取接口必须回答不可用而不是抛穿。
        // vanished = 第 N 次后台 spawn 之后服务被换掉那一档（判据按 startCalls 计数）。
        const vanished =
          shell.vanishJobsAfterExecute > 0 &&
          shell.startCalls.length >= shell.vanishJobsAfterExecute;
        return ctx.noJobs || vanished ? undefined : ctx.jobs;
      }
      if (name === "webServer") {
        return ctx.noWebServer ? undefined : webServer;
      }
      return ctx.services[name];
    },
    reflect: serviceRegistry,
    [CORDIS_SERVICES]: serviceRegistry,
    effect(factory) {
      const dispose = factory();
      if (dispose !== undefined) {
        ctx.effectDisposers.push(dispose);
      }
    },
    // ctx.inject(deps, fn)：cordis 立即用带齐依赖的子上下文回调一次。本包用到的
    // settings + effect 两项在真实宿主上同为 ctx 的成员，故直接把 ctx 交给回调。
    inject: (_deps: readonly string[], attach: (child: unknown) => void) => {
      attach(ctx);
    },
  };
  return ctx;
}

/**
 * 复刻 cordis 交进 apply 的那份 Config：每个 volatile 字段一枚**稳定引用**，
 * 其 get() 现读 ctx.settingsValue —— 与真实 Volatile 的「引用不变、值可变」同构
 * （cosmokit createVolatile 也只有一个 get()）。volatile 与否**从导出 schema 现读**
 * （字段 meta.volatile）：volatile 字段交引用（值缺 = 条目未投影的退化档）；非 volatile
 * 部署值（超时三项 + stdout 上限）按装载期行为交普通值，缺键也填 schema 默认
 * （cordis 按 schema 校验时 `.default()` 无条件兜底，不存在「空引用」形态）。字段名取自
 * 导出的 Config，故 schema 加/删字段时这里自动跟上，不会测一份代码一份。
 */
export function liveConfigRefs(ctx: MockCtx): Record<string, unknown> {
  return Object.fromEntries(
    CONFIG_KEYS.map((key) => {
      const field = configDict()[key];
      if (field?.meta?.["volatile"] === true) {
        return [key, { get: (): unknown => ctx.settingsValue[key] }];
      }
      // 普通值形态：settingsValue 缺键（如「设置全缺」用例）时按装载期语义填 schema 默认。
      const plain = ctx.settingsValue[key] ?? field?.meta?.["default"];
      return [key, plain];
    }),
  );
}

// ── 真实临时工作区（root 存在性预检）──────────────────────────────────────

/** 把一个已经存在的目录挂给当前用例回收（`mkdirSync` 造出来的兄弟目录走这一道）。 */
export function trackDir(dir: string): string {
  onTestFinished(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

/**
 * 用例级临时目录：一造出来就挂给**正在跑的那条用例**回收。
 *
 * 为什么不是文件级登记表 + afterAll：vitest 的 afterAll 只在它所属 describe 跑完时触发
 * （实测：把钩子挂在文件里第一个 describe 上，后面套件登记的项一条都收不到）。此前那份写法
 * 就是这么一个早退的钩子——一次 `vitest run test/host.test.ts` 在 os.tmpdir() 留下 228 枚
 * `zvec-*` 目录。挂在用例上才与「谁造的谁收」对齐，也才容得下 `-t` 只跑某几条的形态。
 */
export function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  return trackDir(dir);
}

/**
 * 套件级工作区（整条 describe 共用一枚）。`onTestFinished` 在 beforeAll 里没有「当前用例」，
 * 实测抛 `Hook onTestFinished() can only be called inside a test`，所以这两枚改由所在
 * describe 的 afterAll 收尾：用了它就必须就地配一个 afterAll。
 */
export function wsForSuite(prefix = "zvec-root-"): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  makeIndexed(dir);
  return dir;
}
/** 索引通道的缺省命令行（0.3.0：主查询走显式 --hybrid= 路由）：既有断言反复引用，抽成常量。 */
export const INDEXED_SEARCH_COMMAND =
  "zg --hybrid='hi' --limit 10 --preview short --refresh wait --device 'auto' --mode auto";

/** 一个真实存在但**没有** zg 索引的目录（穷举检索路径的前提）。 */
export function bareWs(name = "bare"): string {
  return tempDir(`zvec-${name}-`);
}

/**
 * 一个真实存在的目录（zg 要求 root 写到磁盘存在）。
 *
 * 默认**已建索引**：检索工具在无索引时会自动改走穷举词法通道（见 host.ts 的
 * pickChannel），所以绝大多数用例要的是「有索引」这一前提，否则构造出来的命令形态
 * 与被断言的东西对不上。确需「无索引」工作区时用 bareWs()。
 */
export function ws(name = "root"): string {
  const created = bareWs(name);
  makeIndexed(created);
  return created;
}

/**
 * 走真实 apply。第二参是**行 config**（组合包层/用户层行的 `config:`）：0.1.7 由
 * cordis 在装载期把它合进 schema 默认（显式 undefined 的字段不覆盖，等价于旧的
 * compact()），再交 volatile 引用——这里复刻的就是那一步合并。
 */
export function applyTo(ctx: MockCtx, rowConfig?: Record<string, unknown>): void {
  // type-escape: 测试直接调用插件 apply；宿主上下文是手写替身，按 apply 的实参面断言
  const host = plugin as unknown as { apply: (hostArg: unknown, cfg: unknown) => void };
  if (rowConfig !== undefined) {
    const kept = Object.fromEntries(
      Object.entries(rowConfig).filter(([, value]) => value !== undefined),
    );
    Object.assign(ctx.settingsValue, kept);
  }
  host.apply(ctx, liveConfigRefs(ctx));
}

export function toolOf(ctx: MockCtx, name: string): CapturedTool {
  const tool = ctx.toolsRegistered.find((entry) => entry.name === name);
  assert.ok(tool, `expected tool ${name}`);
  return tool;
}

export function guardOf(ctx: MockCtx): (exec: GuardExec) => string | undefined {
  const [guard] = ctx.guardFns;
  assert.ok(guard, "expected one guard");
  return guard;
}

/**
 * 跑一次 pre-execute 瀑布：按注册顺序把每个监听器串起来，任一监听器不给 `next()`
 * 就以它的返回值统一处理。返回的 `allow` 表示整条瀑布放行。
 * 返回 `{ allow: false }` 那一支就是「被问/被拒/被取消」——本包只关心"没放行"。
 */
export async function preExecuteOf(
  ctx: MockCtx,
  exec: GuardExec,
): Promise<{ allow: boolean; decision: unknown }> {
  const handlers = ctx.eventHandlers("tools/pre-execute");
  const run = async (index: number): Promise<unknown> => {
    const handler = handlers[index];
    if (handler === undefined) {
      return { kind: "allow" };
    }
    return handler(exec, () => run(index + 1));
  };
  const decision = await run(0);
  const kind = (decision as { kind?: unknown } | undefined)?.kind;
  return { allow: kind === "allow", decision };
}

/** 一个待决 Promise 的结局文本：兑现时给空串，抛错时给错误消息（供并行断言统一处理）。 */
export async function reasonOf(pending: Promise<unknown>): Promise<string> {
  try {
    await pending;
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * 一条最小可路由的 pre-execute 入参：带 agent 才有会话工作区可读。
 * 官方 ToolExecution.arguments 是 unknown，这里按调用点真实形态给。
 */
export function askExec(
  name: string,
  root: unknown,
  cwd: string | undefined,
  rawArguments?: unknown,
  sessionId = "s1",
): GuardExec {
  const { signal } = new AbortController();
  const session = cwd === undefined ? undefined : { id: sessionId, header: { cwd } };
  return {
    name,
    arguments: rawArguments ?? (root === undefined ? {} : { root }),
    signal,
    ...(session === undefined ? {} : { agent: { session } }),
  };
}

/** 批量跑若干条 pre-execute，只取「有没有放行」这一位（各条互不相关，可并行）。 */
export async function allowVerdicts(
  ctx: MockCtx,
  cases: { name: string; root: unknown; cwd: string | undefined }[],
): Promise<boolean[]> {
  return Promise.all(
    cases.map(async (one): Promise<boolean> => {
      const verdict = await preExecuteOf(ctx, askExec(one.name, one.root, one.cwd));
      return verdict.allow;
    }),
  );
}

/** 官方 ToolExecution 最小替身：signal 契约必填。 */
export function execOf(cwd?: string, id: string | number = "sess-1"): MockExec {
  const { signal } = new AbortController();
  return cwd === undefined ? { signal } : { signal, agent: { session: { id, header: { cwd } } } };
}

/** 无参守卫执行（只用来登记会话工作区，不触发任何拦截分支）。 */
export function trackRoot(ctx: MockCtx, cwd: string, id = "sess-1"): void {
  guardOf(ctx)({ name: "read", arguments: {}, agent: { session: { id, header: { cwd } } } });
}
// ── 编辑声明（fact-gate） ──────────────────────────────────────────────────
//
// 引用面：新建时四路探查（仓根 / test / test/e2e / docs 与 *.md）对 "host-harness" 全部 0
// 命中，属纯新增模块；抽出后由 test/host.test.ts 与 test/platform/{posix,darwin} 的用例
// import，没有第三方消费者。
//
// 受影响的公共面：本文件导出 81 个符号（INITIALIZED_METHOD / UNCONFIGURED_REPORT / freshReport / SECRET_ARGS / JOB_KIND / MODELSCOPE_MIRROR … 等），
// 全部是从 test/host.test.ts 原样搬出来的夹具，名字与实现一字未改，只加了 export 前缀。
//
// 需同步改的测试：test/host.test.ts（改为 import 本文件）、test/platform/posix/*、
// test/platform/darwin/*。文档面无需改动（这只是测试夹具的搬家）。
//
// 用户指令原文（一字未改）：「把 dsh-zvec-grep 里所有「用例体内自报跳过」的写法清零，改成
// **配置层门控**」；「单个 `it` 与同文件共享 harness 时，拆成独立文件并 import 现有 helper，
// 别复制大段夹具」。
