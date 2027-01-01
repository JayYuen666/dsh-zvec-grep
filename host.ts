/* oxlint-disable eslint/max-lines -- 工具注册、设置卡远程方法和宿主执行适配共享同一套运行时状态与消息装配；按当前插件边界继续拆文件会重复搬运 host、runtime、messages 与注册上下文。 */
// zvec-grep（zg）dsh 插件 Host 半。
//
// 职责：
//   1. 带一份导出 Config schema（可编辑的 volatile 七项 defaultEmbedding / defaultLimit /
//      hfEndpoint / enforceSearchFirst / grepBudgetPerSearch / unlockWindowMin / transport，
//      另加十二枚非 volatile 部署值：三枚超时、stdoutMaxBytes、clientMode、daemonUrl、
//      rebuildWaitMs、远程 embedding 三件套、requireApprovalForExplicitRoot、
//      experimentalHeadCli）：
//      0.1.7 起设置命名空间
//      是**隐式**的——宿主按 profile 条目 id（`zvec-grep`，见 cordis.patch.yml）把标了
//      `.volatile()` 的字段投影成设置表单，插件侧不再注册。
//   2. 注册 5 个模型工具：zg_search / zg_index / zg_status / zg_callers / zg_callees。
//      检索（索引通道）按部署的
//      transport 档选传输：auto = daemon 就绪走 MCP（HTTP 直调守护进程，见
//      lib/daemon-client.ts）、缺席落回 CLI；cli = 恒 CLI spawn；mcp = 恒 MCP、daemon 缺席
//      由插件拉起。CLI spawn 的 --mode 取部署值 clientMode（缺省 auto：守护进程就绪走
//      server、缺席由 zg 静默落回 direct），故本包另按 TTL 缓存一次对 daemonUrl 的
//      MCP initialize HTTP 握手结果，把这一档显式化并统一处理 refresh=background（见
//      createZgServerGate 与 backgroundSupportFor）。关系查询工具（zg_callers / zg_callees）
//      恒走 CLI 通道：`zg --callers/--callees` 自带 `--mode`，部署的 clientMode 决定它经
//      daemon 还是直连执行，且同样等待同根重建落定后重试；成功不发放 grep/rg 配额。
//   3. 注册 systemPrompt 硬规则段（routing，order 1550）+ tools.guard 安全兜底
//      + search-first 门禁（工作区已建索引时 grep/rg 前必须先 zg_search，
//      每次成功 zg_search 发放配额：grepBudgetPerSearch 次 / unlockWindowMin 分钟）。
//   4. 为设置卡片的「工作区重建」按钮提供官方 Typert Remote 读取接口（后台进程 + 轮询状态，
//      见 lib/rebuild-remote.ts）。
//
// 安全要点：
//   - 所有用户可控字符串经 lib/cli.ts 的 shq() 单引号转义；root 走 workdir 字段
//     （query）或转义后的位置参数（index/status/callers/callees），绝不裸拼进命令。
//   - zg_index 被 guard 强制要求 confirm=true，防止模型静默建/删索引。
//   - 工具入参在 lib/cli.ts 里逐项严格取值（harness 不校验 parameters，见该文件头）。
//   - 「工作区重建」是**动作**：root 必须落在「本 daemon 实际观测到的会话工作区」白名单内，
//     否则任意绝对路径都能被拿去 `zg --index --rebuild`。这条检查与传输方式无关，长在
//     lib/rebuild-remote.ts 的方法体里。
//
// 运行方式：包入口是构建产物 host.js（`npm run build` 由 host.ts + lib/*.ts 打包而来）。
// 发布态必须走产物：Node 对躺在 node_modules 里的 .ts 直接抛
// ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING，而本包正是躺在 profile 的 node_modules 里被
// 载入的。构建侧的逐字节新鲜度由 test/host-freshness.ts 钉住。
// 运行时值导入只有 @jayyuen66/dsh-plugin-shared 的 lib 子路径、@deepseek-ai/schemastery
// 与 @deepseek-ai/dsh-typert-protocol，且
// schemastery 必须是**宿主 fork**：只有它的 resolve
// 会把标了 .volatile() 的字段包成 Volatile 引用（公共 schemastery 既没有 .volatile()，解析
// 出来的也仍是普通值，设置卡写进去的值永远读不到）。
// shared 自己的 dist/text.js 又值导入 @deepseek-ai/dsh-output-retention，所以那枚宿主包也在
// 必填 peer 面上——缺席只在装出去之后才现形，判据钉在 test/publish-manifest.test.ts。
// @deepseek-ai/cordis 一律 type-only（运行时由 ctx 注入）。@deepseek-ai/dsh-tools 同样
// type-only，但**类型上全面绑定它**：注册与 guard 两位直接从官方服务类 `ToolRuntime` 上
// `Pick`（installed dsh-tools/lib/types/index.d.ts 的 `ToolDefinition` 与 `ToolGuard`），于是
// 注册的工具字面量由官方
// `ToolDefinition` 检查、guard 谓词由官方 `ToolGuard` 检查——两者都随官方成员走，本文件不
// 重述它们的签名；工具体收到的执行上下文走官方 ToolRunContext（详见下面 ToolsService / ToolExec
// 与 lib/routing.ts 里读取它的那段）。
// 四个宿主服务（@deepseek-ai/dsh-shell / dsh-system-prompt / cordis-plugin-timer /
// dsh-jobs）同样 type-only + 全面绑定官方声明：Shell 的请求/规格/结果与沙箱事实直接用它
// 交出的类型名，SystemPrompt / TimerService / JobRegistry 是带 private 字段的 cordis
// Service 类（TS 名义比较，结构替身与测试桩都满足不了），故按 ToolsService 的既有规则只取
// **方法子集投影** Pick<官方类, 用到的方法>——投影不重述任何签名，参数与返回类型全部由官方
// 成员交出。作业 kind 的 declare module 增强随 lib/rebuild-remote.ts 的导入走。
// 支持行级 config（导出 Config schema，cordis 经 Standard Schema 校验并填 `.default()`
// 后传入 apply，volatile 字段以引用形态交进来）；defineTool 不引入——运行时值
// 导入违反上述解耦原则，且文件形态插件无 bare-import 解析路径，required
// 校验已在 define() 内以零依赖方式等效实现。

import Schema from "@deepseek-ai/schemastery";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import type { Context, Fiber, Volatile } from "@deepseek-ai/cordis";
// 官方工具契约（@deepseek-ai/dsh-tools 根模块 = lib/types/index.d.ts）：注册的工具定义、
// guard 谓词、工具体收到的执行上下文、输出 schema 一律绑它，不再本地镜像。
// type-only：运行时由 ctx 注入，且本包对 @deepseek-ai/* 的值导入会破坏 host.js 的自包含
// （dsh-tools 是 devDependency，产物里不能出现对它的运行时引用）。
import type {
  JsonSchemaNode,
  PreToolDecision,
  ToolCallView,
  ToolDefinition,
  ToolExecution,
  ToolRunContext,
  ToolRuntime,
} from "@deepseek-ai/dsh-tools";
import type { SettingsForms } from "@deepseek-ai/dsh-settings";
// 只为类型：dsh-session 里的 `declare module "@deepseek-ai/cordis"` 把 `sessions` 增补进
// Context，本包经 `host.get("sessions")` 可选地取它。type-only，产物零运行时引用。
import type { SessionStore, SessionHeader } from "@deepseek-ai/dsh-session";
// 宿主服务的官方声明（全部 type-only：运行时由 ctx 注入，值导入会破坏 host.js 自包含）。
// dsh-shell 的执行词表直接用它交出的类型名；SystemPrompt / TimerService 是
// cordis Service 类（private/protected 字段 → 名义比较），只能经 Pick<> 取方法子集投影。
import type { ShellExecutor, ShellRunResult } from "@deepseek-ai/dsh-shell";
import type { SandboxExecutionPolicy } from "@deepseek-ai/dsh-sandbox";
import type { SystemPrompt } from "@deepseek-ai/dsh-system-prompt";
// 官方内容块（type-only：dsh-tools 自己也从这里取 ContentBlock，值导入会破坏 host.js 自包含）。
// 只取 TextBlock 而不是 ContentBlock——理由见 textBlock 的注释。
import type { TextBlock } from "@deepseek-ai/dsh-llm";
import type { TimerService } from "@deepseek-ai/cordis-plugin-timer";
import {
  DEFAULT_EMBEDDING,
  RELEASED_BASELINE_VERSION,
  resolveEmbeddingCatalog,
} from "./lib/embedding-catalog.ts";
import type { EmbeddingCatalogResolution } from "./lib/embedding-catalog.ts";
import {
  assertAbsoluteRoot,
  buildSearchCommand,
  buildIndexCommand,
  buildStatusCommand,
  buildRelationshipCommand,
  boolOf,
  resolveRoot,
  resolveLimit,
  requestsBackgroundRefresh,
  DEFAULT_CLIENT_MODE,
  DEFAULT_LIMIT,
  PREVIEW_NAMES,
  REFRESH_NAMES,
  SYMBOL_TYPE_NAMES,
} from "./lib/cli.ts";
import type {
  BackgroundSupport,
  ClientMode,
  IndexArgs,
  RelationshipArgs,
  RelationshipKind,
  SearchArgs,
  SearchChannel,
} from "./lib/cli.ts";
import { BUDGET_MAX, LIMIT_MAX, LIMIT_MIN, WINDOW_MAX } from "./lib/limits.ts";
import {
  ROUTING_NAME,
  ROUTING_ORDER,
  zgGuard,
  searchFirstGuard,
  searchFirstProbesIndex,
  findIndexRoot,
  rootSessionKeyOf,
  isZgToolName,
  sessionWorkingDirectory as liveSessionCwd,
  DEFAULT_GREP_BUDGET,
  DEFAULT_UNLOCK_WINDOW_MIN,
} from "./lib/routing.ts";
import type { GuardExecution } from "./lib/routing.ts";
// 判据层（解锁额度的形状与 root 归一化）定义在 lib/search-predicates.ts：宿主既按索引根建
// 解锁表的键，也持有额度记录，取的都是判据侧而不是门禁编排侧。
import { normalizeRoot, pathsRelated } from "./lib/search-predicates.ts";
import type { SearchUnlock } from "./lib/search-predicates.ts";
import {
  pathFilterParameter,
  relationshipToolParameters,
  symbolTitleOf,
} from "./lib/relationship-tools.ts";
import { runtimePlatform } from "./lib/platform.ts";
import { createVersionedIndexProbe, evictAged, touch } from "./lib/cache-eviction.ts";
import {
  comparablePath,
  indexProbeOf,
  MINIMUM_MANIFEST_INDEX_VERSION,
} from "./lib/workspace-storage.ts";
import type { PathPlatform } from "./lib/platform.ts";
// 活跃重建的统一状态源：占位互斥、作业 id 补写时机、等待者唤醒都在这一层。
import { createRebuildRegistry } from "./lib/rebuild-state.ts";
import type { ActiveRebuild, RebuildRegistry } from "./lib/rebuild-state.ts";
// 守护进程就绪探测：对 daemonUrl 的 MCP initialize HTTP 握手（独立于 CLI 沙箱 PID 可见性）。
import { createZgServerGate } from "./lib/server-probe.ts";
import type { ZgServerGate } from "./lib/server-probe.ts";
// 沙箱策略随会话下发：解析、并进 shell 请求、降级尾注三件事同住一层（issue #4）。
import { sandboxPolicyNote, sandboxPolicyOf, withSandboxPolicy } from "./lib/sandbox-policy.ts";
// zg 结构化失败的识别层：错误文案与「要不要排队等锁」两条路径同源于此。
import { classifyConcurrentFailure, DaemonCallFailureError } from "./lib/zg-errors.ts";
import { ZG_TOOL_ERROR_CODES, ZgToolError } from "./lib/zg-tool-error.ts";
// zg CLI 的版本下限：命令形态与旗标名是照某个版本写的，装了太老的 zg 会在命令构造前
// 被拦下并给出指引。判据与取舍见 lib/zg-version.ts 的头注释。
import {
  MINIMUM_ZG_VERSION,
  formatZgVersion,
  isBelowMinimumZgVersion,
  parseZgVersion,
  versionAtLeast,
} from "./lib/zg-version.ts";
import type { ZgVersion } from "./lib/zg-version.ts";
// zg 状态里的重建信号：索引格式是否要重建以 zg 自己的 status/版本错误为准，
// 不再按 zg 发布版本号猜测（HEAD 构建的版本号可能仍是 0.3.1）。
import { parseZgStatusOutput, statusRequiresRebuild } from "./lib/zg-status.ts";
import {
  NO_ZG_CAPABILITIES,
  parseZgIndexHelp,
  requestedIndexOptions,
} from "./lib/zg-capabilities.ts";
import type { ZgCapabilities } from "./lib/zg-capabilities.ts";
import { MESSAGES, fill } from "./lib/messages.ts";
import { registerRoutingSkill } from "./lib/skill.ts";
import type { ZvecGrepMessages } from "./lib/messages.ts";
// host 侧文案语言跟官方 locale 插件的偏好同源：读它拥有的 settings 命名空间（未注册即中文）。
import {
  LOCALE_SETTINGS_NAMESPACE,
  messagesFor,
  resolveLocalePreference,
  truncateEnd,
  truncateStart,
  isRecord,
  errorText,
  claimInstance,
} from "@jayyuen66/dsh-plugin-shared/tool";
// 代理对安全的定长截断（截去前半已交官方 output-retention，截去后半仍在本仓；
// 语义与官方件的实测差异见 shared/lib/text.ts 头注释）：本包的切点
// 吃的是**仓库文件内容**（CJK 密度最高的那道流），裸 slice 会在切点留下孤立高/低代理，
// 而这三处的产物都进会话日志（失败消息 / 成功结果里的 stderr 注）。
// 双路径装载的自保：market 热挂子树与 bundle 层会各跑一次 apply，注册面在第二遍撞名即抛。
// 判据与取舍见 `@jayyuen66/dsh-plugin-shared/tool` 的头注释（本模块已收进 shared，
// 各插件仓不再各留一份副本）。
// 工作区重建的宿主读取接口（官方 Typert Remote）与它背后的作业编排：起写操作、登记、
// 状态投影、卸载统一处理都在那一层，设置卡与模型侧后台索引共用同一个 spawn/attach。
import { attachIndexWrite, installRebuildRemote, spawnIndexWrite } from "./lib/rebuild-remote.ts";
import type {
  IndexWriteRoutes,
  JobsService,
  RebuildHost,
  RebuildRecord,
} from "./lib/rebuild-remote.ts";
import { assertIgnoreFilesExist } from "./lib/index-preflight.ts";
import {
  claimPersistedToken,
  clearPersistedToken,
  createDaemonCredentials,
  readTokenFile,
  resolveTokenSource,
  SERVER_TOKEN_ENV,
  tokenFilePath,
  type TokenReader,
  type TokenSource,
} from "./lib/daemon-token.ts";
import { deniedNote, noteWithFacts } from "./lib/sandbox-note.ts";
import {
  allowRemoteEmbedding,
  readClientMode,
  readDaemonUrl,
  readDefaultEmbedding,
  readTransport,
  zgEnv,
} from "./lib/zg-config.ts";
// 守护进程（zg --server）的 MCP 传输面：HTTP 客户端与参数映射各自独立成层（取值纪律
// 与 lib/cli.ts 同源），传输选择与 daemon 生命周期在本文件编排。
import { createDaemonClient } from "./lib/daemon-client.ts";
import type { DaemonClient } from "./lib/daemon-client.ts";
import { daemonSearchArgs } from "./lib/daemon-args.ts";

export {
  createIndexProbeCache,
  INDEX_PROBE_CACHE_MAX,
  INDEX_PROBE_TTL_MS,
} from "./lib/cache-eviction.ts";
export {
  comparablePath,
  indexProbeOf,
  parseWorkspaceStorageConfig,
  readWorkspaceStorageConfig,
  workspaceStorageDirOf,
} from "./lib/workspace-storage.ts";

// 设置命名空间不再由本包声明：0.1.7 隐式注册取 profile 条目 id（`zvec-grep`，
// 见 cordis.patch.yml 的 `- id:`），与本包卡片用的 namespace 同一个串。
// 检索默认带 --refresh wait（官方故障排查页对"改动搜不到"的推荐解法）。
// wait 会在检索前同步刷新既有索引，大工作区可能重跑 embedding，故超时须明显
// 高于纯查询：120s 是原直连值，实测不足以覆盖 wait，抬到 5 分钟。
// 超时不是静默失败：runForeground 会抛「zg 执行超时」给模型，并提示缩小范围。
// 这四个是**部署可调值**（官方 config.md 的部署配置一节——部署间可能想配不同值的
// 都必须是配置字段），已进 Config schema（非 volatile，见下面四字段的注释）；此处
// 常量降级为 schema `.default()` 的**单一来源**，运行期消费点一律现读 config。
const SEARCH_TIMEOUT_MS = 5 * 60_000;
const STATUS_TIMEOUT_MS = 60_000;
// 前台 zg_index 经 ctx.shell.resolve → clampTimeout(request, cfg, maxTimeoutMs)，
// 宿主 bash-local 默认 maxTimeoutMs=600_000（10 分钟）——旧的 30 分钟请求会被静默 cap 到 10 分钟，
// 与重建卡片 kill timer（走 host.std.timer，不被 clamp）不一致，工具失败还误导模型"缩小范围"。
// 对齐宿主实际上限 10 分钟；如需更长，请同时调高宿主 bash-local 的 maxTimeoutMs（部署配置）。
const INDEX_TIMEOUT_MS = 10 * 60_000;
const STDOUT_MAX_BYTES = 400_000;
/** 检索等待同根重建落定的上限（ms）。部署值：大型工作区的重建可能跑很久，
 *  但也不该让一次检索无限期挂着。 */
const REBUILD_WAIT_MS = 2 * 60_000;
/** 工作区白名单容量：超过按最近使用淘汰最冷的一条（常驻进程内存有界）。 */
const MAX_LEDGER_ROOTS = 64;
/**
 * 白名单条目的有效期：多久没被提到就当它不再活跃。一天足够覆盖「今天开过的会话」，
 * 又不会让一个月前随手开过的一个目录一直占着名额。
 */
const LEDGER_TTL_MS = 24 * 60 * 60 * 1000;
/** 成功执行里回显 stderr 的尾部长度（降级提示常就在这一行）。 */
const STDERR_NOTE_CHARS = 400;
/**
 * 单实例锁的服务名。dshmarket 热挂子树与 bundle 层会各跑一次 `apply`，第二遍的注册面会撞
 * 「同名已注册」而把 fiber 打成 failed；抢这把锁能把第二遍安静地挡在注册面之外。
 * 取包名形态而**不带随机后缀**：名字必须每一份实例都算出同一个串才可能互斥，随机后缀等于
 * 谁都能抢到。判据与边界见 shared `instance-lock` 的头注释（现经 `./tool` 导出）。
 */
const INSTANCE_LOCK_KEY = "@jayyuen66/dsh-zvec-grep/instance";

// ── 宿主服务（类型全绑官方声明；运行时由 ctx 注入，绝不值导入 @deepseek-ai/*）──

/** apply 收到的行级配置（组合包层/用户层行的 config: 经 cordis 按 Config schema
 *  校验、填过 `.default()` 后交进来）。0.1.7 起 volatile 字段是**引用**而不是快照：
 *  读当前值一律 `.get()`，设置卡改完下一次读即生效，不必重载插件。
 *  优先级由宿主侧完成：设置卡运行时值 > 行 config > schema 的 `.default()`。
 *  另有**非 volatile** 部署值（searchTimeoutMs / statusTimeoutMs / indexTimeoutMs /
 *  stdoutMaxBytes / clientMode / rebuildWaitMs，以及远程 embedding 的三项开关，见各字段
 *  注释）：装载期被填成普通值，不经 `.get()`，也不占设置卡（宿主 describe() 只投影
 *  volatile 字段）——cordis.yml 的行 config 是它们唯一的改值入口（参照同类插件的
 *  fallbackWindow 同款形态）。 */
export interface Config {
  /** volatile 引用的**值**可以是 undefined：官方 Volatile 的 d.ts 原文写着 get() 的返回
   *  「including undefined for an absent value」，而条目没被 volatile 投影 / 宿主退化时
   *  交回来的就是空引用。schema 的 `.default()` 只保证正常装载下不空，故这里把声明写宽，
   *  下面每个读取点的 `typeof`/`??` 兜底据此是**必要**分支而不是冗余守卫。 */
  defaultEmbedding: Volatile<string | undefined>;
  defaultLimit: Volatile<number | undefined>;
  hfEndpoint: Volatile<string | undefined>;
  enforceSearchFirst: Volatile<boolean | undefined>;
  grepBudgetPerSearch: Volatile<number | undefined>;
  unlockWindowMin: Volatile<number | undefined>;
  /** 前台 zg_search 的执行超时（ms；默认 5 分钟，覆盖 --refresh wait 的同步刷新）。
   *  非 volatile 部署值：普通值形态，不经 `.get()`、不进设置卡，行 config 可改。 */
  searchTimeoutMs: number;
  /** 前台 zg_status 的执行超时（ms；默认 60s）。同上：非 volatile 部署值。 */
  statusTimeoutMs: number;
  /** 前台 zg_index 的执行超时（ms；默认 10 分钟 = 宿主 bash-local 的 maxTimeoutMs 上限）
   *  与后台重建 kill 定时器的时长。同上：非 volatile 部署值。 */
  indexTimeoutMs: number;
  /** 前后台 zg 进程 stdout 的执行器缓冲上限（字节；默认 400k，超限截尾可落 spill）。
   *  同上：非 volatile 部署值。 */
  stdoutMaxBytes: number;
  /** zg 客户端传输模式（auto | direct | server）。非 volatile 部署值。
   *  取 auto 而非 direct：direct 在 zg 守护进程持有该根索引租约时写侧直接失败，而守护进程
   *  可能由用户自己的 zvec-grep MCP 引入，插件无法假定它不存在。server 不做兜底（守护进程
   *  没起时直接报连接失败），故只作为显式部署选择。 */
  clientMode: ClientMode;
  /**
   * 检索的传输方式（auto | cli | mcp）。volatile：设置卡三档可选（0.3.0 起）。
   *  - auto（默认）：daemon 就绪时 zg_search 的索引通道走 MCP（daemon 队列、模型常驻），
   *    其余全部走 CLI spawn；
   *  - cli：恒 CLI spawn，不碰 daemon 端口；
   *  - mcp：检索恒走 MCP，daemon 缺席时由插件拉起（`zg --server on` + 凭据来源解析；
   *    自管默认文件按认领路径持久化，外部 TOKEN_FILE 只读，起不来明确报错，不静默回退）。
   *  它决定的是「插件怎么跟 zg 说话」，与 clientMode（CLI spawn 的 --mode 旗标）正交：
   *  cli 档下 --mode 仍由 clientMode 决定。
   */
  transport: Volatile<string | undefined>;
  /** MCP 传输的守护进程端点。非 volatile 部署值；默认上游缺省监听地址。
   *  `transport=mcp` 自启 daemon 时把它的 host:port 作为 `--listen`（默认端点仍发裸
   *  `zg --server on`），因此改端口只需要改这一处。 */
  daemonUrl: string;
  /** 等待同根重建落定的上限（ms；默认 2 分钟）。非 volatile 部署值。 */
  rebuildWaitMs: number;
  /**
   * 远程 embedding 是否被本部署显式开放（默认 false = 关闭）。非 volatile 部署值。
   * 关闭时，显式 embedding 引用在命令构造期就必须落在本地候选清单里——这一层检查是
   * 本包对「工作区内容会不会被送到外部端点」的唯一自守：模型能凭空写出任意前缀的引用，
   * 而 zg 侧只要宿主进程里有可用凭据、或用户此前授权过，就真会发出去。
   * **刻意不放进工具参数**：这是部署决定，不是模型该有的选择。
   */
  allowRemoteEmbedding: boolean;
  /**
   * 远程 embedding 端点（默认空串 = 不下发）。非 volatile 部署值；非空时作为
   * `ZVEC_GREP_ENDPOINT` 交给 zg 子进程（走 env，argv 里不出现端点）。
   */
  remoteEmbeddingEndpoint: string;
  /**
   * 宿主进程里那个装着 embedding 凭据的环境变量**名字**（默认空串 = 不下发）。
   * 非 volatile 部署值；只记名字不记值——官方 subprocess 层会把名字命中
   * `/KEY|PASSWORD|SECRET|TOKEN/i` 的继承变量剔掉，密钥必须由本包显式转发才到得了 zg。
   */
  remoteEmbeddingApiKeyFrom: string;
  /**
   * 是否对「不是当前会话工作区、也不是 daemon 已观测会话目录」的显式 root 走一次**官方用户确认**
   * （`tools/pre-execute → {kind:'ask'} → ctx.approval`）。非 volatile 部署值，默认 **false**。
   *
   * 默认关的两个硬约束（都已读 DSH 源码核实，写在这里免得下一个人重新发现）：
   *   - `danger-full-access` 预设写的是 `approval/policy: 'never'`（permission-presets），
   *     ask 会被**确定性拒绝**；
   *   - 委派子代理被钉死 `approvalPolicy: 'never'`（subagent/child-agent），
   *     所以这道开关**对子代理里的调用无效**，只对主代理生效。
   * 另外宿主没装 approval 服务时 ask fail-closed 成拒绝（core/tools 的 serviceAsk）。
   *
   * 即便打开，这道确认也只是**加一道**：`rootOf` 的授权判据一字未改，它永远不扩大
   * 可操作范围。用户点「允许」只放行当前这次调用，显式 root 不会写入观测白名单，
   * 下一次调用仍按同一判据重新判断；执行时的 root 校验也照跑。
   */
  requireApprovalForExplicitRoot: boolean;
  /**
   * 显式启用尚未在本包测试机的 zg 0.3.1 上完成端到端验证的 HEAD 命令面：
   * `zg_search` 的 `--rev`、`zg_definitions`（`--find-definition`）、`zg_index` 的
   * 图片索引开关 `--image`，以及无法从 `zg --help models` 枚举的 `http/<名称>` 自定义模型。
   * 默认 false：这些参数/工具不暴露，模型目录按 0.3.1 帮助与已知版本表过滤。
   * 打开后命令仍受 zg 实际能力、远程 embedding 授权与本包参数校验约束；上游行为以
   * 源码核对为准，标注为「未验证」的部分见 README/CHANGELOG。非 volatile 部署值，
   * 只能在 cordis 行 config 配置，不进设置卡。
   */
  experimentalHeadCli: boolean;
}

/**
 * dsh-shell 唯一的执行入口（官方 ShellExecutor = abstract Service，protected ctx
 * → 名义比较，结构替身与本包测试桩都满足不了），故按 ToolsService 规则只取方法子集投影：
 *  - `resolve(request: ShellExecRequest): ShellExecSpec` —— 本插件传的 command/workdir/
 *    timeoutMs/stdoutMaxBytes/signal/env 与 deadline 策略 `onExpiry: ShellExpiryPolicy`
 *   （bash-local resolve 缺省 'kill'，后台重建传 'none' 取无界）全由官方字面量联合约束；
 *  - `execute(spec: ShellExecSpec): Promise<ShellExecution>` —— 0.1.7 唯一的执行入口，
 *    前台 await handle.result()，后台直接留句柄。
 *  句柄/结果/沙箱事实的类型名（ShellExecution / ShellRunResult / ShellSandboxInfo /
 *  ShellProcessStatus）直接沿用官方导出，不再本地镜像：官方 CollectedOutput 的
 *  `{ text, truncated, spillPath? }`、ShellRunResult 的必填 `timedOut`/`aborted`
 *  （超时与取消互斥归因）、ShellSandboxInfo 的 mode/enforcement/runnerFailed 与
 *  ShellProcessRead 的消费式增量 `delta` + `lossy`（缓冲溢出**已丢过**字节，丢掉的
 *  增量永远不会再出现）语义都在官方 d.ts 里有原文。
 */
type ShellService = Pick<ShellExecutor, "resolve" | "execute">;

/**
 * 官方 ToolRuntime（installed `@deepseek-ai/dsh-tools/lib/types/index.d.ts` 里的
 * `declare class ToolRuntime extends Service`，cordis
 * Service 类 + 一整套 private 字段 → TS 名义比较，结构替身与本包测试桩都无法满足它）的
 * **方法子集投影**：只 `Pick` 本包调的两位，签名一个字都不再重述——原文在 installed 同文件
 * 的 `register(definition: ToolDefinition): () => void` 与
 * `guard(guard: ToolGuard): () => void` 两位上（`Context.tools: ToolRuntime` 的增强也写在那份文件里）。
 * 于是注册字面量由官方 `ToolDefinition` 检查、guard 谓词由官方 `ToolGuard` 检查，且这两位
 * 从此跟着官方成员走：官方添一枚必填参数或换掉载荷类型，本文件当场是编译错误，而不是镜像
 * 继续编译通过、调用点静默拿到错形状（同 ocr-review 的 `ToolsService` 规则）。
 */
type ToolsService = Pick<ToolRuntime, "register" | "guard">;

/**
 * 官方 SystemPrompt（dsh-system-prompt，Service 类 + private 字段 → 名义比较）的方法子集
 * 投影：本包只 `section()` 注册硬规则段。入参即官方 `PromptSection`（readonly
 * name/order/text，text 允许 `string | (ctx) => string`），返回值是官方承诺的
 * Cordis effect disposer——本包注册在自身 fiber 上，随 fiber 回收，故不接这个 disposer。
 */
type SystemPromptService = Pick<SystemPrompt, "section">;

/**
 * 官方会话存储（`ctx.sessions`）本包唯一用到的那部分：**列出活会话**，由本包自己按 id 找父。
 *
 * 为什么不用官方那个 `get(id: SessionId)`：它收的是带 `brand` 标记的 `SessionId`，而本包手里
 * 只有从 header 读出来的普通 string，加宽成 `SessionId` 需要一次类型断言——本包 lint 明令禁止
 * （`no-unsafe-type-assertion`，且实测会报「type 'SessionId' is more narrow than the original
 * type」）。改走 `list()` 就完全绕开了 `brand` 标记：它不收任何入参，返回的 `Session.id` 虽带
 * `brand`，但拿它与普通 string 做 `===` 在类型上合法（带 `brand` 的 string 可赋给 string），
 * 于是一条类型断言都不需要。代价是每次查父要扫一遍活会话
 * 表；活会话是「此刻在跑的会话」这个量级的小表，而每一跳只扫一次。
 */
type SessionsFace = Pick<SessionStore, "list">;

/**
 * 官方 `SettingsForms`（installed `@deepseek-ai/dsh-settings/lib/types/index.d.ts`，
 * `Service` 子类 + private `ownerContext/revisions/closed/scheduled/presentations` → 名义
 * 比较）的方法子集投影：本包只用 `configure`（经注入子上下文挂页面策略）与 `describe`
 * （跨命名空间读官方 locale 偏好）。此前这里写的是**整个类**，那是一条对本包需求的过度
 * 声明——它宣称「宿主必须给我一枚完整的 settings 服务」，而 `HostCtx` 其余每个宿主服务都只
 * 点名自己用到的成员；投影不重述签名，入参与返回仍全部由官方成员交出。
 */
type SettingsFormsService = Pick<SettingsForms, "configure" | "describe">;

/** `ctx.inject(deps, callback)` 回调收到的子上下文（本包只用到 settings + effect）。 */
interface InjectedCtx {
  settings: SettingsFormsService;
  /** 官方效应面（`interface Context extends Pick<Fiber, 'effect'>`，installed
   *  `@deepseek-ai/cordis/lib/types/fiber.d.ts`，两条重载）——本地不再重述工厂签名。 */
  effect: Context["effect"];
}

/**
 * 工具体收到的执行上下文：官方 `ToolDefinition.execute` 的第二参是 `ToolRunContext`
 * （= ToolExecution + deferContext/concludeTurn）。本包只读它的 signal 与会话工作区，
 * 故执行成员用 Pick 绑官方必填的 `signal`（漏传 = zg 跑满超时也无法被用户打断；契约必填），
 * 其余沿用 lib/routing.ts 的 GuardExecution 加宽投影（agent/session 名义类与运行时容错的
 * 理由写在那儿）。guard 谓词收到的 `Readonly<ToolExecution>` 同样落在这一型上。
 */
type ToolExec = GuardExecution & Pick<ToolRunContext, "signal">;

/**
 * 官方 TimerService（@deepseek-ai/cordis-plugin-timer，Service 类 + private _schedule
 * → 名义比较）的方法子集投影：本包只用 `timeout()` 给后台重建挂 kill 定时器。官方
 * `timeout` 是重载（`timeout(callback, delay): () => void` / `timeout(delay): Promise<void>`），
 * Pick<> 保留两枚重载，故两参调用拿到的仍是**取消函数** `() => void`；回调随插件
 * fiber 回收（dsh-shell 契约明确后台进程不应用 timeoutMs，超时只能自己兜）。
 * 本地投影改名 TimerFace：官方导出名 TimerService 已被上面的 import 占用。
 */
type TimerFace = Pick<TimerService, "timeout">;

interface HostCtx {
  settings: SettingsFormsService;
  shell: ShellService;
  tools: ToolsService;
  systemPrompt: SystemPromptService;
  std: { timer: TimerFace };
  /** 隐式注册后本包不再持有 scope，只经注入子上下文挂页面策略（宿主 dsh-client-locale 同款）。 */
  inject: (deps: readonly string[], callback: (child: InjectedCtx) => void) => unknown;
  /** 本插件 fiber：`configure` 的 owner 必须显式传它（缺省是 settings 服务自己的 fiber）；
   *  类型就是官方 `SettingsForms.configure(presentation, owner?: Fiber)` 的那位 `Fiber`。 */
  fiber: Fiber;
  /** 读取服务的类型取官方 `Context["get"]`（installed `@deepseek-ai/cordis/lib/types/reflect.d.ts`
   *  `get<K extends string & keyof this>(name: K): undefined | this[K]`），
   *  本地不再重述一枚 `get`。本包读 `jobs` 与 `sessions` 两枚**可选**服务：它们缺席时只有
   *  对应的一档功能不可用（后台重建 / 委派树解锁），其余照常。`undefined` 是官方语义
   *  （"or `undefined` when not (yet) provided"），故两处调用点都必须每次现读、并按缺席分支统一处理。 */
  get: Context["get"];
  /**
   * 官方效应面（`Context extends Pick<Fiber, 'effect'>`，installed
   * `@deepseek-ai/cordis/lib/types/fiber.d.ts`）：卸载时的 daemon 收尾挂在插件 fiber 上，
   * disposer 按注册逆序执行、可异步，fiber 卸载会等它落定。
   */
  effect: Context["effect"];
  /**
   * 事件订阅：官方 `Context["on"]` 的那一位。T6 的用户确认闸就挂在
   * `tools/pre-execute` 上——`tools.guard` 的返回只有 `string | undefined`，
   * 能拒不能问，可问的只有这里（见 registerRootApproval）。
   * 取 `Pick<Context, "on">` 而不是整个 Context：绑到最小的那一层类型，改官方签名即编译失败。
   */
  on: Pick<Context, "on">["on"];
}

/** 具名方法在位（typeof 函数）——只看 `typeof x === "object"` 会放过 null、
 *  也会放过「是个对象但没注册方法」的错注入。 */
function hasMethod(value: Record<string, unknown>, name: string, keys: string[]): boolean {
  const member = value[name];
  return isRecord(member) && keys.every((key) => typeof member[key] === "function");
}

/** `std:timer` 已迁入 Cordis `std` 命名空间（alpha.2 起）：经 `ctx.std.timer` 读取。 */
function hasTimerService(value: Record<string, unknown>): boolean {
  const { std } = value;
  return isRecord(std) && hasMethod(std, "timer", ["timeout"]);
}

/**
 * host 是否为本插件所需宿主服务：五个注入都必须是**带相应方法的对象**，
 * 且 `get` 可调用。守卫失败即 apply 抛错（fail-fast），比运行到某次工具调用
 * 才 `undefined is not a function` 更早、更可诊断。
 *
 * settings 只探 `describe`：0.1.7 起那是本包唯一**直接调**的 settings 方法
 * （跨命名空间读 locale）。`configure` 经 `ctx.inject` 的子上下文才拿到，
 * `mutate` 本包 host 侧根本不用（写是卡片经 settingsScope 走 client 面）——
 * 探它们等于断言一条没有测试撑着的能力。
 */
function isZvecGrepHost(value: unknown): value is Context & HostCtx {
  if (!isRecord(value)) {
    return false;
  }
  return (
    hasMethod(value, "settings", ["describe"]) &&
    hasMethod(value, "shell", ["resolve", "execute"]) &&
    hasMethod(value, "tools", ["register", "guard"]) &&
    hasMethod(value, "systemPrompt", ["section"]) &&
    hasTimerService(value) &&
    typeof value["get"] === "function"
  );
}

/** 当前会话工作区（root 缺省回退源）；活目录读数与判据共用 lib/routing.ts 的同一条函数。 */
// ── 工具输出：纯文本 ────────────────────────────────────────────────────────

/**
 * JSON.stringify 在本包**拥有的声明**上把返回宽成 `string | undefined`：lib 的签名恒为
 * `string`，但 ECMA-262 规定入参是 undefined / 函数 / 符号时它返回 undefined（下面
 * textBlock 的用例就直喂 undefined）。宽化只能落在这里——调用点里 `JSON.stringify(...) ?? x`
 * 会被 TS 的收窄按声明判成冗余守卫，而删掉那道具象兜底会把 `{ text: undefined }` 交给官方。
 */
function stringifyJson(value: unknown): string | undefined {
  return JSON.stringify(value, null, 2);
}

/** 第二档：多数不可序列化值仍能被 String() 读成文本；连它也抛就用占位。 */
function stringTextOf(value: unknown): string {
  try {
    return String(value);
  } catch {
    return "[unrenderable value]";
  }
}

/** 把任意值降级成一段可渲染文本；循环引用 / BigInt / 自定义 toString 抛错都落到占位。 */
function safeTextOf(value: unknown): string {
  try {
    return stringifyJson(value) ?? String(value);
  } catch {
    return stringTextOf(value);
  }
}

function textBlock(value: unknown): TextBlock[] {
  // Record 解构读字面量键（绕开 dot-notation 与索引签名点访问的互斥）。
  const { text: textValue } = isRecord(value) ? value : {};
  if (typeof textValue === "string") {
    return [{ type: "text", text: textValue }];
  }
  // 官方要求 render 全性、must not throw（@deepseek-ai/dsh-tools 的 ToolOutputDefinition.render，
  // 返回 ContentBlock[]）。这里用官方 TextBlock（@deepseek-ai/dsh-llm）而不是本地镜像的
  // { type: "text"; text: string }：注册入口仍按 ContentBlock[] 校验，而 TextBlock 额外把
  // 「这个函数只产出一个文本块」这件事写进了签名——改用可合并扩展的 ContentBlock 联合会
  // 把这层收窄冲掉。官方把入参记为 JsonValue，但那是类型上的承诺、
  // 不是对跨边界值的校验：JSON.stringify 会在循环引用/BigInt 上抛错（单测直接喂这两种），
  // 故降级为 String(value)，再不行给占位。
  return [{ type: "text", text: safeTextOf(value) }];
}

// 官方 ToolOutputDefinition.schema 收的是 dsh-tools 的受支持 JSON Schema 子集
// （JsonSchemaNode：`type` 是字面量联合）。标注它才有收窄：不标注时 `type: "object"`
// 会被推成 string 而满足不了官方类型，漂移就只在运行时暴露。
const TEXT_OUTPUT_SCHEMA: JsonSchemaNode = {
  type: "object",
  additionalProperties: false,
  properties: { text: { type: "string" } },
};

// ── shell 执行与错误映射 ────────────────────────────────────────────────────

/**
 * 沙箱侧的**硬**失败：命令根本没跑起来。
 * runnerFailed 与 exitCode 无关——runner 在命令执行前就挂了，exit 码是 runner 的，
 * 拿来判「zg 未安装」是把沙箱故障误报成用户缺二进制。
 */
function sandboxFailure(result: ShellRunResult, messages: ZvecGrepMessages): string | null {
  const info = result.sandbox;
  // 可选链等价于旧的 `info === undefined || info.runnerFailed !== true`：info 缺席时
  // `info?.runnerFailed` 交出 undefined，同样 ≠ true ⇒ 走 null。false 与 undefined 两种
  // 「没硬失败」的两条来路在这里本就汇成同一个返回点，合起来还顺带把 info 收窄成非空。
  if (info?.runnerFailed !== true) {
    return null;
  }
  return noteWithFacts(messages.runnerFailed, info, messages);
}

/** 错误详情：首尾各留一段（zg/cargo 等错误的最终原因常在尾部）。
 *  两半各用一个函数，因为是两种缺陷：头切点会留下孤立**高**代理（`truncateEnd` 丢掉它），
 *  尾切点会留下孤立**低**代理（`truncateStart` 丢掉它）；对调两个函数同样不留孤立代理，
 *  只是头尾内容掉头 ⇒ 测试里另有一组哨兵断言钉住归属。 */
function failureDetail(result: ShellRunResult, messages: ZvecGrepMessages): string {
  // shell 契约保证 stdout/stderr 都是 { text } 对象；优选 stderr，空则回退 stdout。
  const raw = result.stderr.text.length > 0 ? result.stderr.text : result.stdout.text;
  if (raw.length <= 800) {
    return raw;
  }
  const half = 400;
  return fill(messages.detailMiddle, {
    head: truncateEnd(raw, half),
    tail: truncateStart(raw, half),
  });
}

/** 有详情才带前缀拼接（不同句式各有前缀），空详情绝不留孤儿标点。 */
function withDetail(detail: string, prefix: string): string {
  return detail.length > 0 ? fill(prefix, { detail }) : "";
}

/**
 * zg 的结构化失败在 stderr 上以一行 `Error[<CODE>]: …` 交出错误码（0.3.0 上游
 * zg-cli/src/diagnostics.rs 的 format_error_report；MCP 传输的同一文本为小写 `error[`），
 * 本包所有按码归因的判据都读那一行。**缺了这一行**就意味着这次失败没有可机读的码，而上游
 * 恰好有两类塌法会长这样：普通非引擎错误（`Error: <message>` 单行，无码）与不带 `--debug`
 * 时被折叠的部分失败。这里据此补一条可行动的出路，而不是让模型对着「exit=1 + 一句话」猜。
 *
 * 空 detail 不补：什么都没打出来时谈不上「上游把原因塌成了一句」，那条指引只会占住回显预算。
 * 已有码行时也不补：那时归因本就够了。
 */
const STRUCTURED_ERROR_CODE = /^\s*error\[/imu;

function noCodeHint(detail: string, messages: ZvecGrepMessages): string {
  return detail.length === 0 || STRUCTURED_ERROR_CODE.test(detail)
    ? ""
    : `\n${messages.noErrorCodeHint}`;
}

function shellFailure(result: ShellRunResult, messages: ZvecGrepMessages): string | null {
  const runnerFailure = sandboxFailure(result, messages);
  if (runnerFailure !== null) {
    return runnerFailure;
  }
  if (result.timedOut) {
    return messages.timeoutFailure;
  }
  if (result.aborted) {
    return messages.abortedFailure;
  }
  if (result.exitCode === 0) {
    return null;
  }
  const detail = failureDetail(result, messages);
  const { sandbox } = result;
  // 可选链：sandbox 缺席时 `sandbox?.denied` 是 undefined，与旧写法
  // `sandbox !== undefined && sandbox.denied` 是同一个返回点；`=== true` 是
  // strict-boolean-expressions 要的显式比较，truthy 那一支里 TS 已把 sandbox 收窄成非空。
  if (sandbox?.denied === true) {
    // 策略拒绝的失败必须点名拒绝：否则模型只看到 exit=1，会去重装 zg / 换路径重试。
    return fill(messages.deniedFailure, {
      exit: result.exitCode,
      denied: deniedNote(sandbox, messages),
      detail: withDetail(detail, messages.detailPrefix),
    });
  }
  if (result.exitCode === 127) {
    return fill(messages.notInstalledFailure, {
      detail: withDetail(detail, messages.detailPrefix),
    });
  }
  // 无码失败补一条可行动的出路（见 noCodeHint）：这一支是唯一「zg 自己失败了、而本包读不到
  // 错误码」的位置——127 与沙箱那两支各有各的归因，不该被这条指引淹掉。
  return `${fill(messages.genericFailure, {
    exit: result.exitCode,
    detail: withDetail(detail, messages.detailColon),
  })}${noCodeHint(detail, messages)}`;
}

/**
 * 成功执行的 stderr 里哪些是「进度噪声」、哪些必须交回。
 *
 * zg 在**成功**时也往 stderr 写索引进度（非 TTY 下逐行写到磁盘，0.3.0 实测原文：
 * `Scanning — scanning files` / `Indexing: 0/5 files` / `Preparing model: …`）。这些行每次
 * 建索引都在，写进工具回执只是让模型对着同一堆噪声反复读；真正需要它看见的是另一类：
 * 降级提示、锁冲突、沙箱事实，以及任何本包**不认识**的新增告警。
 *
 * 所以判据是「只丢认得的进度行，其余全留」，而不是「只留认得的告警」——后者一旦 zg 出了
 * 新提示就会静默吞掉，那正是最不该发生的失败模式。
 *
 * 0.3.0 的进度行尾部带变量（计数/文件名/模型名/进度），整行相等匹配不再成立，改用
 * **前缀**匹配。词表逐条对着上游 progress.rs 的 format_progress 核过（非 TTY 全部九种
 * stage）：
 *   Preparing model: … / Downloading model: … / Model ready: … / Scanning[ …] /
 *   Indexing: N/M files[ …] / Files processed: N/M files / Optimizing index / Saving index /
 *   Finishing index
 * 刻意**不收** `Model warning:`：它虽属进度阶段，但语义是告警（不受节流的那一档），
 * 交给下面的 stderr 注回显，把降级事实留给人看。`Indexing:` 带冒号、且 `Indexing completed`
 * 一类失败措辞不是这个前缀，两不相撞。
 */
const STDERR_PROGRESS_PREFIXES: readonly string[] = [
  "Preparing model:",
  "Downloading model:",
  "Model ready:",
  "Scanning",
  "Indexing:",
  "Files processed:",
  "Optimizing index",
  "Saving index",
  "Finishing index",
];

/** 该行是否只是进度噪声。`warning` / `Error` / `zvec-grep` 一律不判为噪声。 */
function isStderrProgressLine(line: string): boolean {
  const trimmed = line.trim();
  return STDERR_PROGRESS_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/** 剥掉进度行，留下真正要交回的 stderr（可能为空串）。 */
export function signalStderr(text: string): string {
  return text
    .split("\n")
    .filter((line) => line.trim().length > 0 && !isStderrProgressLine(line))
    .join("\n");
}

/**
 * 成功（exit 0）执行的结果体检：把「其实不完整」的三类事实显式打标，避免模型
 * 把残缺输出当完整证据用。
 *   1. stdout 超上限被截尾（可能已落 spill）；
 *   2. 沙箱在执行中拒绝过一次文件操作（zg 仍可 exit 0，但结果少了被拒的部分）；
 *   3. **stderr 去噪之后仍非空**：zg 的降级提示（例如 embedding 模型拉不到 → 退化为
 *      纯词法兜底、跳过 --refresh）只写在 stderr，旧实现整个丢掉 → 用户把「只有词法
 *      结果」的检索当语义检索的完整结果。这里回显尾部一段。整段都是索引进度时一句都不加。
 */
function successNotes(
  result: ShellRunResult,
  messages: ZvecGrepMessages,
  stdoutMaxBytes: number,
): string[] {
  const notes: string[] = [];
  if (result.stdout.truncated) {
    const spill =
      result.stdout.spillPath === undefined
        ? ""
        : fill(messages.spillNote, { path: result.stdout.spillPath });
    notes.push(fill(messages.outputTruncated, { maxBytes: stdoutMaxBytes, spill }));
  }
  const { sandbox } = result;
  if (sandbox?.denied === true) {
    notes.push(fill(messages.sandboxWarning, { denied: deniedNote(sandbox, messages) }));
  }
  const { stderr } = result;
  // 整段都是进度噪声时一句都不加：加一句「zg stderr:」再跟三行「Scanning files...」，
  // 对模型没有任何信息量，却让每次建索引的回执都长一截。
  const signal = signalStderr(stderr.text);
  if (signal.length > 0) {
    // 后切 ⇒ truncateStart：裸 slice(-400) 落在代理对中间时留下的是**低**代理。
    const tail = truncateStart(signal, STDERR_NOTE_CHARS);
    const truncatedMark = stderr.truncated ? "[…]" : "";
    notes.push(fill(messages.stderrNote, { marked: truncatedMark, tail }));
  }
  return notes;
}

/** 版本探测结果的缓存时长：够长到一次会话里基本只探一次，够短到用户中途升级 zg 也算数。 */
const ZG_VERSION_TTL_MS = 10 * 60_000;
/** 探测自身的超时：`zg --version` 是纯打印，给它检索超时是浪费，也让它卡住主流程。 */
const ZG_VERSION_PROBE_TIMEOUT_MS = 10_000;

/**
 * 版本下限的执行上下文：命令构造前先过一道，确知装的是老 zg 就给出可照做的指引。
 *
 * **探测失败绝不阻断**：zg 没装（那由既有的 127 那条返回路径负责）、spawn 失败、退出码非 0、
 * 输出形状读不懂——一律按「版本未知」放行，照原样把命令发出去。理由是这道门槛的职责
 * 只有一个：把「确知太老」拦下来。拿「没读懂」去拦用户是在制造新故障。
 */
interface ZgVersionGate {
  /**
   * 预热版本探测（带 TTL 缓存；探测失败不抛错）。供异步入口在同步 guard 之前调用，
   * 让依赖版本门槛的索引探测拿到已知版本，而不是退回「版本未知」口径。
   */
  prime: () => Promise<void>;
  /** 够新或未知即正常返回；确知太老则抛带版本号与指引的错。 */
  ensure: (messages: ZvecGrepMessages) => Promise<void>;
  /** 最近一次探测到的版本（未探测或探测失败时为 undefined）。 */
  version: () => ZgVersion | undefined;
  /** 当前 zg 的索引参数能力表（探测失败或未安装时为全 false）。 */
  indexCapabilities: () => Promise<ZgCapabilities>;
  /** 按 `zg --help models` 实际目录、版本表与实验开关解析的模型能力（失败回落版本表）。 */
  modelCatalog: () => Promise<EmbeddingCatalogResolution>;
}

/** 版本过低的文案：回显实际版本与下限值，并给出唯一的出路（升级 zvec-grep）。 */
function tooOldZgError(actual: ZgVersion, messages: ZvecGrepMessages): ZgToolError {
  // 码而非仅人话：这条失败**不该重试**（升级才能解决），模型要靠码把「装的东西太旧」
  // 与「这次调用运气不好」分开。人话里已经有可照做的出路。
  return new ZgToolError(
    ZG_TOOL_ERROR_CODES.versionTooOld,
    fill(messages.zgVersionTooOld, {
      actual: formatZgVersion(actual),
      minimum: MINIMUM_ZG_VERSION,
    }),
  );
}

/**
 * 跑一次 `zg --version`，只把 stdout 交回来（undefined = 探测不出来：非零退出、
 * 读不懂的形状，或 spawn/执行器层面的任何失败）。**失败绝不外抛**：这道门槛的职责
 * 只有一个——把「确知太老」拦下来，拿「没读懂」去拦用户是在制造新故障。
 */
async function probeZgVersion(
  host: HostCtx,
  config: Config,
  tokenOf: TokenReader,
): Promise<ZgVersion | undefined> {
  let stdout: string | undefined;
  try {
    const token = await tokenOf();
    const env = zgEnv(config, token === undefined ? undefined : { [SERVER_TOKEN_ENV]: token });
    const spec = host.shell.resolve({
      command: "zg --version",
      workdir: tmpdir(),
      timeoutMs: ZG_VERSION_PROBE_TIMEOUT_MS,
      stdoutMaxBytes: config.stdoutMaxBytes,
      ...(env ? { env } : {}),
    });
    const execution = await host.shell.execute(spec);
    const result = await execution.result();
    stdout = result.exitCode === 0 ? result.stdout.text : undefined;
  } catch {
    return undefined as ZgVersion | undefined;
  }
  return stdout === undefined ? undefined : parseZgVersion(stdout);
}

/**
 * 探测 `zg --help index` 并解析索引参数能力表；失败（非零退出、超时、spawn 失败）
 * 交回 undefined 让调用方决定是否缓存。
 */
async function probeZgIndexHelp(
  host: HostCtx,
  config: Config,
  tokenOf: TokenReader,
): Promise<ZgCapabilities | undefined> {
  try {
    const token = await tokenOf();
    const env = zgEnv(config, token === undefined ? undefined : { [SERVER_TOKEN_ENV]: token });
    const spec = host.shell.resolve({
      command: "zg --help index",
      workdir: tmpdir(),
      timeoutMs: ZG_VERSION_PROBE_TIMEOUT_MS,
      stdoutMaxBytes: config.stdoutMaxBytes,
      ...(env ? { env } : {}),
    });
    const execution = await host.shell.execute(spec);
    const result = await execution.result();
    return result.exitCode === 0
      ? parseZgIndexHelp(result.stdout.text)
      : (undefined as ZgCapabilities | undefined);
  } catch {
    return undefined as ZgCapabilities | undefined;
  }
}

/**
 * 跑 `zg --help models`，只交 stdout；任何失败都交 undefined（与版本探测同一 fail-open 口径，
 * 由解析器回落已知版本表，不把卡片引导成「zg 坏了」）。
 */
async function probeZgModelsHelp(
  host: HostCtx,
  config: Config,
  tokenOf: TokenReader,
): Promise<string | undefined> {
  let stdout: string | undefined;
  try {
    const token = await tokenOf();
    const env = zgEnv(config, token === undefined ? undefined : { [SERVER_TOKEN_ENV]: token });
    const spec = host.shell.resolve({
      command: "zg --help models",
      workdir: tmpdir(),
      timeoutMs: ZG_VERSION_PROBE_TIMEOUT_MS,
      stdoutMaxBytes: config.stdoutMaxBytes,
      ...(env ? { env } : {}),
    });
    const execution = await host.shell.execute(spec);
    const result = await execution.result();
    if (result.exitCode === 0) {
      stdout = result.stdout.text;
    }
  } catch {
    // gates-allow: 探测失败按“没有动态目录”处理，版本表和远程授权仍独立生效。
  }
  return stdout;
}

/**
 * 建这道门槛。缓存挂在闭包里（随 apply 生死），TTL 到期或探测失败后重探一次。
 *
 * workdir 取系统临时目录而不是会话 cwd：这是一次与工作区无关的纯打印探测，
 * 不该因为某个会话的工作区不存在而失败，也不该顺手触发 root 授权那一套。
 */
export function createZgVersionGate(
  host: HostCtx,
  config: Config,
  tokenOf: TokenReader,
): ZgVersionGate {
  let cachedAt = 0;
  let cachedVersion: ZgVersion | undefined;
  let probing: Promise<void> | undefined;
  let cachedCapabilitiesAt = 0;
  let cachedCapabilities: ZgCapabilities | undefined;
  let cachedModelsHelpAt = 0;
  let cachedModelsHelp: string | undefined;
  const prime = async (): Promise<void> => {
    if (Date.now() - cachedAt < ZG_VERSION_TTL_MS) {
      return;
    }
    probing ??= (async () => {
      cachedVersion = await probeZgVersion(host, config, tokenOf);
      cachedAt = Date.now();
      probing = undefined;
    })();
    await probing;
  };
  return {
    prime,
    async ensure(messages: ZvecGrepMessages): Promise<void> {
      await prime();
      if (cachedVersion !== undefined && isBelowMinimumZgVersion(cachedVersion)) {
        throw tooOldZgError(cachedVersion, messages);
      }
    },
    version(): ZgVersion | undefined {
      return cachedVersion;
    },
    async indexCapabilities(): Promise<ZgCapabilities> {
      const now = Date.now();
      if (now - cachedCapabilitiesAt < ZG_VERSION_TTL_MS && cachedCapabilities !== undefined) {
        return cachedCapabilities;
      }
      const probed = await probeZgIndexHelp(host, config, tokenOf);
      if (probed === undefined) {
        return NO_ZG_CAPABILITIES;
      }
      cachedCapabilities = probed;
      cachedCapabilitiesAt = now;
      return probed;
    },
    async modelCatalog(): Promise<EmbeddingCatalogResolution> {
      await prime();
      // 0.3.1 已能输出模型帮助，因此版本明确达到基线时应按实际输出过滤，不能只等 0.3.2。
      // 自编译 HEAD 可能仍报告 0.3.1；版本未知或更旧时，只有显式实验开关允许尝试探测。
      // 版本未知且未开实验开关时回落已知版本表，实验开关仍可显式放行 http 等 HEAD 能力。
      const canProbeModelHelp =
        config.experimentalHeadCli ||
        (cachedVersion !== undefined && versionAtLeast(cachedVersion, RELEASED_BASELINE_VERSION));
      const now = Date.now();
      const modelHelpStale =
        cachedModelsHelpAt === 0 || now - cachedModelsHelpAt >= ZG_VERSION_TTL_MS;
      if (canProbeModelHelp && modelHelpStale) {
        // 探测失败也会写入时间戳；TTL 内不再把 undefined 当作“尚未探测”而重复起进程。
        cachedModelsHelp = await probeZgModelsHelp(host, config, tokenOf);
        cachedModelsHelpAt = Date.now();
      }
      return resolveEmbeddingCatalog({
        version: cachedVersion,
        modelHelp: cachedModelsHelp,
        experimentalHeadCli: config.experimentalHeadCli,
      });
    },
  };
}

// ── 守护进程（zg --server）就绪门槛 ─────────────────────────────────────────
//
// 为什么要有它：本包发的 `--mode` 缺省是 `auto`，而上游对 `auto` 的解析是「守护进程就绪就
// 走 server、否则**静默**落回 direct」，它不会替用户把 daemon 拉起来（上游 zg-cli 的
// mode 路由，实测无 auto-spawn）。direct 与 server 的差别
// 不是快慢一点半点：direct 每一发检索都要新建并关闭一次引擎，embedding 模型**逐次
// 冷加载**；而索引的增量刷新、后台刷新（`refresh=background`）与常驻模型池**只在 server 模式
// 存在**。旧版本把这一整档能力差摊成了「检索超时给 5 分钟」和「改动搜不到」两条使用限制，
// 却没有任何一处告诉使用者症结在哪。
//
// 就绪判据、缓存与 HTTP 握手住在 lib/server-probe.ts（对 daemonUrl 的 MCP initialize
// 握手；401/网络错/超时/非 200 一律未就绪）。这里只保留消费方与失败语义。
//
// **探测失败一律按未就绪**，且绝不影响别的通道：daemon 起不来时 `wait`/`off` 与穷举检索照旧
// 能用，本包只是不再接受 `background` 这一档，并把这件事说清楚。

/**
 * 插件侧的 daemon 生命周期（transport=mcp 那一档用）。
 *
 * 职责只有一件事：**确保 daemon 在场**。auto 档从不经过它（auto 缺 daemon 就走 CLI，
 * 不主动开 7999 端口）；只有用户显式选了 mcp，拉起 daemon（以及随之而来的回环监听）
 * 才是用户显式同意过的行为。
 *
 * token 纪律：插件自管默认文件只在本进程认领自启时生成（crypto.randomBytes），持久化到
 * `<ZVEC_GREP_HOME 或 ~/.zvec-grep>/dsh-zvec-grep.token`（0600）；daemon 生命周期命令与业务
 * CLI 经 `daemonEnv` 转发直接 token 和 `ZVEC_GREP_SERVER_TOKEN_FILE`，就绪探测与 MCP 调用使用
 * Bearer。版本和 help 探测在已有直接 token 或已缓存 token 时也会显式注入
 * `ZVEC_GREP_SERVER_TOKEN`，但不转发 token 文件路径。外部显式
 * `ZVEC_GREP_SERVER_TOKEN_FILE` 只读，不进入认领、重建或清理；直接 token 变量的优先级高于
 * 文件。重启时从相应来源读回复用，文件丢失才是需要手工收尾的已知形态。
 * 用户自己起的 daemon（默认无鉴权）本插件不生成、不下发任何 token。
 */
interface DaemonHandle {
  /** 仅插件自启 daemon 后非空；CLI lane env 与 MCP Bearer 同源。 */
  tokenOf: () => string | undefined;
  /** 确保就绪：在场直接返回；缺席拉起（失败抛 daemonStartFailed，不静默回退）。 */
  ensure: (messages: ZvecGrepMessages) => Promise<void>;
}

const DAEMON_START_TIMEOUT_MS = 15_000;

/**
 * 本插件生成的 daemon token 只应出现在子进程 env 与 MCP 的 Bearer 头里。上游失败文本若把
 * 它回显出来（启动拒绝、错误回执等），会随工具回执进会话日志；任何要交给模型的失败详情
 * 都先过这一道。token 是 48 位 hex，字符串替换不会误伤普通文本。
 */
export function redactToken(text: string, token: string | undefined): string {
  return token === undefined || token.length === 0 ? text : text.replaceAll(token, "[token]");
}

/**
 * 从 `daemonUrl` 取自启 daemon 的 `--listen` 值（host:port）。调用前 `readDaemonUrl`
 * 已在装载期校验过形状，这里只做提取，不再保留不可达的回退分支。
 */
function listenOf(daemonUrl: string): string {
  const url = new URL(daemonUrl);
  const defaultPort = url.protocol === "https:" ? "443" : "80";
  return `${url.hostname}:${url.port === "" ? defaultPort : url.port}`;
}

function createDaemonHandle(options: {
  host: HostCtx;
  config: Config;
  daemonUrl: string;
  tokenFile: string;
  tokenSource: TokenSource;
  tokenOf: () => string | undefined;
  loadToken: TokenReader;
  setToken: (token: string | undefined) => void;
  markStarted: () => void;
  serverGate: ZgServerGate;
  daemonEnv: (workdir?: string) => Record<string, string> | undefined;
}): DaemonHandle {
  const {
    host,
    config,
    daemonUrl,
    tokenFile,
    tokenSource,
    tokenOf,
    loadToken,
    setToken,
    markStarted,
    serverGate,
    daemonEnv,
  } = options;
  /**
   * 同一进程内的冷启动合并：多个 agent 同时发检索时只允许一发 `zg --server on`。
   * 合并的是**同一次 apply** 的生命周期；跨进程靠 `claimPersistedToken` 的 O_EXCL
   * 认领共享同一枚 token，上游对重复启动退 0，随后各进程的就绪探测都能过。
   */
  let starting: Promise<void> | undefined;
  /** 本进程是否以 O_EXCL 创建了 token 文件：只有创建者会在卸载时停自己拉起的 daemon。 */
  let ownsTokenFile = false;

  /** 跑一次 `zg --server on`；成功返回 undefined，失败返回已脱敏的详情。 */
  const runStartCommand = async (token: string | undefined): Promise<string | undefined> => {
    // 默认端点保持原命令形态（`zg --server on`）；自定义 daemonUrl 时把它的 host:port
    // 原样交给 --listen，确保「起在哪」与「连哪里」是同一个端点。
    const listen = listenOf(daemonUrl);
    const startCommand =
      listen === "127.0.0.1:7999" ? "zg --server on" : `zg --server on --listen ${listen}`;
    let failure: string | undefined;
    try {
      // 显式 TOKEN_FILE 必须随子进程环境转发；插件只读取文件内容供 HTTP/MCP 使用，
      // 不能把外部路径改写成插件默认文件，也不能在文件非法时替 zg 吞掉原生错误。
      const env = zgEnv(config, daemonEnv(tmpdir()));
      const spec = host.shell.resolve({
        command: startCommand,
        workdir: tmpdir(),
        timeoutMs: DAEMON_START_TIMEOUT_MS,
        stdoutMaxBytes: config.stdoutMaxBytes,
        env,
      });
      const execution = await host.shell.execute(spec);
      const result = await execution.result();
      if (result.exitCode !== 0) {
        failure = redactToken(
          result.stderr.text.trim().length > 0
            ? result.stderr.text.trim()
            : `exit ${result.exitCode}`,
          token,
        );
      }
    } catch (error) {
      return redactToken(errorText(error), token);
    }
    return failure;
  };

  const ensureOnce = async (messages: ZvecGrepMessages): Promise<void> => {
    // 就绪探测内部也会等待同一个加载器；这里再取一次，保证 ready=true 后 MCP/CLI 立即有凭据。
    const persistedToken = await loadToken();
    if (await serverGate.ready()) {
      // 守护进程已就绪：只读加载器已把持久化 token 写入当前内存。这里**不**标记
      // startedByUs：不是本次拉起的 daemon，卸载时不会去停它。
      return;
    }
    // 持久化 token 优先：崩溃/重启/另一宿主已拉起时沿用同一枚；只有插件自管默认文件不存在
    // 时才原子认领一枚新的。外部 TOKEN_FILE 或直接环境变量都不允许插件生成替代凭据。
    let token = tokenOf() ?? persistedToken;
    if (token === undefined && tokenSource.kind === "managed-default") {
      const { token: claimedToken, owned } = await claimPersistedToken(
        tokenFile,
        randomBytes(24).toString("hex"),
      );
      token = claimedToken;
      ownsTokenFile = owned;
      setToken(token);
    }
    const failure = await runStartCommand(token);
    // 另一宿主可能在我们认领失败后写入了自己的 token 并先起了 daemon：探测前先对齐文件里
    // 的生效 token。外部显式文件和直接环境变量不回退到插件默认文件。
    const persisted =
      tokenSource.kind === "managed-default" ? await readTokenFile(tokenFile) : undefined;
    const effective = persisted ?? token;
    if (effective !== token) {
      setToken(effective);
    }
    serverGate.invalidate();
    if (await serverGate.ready()) {
      // 上游对「已有 daemon」也退 0 并回同一个 PID；就绪探测通过即说明生效 token
      // 与在跑的 daemon 匹配——这时才能确定连接可用。
      if (failure === undefined && ownsTokenFile && effective === token) {
        markStarted();
      }
      return;
    }
    // 拉起失败即收回内存 token：半开的凭据比没有凭据更误导（探测会拿它 401）。
    // 文件保留，供下一次恢复继续认证。
    setToken(undefined);
    ownsTokenFile = false;
    throw new ZgToolError(
      ZG_TOOL_ERROR_CODES.daemonUnavailable,
      fill(messages.daemonStartFailed, {
        detail:
          failure ??
          "zg --server on exited 0 but the readiness probe still fails (another daemon may be using a different token)",
      }),
    );
  };

  return {
    tokenOf,
    async ensure(messages: ZvecGrepMessages): Promise<void> {
      if (starting !== undefined) {
        return starting;
      }
      // finally 里清位：失败后下一次调用仍可重试；成功后在 serverGate TTL 内直接走 ready 分支。
      const run = async (): Promise<void> => {
        try {
          await ensureOnce(messages);
        } finally {
          starting = undefined;
        }
      };
      starting = run();
      return starting;
    },
  };
}

/**
 * 卸载时的 daemon 收尾：**只有本插件自启的 daemon** 会被停掉。
 *
 * 判据是当前内存里仍有 token：用户自己起的 daemon（默认无鉴权）没有 token，插件既没有权限、
 * 也不该替用户停它；自启失败时 token 已被收回，收尾时不从磁盘重新读回。停成功后清理 token 文件。
 * disposer 按 fiber 注册逆序执行（cordis 契约），本函数在 installRebuildRemote 之前注册 ⇒
 * 卸载时先由重建那一条回收作业，再停 daemon。失败只吞掉：清理路径不能因为一次失败
 * 阻断其余回收，残留 daemon 由 daemonStartFailed 的恢复指引（按 PID 终止）转交用户。
 */
function registerDaemonShutdown(options: {
  host: HostCtx;
  config: Config;
  tokenFile: string;
  tokenOf: () => string | undefined;
  startedByUs: () => boolean;
}): void {
  const { host, config, tokenFile, tokenOf, startedByUs } = options;
  host.effect(
    () => async () => {
      // 只停本次会话真正拉起的那个：持久化 token 也可能对应上一次会话（或用户 daemon），
      // 那一种只用于认证，不在卸载时擅自停止。
      if (!startedByUs()) {
        return;
      }
      // 卸载只使用当前进程仍持有的 token：拉起失败收回内存 token 后，即使磁盘文件还在，
      // 也不能在收尾阶段把它重新读回来并发出停 daemon 命令。
      const token = tokenOf();
      if (token === undefined) {
        return;
      }
      const extra = { [SERVER_TOKEN_ENV]: token };
      try {
        const spec = host.shell.resolve({
          command: "zg --server off",
          workdir: tmpdir(),
          timeoutMs: DAEMON_START_TIMEOUT_MS,
          stdoutMaxBytes: config.stdoutMaxBytes,
          // 管理命令只认 Bearer token；HF/embedding 的环境变量与停 daemon 无关。
          env: extra,
        });
        const execution = await host.shell.execute(spec);
        const result = await execution.result();
        // 停成功后 token 文件已无用途；失败则保留，供下一次恢复继续认证。
        if (result.exitCode === 0) {
          await clearPersistedToken(tokenFile);
        }
      } catch {
        // gates-allow: 卸载时停 daemon 是收尾动作，失败不影响卸载本身；token 文件按上一行
        // 的约定保留下来，供下一次启动继续认证，所以这里没有需要上抛的调用方。
      }
    },
    "zvec-grep: daemon shutdown",
  );
}

/**
 * zg 检索输出的命中摘要。zg 0.3.0 的输出不再有每组的 `hits: N` 计数行（zg 0.2.2 的「分组计数」
 * 维度整个消失），多组结果只以 `-- query N/M: <文本> --` 分隔行衔接；但「同一处代码会被
 * 多个查询组各命中一次」的事实未变（实测多组不融合时 `a.ts:1-1` 在第 1、2 组各出现一次），
 * 去重计数因此仍是摘要唯一说得准的维度。
 *
 * 身份键取条目头行 `#<名次>` 之后的整段原样文本，不去拆行号范围：路径本身可以含空格与
 * 冒号（zg 0.2.2 实测 `deep/a/b/c d/we:ird file.ts:1-2`，zg 0.3.0 未变），任何拆解都会引入误判。
 * 尾部可选的 ` score=<分>` 装饰**不进键**（分值逐组变化，实测同一处位置在两个组里分值
 * 不同；`--preview detail` 的头行是 `#<名次> <标题> score=<分>`，剥掉分值后身份退化为
 * 标题——比 short/full 的「路径:行号范围」弱，但仍是可用的去重键，且 detail 档的
 * `Range:` 行不带路径，没有更强的选择）。
 *
 * 摘要只在数得出至少一个位置时出现：一条位置都数不出（穷举/文件发现的输出没有 `#N` 行、
 * 或输出形状变了）就整段省略，不数就不谎称。行首空白容忍（`--preview detail` 的头行带
 * 两格缩进，实测）；`freshness:` 头行（MCP 传输）、组分隔行、`preview` 的源码行（都带
 * `<行号>\t` 前缀）、markdown 标题行（`#` 后无数字）与 `score:` / `trace:` 独立行都撞不上
 * 这一形状。
 */
const HIT_LINE_PREFIX = /^\s*#\d+\s+(?<rest>\S.*)$/u;

/** JS `\s` 的等价判定（含 U+FEFF）。逐码点判，避免在反向扫描里反复编译单字符正则。 */
function isWhitespaceCode(code: number | undefined): boolean {
  return (
    code !== undefined &&
    ((code >= 9 && code <= 13) ||
      code === 32 ||
      code === 160 ||
      code === 5760 ||
      (code >= 8192 && code <= 8202) ||
      code === 8232 ||
      code === 8233 ||
      code === 8239 ||
      code === 8287 ||
      code === 12_288 ||
      code === 65_279)
  );
}

/** ASCII 数字：`score=` 的整数与小数段只认 0-9。 */
function isAsciiDigitCode(code: number | undefined): boolean {
  return code !== undefined && code >= 48 && code <= 57;
}

/**
 * 去掉命中头行尾部的 ` score=<分>` 装饰。
 *
 * 不用 `/\s+score=...$/`：无 `^` 锚定的 `\s+` 会在「一长串空白后跟非 score 文本」的输入上
 * 从每个起点重扫，实测 8 万个空格要 3.4s（CodeQL js/polynomial-redos）。这里从尾部
 * 一次扫描：先定位最后一个 `score=`，再按 `-?\d+(?:\.\d+)?` 线性吃掉分值，最后回退
 * 整段空白；任一步不符就原样返回。
 * @param text - 命中头行 `#N ` 之后的原文
 * @returns 去掉尾部分值装饰的文本
 */
function stripTrailingScore(text: string): string {
  const marker = "score=";
  const at = text.lastIndexOf(marker);
  if (at === -1) {
    return text;
  }
  let index = at + marker.length;
  if (text[index] === "-") {
    index += 1;
  }
  const integerStart = index;
  while (isAsciiDigitCode(text.codePointAt(index))) {
    index += 1;
  }
  if (index === integerStart) {
    return text;
  }
  if (text[index] === ".") {
    index += 1;
    const fractionStart = index;
    while (isAsciiDigitCode(text.codePointAt(index))) {
      index += 1;
    }
    if (index === fractionStart) {
      return text;
    }
  }
  if (index !== text.length) {
    return text;
  }
  let start = at;
  while (isWhitespaceCode(text.codePointAt(start - 1))) {
    start -= 1;
  }
  return start === at ? text : text.slice(0, start);
}

export function hitSummary(
  stdoutText: string,
  limit: number,
  truncated: boolean,
  messages: ZvecGrepMessages,
): string | null {
  const locations = new Set<string>();
  for (const line of stdoutText.split("\n")) {
    const rest = HIT_LINE_PREFIX.exec(line)?.groups?.["rest"];
    if (rest !== undefined) {
      locations.add(stripTrailingScore(rest));
    }
  }
  if (locations.size === 0) {
    return null;
  }
  return fill(messages.hitSummary, {
    unique: locations.size,
    limit,
    truncated: truncated ? messages.hitTruncated : "",
  });
}

/**
 * 被「本插件正在重建」挡住的失败：文案照常是人话，但额外带上结构化结论，
 * 让检索路径能判断「等它落定后重试一次」而不是无脑失败。
 * 只有占锁方自报重建才带这个类型——把「别的进程占锁」也当成可等的重建，
 * 会在一把永远不会由本插件放开的锁上无界挂起。
 */
class RebuildLockBusyError extends ZgToolError {
  public constructor(message: string) {
    super(ZG_TOOL_ERROR_CODES.rebuildLockBusy, message);
    this.name = "RebuildLockBusyError";
  }
}

/** 结果正文 = 命令输出 + 成功注脚 + 命中摘要 + 降级尾注；空项一律不入列。 */
function joinResultText(
  text: string,
  notes: readonly string[],
  summary: string | null,
  degradeNote: string,
): string {
  const extras = summary === null ? notes : [...notes, summary];
  const withDegrade = degradeNote === "" ? extras : [...extras, degradeNote];
  return withDegrade.length > 0 ? `${text}\n${withDegrade.join("\n")}` : text;
}

async function runForegroundOnce(
  host: HostCtx,
  command: string,
  workdir: string,
  timeoutMs: number,
  opts: {
    signal: AbortSignal;
    env?: Record<string, string> | undefined;
    stdoutMaxBytes: number;
    messages: ZvecGrepMessages;
    summaryLimit?: number | undefined;
    /** 会话解析出的沙箱策略；缺省时 shell 用自己的默认（无会话）策略。 */
    sandboxPolicy?: SandboxExecutionPolicy | undefined;
    /** 策略未下发时的尾注（见 sandboxPolicyNote）；正常下发时是空串。 */
    sandboxDegradeNote: string;
    /**
     * 失败返回路径上的旁路。返回字符串则该次失败**不算失败**，它就是这一条命令要的答案。
     *
     * 目前只有 `--check-ready` 用：那个非零退出码表达的是「索引未就绪」，而就绪报告
     * 仍在 stdout 上（实测）。走普通失败路径会把报告丢掉、只留一句 stderr——那恰好把
     * 用户最需要的那份输出扔了。旁路是**有条件的**：钩子可以按失败文本与结果自行判断，
     * 不吸收的返回 null 就照旧抛错，超时/中止/沙箱拒绝/锁忙仍各走原来的分支。
     */
    resolveFailure?: ((failure: string, result: ShellRunResult) => string | null) | undefined;
  },
): Promise<string> {
  const spec = host.shell.resolve(
    withSandboxPolicy(
      {
        command,
        workdir,
        timeoutMs,
        stdoutMaxBytes: opts.stdoutMaxBytes,
        signal: opts.signal,
        ...(opts.env ? { env: opts.env } : {}),
      },
      opts.sandboxPolicy,
    ),
  );
  const exec = await host.shell.execute(spec);
  const result = await exec.result();
  // CLI 子进程的 env 里有自启 token：上游若把 env 回显进 stdout/stderr，工具回执（进会话
  // 日志）也必须脱敏。没有 token（用户自启的 daemon / cli 档）时 redactToken 是恒等变换。
  const secret = opts.env?.[SERVER_TOKEN_ENV];
  const rawFailure = shellFailure(result, opts.messages);
  const failure = rawFailure === null ? null : redactToken(rawFailure, secret);
  if (failure !== null) {
    const resolved = opts.resolveFailure?.(failure, result) ?? null;
    if (resolved !== null) {
      return resolved;
    }
    const concurrent = classifyConcurrentFailure(result.stderr.text);
    if (concurrent?.kind === "lock-busy" && concurrent.rebuild) {
      throw new RebuildLockBusyError(failure);
    }
    if (concurrent?.kind === "lock-busy") {
      // 重建占锁有等待重试；别的占锁方（常见是增量刷新）没有——这类操作可能跑很久，排队
      // 等于无界挂起。换成点名占锁方的可读错误，原始失败原文随行，不吞证据。
      throw new ZgToolError(
        ZG_TOOL_ERROR_CODES.lockBusy,
        `${fill(opts.messages.lockBusyOtherOperation, {
          op: concurrent.ownerOperation ?? "unknown",
        })}\n${failure}`,
      );
    }
    if (concurrent?.kind === "permission-denied") {
      // 0.3.0 的远程授权门槛：上游报错原文自带可照抄的 grant 命令，这里补本部署侧的
      // 两条出路（部署开关或 grant）。归因必须点名——按普通失败回显，模型只会去重试。
      throw new ZgToolError(
        ZG_TOOL_ERROR_CODES.permissionDenied,
        `${failure}\n${opts.messages.remoteAuthDenied}`,
      );
    }
    throw new ZgToolError(ZG_TOOL_ERROR_CODES.commandFailed, failure);
  }
  const notes = successNotes(result, opts.messages, opts.stdoutMaxBytes).map((note) =>
    redactToken(note, secret),
  );
  const text = redactToken(result.stdout.text, secret);
  const summary =
    opts.summaryLimit === undefined
      ? null
      : hitSummary(text, opts.summaryLimit, result.stdout.truncated, opts.messages);
  return joinResultText(text, notes, summary, opts.sandboxDegradeNote);
}

/** 等待期间被取消时的出路（与 zg 自身被中止区分开：这里等的是重建，不是命令）。 */
function messagesAbortedWaiting(root: string, messages: ZvecGrepMessages): string {
  return fill(messages.rebuildWaitAborted, { root });
}

/** 等待重建落定超时：给出可行动出路，并说明不会因此发放 grep/rg 配额。 */
function messagesWaitExpired(root: string, maxWaitMs: number, messages: ZvecGrepMessages): string {
  return fill(messages.rebuildWaitTimeout, {
    root,
    seconds: Math.round(maxWaitMs / 1000),
  });
}

/**
 * 重建等待的重试包装：attempt 抛 RebuildLockBusyError 且同根确有本插件的重建时，
 * 等它落定后再试**一次**。CLI lane（runForeground）与 MCP lane（runSearchViaDaemon）
 * 共用这一条包装——两条传输的锁语义相同，等待策略不该各写一遍。
 */
async function attemptWithRebuildWait<Outcome>(
  wait: { root: string; rebuilds: RebuildRegistry; maxWaitMs: number },
  messages: ZvecGrepMessages,
  signal: AbortSignal,
  attempt: () => Promise<Outcome>,
): Promise<Outcome> {
  try {
    return await attempt();
  } catch (error) {
    // covering 而不是 active：重建登记用它自己的根，查询用调用方给的根——卡片在
    // /repo 起重建、模型查 /repo/pkg 时精确键查不到，等不到就只剩锁占用这一个码。
    // 这条等待与门禁用的是同一套规则（先 findIndexRoot 再 covering），两边不会各等各的。
    const entry = wait.rebuilds.covering(wait.root, messages);
    if (!(error instanceof RebuildLockBusyError) || entry === undefined) {
      throw error;
    }
    const outcome = await wait.rebuilds.wait(wait.root, messages, wait.maxWaitMs, signal);
    if (outcome === "settled") {
      return attempt();
    }
    // cause 串上原始失败：模型看到的不只是「等了没等到」，还有当初那条锁占用的原文。
    throw new ZgToolError(
      ZG_TOOL_ERROR_CODES.lockBusy,
      outcome === "aborted"
        ? messagesAbortedWaiting(entry.root, messages)
        : messagesWaitExpired(entry.root, wait.maxWaitMs, messages),
      { cause: error },
    );
  }
}

/**
 * 前台执行 + **一次**重建等待重试。
 *
 * 重建持有该根的写锁时，检索会立刻以「索引不可用」失败（zg 的锁是纯 fail-fast，不等）。
 * 直接把失败回给模型，等于在重建窗口内把该根的检索通道整个关掉——而门禁又要求先成功
 * 检索才放行 grep/rg，于是模型连退路都没有。这里改为：确认占锁方确实是本插件的重建，
 * 就等它落定后重跑一次；只等一次，不做轮询式长等，避免把一次检索拖成分钟级。
 */
async function runForeground(
  host: HostCtx,
  command: string,
  workdir: string,
  timeoutMs: number,
  opts: {
    signal: AbortSignal;
    env?: Record<string, string> | undefined;
    stdoutMaxBytes: number;
    messages: ZvecGrepMessages;
    summaryLimit?: number | undefined;
    /** 会话解析出的沙箱策略；缺省时 shell 用自己的默认（无会话）策略。 */
    sandboxPolicy?: SandboxExecutionPolicy | undefined;
    /** 策略未下发时的尾注（见 sandboxPolicyNote）；正常下发时是空串。 */
    sandboxDegradeNote: string;
    /**
     * 重建感知：同根有本插件的活跃重建时，等它落定后重试一次。
     * 不传就是原先的「失败即失败」语义——**索引命令**不传（它自己就是那条重建）。
     */
    rebuildWait?: { root: string; rebuilds: RebuildRegistry; maxWaitMs: number };
    /** 失败返回路径的旁路（语义见 runForegroundOnce 的同名项），转发给每一次执行尝试。 */
    resolveFailure?: ((failure: string, result: ShellRunResult) => string | null) | undefined;
  },
): Promise<string> {
  const base = {
    signal: opts.signal,
    env: opts.env,
    stdoutMaxBytes: opts.stdoutMaxBytes,
    messages: opts.messages,
    summaryLimit: opts.summaryLimit,
    sandboxPolicy: opts.sandboxPolicy,
    sandboxDegradeNote: opts.sandboxDegradeNote,
    resolveFailure: opts.resolveFailure,
  };
  const wait = opts.rebuildWait;
  if (wait === undefined) {
    return runForegroundOnce(host, command, workdir, timeoutMs, base);
  }
  return attemptWithRebuildWait(wait, opts.messages, opts.signal, () =>
    runForegroundOnce(host, command, workdir, timeoutMs, base),
  );
}

/**
 * root 的存在性预检（item：不验存在）。zg 的 cwd 不存在时，spawn 直接以
 * ENOENT 失败——那与「bash 没装」「zg 没装」在同一句 stderr 里无法区分，
 * 模型据此给出的建议会把用户带偏。提前一次 existsSync 换明确归因。
 */
function assertRootExists(root: string, messages: ZvecGrepMessages): string {
  if (!existsSync(root)) {
    throw new ZgToolError(ZG_TOOL_ERROR_CODES.rootRejected, fill(messages.rootMissing, { root }));
  }
  return root;
}

// ── 设置读取（带退化）──────────────────────────────────────────────────────
//
// 0.1.7 的读法：`config.<field>.get()` 现读引用当前值（旧 `scope.get()` 的等价物）。
// 每张卡的值都在 schema 里有 `.default()`，故正常情况下这些 getter 永不为 undefined；
// 保留 `typeof`/`??` 兜底只针对一个真实退化——条目没有 volatile 投影、宿主交回空引用。
// 值域（1-50 / 1-20 / 1-240）由 Config schema 保证，越界的最终兜底在 lib/cli.ts。
/**
 * 默认每组结果数：值域 1-50 由 Config schema（隐式命名空间与行 config 共用）保证，
 * 这里只处理「字段缺省」。越界的拒绝在 cli.resolveLimit（命令构造边界），不在此重复。
 */
function readDefaultLimit(config: Config): number {
  return config.defaultLimit.get() ?? DEFAULT_LIMIT;
}

/** search-first 解锁配额：每次成功 zg_search 发放的 grep/rg 次数（值域 1-20 由 schema 保证）。 */
function readGrepBudget(config: Config): number {
  return config.grepBudgetPerSearch.get() ?? DEFAULT_GREP_BUDGET;
}

/** search-first 解锁时效（分钟，值域 1-240 由 schema 保证）。 */
function readUnlockWindowMin(config: Config): number {
  return config.unlockWindowMin.get() ?? DEFAULT_UNLOCK_WINDOW_MIN;
}

/** search-first 门禁开关：**fail-closed**。schema 默认已是 true，引用仍交回 undefined
 *  （条目没被投影 / 宿主退化）时按「门禁开着」处理——宁可多拦一次 grep，也不能把
 *  「读不到设置」静默当成「用户关了门禁」。 */
function readEnforceSearchFirst(config: Config): boolean {
  return config.enforceSearchFirst.get() ?? true;
}

// ── 工具注册辅助 ───────────────────────────────────────────────────────────

/** 该问一句时递给文案的两条路径（会话工作区在这里必然存在，故不留 `undefined` 分支）。 */
interface RootQuestion {
  readonly root: string;
  readonly cwd: string;
}

/**
 * root 判据的两种结局。**五枚工具与 pre-execute 的确认闸共用这一条判据**，
 * 于是「guard/execute 说两遍」与「问了一次注定被拒的调用」都没有立足处。
 *  - `allowed: false`：一律拒（没有会话工作区可作参照、解析不了、目录不存在、
 *    既不是已观测会话目录又与会话工作区无关）。
 *  - `allowed: true` + `question`：放行。`question` 只在**靠「与会话工作区互为祖先/后代」
 *    这一条才放行**时非空——那才是唯一该问用户的一类：root 就是会话工作区本身、或这台
 *    daemon 已观测过，都不该打扰用户；而被拒的那一路问了也白问（`rootOf` 的授权判据一字
 *    未改，批准照样拒）。旧写法把「既不是工作区、也不在 ledger」一律当成要问，于是对
 *    `/etc` 这类注定被拒的根也弹一次用户无法兑现的确认，这次修掉。
 */
type RootDecision =
  | { readonly allowed: false; readonly reason: string }
  | { readonly allowed: true; readonly root: string; readonly question: RootQuestion | undefined };

/** root 判据的单一来源：显式值 > 会话工作区 → 存在性 → 授权（已观测 / 同一棵树）。 */
function judgeRoot(
  rawRoot: unknown,
  cwd: string | undefined,
  messages: ZvecGrepMessages,
  ledger: RootLedger,
  platform: PathPlatform,
): RootDecision {
  let resolved: string;
  try {
    resolved = assertRootExists(resolveRoot(rawRoot, cwd, messages, platform), messages);
  } catch (error) {
    return { allowed: false, reason: errorText(error) };
  }
  // 会话工作区本身（含尾部斜杠这种写法）、或这台 daemon 已观测过的根：放行，不必问。
  if (
    (cwd !== undefined &&
      comparablePath(normalizeRoot(resolved, platform), process.platform) ===
        comparablePath(normalizeRoot(cwd, platform), process.platform)) ||
    ledger.has(resolved)
  ) {
    return { allowed: true, root: resolved, question: undefined };
  }
  // 与会话工作区在同一棵树上（互为祖先/后代）：放行，但这一类该问用户一句。
  if (cwd !== undefined && pathsRelated(resolved, cwd, messages, platform)) {
    return { allowed: true, root: resolved, question: { root: resolved, cwd } };
  }
  return {
    allowed: false,
    reason: fill(messages.rootNotAuthorized, {
      root: resolved,
      cwd: cwd ?? messages.rootNoSession,
    }),
  };
}

/**
 * 工具入参的 root：过 root 判据后返回（一处五工具共用）。
 *
 * 这里不写 `ledger`：`ledger` 只由 `trackObservedRoot` 记录该次调用的会话工作目录，
 * 显式 root 经祖先/后代关系放行或经用户当次确认都不产生跨调用、跨会话的复用授权。
 * 会话工作目录在各工具执行前已经由 `trackObservedRoot` 登记，被拒的调用不会改动它。
 */
function rootOf(
  args: Record<string, unknown>,
  exec: ToolExec,
  messages: ZvecGrepMessages,
  ledger: RootLedger,
  platform: PathPlatform,
): string {
  const decision = judgeRoot(args["root"], liveSessionCwd(exec), messages, ledger, platform);
  if (!decision.allowed) {
    throw new ZgToolError(ZG_TOOL_ERROR_CODES.rootRejected, decision.reason);
  }
  return decision.root;
}

/** 五工具共用的注册规格（对象化：文案要在每次 execute 现取，位置参数已近上限）。
 *  name/description/parameters 三位直接从官方 `ToolDefinition`（继承 ToolSchema）取：宿主
 *  改字段名或换类型时这里先编译失败。description 是**注册当时**的工具描述——语言在 apply
 *  定下，与 parameters 同生死。`run` 不是宿主契约，是本包的内部形状。 */
interface ToolSpec extends Pick<ToolDefinition, "name" | "description" | "parameters"> {
  /** 回显/校验文案的语言解析器：每次 execute 现取一份，切语言不必重载插件。 */
  messages: () => ZvecGrepMessages;
  /**
   * 并发分类器（`ToolDefinition.isConcurrencySafe`）。
   *
   * 宿主只认**恰好 `true`**：未声明、返回非布尔、抛错一律按 `exclusive` 串行
   * （`dsh-tools/lib/pipeline.js` 的 `executionMode`）。所以这里的取舍不是「能不能并行」
   * 的偏好，而是「并行会不会改变可观察结果」的判据：
   *  - `zg_search`、`zg_callers`、`zg_callees` 只读索引与工作区文件（`--refresh wait` 的增量刷新是 zg 自己的进程内
   *    事务，两次调用各自排队，不是本插件的共享状态）⇒ 并行安全。
   *  - `zg_status` 只读退出码与自述版本，无副作用 ⇒ 并行安全。
   *  - `zg_index` 会**真删真建** `.zvec-grep/`（drop / rebuild），而本包还为它维护了
   *    「索引存在性探测缓存」与 search-first 配额账本（`RootLedger`）；两次 zg_index
   *    并行时，后落定的一次会把前一次的探测结论写成过期值 ⇒ 串行。
   * 参数不参与判定：这三条按工具名固定，与入参无关，所以写成常量而不是按 args 分支。
   */
  concurrencySafe: boolean;
  /**
   * 工具级墙钟预算（`ToolDefinition.timeoutMs`，由宿主
   * `@deepseek-ai/dsh-tool-call-timeout-policy` 兑现）。
   *
   * **与工具内部的超时不是一回事**：内部那几枚（`searchTimeoutMs` 等）是交给
   * `ctx.shell` 的，超时后本包自己归因成「zg 执行超时，请缩小范围」；这一枚是宿主
   * 在工具外面套的截止，超时产出 `{ code: 'TOOL_TIMEOUT' }` 的失败结果——模型与上层
   * 插件能据此区分「这条工具卡死了」和「zg 自己报错」。
   *
   * 取值必须是**一次算好交给注册表**的数字（宿主在 `tools.register` 里就校验它是
   * 正有限数，之后每次 execute 只读那一份）。所以它只能由**非 volatile** 部署值算出来：
   * 那几枚改值会触发插件重装、本文件重新 apply；若它来自 volatile 字段，用户在卡片上
   * 改了超时而工具级上限不动，两个数就会各说一套。
   *
   * 预算要覆盖**最坏路径**而不是单次执行：带 `rebuildWait` 的工具最多跑两次执行
   * （第二次是等重建落定后的重试），所以取 `2 × 内部超时 + 重建等待上限`。
   */
  timeoutMs: number;
  /**
   * 调用态卡片（`ToolDefinition.presentCall`）。
   *
   * 不声明就落到宿主的默认卡片：标题是工具名、没有任何类别图标，五个工具在
   * 时间线上长得一模一样。这里只填参数里**已经有的**信息（检索词、root、动作），
   * 不做任何执行期投影——`presentResult` 那一步需要结构化值，而本包的工具结果
   * 是纯文本（`{ text }`），从文本反推命中列表会造出与模型可见面不一致的卡片。
   * @param args - 模型交进来的原始参数（未校验，字段可能缺或类型不对）
   * @returns 宿主的调用态视图
   */
  presentCall: (args: Record<string, unknown>) => ToolCallView;
  run: (
    args: Record<string, unknown>,
    exec: ToolExec,
    messages: ZvecGrepMessages,
  ) => Promise<unknown>;
}

/**
 * 工具级预算在内部最坏路径之外多给的一分钟。
 *
 * 必须是**严格大于**而不是等于：`zg_index` 的内部超时（10 分钟）恰好等于宿主
 * `bash-local` 的 `maxTimeoutMs` 默认值，`ctx.shell.resolve` 会按
 * `min(请求, 上限)` 收敛，于是内层实际生效的截止与工具级这一枚同刻到期。
 * 两者同时触发时谁的结果落地是不确定的——宿主那一路会把结果换成
 * `tool call timed out after Nms`，本包自己那句「zg 执行超时，请缩小范围」
 * 就没机会说话。留一分钟，让内层永远先到期、先归因。
 */
const TOOL_TIMEOUT_MARGIN_MS = 60_000;

/**
 * 工具级墙钟预算：**最坏路径**而不是单次执行。
 *
 * 带 `rebuildWait` 的工具（检索与状态）在撞上同根重建时会等它落定后**重跑一次**，
 * 所以最坏是两趟执行加上那段等待；`zg_index` 自己就是那条重建，不等待也不重试，
 * 一趟就够。少算这一趟的话，宿主会在一趟本来还能成功的重试途中把调用掐掉，
 * 而模型看到的是一句「tool call timed out」——它无法知道是内部哪一段慢。
 * @param driven 该工具单趟执行的内部超时（部署值，非 volatile）
 * @param waitsRebuild 该工具是否会在锁忙时等重建并重试一次
 * @param rebuildWaitMs 等待重建落定的上限
 * @returns 交给 `ToolDefinition.timeoutMs` 的毫秒数
 */
function budgetOf(driven: number, waitsRebuild: boolean, rebuildWaitMs: number): number {
  const inner = waitsRebuild ? driven * 2 + rebuildWaitMs : driven;
  return inner + TOOL_TIMEOUT_MARGIN_MS;
}

/**
 * 以 root 为标题的调用态：模型给了 root 就用它，否则回落工具名。
 *
 * root 可以省略（缺省=当前会话工作区），而调用态发生在解析之前——这里不猜工作区，
 * 猜错会让卡片写着一个模型没指定的目录。
 * @param args - 模型交进来的原始参数
 * @param toolName - 参数里没有 root 时的回落标题
 * @returns 卡片标题（永不为空串）
 */
function rootTitleOf(args: Record<string, unknown>, toolName: string): string {
  const { root } = args;
  return typeof root === "string" && root.length > 0 ? root : toolName;
}

/**
 * 检索类调用态的标题：优先用模型给的检索词，没有就给一句动作说明。
 *
 * 只读参数、不看结果：调用态卡片在 `execute` 之前就要画出来，那时还没有命中。
 * 参数是未经校验的原样 unknown，所以每一格都要先判类型再取——直接把
 * `args["query"]` 当字符串交给 UI，遇到数组或对象时卡片上会出现 `[object Object]`。
 * @param args - 模型交进来的原始参数（已由调用点收窄成对象）
 * @returns 卡片标题（永不为空串）
 */
function queryTitleOf(args: Record<string, unknown>): string {
  const { query, queries, fts, root } = args;
  if (typeof query === "string" && query.length > 0) {
    return query;
  }
  if (Array.isArray(queries) && typeof queries[0] === "string" && queries[0].length > 0) {
    return queries[0];
  }
  if (Array.isArray(fts) && typeof fts[0] === "string" && fts[0].length > 0) {
    return fts[0];
  }
  return typeof root === "string" && root.length > 0 ? root : "zg_search";
}

/** 重建编排只需要 shell 与定时器两项宿主服务；把 `std:timer` 投影成该层的字段面。 */
function rebuildHostOf(host: HostCtx): RebuildHost {
  return { shell: host.shell, timer: host.std.timer };
}

function define(host: HostCtx, spec: ToolSpec): void {
  const { parameters } = spec;
  // defineTool 等效校验（零依赖版）：execute 前强制 required 字段在位，把
  // "晚到的命令失败"变成"即时的明确报错"。完整 JSON Schema 校验不在此复制
  // ——值语义的逐项校验在 lib/cli.ts 的取值器里做（那里也是转义的发生地）；
  // @deepseek-ai/dsh-tools 在本文件是 type-only（见文件头），故 defineTool 的运行时值
  // 仍不引入，只把注册入口绑到它交出的 `ToolDefinition` 类型上。
  const required = Array.isArray(parameters["required"])
    ? parameters["required"].filter((item): item is string => typeof item === "string")
    : [];
  host.tools.register({
    name: spec.name,
    description: spec.description,
    parameters,
    timeoutMs: spec.timeoutMs,
    // 调用态卡片：只读模型参数，不预判结果。宿主对抛错按「无视图」处理，
    // 而下面这几个实现只做字符串读取与 fallback，不会抛。
    presentCall: (rawArgs) => spec.presentCall(isRecord(rawArgs) ? rawArgs : {}),
    // 把内部布尔翻成官方的分类器。写成一个**返回常量**的箭头而不是直接给 `() => spec.concurrencySafe`：
    // 后者会闭包住整个 spec（含 messages 与 run），而宿主对 `isConcurrencySafe` 的调用发生在
    // 工具执行前的调度阶段，把整份定义钉在注册表里没有意义；常量也让它天然无副作用、不抛错
    // （宿主对抛错按 exclusive 处理，这里不该有那条路径）。
    isConcurrencySafe: (): boolean => spec.concurrencySafe,
    output: {
      schema: TEXT_OUTPUT_SCHEMA,
      // 官方 render 的入参类型由 ToolOutputDefinition 交出（args: unknown / value: JsonValue），
      // 不在此重复标注；textBlock 仍按 unknown 收——见下面「官方要求 render total」的注释。
      render: (_args, value) => textBlock(value),
    },
    // 官方契约：`execute(exec.arguments, exec)`——arguments 是 **unknown 原样**
    //（顶层 null / 数组 / 字符串都会进来），先 isRecord 收窄再读字段；直接
    // `args[field]` 断言成 Record 会在 null 上抛 TypeError（信息对模型无意义）。
    // exec 的官方类型是 ToolRunContext（第二参），这里不标注即由注册入口交出。
    execute: async (rawArgs, exec) => {
      const messages = spec.messages();
      if (!isRecord(rawArgs)) {
        throw new ZgToolError(
          ZG_TOOL_ERROR_CODES.badArguments,
          fill(messages.argsMustBeObject, {
            name: spec.name,
            received: rawArgs === null ? "null" : typeof rawArgs,
          }),
        );
      }
      const missing = required.filter((fieldName) => rawArgs[fieldName] === undefined);
      if (missing.length > 0) {
        throw new ZgToolError(
          ZG_TOOL_ERROR_CODES.badArguments,
          fill(messages.missingRequiredArgs, {
            name: spec.name,
            fields: missing.join(", "),
          }),
        );
      }
      // 先 await 再 return：eslint/require-await 不许这枚 async 箭头没有 await，而
      // typescript/return-await 又禁止 `return await`（这里不在 try 里），两步写恰好同时满足
      // 两条，且与旧的 `return spec.run(...)` 同值——异常仍是 rejection，不改执行上下文语义。
      const outcome = await spec.run(rawArgs, exec, messages);
      return outcome;
    },
  });
}

// ── 插件体 ─────────────────────────────────────────────────────────────────

/** 隐式命名空间与 loader 行 config 共用同一 schema（唯一来源，防漂移）。
 *  值名退避为 configSchema：避免与同名 interface Config 触发 no-redeclare；
 *  外部仍以 `Config` 名导入（export as），公开 API 不变。
 *
 *  0.1.7 迁移要点（两处都是静默失效，写错不报错）：
 *   - `.volatile()` 决定字段是否进设置表单。宿主 `describe()` 只投影 volatile 字段
 *     （packages/settings/settings/src/schema.ts 的 volatileForm），全漏标则整条被跳过
 *     （settings/src/index.ts 里 `volatileForm(schema)` 空判即 `return []` 的那一处）、写入抛
 *     `has no volatile fields`（同文件的那句 throw）。
 *   - `settings.register(ns, schema, { base })` 的「底座」层已被宿主移除：内置默认逐字段
 *     落成下面的 `.default()`（原 BUILTIN_BASE 原样搬来，单一来源），cordis 装载期按同一
 *     份 schema 校验行 config 并填默认，再把 volatile 字段包成引用交给 apply。
 *  七个 volatile 字段全是本卡的可编辑项，一个都不该漏；其余非 volatile 部署值
 *  （超时三项、stdout 上限、clientMode、daemonUrl、rebuildWaitMs、远程 embedding 三件套、
 *  显式 root 审批、HEAD 实验开关）只走行 config，标 volatile 反而会把它们变成设置卡项。 */
const configSchema = Schema.object({
  defaultEmbedding: Schema.string().default(DEFAULT_EMBEDDING).volatile(),
  defaultLimit: Schema.natural().min(LIMIT_MIN).max(LIMIT_MAX).default(DEFAULT_LIMIT).volatile(),
  // ⚠ 这个字面量是**政策**不是占位值：本环境 huggingface.co 不可达，默认必须走
  // ModelScope 镜像（已实测可下载 qwen3）。改成"更通用"的 HF 默认等于让每张新装
  // 的卡在首次 zg_index 上失败。卡片上可改为其它兼容镜像，或留空走官方 HF。
  hfEndpoint: Schema.string().default("https://modelscope.cn/models").volatile(),
  // search-first 门禁：已建索引的工作区，grep/rg 前必须先成功 zg_search。
  // grep 字面检索漏检是常态（同义词/别名/换名后 grep 不到），语义/混合检索覆盖更好。
  enforceSearchFirst: Schema.boolean().default(true).volatile(),
  // 配额+时效解锁：每次成功 zg_search 解锁 N 次 grep/rg、M 分钟内有效；
  // 用尽/过期再拦——保证语义检索频率与 grep 用量成正比，而非一次放行终身豁免。
  grepBudgetPerSearch: Schema.natural()
    .min(LIMIT_MIN)
    .max(BUDGET_MAX)
    .default(DEFAULT_GREP_BUDGET)
    .volatile(),
  unlockWindowMin: Schema.natural()
    .min(LIMIT_MIN)
    .max(WINDOW_MAX)
    .default(DEFAULT_UNLOCK_WINDOW_MIN)
    .volatile(),
  // ── 非 volatile 部署值（形态照同类实现的 fallbackWindow）──
  // 不标 .volatile() ⇒ 不进设置卡（宿主 describe() 只投影 volatile 字段），装载期被
  // cordis 填成普通值交进 apply；cordis.yml 的行 config 是改值入口。默认值与上方常量
  // 唯一来源（常量只在 .default() 这里被引用，运行期消费点一律现读 config）。min(1) 挡掉
  // 「0 = 立即超时/立即截断」这类无意义的行 config，默认路径不受影响。
  // 前台检索超时：覆盖 --refresh wait 的同步刷新（大工作区可能重跑 embedding）。
  searchTimeoutMs: Schema.natural().min(1).default(SEARCH_TIMEOUT_MS),
  statusTimeoutMs: Schema.natural().min(1).default(STATUS_TIMEOUT_MS),
  // 前台建索引超时 + 后台重建 kill 定时器：默认对齐宿主 bash-local 的 maxTimeoutMs。
  indexTimeoutMs: Schema.natural().min(1).default(INDEX_TIMEOUT_MS),
  // 执行器 stdout 缓冲上限（字节）：超限截尾（可落 spill），成功结果里如实打标。
  stdoutMaxBytes: Schema.natural().min(1).default(STDOUT_MAX_BYTES),
  // zg 传输模式：schema 这一层就把域外的取值挡在装载期，不必等到某次工具调用才报错。
  clientMode: Schema.union(["auto", "direct", "server"]).default(DEFAULT_CLIENT_MODE),
  // 检索的传输方式（auto | cli | mcp）：volatile，设置卡三档可选（见 Config.transport 的注释）。
  transport: Schema.union(["auto", "cli", "mcp"]).default("auto").volatile(),
  // MCP 传输的守护进程端点：默认上游缺省监听地址，行 config 可改（daemon 用 --listen 换过
  // 端口的部署需要同步这里）。
  daemonUrl: Schema.string().default("http://127.0.0.1:7999/mcp"),
  rebuildWaitMs: Schema.natural().min(1).default(REBUILD_WAIT_MS),
  // ── 远程 embedding 的部署级开关（默认全关）──
  // 这三项**刻意不放进工具参数**：模型可控的端点/凭据通道本身就是风险，而「能不能把
  // 工作区内容送出本机」是部署决定，不是模型该有的选择。默认 false 时，显式 embedding
  // 引用在**命令构造期**就必须落在本地候选清单里（见 lib/cli.ts 的 indexEmbedding）。
  // 打开后仍不由本插件代为放行：zg 自己还要 `--allow-remote` 或一次
  // `zg auth grant <root> --capability embedding --scope workspace` 才肯发请求，
  // 那道按 root 授权的检查本插件不代劳（也代劳不了）。
  allowRemoteEmbedding: Schema.boolean().default(false),
  // 远程端点：非空时作为 ZVEC_GREP_ENDPOINT 下发给 zg 子进程（env，不进 argv）。
  remoteEmbeddingEndpoint: Schema.string().default(""),
  // 宿主进程里那个装着 embedding 凭据的环境变量**名字**（例如 ZVEC_GREP_API_KEY）。
  // 只记名字不记值：官方 subprocess 层会剔掉名字含 KEY/SECRET/TOKEN 的继承变量
  // （scrubbedParentEnv），密钥必须由本插件显式转发才到得了 zg（见 zgEnv）。
  // 值为空、或那个名字在宿主进程里没设 = 不下发凭据。
  remoteEmbeddingApiKeyFrom: Schema.string().default(""),
  // 官方用户确认（tools/pre-execute → ctx.approval）。默认关：它只在用户主动改部署配置
  // 时才生效，而打开后的两个已知边界写在 Config 接口的注释里。
  requireApprovalForExplicitRoot: Schema.boolean().default(false),
  // HEAD 未验证能力的显式开关，默认关；同远程 embedding 三件套一样是非 volatile
  // 部署值，不进设置卡（见 Config.experimentalHeadCli 注释与 README 的「未验证」清单）。
  experimentalHeadCli: Schema.boolean().default(false),
});
export { configSchema as Config };

/**
 * 工作区观测白名单：重建读取接口只接受**本 daemon 真实观测到过的会话工作目录**。
 * 写入入口是 `trackObservedRoot`：guard 与各工具执行前记录该次调用的会话 cwd。
 * 显式传入的 root 即使通过祖先/后代判据或用户当次确认，也不进入这份名单。
 * 重建是一个会读遍整棵树、写 .zvec-grep/ 的动作，绝不能接受任意绝对路径；
 * 键经 assertAbsoluteRoot 归一，`/repo/../repo` 与 `/repo/` 这类同物异写不再能绕过比较。
 */
export interface RootLedger {
  add: (root: string) => void;
  has: (root: string) => boolean;
  list: () => string[];
}

/** 白名单键：归一化后的绝对路径；非法 root（相对/越界/NUL）归 undefined。 */
function ledgerKey(
  root: string,
  messages: ZvecGrepMessages,
  platform: PathPlatform,
): string | undefined {
  let key: string | undefined;
  try {
    key = assertAbsoluteRoot(root, messages, platform);
  } catch {
    return undefined as string | undefined;
  }
  // win32 的 NTFS 默认大小写不敏感：同一个工作区换个大小写写法不应变成第二个白名单键。
  // 值里仍保留原写法（list() 交回卡片的是原始路径，不是比较键）。
  return platform === "win32" ? key.toLowerCase() : key;
}

/** 白名单条目：比较键 → 原写法与最后一次观测时刻。 */
interface LedgerEntry {
  readonly root: string;
  seenAt: number;
}

/**
 * 工作区观测白名单：只认本 daemon 真实观测过的会话工作目录（重建与 root 授权共用）。
 * 条目的来源只有 `trackObservedRoot` 记录的会话 cwd；用户对显式 root 的一次性批准
 * 不写入本结构，因此批准不会跨调用或跨会话复用。
 *
 * 条目记的是**最后一次被提到**的时刻，不是第一次：白名单的用途是「这棵树刚被用过」，
 * 一直热着的键理应活得比冷键久。故 `has` 命中即触摸，淘汰先按有效期、再按最近使用。
 * 有效期是固定的 `LEDGER_TTL_MS`（一天），与解锁时效那个部署值无关——后者只有 1–240 分钟
 * 的取值域，量级差两个数量级，拿来当「这棵树多久算还在用」会短到让跨天的会话反复重新登记。
 * 上界与有效期两道都留着：上界保证常驻内存有界，有效期保证冷键不长期占位。
 */
export function createRootLedger(
  messages: ZvecGrepMessages,
  max: number = MAX_LEDGER_ROOTS,
  now: () => number = Date.now,
  ttlMs: number = LEDGER_TTL_MS,
  platform: PathPlatform = "posix",
): RootLedger {
  const seen = new Map<string, LedgerEntry>();
  return {
    add(root: string): void {
      const key = ledgerKey(root, messages, platform);
      if (key === undefined) {
        return;
      }
      touch(seen, key, { root, seenAt: now() });
      evictAged(seen, max, (entry) => entry.seenAt + ttlMs, now());
    },
    has(root: string): boolean {
      const key = ledgerKey(root, messages, platform);
      if (key === undefined) {
        return false;
      }
      const entry = seen.get(key);
      if (entry === undefined || now() - entry.seenAt >= ttlMs) {
        return false;
      }
      touch(seen, key, entry);
      return true;
    },
    list(): string[] {
      // 与 has() 同一种做法过滤：过期没被清扫掉的键仍占在表里（`evictAged` 只在每次 add 时
      // 全量扫一遍），但「列给卡片当候选」与「点下去会不会被拒」必须是同一个答案，
      // 否则界面列出的一条，点重建只会得到一句「本 daemon 没观测过它」。
      const at = now();
      return [...seen.values()]
        .filter((entry) => at - entry.seenAt < ttlMs)
        .map((entry) => entry.root);
    },
  };
}

/**
 * 页面策略声明：本包自带设置卡片，别让宿主再生成一份自动表单页。
 *
 * 0.1.7 起命名空间是**隐式**的：宿主把本条目导出的 Config 里标了 `.volatile()` 的
 * 字段投影成设置表单，ns = profile 条目 id（`zvec-grep`，见 cordis.patch.yml）。
 * 插件侧不再注册、也不再交 base（内置默认已落成 schema 的 `.default()`，cordis 装载期
 * 按它校验行 config 后把引用交进 apply 的 config 参数），只剩这一条页面策略声明。
 * owner 必须显式传本插件 fiber（缺省是 settings 服务自己的 fiber），且经 child.effect
 * 挂载以便随注入子上下文回收——宿主 dsh-client-locale 同款写法。
 * @param host 已通过宿主服务守卫的宿主上下文
 * @returns {void}
 */
function configureSettingsPage(host: HostCtx): void {
  host.inject(["settings"], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, host.fiber));
  });
}

/**
 * 文案语言随官方 locale 偏好走的读取器：用户在「设置 → 常规」里改语言后，下一次工具回显、
 * guard 拒绝与重建应答就是新文案（不重启、不加本包自己的 locale 设置项）。
 * 跨命名空间读在 0.1.7 只有 describe() 一条路：挑出 ns === 'locale' 那条的 value
 * （未装 client-locale / 该条目未被投影 → undefined → 中文默认）。
 * @param host 已通过宿主服务守卫的宿主上下文
 * @returns 每次现取一份文案的 thunk
 */
function createLocaleMessages(host: HostCtx): () => ZvecGrepMessages {
  return () =>
    messagesFor(
      MESSAGES,
      resolveLocalePreference(
        host.settings.describe().find((row) => row.ns === LOCALE_SETTINGS_NAMESPACE)?.value,
      ),
    );
}

/**
 * 观测到的会话工作目录：既给重建当白名单，也让卡片能列出可重建的 root。
 * 这是 ledger 记录会话目录的唯一入口；显式 root 的当次授权不经过这里。
 */
function trackObservedRoot(ledger: RootLedger, exec: ToolExec): void {
  const cwd = liveSessionCwd(exec);
  if (cwd !== undefined) {
    ledger.add(cwd);
  }
}

/** 会话分片的条数上限：常驻进程只增不减会随会话数无界增长，超上限按最近使用淘汰最冷的分片。 */
const MAX_UNLOCK_SESSIONS = 256;

/** 分片表里的额度条目自带 expiresAt，分片层面没有有效期可言。 */
function noExpiry(): undefined {
  // `void 0`：回调必须交回 undefined 表示「永不过期」，而 `return undefined` 与裸 `return`
  // 分别撞基线的 unicorn(no-useless-undefined) 与 eslint(no-useless-return)。
  // oxlint-disable-next-line eslint/no-void -- 生产侧 no-void 已按 allowAsStatement 开启，这里是唯一同时满足两侧的写法
  return void 0;
}

/** search-first 门禁的会话解锁表（发放 / 查额度 / 消耗一次配额）。 */
export interface UnlockLedger {
  grant: (sessionKey: string, indexRoot: string) => void;
  lookup: (sessionKey: string, indexRoot: string) => SearchUnlock | undefined;
  consume: (unlock: SearchUnlock) => void;
}

/**
 * 配额分片键 = 会话沿父链上溯到的**根**会话 id。
 *
 * 分片用根而不是自己，是为了让同一棵委派树共享一份额度：主代理搜过一次，子代理随即就能用
 * 那几次 grep/rg。否则「语义检索优先」在多代理下等于失效——每个子代理都得自己搜一次才解锁，
 * 而它们搜的往往是同一棵树。宿主没给会话查询接口时 `sessionParent` 为 undefined，查找恒返回
 * undefined，上溯自然停在「有父用父、无父用自己」，不会阻断任何调用。
 */
function quotaKeyOf(runtime: PluginRuntime, execution: GuardExecution | undefined): string {
  return rootSessionKeyOf(execution, runtime.sessionParent);
}

/**
 * search-first 门禁解锁表：会话 → (归一化索引根 → 解锁额度)。
 * 每次成功 zg_search 发放 grepBudgetPerSearch 次配额、unlockWindowMin 分钟有效；
 * 配额用尽/过期后 grep/rg 再被拦，促使模型换更准的 query 重新语义检索。
 * 配额与时效都在发放/校验时**现读** config（行 config 改了立即跟着走）。
 * @param config apply 收到的那份 volatile 引用配置
 * @returns 会话解锁表（随 apply 闭包里的 Map 一起生死）
 */
export function createUnlockLedger(
  config: Config,
  now: () => number = Date.now,
  platform: PathPlatform = "posix",
): UnlockLedger {
  const unlocksBySession = new Map<string, Map<string, SearchUnlock>>();
  return {
    grant(key: string, indexRoot: string): void {
      let byRoot = unlocksBySession.get(key);
      if (byRoot === undefined) {
        byRoot = new Map();
        unlocksBySession.set(key, byRoot);
      }
      byRoot.set(normalizeRoot(indexRoot, platform), {
        grepsLeft: readGrepBudget(config),
        expiresAt: now() + readUnlockWindowMin(config) * 60_000,
      });
      // 常驻进程按会话数有界。分片表本身不记时刻（额度条目自带 expiresAt），故按最久没用
      // 过的分片先走：每次成功检索都会重置同一批键，纯插入序淘汰一张总被命中的表等于不淘汰。
      touch(unlocksBySession, key, byRoot);
      evictAged(unlocksBySession, MAX_UNLOCK_SESSIONS, noExpiry, now());
    },
    /**
     * 只查不判有效期：门禁要把「过期」与「从未检索过」分成两种拒绝理由，那份区分权在门禁
     * 手上。这里若把过期条目删掉再答 undefined，门禁就再也分不出这两者、只能一律说成
     * 「尚未执行过 zg_search」——把一句有用的提示降级成一句误导的提示。
     * 触碰（LRU）只对真正还在生效的额度做。
     */
    lookup(sessionKey: string, indexRoot: string): SearchUnlock | undefined {
      const byRoot = unlocksBySession.get(sessionKey);
      const unlock =
        byRoot === undefined ? undefined : byRoot.get(normalizeRoot(indexRoot, platform));
      if (byRoot !== undefined && unlock !== undefined && unlock.expiresAt > now()) {
        touch(unlocksBySession, sessionKey, byRoot);
      }
      return unlock;
    },
    consume(unlock: SearchUnlock): void {
      unlock.grepsLeft -= 1;
    },
  };
}

/** apply 递给五枚工具注册与 guard 的运行时依赖（闭包量对象化以避开 max-params）。 */
interface PluginRuntime {
  host: HostCtx;
  /** 路径与命令方言（apply 时按 process.platform 定一次；win32 = 盘符/UNC + pwsh）。 */
  platform: PathPlatform;
  /** apply 收到的那份 volatile 引用配置：每个执行点现读。 */
  config: Config;
  /** 现取一份文案（语言随官方 locale 偏好）。 */
  messages: () => ZvecGrepMessages;
  ledger: RootLedger;
  unlocks: UnlockLedger;
  /** 索引探测的按目录缓存（同一 apply 内 guard 与 zg_search 共用一份，见 createIndexProbeCache）。 */
  indexProbe: ((dir: string) => boolean) & { invalidate: (dir: string) => void };
  /**
   * 活跃重建的统一状态源。设置卡重建读取接口、前台索引工具、模型侧后台索引、检索等待与门禁
   * 放行都读它，不再各自判断「这条树上是不是已经在重建」。
   */
  rebuilds: RebuildRegistry;
  /**
   * zg 版本下限：五个工具与卡片重建共用的同一份带 TTL 缓存。命令形态与旗标名是照
   * MINIMUM_ZG_VERSION 写的，确知装的是更老的 zg 就在发命令前停住（见 lib/zg-version.ts）。
   */
  versionGate: ZgVersionGate;
  /**
   * 守护进程（`zg --server`）就绪门槛：五个工具与卡片引导读取接口共用的同一份带 TTL 缓存。
   * `--mode auto` 在 daemon 缺席时静默落回 direct，而 `refresh=background`、索引增量刷新
   * 与常驻模型池只在 daemon 上存在——这档能力差不该由使用方自己从超时里猜，见 createZgServerGate。
   */
  serverGate: ZgServerGate;
  /**
   * transport=mcp 档的 daemon 生命周期句柄：确保就绪（缺席即拉起）与自启 token 的唯一
   * 来源。auto/cli 档的检索不经过它（auto 不拉起，见 createDaemonHandle）。
   */
  daemon: DaemonHandle;
  /**
   * 业务 CLI 与 daemon 生命周期命令的追加环境；包含
   * `ZVEC_GREP_SERVER_TOKEN` 与显式 `ZVEC_GREP_SERVER_TOKEN_FILE`。没有可用凭据或文件路径时
   * undefined。版本和 help 探测不调用本函数，也不转发 token 文件路径；直接变量或已缓存 token
   * 存在时，探测函数会另行注入 `ZVEC_GREP_SERVER_TOKEN`。相对 token 文件按该次命令的工作目录
   * 解析，daemon 启动命令的工作目录由启动路径单独指定。
   */
  daemonEnv: (
    workdir?: string,
  ) => Record<string, string> | undefined | Promise<Record<string, string> | undefined>;
  /** 守护进程 MCP 客户端（streamable HTTP，见 lib/daemon-client.ts）。 */
  daemonClient: DaemonClient;
  /**
   * 会话沿父链上溯时用的会话查询接口（官方 `ctx.sessions` 的 `get`）。宿主没装会话存储时
   * 为 undefined，`rootSessionKeyOf` 随之退化成「有 subagent 父用父、无父用自己」——不抛错、不阻断。
   *
   * 返回字段的类型直接取自官方 `SessionHeader`，不本地复述：官方改字段名即编译失败。
   * 字段写成可选（而不是 `Pick<>`）：本仓开了 exactOptionalPropertyTypes，而下面那条
   * 实现的 `{ parentSession: ..., origin: ... }` 会显式带上 undefined 键。
   * lookup 形参仍收 `string`——它接的就是 header 里读出的未加宽字符串，改成带 `brand` 标记的
   * `SessionId` 只会逼出一处断言或一次运行时转换，没有收益（见 lib/routing.ts 的 rootSessionKeyOf）。
   */
  sessionParent:
    | ((id: string) =>
        | {
            parentSession?: SessionHeader["parentSession"];
            origin?: SessionHeader["origin"];
          }
        | undefined)
    | undefined;
  /**
   * 官方作业注册表每次用时现读（不存引用，理由见 lib/rebuild-remote.ts 的类文档）。
   * 放在 runtime 上是为了让**模型侧后台索引**与设置卡那条重建路径共用同一份名册。
   */
  jobsOf: () => JobsService | undefined;
  /**
   * 本包侧表：键是普通字符串，真正的 JobId 存在记录里。读侧只用记录里那一枚，
   * 「表里没有即拒绝」这条边界不需要任何类型断言撑着。与 jobsOf 同一理由提到 runtime。
   */
  records: Map<string, RebuildRecord>;
}

/** 工具参数的返回类型：从本包 ToolSpec 投影，不重述官方 JSON Schema 形状。 */
type ToolParameters = ToolSpec["parameters"];

/** 闭集枚举参数的 JSON Schema：取值与取值器共用同一份名单，不两处硬编码。 */
function enumParameter(values: readonly string[], description: string): JsonSchemaNode {
  return { type: "string", enum: [...values], description };
}

/** zg_search 的参数表：逐字段描述都取注册期文案（与 parameters 同生死）。
 *  revision 是未发布 HEAD 能力，仅 experimentalHeadCli 打开时进 schema，默认工具面不变。 */
function searchToolParameters(
  registered: ZvecGrepMessages,
  experimentalHeadCli: boolean,
): ToolParameters {
  const properties: Record<string, JsonSchemaNode> = {
    root: { type: "string", description: registered.rootSearchDescription },
    query: { type: "string", description: registered.queryDescription },
    queries: {
      type: "array",
      items: { type: "string" },
      description: registered.queriesDescription,
    },
    fts: { type: "array", items: { type: "string" }, description: registered.ftsDescription },
    vector: {
      type: "array",
      items: { type: "string" },
      description: registered.vectorDescription,
    },
    fuse: { type: "boolean", description: registered.fuseDescription },
    rg: { type: "boolean", description: registered.rgDescription },
    limit: { type: "integer", description: registered.limitDescription },
    preview: enumParameter(PREVIEW_NAMES, registered.previewDescription),
    refresh: enumParameter(REFRESH_NAMES, registered.refreshDescription),
    globs: pathFilterParameter(registered.globsDescription),
    insensitiveGlobs: pathFilterParameter(registered.insensitiveGlobsDescription),
    fileTypes: pathFilterParameter(registered.fileTypesDescription),
    excludedFileTypes: pathFilterParameter(registered.excludedFileTypesDescription),
    symbolTypes: {
      type: "array",
      items: { type: "string", enum: [...SYMBOL_TYPE_NAMES] },
      description: registered.symbolTypesDescription,
    },
    preferSymbol: { type: "boolean", description: registered.preferSymbolDescription },
    trace: { type: "boolean", description: registered.traceDescription },
    modifiedAfter: { type: "string", description: registered.modifiedAfterDescription },
    modifiedBefore: { type: "string", description: registered.modifiedBeforeDescription },
    device: { type: "string", description: registered.deviceDescription },
    files: { type: "boolean", description: registered.filesDescription },
    category: pathFilterParameter(registered.categoryDescription),
    categoryNot: pathFilterParameter(registered.categoryNotDescription),
  };
  if (experimentalHeadCli) {
    properties["revision"] = {
      type: "string",
      description: registered.revisionDescription,
    };
  }
  return {
    type: "object",
    properties,
  };
}

/**
 * 检索通道判据：`files` 显式给就走文件发现；`rg` 显式给就照办；都没给则看有没有索引。
 *
 *   files=true          → 文件发现（zg --rg --files，与 rg 互不相干）
 *   rg=true             → 穷举词法（不需要索引）
 *   rg=false            → 只走索引检索（无索引时让 zg 报 NOT_FOUND，附带建索引提示）
 *   都未给              → 有索引走索引检索，没有索引改走穷举词法
 *
 * 缺省之所以自动兜底而不是直接报错：工作区没有索引是**常态**而非异常（新克隆的仓库就是），
 * 而报错会把模型推向 `zg_index`——那意味着先下载 embedding 权重。对「先看看这个仓库里
 * 有什么」这类问题，逐行字面匹配就是够的，兜底不是妥协。自动改道的代价由 runSearchTool
 * 里的前置声明来偿。
 *
 * `rg` 只可能是「已过 `boolOf` 的布尔」或「没给」（undefined）——类型错的入参在到达
 * 这里之前就已经报错，故这里不再有「非布尔也不缺省」这一档。
 */
function pickChannel(files: boolean, rg: boolean | undefined, hasIndex: boolean): SearchChannel {
  if (files) {
    return "files";
  }
  if (rg !== undefined) {
    return rg ? "exhaustive" : "indexed";
  }
  return hasIndex ? "indexed" : "exhaustive";
}

/**
 * 这次检索能不能用 `refresh=background`（取值语义见 lib/cli.ts 的 BackgroundSupport）。
 *
 * 要同时看两件事：**传输模式有没有被部署钉死在 direct**，以及**守护进程是否就绪**。
 * 钉死 direct 时后者根本无从生效，此时还叫用户去 `zg --server on` 是指错方向；而守护进程
 * 缺席时叫他去起一个是有效的。两档各有各的文案，但判据只有这一处。
 *
 * 没人要这一档时交回 `daemon-down`——构造器只在 `refresh` 真的是 background 时才读它，
 * 于是「不为没人要的档位起一发探测」与「拿不到判据时保守拒绝」两头同时成立，不必再引入
 * 第三种「不适用」状态。探测结果与 zg_status 的回显、设置卡的引导读取接口共用同一份 TTL 缓存。
 */
async function backgroundSupportFor(
  runtime: PluginRuntime,
  rawRefresh: unknown,
  mode: ClientMode,
  indexed: boolean,
): Promise<BackgroundSupport> {
  if (!indexed || !requestsBackgroundRefresh(rawRefresh)) {
    return "daemon-down";
  }
  if (mode === "direct") {
    return "mode-direct";
  }
  return (await runtime.serverGate.ready()) ? "available" : "daemon-down";
}

/**
 * 这次（索引通道的）检索走哪条传输。mcp 档先经 daemon 句柄确保在场——用户显式选了
 * mcp，拉起 daemon 就是显式同意过的行为；起不来由句柄抛 daemonStartFailed，**不静默
 * 回退**。auto 档从不拉起：daemon 缺席就落回 CLI，与 `--mode auto` 的静默回落同一条哲学。
 * 穷举与文件发现通道不进 MCP（上游恒 direct 语义，MCP 面没有对应工具），由调用方分流。
 */
async function searchLaneOf(
  runtime: PluginRuntime,
  messages: ZvecGrepMessages,
): Promise<"cli" | "mcp"> {
  const transport = readTransport(runtime.config.transport.get());
  if (transport === "mcp") {
    await runtime.daemon.ensure(messages);
    return "mcp";
  }
  if (transport === "cli") {
    return "cli";
  }
  return (await runtime.serverGate.ready()) ? "mcp" : "cli";
}

/**
 * MCP lane 的索引检索：映射参数 → daemon tools/call → 与 CLI lane 同构的后处理
 * （锁忙识别、重建等待、命中摘要、截尾注）。成功回执与 CLI 的差异只有两件没有的事：
 * 沙箱事实（不经沙箱）与 spill（截尾就地保留尾部，不落盘）。
 */
/** MCP 错误文本的详情裁剪：首尾各留一段，与 failureDetail 同一纪律。 */
function daemonFailureDetail(text: string, messages: ZvecGrepMessages): string {
  if (text.length <= 800) {
    return text;
  }
  const head = truncateEnd(text, 400);
  const tail = truncateStart(text, 400);
  return fill(messages.detailMiddle, { head, tail });
}

/** 把 daemon 的错误文本折成可抛的失败：锁忙/授权两类按结构化结论分派，其余通用。 */
function daemonFailure(text: string, messages: ZvecGrepMessages): Error {
  const failure = fill(messages.genericFailure, {
    exit: 1,
    detail: withDetail(daemonFailureDetail(text, messages), messages.detailColon),
  });
  const concurrent = classifyConcurrentFailure(text);
  if (concurrent?.kind === "lock-busy" && concurrent.rebuild) {
    return new RebuildLockBusyError(failure);
  }
  if (concurrent?.kind === "lock-busy") {
    return new ZgToolError(
      ZG_TOOL_ERROR_CODES.lockBusy,
      `${fill(messages.lockBusyOtherOperation, {
        op: concurrent.ownerOperation ?? "unknown",
      })}\n${failure}`,
    );
  }
  if (concurrent?.kind === "permission-denied") {
    return new ZgToolError(
      ZG_TOOL_ERROR_CODES.permissionDenied,
      `${failure}\n${messages.remoteAuthDenied}`,
    );
  }
  return new ZgToolError(ZG_TOOL_ERROR_CODES.commandFailed, failure);
}

/** daemon 调用的传输层失败（fetch 层）：取消/超时与 CLI lane 同一套归因。 */
function daemonTransportFailure(
  error: unknown,
  exec: ToolExec,
  messages: ZvecGrepMessages,
  token: string | undefined,
): Error {
  // AbortError 来自超时或用户取消：signal 已中止 = 被取消，否则是超时预算耗尽。
  const aborted = isRecord(error) && error["name"] === "AbortError";
  if (!aborted) {
    const detail = redactToken(errorText(error), token);
    return new ZgToolError(
      ZG_TOOL_ERROR_CODES.daemonUnavailable,
      fill(messages.mcpCallFailed, { detail }),
      { cause: error },
    );
  }
  return new ZgToolError(
    ZG_TOOL_ERROR_CODES.daemonUnavailable,
    exec.signal.aborted ? messages.abortedFailure : messages.timeoutFailure,
  );
}

/** daemon 成功应答的后处理：截尾（保尾部）与命中摘要，与 CLI lane 同一套路。 */
function daemonSuccessText(
  text: string,
  stdoutMaxBytes: number,
  summaryLimit: number,
  messages: ZvecGrepMessages,
): string {
  const overLimit = Buffer.byteLength(text, "utf8") > stdoutMaxBytes;
  const clipped = overLimit ? truncateStart(text, stdoutMaxBytes) : text;
  const notes: string[] = [];
  if (overLimit) {
    notes.push(fill(messages.outputTruncated, { maxBytes: stdoutMaxBytes, spill: "" }));
  }
  const summary = hitSummary(clipped, summaryLimit, overLimit, messages);
  if (summary !== null) {
    notes.push(summary);
  }
  return notes.length > 0 ? `${clipped}\n${notes.join("\n")}` : clipped;
}

async function runSearchViaDaemon(
  runtime: PluginRuntime,
  searchArgs: SearchArgs,
  messages: ZvecGrepMessages,
  exec: ToolExec,
  wait: { root: string; rebuilds: RebuildRegistry; maxWaitMs: number },
): Promise<string> {
  const { config } = runtime;
  const args = daemonSearchArgs(searchArgs, messages);
  const summaryLimit = resolveLimit(searchArgs.limit, messages);
  const call = async (): Promise<string> => {
    let text: string;
    let isError: boolean;
    try {
      ({ text, isError } = await runtime.daemonClient.call({
        tool: "zvec_grep_search",
        args,
        timeoutMs: config.searchTimeoutMs,
        signal: exec.signal,
      }));
    } catch (error) {
      const aborted = isRecord(error) && error["name"] === "AbortError";
      // gates-allow: 传输层失败（网络层/会话失效，非用户取消）说明缓存里的「就绪」已经过时：失效它，
      // 下一次调用重新探测。失败带上「是否取消」，auto 档据此决定要不要在同一次调用里
      // 回退 CLI；取消/超时不回退（等待已经花掉了，再跑一遍只会翻倍）。
      if (!aborted) {
        runtime.serverGate.invalidate();
      }
      const failure = daemonTransportFailure(error, exec, messages, runtime.daemon.tokenOf());
      throw new DaemonCallFailureError(failure.message, aborted);
    }
    if (isError) {
      // MCP 错误文本与 CLI stderr 同构（error[码]: …），失败识别复用同一层。
      throw daemonFailure(redactToken(text, runtime.daemon.tokenOf()), messages);
    }
    return daemonSuccessText(text, config.stdoutMaxBytes, summaryLimit, messages);
  };
  return attemptWithRebuildWait(wait, messages, exec.signal, call);
}
/**
 * 索引通道的 daemon 尝试：选中 MCP 并成功时交回文本；auto 档传输失败时交回一句回退说明；
 * 其余（未选 MCP、显式 mcp 失败、取消/超时）交回空结果或原样上抛。
 */
async function tryDaemonLane(
  runtime: PluginRuntime,
  searchArgs: SearchArgs,
  messages: ZvecGrepMessages,
  exec: ToolExec,
  wait: { root: string; rebuilds: RebuildRegistry; maxWaitMs: number },
): Promise<{ text: string | undefined; fallbackNote: string | undefined }> {
  const lane = await searchLaneOf(runtime, messages);
  if (lane !== "mcp") {
    return { text: undefined, fallbackNote: undefined };
  }
  try {
    const text = await runSearchViaDaemon(runtime, searchArgs, messages, exec, wait);
    return { text, fallbackNote: undefined };
  } catch (error) {
    const transport = readTransport(runtime.config.transport.get());
    if (error instanceof DaemonCallFailureError && !error.aborted && transport === "mcp") {
      // 显式 mcp 档：传输层失败可能只是另一个宿主卸载时停掉了共享 daemon。serverGate 已
      // 被失效，再 ensure 一次（缺场则拉起、已在场则采纳），同一次调用里重试一发。
      // 只重试一次；仍失败就按原错误交给模型，不无限重连。
      await runtime.daemon.ensure(messages);
      const text = await runSearchViaDaemon(runtime, searchArgs, messages, exec, wait);
      return { text, fallbackNote: undefined };
    }
    // 只有 auto 档、且失败不是取消/超时，才在同一次调用里回退 CLI；显式 mcp 仍失败，
    // 取消/超时也不回退（等待已花掉）。回退带一句可见说明，不让答案看起来像 MCP 给的。
    if (!(error instanceof DaemonCallFailureError) || error.aborted || transport !== "auto") {
      throw error;
    }
    return {
      text: undefined,
      fallbackNote: fill(messages.daemonFallbackNote, { detail: error.message }),
    };
  }
}

/**
 * zg_search 的执行体：登记工作区 → 选通道 → 构造命令 → 前台执行 → 索引通道成功才发配额。
 * @param runtime apply 的运行时依赖（config 现读、解锁表与探测缓存共用）
 * @param args 官方 deep-frozen 后的工具入参
 * @param exec 执行上下文（signal 与会话工作区）
 * @param messages 本次 execute 现取的文案表
 * @returns 交给官方 output schema 的 `{ text }`
 */
async function runSearchTool(
  runtime: PluginRuntime,
  args: Record<string, unknown>,
  exec: ToolExec,
  messages: ZvecGrepMessages,
): Promise<{ text: string }> {
  const { config, host, indexProbe, ledger, unlocks } = runtime;
  // 官方 tool.execute 传的是 deep-frozen 参数（strict ESM 下写入直接抛
  // TypeError）：先克隆再补默认 limit，绝不写原 args。
  // SearchArgs 全字段 unknown，直接由 Record 以解构投影（不做 any 断言）。
  trackObservedRoot(ledger, exec);
  const resolvedRoot = rootOf(args, exec, messages, ledger, runtime.platform);
  // 这一位决定走哪条通道，故按严格取值读：`rg:"true"` 这类类型错若被当成「没给」，
  // 模型要的逐行字面匹配就会静默变成语义检索（或反过来）——答案形态与请求不符而退出码为 0，
  // 正是上面那条自动改道注脚要避免的静默错误答案。缺失（undefined/null）才是「没给」。
  const explicit =
    args["rg"] === undefined || args["rg"] === null
      ? undefined
      : boolOf(args["rg"], "rg", messages);
  const files = boolOf(args["files"], "files", messages);
  // 版本门只确认本机 zg 不低于 0.3.1；它不按发布版本猜测索引格式。findIndexRoot 与
  // indexProbe 按本包识别的清单格式下限（indexVersion>=2）和 recordedPath 判断索引是否存在。
  // 索引是否过期或需要重建，由 zg status 的实际输出及对应重建引导处理，不在此处推断。
  await runtime.versionGate.ensure(messages);
  // 选检索通道：模型显式给 files 就走文件发现；显式给 rg 就照办；都没给则看这棵树有没有
  // 索引——没有就改走穷举词法通道。判据用 findIndexRoot（向上找祖先）与 zg 自己的行为
  // 一致：实测 zg 在索引根的子目录里同样能检索到，所以「根自身没索引」不能当判据。
  const indexRoot = findIndexRoot(resolvedRoot, indexProbe, undefined, runtime.platform);
  const channel = pickChannel(files, explicit, indexRoot !== undefined);
  // revision 是未发布 HEAD 的 `zg --rg --rev` 能力：默认不进 schema，这里再做一道执行期
  // 兜底（绕过旧客户端/直接调用），明确提示开关与版本前提，不静默忽略。
  if (args["revision"] !== undefined && args["revision"] !== null && !config.experimentalHeadCli) {
    throw new Error(fill(messages.experimentalHeadCliDisabled, { feature: "zg --rg --rev" }));
  }
  // 自动改道时**显式声明**：模型要的是语义检索，给它的是逐行字面匹配，这两件事的答案形态
  // 完全不同。不声明就成了 S1 认定的那类「静默错误答案」——退出码 0、命中数为零、模型
  // 以为拿到了语义结论。声明之后它至少知道该把结果当字面匹配读，也知道下一步是建索引。
  const fallback =
    channel === "exhaustive" && explicit === undefined && indexRoot === undefined
      ? messages.exhaustiveFallbackNote
      : undefined;
  // files 通道不注入默认 limit：文件清单没有 --limit（上游明拒），assertFilesArgs 的冲突
  // 判据以「模型显式给了」为准——host 若注入默认值，那条在场判断就会永远命中。
  const searchArgs: SearchArgs = {
    ...args,
    // root 缺省=当前会话工作区（0.1.5 ToolExecution.agent 面，官方同模式）。
    root: resolvedRoot,
    // 模型入参里的同名字段被这一行覆盖：平台档位只由宿主决定。
    platform: runtime.platform,
    ...(channel === "indexed" ? { limit: args["limit"] ?? readDefaultLimit(config) } : {}),
  };
  // 传输档判定（0.3.0 起）：只有索引通道可能走 MCP——穷举与文件发现上游恒 direct 语义，
  // daemon 的 MCP 面没有对应工具。
  let daemonFallbackNote: string | undefined;
  if (channel === "indexed") {
    const outcome = await tryDaemonLane(runtime, searchArgs, messages, exec, {
      root: resolvedRoot,
      rebuilds: runtime.rebuilds,
      maxWaitMs: config.rebuildWaitMs,
    });
    daemonFallbackNote = outcome.fallbackNote;
    if (outcome.text !== undefined) {
      // 门禁发放与 CLI lane 同一条判据：索引通道成功才发配额。
      if (indexRoot !== undefined) {
        unlocks.grant(quotaKeyOf(runtime, exec), indexRoot);
      }
      return { text: outcome.text };
    }
  }
  const mode = readClientMode(config, messages);
  const { command, workdir } = buildSearchCommand(
    searchArgs,
    messages,
    mode,
    channel,
    await backgroundSupportFor(runtime, args["refresh"], mode, channel === "indexed"),
  );
  // 超时/stdout 上限是部署值：现读 Config（非 volatile 普通值，行 config 可改）。
  const sandbox = sandboxPolicyOf(host, exec);
  const raw = await runForeground(host, command, workdir, config.searchTimeoutMs, {
    signal: exec.signal,
    env: zgEnv(config, await runtime.daemonEnv(workdir)),
    stdoutMaxBytes: config.stdoutMaxBytes,
    messages,
    sandboxPolicy: sandbox.policy,
    sandboxDegradeNote: sandboxPolicyNote(sandbox, messages),
    // 命中摘要（仅 search）：limit 用与命令同一取值规则（省略回默认、越界拒绝），摘要规则与实际请求一致。
    // 穷举模式的输出没有 `hits:` 计数行，摘要会按「不数就不谎称」自动不出——不必特判。
    summaryLimit: resolveLimit(searchArgs.limit, messages),
    // 重建感知：同根正在重建时等它落定后重试一次，而不是把该根的检索通道整个关掉。
    rebuildWait: {
      root: resolvedRoot,
      rebuilds: runtime.rebuilds,
      maxWaitMs: config.rebuildWaitMs,
    },
  });
  // 门禁发放：仅成功（runForeground 失败即抛，不会走到这里）才给本会话发放「该索引根
  // （root 或其含索引的最近祖先）」的 grep/rg 配额。探测走 apply 闭包里的按目录缓存
  // （与 guard 同一份），命中即 0 次 existsSync。
  //
  // **穷举与文件发现不发配额**：它们不读索引（穷举是逐行字面匹配、files 只列文件名），
  // 给它们发配额等于让模型只跑这两条通道就能无限解锁 grep/rg，门禁想建立的「语义检索
  // 优先」就被绕过去了。
  if (indexRoot !== undefined && channel === "indexed") {
    unlocks.grant(quotaKeyOf(runtime, exec), indexRoot);
  }
  const prefix = [daemonFallbackNote, fallback]
    .filter((note): note is string => note !== undefined)
    .join("\n");
  return { text: prefix.length === 0 ? raw : `${prefix}\n${raw}` };
}

/** 注册 zg_search：语义/混合检索。 */
function registerSearchTool(runtime: PluginRuntime, registered: ZvecGrepMessages): void {
  define(runtime.host, {
    name: "zg_search",
    description: registered.searchToolDescription,
    messages: runtime.messages,
    parameters: searchToolParameters(registered, runtime.config.experimentalHeadCli),
    concurrencySafe: true,
    timeoutMs: budgetOf(runtime.config.searchTimeoutMs, true, runtime.config.rebuildWaitMs),
    presentCall: (args) => ({
      card: "generic",
      title: queryTitleOf(args),
      kind: "search",
    }),
    run: (args, exec, messages) => runSearchTool(runtime, args, exec, messages),
  });
}

/** zg_index 的参数表：`confirm` 必填（guard 兜底见 registerToolGuards）。 */
function indexToolParameters(
  registered: ZvecGrepMessages,
  experimentalHeadCli: boolean,
): ToolParameters {
  const properties: Record<string, JsonSchemaNode> = {
    root: { type: "string", description: registered.rootIndexDescription },
    confirm: { type: "boolean", description: registered.confirmDescription },
    embedding: { type: "string", description: registered.embeddingDescription },
    rebuild: { type: "boolean", description: registered.rebuildDescription },
    graph: { type: "boolean", description: registered.graphDescription },
    drop: { type: "boolean", description: registered.dropDescription },
    globs: pathFilterParameter(registered.globsIndexDescription),
    insensitiveGlobs: pathFilterParameter(registered.insensitiveGlobsDescription),
    fileTypes: pathFilterParameter(registered.fileTypesIndexDescription),
    excludedFileTypes: pathFilterParameter(registered.excludedFileTypesDescription),
    ignoreFiles: pathFilterParameter(registered.ignoreFilesDescription),
    background: { type: "boolean", description: registered.backgroundDescription },
    excludeSecrets: { type: "boolean", description: registered.excludeSecretsDescription },
    hidden: { type: "boolean", description: registered.hiddenDescription },
    noIgnore: { type: "boolean", description: registered.noIgnoreDescription },
    nestedGit: { type: "boolean", description: registered.nestedGitDescription },
    maxDepth: { type: "integer", description: registered.maxDepthDescription },
    maxFileSizeBytes: { type: "integer", description: registered.maxFileSizeBytesDescription },
    follow: { type: "boolean", description: registered.followDescription },
    embeddingConcurrency: {
      type: "integer",
      description: registered.embeddingConcurrencyDescription,
    },
    device: { type: "string", description: registered.deviceDescription },
    resetPaths: { type: "boolean", description: registered.resetPathsDescription },
    indexDir: { type: "string", description: registered.indexDirDescription },
    ftsLang: { type: "string", description: registered.ftsLangDescription },
    ftsTokenizer: { type: "string", description: registered.ftsTokenizerDescription },
    ftsFilters: {
      type: "array",
      items: { type: "string" },
      description: registered.ftsFiltersDescription,
    },
    autoCodeFilter: { type: "boolean", description: registered.autoCodeFilterDescription },
    ftsExtraParams: {
      type: "object",
      additionalProperties: true,
      description: registered.ftsExtraParamsDescription,
    },
  };
  if (experimentalHeadCli) {
    properties["imageScan"] = {
      type: "string",
      enum: ["auto", "true", "false"],
      description: registered.imageScanDescription,
    };
    properties["imageEmbedding"] = {
      type: "string",
      description: registered.imageEmbeddingDescription,
    };
  }
  return {
    type: "object",
    properties,
    // zg_index 仍强制 confirm=true（guard 兜底），root 缺省=当前会话工作区。
    required: ["confirm"],
  };
}

/**
 * 模型侧的后台建/重建：一次调用把「起进程 + 登记作业 + 挂超时回收」全做完，把可轮询的
 * 作业号交回模型，然后立刻返回。
 *
 * 为什么不要求模型自己去起作业：宿主作业工具在 web 启动方式下已停用，模型侧那条路根本不可走；
 * 插件自己复用与设置卡**完全相同**的 spawn/登记/占位三步（`spawnIndexWrite` 与
 * `attachIndexWrite` 是同两个函数，不是复制品），所以两条入口起的作业在名册、状态投影、
 * 轮询读取接口上完全同形——卡片能看见模型起的重建，反之亦然。
 *
 * 占位在 `runIndexTool` 里、且落在第一个 await 之前就抢好了；本函数只管把已占的位接上作业号。
 * 三条失败的返回路径（注册表缺席、spawn 失败、attach 失败）都**先交还占位**再抛错或答复。
 * @param runtime apply 的运行时依赖
 * @param root 已过授权与存在性预检的工作区
 * @param indexArgs 已归一 root 的索引入参
 * @param context 本次执行：`exec` 用来按会话解析沙箱策略（后台索引的边界与会话工作区一致），`messages` 是本次现取的文案表
 * @returns 交给官方 output schema 的 `{ text }`
 */
interface BackgroundIndexContext {
  readonly exec: ToolExec;
  readonly messages: ZvecGrepMessages;
}

async function startBackgroundIndex(
  runtime: PluginRuntime,
  root: string,
  indexArgs: IndexArgs,
  context: BackgroundIndexContext,
  claimed: ActiveRebuild,
): Promise<{ text: string }> {
  const routes: IndexWriteRoutes = {
    host: rebuildHostOf(runtime.host),
    platform: runtime.platform,
    config: runtime.config,
    messages: runtime.messages,
    jobsOf: runtime.jobsOf,
    records: runtime.records,
    rebuilds: runtime.rebuilds,
    versionGate: runtime.versionGate,
    indexCapabilities: () => runtime.versionGate.indexCapabilities(),
    daemonEnv: runtime.daemonEnv,
  };
  // 与设置卡那条重建同一道预检：官方注册表不在时**根本不起进程**。起一条没有环、没有
  // 容量、也没人能收的 zg 比不起更糟——它会一直占着同根的写锁，把这棵树的后续索引全堵死。
  if (runtime.jobsOf() === undefined) {
    runtime.rebuilds.release(root, claimed);
    throw new ZgToolError(
      ZG_TOOL_ERROR_CODES.daemonUnavailable,
      context.messages.endpointJobsUnavailable,
    );
  }
  const embedding = readDefaultEmbedding(runtime.config);
  const sandbox = sandboxPolicyOf(runtime.host, context.exec);
  const spawned = await spawnIndexWrite(
    routes,
    context.messages,
    indexArgs,
    embedding,
    sandbox.policy,
  );
  if ("error" in spawned) {
    runtime.rebuilds.release(root, claimed);
    throw new ZgToolError(ZG_TOOL_ERROR_CODES.commandFailed, spawned.error);
  }
  const attached = attachIndexWrite(routes, root, context.messages, spawned, claimed);
  if ("error" in attached) {
    runtime.rebuilds.release(root, claimed);
    throw new ZgToolError(ZG_TOOL_ERROR_CODES.commandFailed, attached.error);
  }
  // 带凭据 attach：注册表只在占位仍是这一代时写入作业号（代次校验定义在 lib/rebuild-state.ts，
  // 由它自己的用例钉住）。这里不再写「attach 失败就收作业再报在飞」的兜底——从 claim 到这一行
  // 只有 spawnIndexWrite 里那一次 await，本调用自己的失败出口都是先 release 再抛，而别的入口
  // 在占位存在时 claim 必返回 null（只跟随或答「在飞」），所以占位不可能在这段里被释放或顶替，
  // 那条兜底永远走不到。将来若在这行之前插进新的 await，必须把 kill + 报「在飞」加回来。
  runtime.rebuilds.attach(root, attached.jobId, claimed);
  const started = fill(context.messages.indexBackgroundStarted, {
    root,
    jobId: attached.jobId,
    command: spawned.command,
  });
  const note = sandboxPolicyNote(sandbox, context.messages);
  return { text: note === "" ? started : `${started}\n${note}` };
}

async function runIndexTool(
  runtime: PluginRuntime,
  args: Record<string, unknown>,
  exec: ToolExec,
  messages: ZvecGrepMessages,
): Promise<{ text: string }> {
  const { config, host, ledger, rebuilds } = runtime;
  // IndexArgs 全字段 unknown：直接由 Record 构造，不做 any 断言。
  trackObservedRoot(ledger, exec);
  const root = rootOf(args, exec, messages, ledger, runtime.platform);
  const indexArgs: IndexArgs = { ...args, root, platform: runtime.platform };
  // 重建同样要与设置卡那条路径共用一份占位：两条入口各判各的，就会各起一条 zg，
  // 而 zg 对同根的并发写锁是直接失败的——后一条秒退还被报成「索引失败」。
  // 增量与删索引不占位：它们不重写整棵树，与重建互不排斥。
  // **后台**建/重建要占位：它与前台重建一样是整棵树的写，与两者都互斥。
  // 这两个布尔要拿来**做分支决策**（占不占位、走不走后台），所以按严格取值读：
  // `rebuild: 1` 静默走成增量，正是本文件头注释点名要避免的那类失败。
  const background = boolOf(args["background"], "background", messages);
  const rewriting = boolOf(args["rebuild"], "rebuild", messages) || background;
  // confirm 的**值**语义（必须 === true）由 tools.guard 强制，这里只收它的**类型**：
  // `confirm: "true"` 这类形状错不该由 guard 那句「必须由用户明确要求」的文案承担——
  // 那句话说的是值，而模型给的是一处类型错，两件事得分开说。required 的存在性由 define()
  // 兜（缺这一位根本到不了这里）。
  boolOf(args["confirm"], "confirm", messages);
  // 版本门槛**先于占位**：占位一旦抢下就必须在每条失败出口上释放，而门槛失败发生在
  // 那几条 finally 之外——放在占位之后，zg 过老时这棵树会被永久标成「重建中」，
  // 之后的检索一直排队等一条永远不会落定的重建。后台那条由 spawnIndexWrite 自己的
  // 在失败的返回路径上释放（它在这道门槛之前就 spawn 不到任何东西，见该函数）。
  await runtime.versionGate.ensure(messages);
  // 图片索引与图片专用 embedding 同样是 HEAD 命令面；空字符串按未提供处理（命令构造器也会
  // 把它当缺省），但显式的 false/auto 是有效策略值，必须在开关关闭时拒绝。
  const hasImageHeadArg =
    (args["imageScan"] !== undefined && args["imageScan"] !== null) ||
    (typeof args["imageEmbedding"] === "string" && args["imageEmbedding"].trim().length > 0);
  if (hasImageHeadArg && !config.experimentalHeadCli) {
    throw new Error(
      fill(messages.experimentalHeadCliDisabled, {
        feature: "zg index --image / image=<model>",
      }),
    );
  }
  // background 在定义上就蕴含 rewriting（见上面那两行）：占位与「走后台」的判断收在同一层。
  // 前台重建的那枚占位另收进一个非空局部量，finally 因此不必再在「有占位 / 没有」之间
  // 做一次永远取同一支的空值兜底。
  let foregroundClaim: ActiveRebuild | undefined;
  if (rewriting) {
    const claimed = rebuilds.claim(root, "tool");
    if (claimed === null) {
      return { text: fill(messages.indexRebuildInFlight, { root }) };
    }
    if (background) {
      return startBackgroundIndex(runtime, root, indexArgs, { exec, messages }, claimed);
    }
    foregroundClaim = claimed;
  }
  try {
    // **命令构造也必须在 try 里面**：它同样会抛（构造期 allowlist 拒非本地 embedding、
    // drop 与 resetPaths 互斥、传输模式非法、布尔/整数类型错……），而这些全是模型够得着的
    // 参数。放在 try 之外时，那次抛出会绕过 finally，占位永不交还——这棵树被永久标成
    // 「重建中」，之后每次检索都等一条已经死掉的重建，每次重建都只得到「已有一条重建在
    // 进行中」，门禁的重建期放行还会持续放行 grep/rg。
    // 存在性预检先于命令构造：ignoreFiles 指向不存在的文件会把整棵工作区索引弄坏，
    // 而模型够得着这个参数（见 assertIgnoreFilesExist 的实测说明）。
    assertIgnoreFilesExist(indexArgs, root, messages);
    const capabilities =
      requestedIndexOptions(indexArgs).length > 0
        ? await runtime.versionGate.indexCapabilities()
        : NO_ZG_CAPABILITIES;
    const embeddingCatalog = await runtime.versionGate.modelCatalog();
    const { command, workdir } = buildIndexCommand(
      indexArgs,
      readDefaultEmbedding(config),
      messages,
      {
        mode: readClientMode(config, messages),
        allowRemote: allowRemoteEmbedding(config),
        capabilities,
        embeddingCatalog,
      },
    );
    const sandbox = sandboxPolicyOf(host, exec);
    const text = await runForeground(host, command, workdir, config.indexTimeoutMs, {
      signal: exec.signal,
      env: zgEnv(config, await runtime.daemonEnv(workdir)),
      stdoutMaxBytes: config.stdoutMaxBytes,
      messages,
      sandboxPolicy: sandbox.policy,
      sandboxDegradeNote: sandboxPolicyNote(sandbox, messages),
    });
    // 前台 zg_index 落定（建/重建/drop 都真删真建 .zvec-grep/）：该根的探测缓存当场
    // 失效——`result: true` 的条目若只等 TTL 过期，60 秒内门禁仍按「已建索引」拦
    // grep/rg，而 findIndexRoot 已走不到索引，模型被卡在既搜不到也 grep 不了的窗口里。
    runtime.indexProbe.invalidate(root);
    return { text };
  } finally {
    // 工具侧的重建是前台的：命令返回即落定，占位随之交还（含超时/被中止/失败）。
    // 带凭据释放：迟到的收尾不许删掉同根新 claim 的条目（见 release 的代次校验）。
    if (foregroundClaim !== undefined) {
      rebuilds.release(root, foregroundClaim);
    }
  }
}

/** 注册 zg_index：建/重建/删索引。 */
function registerIndexTool(runtime: PluginRuntime, registered: ZvecGrepMessages): void {
  define(runtime.host, {
    name: "zg_index",
    description: registered.indexToolDescription,
    messages: runtime.messages,
    parameters: indexToolParameters(registered, runtime.config.experimentalHeadCli),
    concurrencySafe: false,
    timeoutMs: budgetOf(runtime.config.indexTimeoutMs, false, runtime.config.rebuildWaitMs),
    // 建索引在时间线上是一次「动作」，不是检索：类别给 other（编辑器里不画放大镜）。
    // 标题用 root（模型给的路径），没给就落一句动作说明——卡片必须说清「在哪个目录上动土」。
    presentCall: (args) => ({
      card: "generic",
      title: rootTitleOf(args, "zg_index"),
      kind: "other",
    }),
    run: (args, exec, messages) => runIndexTool(runtime, args, exec, messages),
  });
}

/**
 * zg status 文本里出现明确的重建信号时，追加一条可执行说明。版本不匹配的实际/期望
 * 版本来自上游错误文案；只有重建状态、没有数字版本时不编造版本号。
 * @returns 追加的说明；没有重建信号时为 null
 */
function statusIndexRebuildNote(text: string, messages: ZvecGrepMessages): string | null {
  const status = parseZgStatusOutput(text);
  if (!statusRequiresRebuild(status)) {
    return null;
  }
  let version = "";
  if (status.unsupportedVersion !== undefined) {
    const { actual, expected } = status.unsupportedVersion;
    version = `（实际 indexVersion=${actual}，当前 zg 期望 ${expected}）`;
  } else if (status.indexVersion !== undefined) {
    version = `（indexVersion=${status.indexVersion}）`;
  }
  return fill(messages.statusIndexRebuildRequired, { version });
}

/**
 * zg_status 的执行体：登记工作区 → `zg --status` → 文本原样透传（含重建指引注记）。
 * @param runtime apply 的运行时依赖
 * @param args 官方 deep-frozen 后的工具入参
 * @param exec 执行上下文（signal 与会话工作区）
 * @param messages 本次 execute 现取的文案表
 * @returns 交给官方 output schema 的 `{ text }`
 */
async function runStatusTool(
  runtime: PluginRuntime,
  args: Record<string, unknown>,
  exec: ToolExec,
  messages: ZvecGrepMessages,
): Promise<{ text: string }> {
  const { config, host, ledger, rebuilds } = runtime;
  trackObservedRoot(ledger, exec);
  const root = rootOf(args, exec, messages, ledger, runtime.platform);
  // 该根正在被本插件重建时，zg 自己也会以「索引不可用」失败——而那不是用户此刻要问的
  // 状态。直接合成一份投影：重建中，附可轮询的作业号（还没登记就明说尚在启动）。
  // 只在「重建已被官方注册表接纳、确实有作业可跟」时走合成投影。占位刚落、作业号还没
  // 签发的那一拍不算：那时还没有可回显的作业号，硬拼一个投影只会把「还在启动」说成
  // 「已就绪」，不如让这次查询照常走真读——它自己会撞上锁忙，然后等重建落定后重试。
  // covering 而不是 active：卡片在祖先根起重建、模型问子目录时，那条重建占的正是这个
  // 子目录要读的索引库，合成投影要报出来（rebuildWait 与门禁放行用的是同一条判据）。
  const entry = rebuilds.covering(root, messages);
  if (entry?.jobId !== undefined) {
    return {
      text: fill(messages.statusRebuilding, { root: entry.root, jobId: entry.jobId }),
    };
  }
  // 同上：这一位决定 `--check-ready` 到底发不发，而 `1` 静默变成 false 时模型拿到的是
  // 一份普通状态报告，看不出自己要的「就绪与否」判定根本没跑。
  const checkReady = boolOf(args["checkReady"], "checkReady", messages);
  // 版本下限先于命令构造（见 lib/zg-version.ts）。
  await runtime.versionGate.ensure(messages);
  const { command, workdir } = buildStatusCommand(
    { root, checkReady, platform: runtime.platform },
    messages,
    readClientMode(config, messages),
  );
  const sandbox = sandboxPolicyOf(host, exec);
  const text = await runForeground(host, command, workdir, config.statusTimeoutMs, {
    signal: exec.signal,
    env: zgEnv(config, await runtime.daemonEnv(workdir)),
    stdoutMaxBytes: config.stdoutMaxBytes,
    messages,
    sandboxPolicy: sandbox.policy,
    sandboxDegradeNote: sandboxPolicyNote(sandbox, messages),
    // 与检索同一套等待：重建恰在这次查询前落定时，不必让模型看到一次无意义的失败。
    rebuildWait: { root, rebuilds, maxWaitMs: config.rebuildWaitMs },
    // `--check-ready` 的非零退出码**就是**答案：就绪报告仍在 stdout 上，走普通失败路径会
    // 把它丢掉、只留一句 stderr。吸收条件因此必须是「非零退出**且** stdout 上有报告**且**
    // 这次失败不是超时/中止/沙箱拒绝」：后三种各有各的归因（`timeoutFailure` 等），它们的
    // stdout 只是被打断前的半截输出，拿来当「索引未就绪」这个确定结论等于把一次执行失败
    // 说成一条可行动的事实。锁忙也不吸收——它要走下面的重建等待重试，不是终局。
    ...(checkReady
      ? {
          resolveFailure: (failure: string, result: ShellRunResult): string | null => {
            if (result.timedOut || result.aborted || result.sandbox?.denied === true) {
              return null;
            }
            // 锁忙同样不是终局：它要走下面的重建等待重试。锁忙时 stdout 上那半截报告只是
            // 一次被打断的查询——吸收它会让 RebuildLockBusyError 永远不抛、等待那一条分支整个失效，
            // 而模型拿到的还会是一句自相矛盾的「这不是执行失败」。
            if (classifyConcurrentFailure(result.stderr.text) !== null) {
              return null;
            }
            const report = result.stdout.text.trim();
            if (report.length === 0) {
              return null;
            }
            const indexNote = statusIndexRebuildNote(report, messages);
            const withNotReady = `${report}\n${fill(messages.statusNotReady, { root, detail: failure })}`;
            return indexNote === null ? withNotReady : `${withNotReady}\n\n${indexNote}`;
          },
        }
      : {}),
  });
  // 守护进程就绪态跟着状态报告一起交回：这一档决定检索是逐次冷加载 embedding 模型、还是走
  // 常驻模型池与增量刷新，而读状态报告正是用户/模型最该知道它的时刻。走 TTL 缓存，与
  // zg_search 的就绪门槛和设置卡引导读取接口共用同一份探测结果。
  // 只在这条「真读了状态」的出口上补：上面那条「正在重建中」的合成投影刻意不起任何进程，
  // 在那里插一发探测会破掉它自己的契约。
  // 注文按部署的 clientMode 统一处理：direct 部署没有 server 能力，「可走 server 模式」
  // 是空头承诺——不发注文。auto 保持两条分支（就绪 ⇒ server 能力成立；未就绪 ⇒ 实际
  // 直连冷加载，那行出走提示正是给这份部署的）；server + 缺席保留出路提示
  // （「按直连」那半句与 server 部署不符，但可行动的部分是 `zg --server on`）。
  const mode = readClientMode(config, messages);
  const ready = await runtime.serverGate.ready();
  // direct 部署不发注文（server 能力不存在）；auto 和 server 两条分支照旧。
  let daemonNote: string | null = null;
  if (mode !== "direct") {
    daemonNote = ready ? messages.serverReadyNote : messages.serverUnavailableNote;
  }
  const indexNote = statusIndexRebuildNote(text, messages);
  const annotated = indexNote === null ? text : `${text}\n\n${indexNote}`;
  return daemonNote === null ? { text: annotated } : { text: `${annotated}\n${daemonNote}` };
}
function registerStatusTool(runtime: PluginRuntime, registered: ZvecGrepMessages): void {
  define(runtime.host, {
    name: "zg_status",
    description: registered.statusToolDescription,
    messages: runtime.messages,
    parameters: {
      type: "object",
      properties: {
        root: { type: "string", description: registered.rootStatusDescription },
        checkReady: { type: "boolean", description: registered.checkReadyDescription },
      },
    },
    concurrencySafe: true,
    timeoutMs: budgetOf(runtime.config.statusTimeoutMs, true, runtime.config.rebuildWaitMs),
    // 状态查询是「读」：kind read 让卡片有对应的图标。
    presentCall: (args) => ({
      card: "generic",
      title: rootTitleOf(args, "zg_status"),
      kind: "read",
    }),
    run: (args, exec, messages) => runStatusTool(runtime, args, exec, messages),
  });
}

/**
 * zg_callers / zg_callees 的执行体：登记工作区 → 构造关系命令 → 前台执行（带重建等待重试）。
 * 恒走 CLI 通道：上游 CLI `--callers/--callees` 自带 `--mode`，由部署的 clientMode 决定
 * 走 daemon 还是直连；成功不发放 grep/rg 配额（配额只由成功读索引的 zg_search 发放）。
 * @param runtime apply 的运行时依赖
 * @param args 官方 deep-frozen 后的工具入参
 * @param exec 执行上下文（signal 与会话工作区）
 * @param messages 本次 execute 现取的文案表
 * @param kind 关系方向（callers / callees）
 * @returns 交给官方 output schema 的 `{ text }`
 */
async function runRelationshipTool(
  runtime: PluginRuntime,
  args: Record<string, unknown>,
  exec: ToolExec,
  messages: ZvecGrepMessages,
  kind: RelationshipKind,
): Promise<{ text: string }> {
  const { config, host, ledger, rebuilds } = runtime;
  trackObservedRoot(ledger, exec);
  const root = rootOf(args, exec, messages, ledger, runtime.platform);
  const relationArgs: RelationshipArgs = {
    root,
    platform: runtime.platform,
    symbol: args["symbol"],
    globs: args["globs"],
    insensitiveGlobs: args["insensitiveGlobs"],
    limit: args["limit"],
    preview: kind === "definitions" ? args["preview"] : undefined,
  };
  if (kind === "definitions" && !config.experimentalHeadCli) {
    throw new Error(
      fill(messages.experimentalHeadCliDisabled, { feature: "zg --find-definition" }),
    );
  }
  // 版本下限先于命令构造（见 lib/zg-version.ts）。
  await runtime.versionGate.ensure(messages);
  const { command, workdir } = buildRelationshipCommand(
    relationArgs,
    messages,
    kind,
    readClientMode(config, messages),
  );
  const sandbox = sandboxPolicyOf(host, exec);
  const text = await runForeground(host, command, workdir, config.searchTimeoutMs, {
    signal: exec.signal,
    env: zgEnv(config, await runtime.daemonEnv(workdir)),
    stdoutMaxBytes: config.stdoutMaxBytes,
    messages,
    sandboxPolicy: sandbox.policy,
    sandboxDegradeNote: sandboxPolicyNote(sandbox, messages),
    // 与检索同一套等待：同根正在重建时等它落定后重试一次。
    rebuildWait: { root, rebuilds, maxWaitMs: config.rebuildWaitMs },
  });
  return { text };
}

/** 注册 zg_callers / zg_callees：已知符号名的调用方与被调用方查询。 */
function registerRelationshipTools(runtime: PluginRuntime, registered: ZvecGrepMessages): void {
  const kinds: RelationshipKind[] = ["callers", "callees"];
  if (runtime.config.experimentalHeadCli) {
    kinds.push("definitions");
  }
  for (const kind of kinds) {
    const toolName = kind === "definitions" ? "zg_definitions" : `zg_${kind}`;
    let description: string;
    if (kind === "callers") {
      description = registered.callersToolDescription;
    } else if (kind === "callees") {
      description = registered.calleesToolDescription;
    } else {
      description = registered.definitionsToolDescription;
    }
    define(runtime.host, {
      name: toolName,
      description,
      messages: runtime.messages,
      parameters: relationshipToolParameters(registered, {
        preview: kind === "definitions",
      }),
      concurrencySafe: true,
      timeoutMs: budgetOf(runtime.config.searchTimeoutMs, true, runtime.config.rebuildWaitMs),
      presentCall: (args) => ({
        card: "generic",
        title: symbolTitleOf(args, toolName),
        kind: "search",
      }),
      run: (args, exec, messages) => runRelationshipTool(runtime, args, exec, messages, kind),
    });
  }
}

/** zg_* 工具的注册入口：描述与参数表都取注册期文案，执行体共用同一份运行时依赖。
 *  zg_definitions 仅在 experimentalHeadCli 打开时注册，默认仍是五个工具。 */
function registerZvecTools(runtime: PluginRuntime, registered: ZvecGrepMessages): void {
  registerSearchTool(runtime, registered);
  registerIndexTool(runtime, registered);
  registerStatusTool(runtime, registered);
  registerRelationshipTools(runtime, registered);
}

/** 硬规则段（systemPrompt）+ 规则全文的虚拟 skill。
 *  常驻的只有摘要（逐条对应「不照做会被门禁拒绝」）；全文注册成 skill `zvec-grep`，
 *  模型按需用 skill 工具加载。拆开的理由与两边各放什么见 lib/skill.ts 的头注释。 */
function registerRoutingSection(host: HostCtx, registered: ZvecGrepMessages): void {
  host.systemPrompt.section({
    name: ROUTING_NAME,
    order: ROUTING_ORDER,
    text: registered.routingSummary,
  });
  registerRoutingSkill(host, registered.routingText, registered.skillDescription);
}

/**
 * 安全后备 guard（只拦 zg_*）+ search-first 门禁（拦 bash/pwsh 里的 grep/rg
 * 检索与原生 grep 工具）。前者拒绝安全风险，后者拒绝检索顺序违规：每次成功
 * zg_search 发放配额（次数/时效见设置），用尽/过期再拦。两谓词均纯函数，
 * 索引探测（缓存化，见 createIndexProbeCache）、时钟与会话解锁表由运行时依赖注入。
 * guard 是**每个**工具调用都会经过的观测点：顺手把该会话的工作区记进重建白名单
 * （agent.session.header.cwd 由 harness 写，模型改不了，故可作为可信来源）。
 * 这里不给 `execution` 标注类型：官方 ToolGuard 交出 `Readonly<ToolExecution>`，
 * 于是 name/arguments/signal/agent 的键名与值域都由宿主声明负责——两个谓词收到的
 * 是本包加宽后的读取投影（lib/routing.ts），加宽即容错，收窄校验留在谓词内部。
 */

/** 该不该为这次调用问一句；不该问就交回 undefined（调用方转交 next()）。 */
function explicitRootAsk(
  execution: GuardExecution,
  ledger: RootLedger,
  messages: ZvecGrepMessages,
  platform: PathPlatform,
): PreToolDecision | undefined {
  // 官方 ToolExecution.arguments 是 unknown；按 guard 侧同一种做法先 isRecord 收窄，
  // 再读字面量键（绕开 dot-notation 与索引签名点访问的互斥）。
  const args = isRecord(execution.arguments) ? execution.arguments : undefined;
  const raw: unknown = args?.["root"];
  let question: RootQuestion | undefined;
  // 没有可判的显式 root（缺省 / 非字符串 / 空白）→ 不问，也不必花一次判据里的 existsSync。
  if (typeof raw === "string" && raw.trim().length > 0) {
    // **pre-execute 跑在 guard 之前**（官方 ToolGuard 注释："evaluated after every
    // tools/pre-execute"），首次调用时本会话工作区还没经 trackObservedRoot 入册；
    // 判据里「就是会话工作区」一支直接按 cwd 比较，不依赖 ledger。
    const decision = judgeRoot(raw, liveSessionCwd(execution), messages, ledger, platform);
    question = decision.allowed ? decision.question : undefined;
  }
  // 只留一个返回点（本仓 consistent-return）：被拒的那一路与「放行但无需授权」的（root 就是会话
  // 工作区、或这台 daemon 已观测过）都折成 undefined，调用方转交 next()。被拒的那一路问了
  // 也白问——`rootOf` 的授权判据一字未改，批准照样拒，那一句确认只是让用户为一个无法兑现的
  // 承诺点一次按钮。
  return question === undefined
    ? undefined
    : {
        kind: "ask",
        reason: fill(messages.rootApprovalReason, {
          root: question.root,
          cwd: question.cwd,
        }),
        // displayReason 是 `{ en, [locale] }` 的多语言映射（官方 PreToolDecision 原文），
        // 故这里直接取两语各一份，而不是现取一份——用户看到的提示不该随插件语言偏好变。
        displayReason: {
          en: fill(MESSAGES.en.rootApprovalPrompt, { root: question.root }),
          zh: fill(MESSAGES.zh.rootApprovalPrompt, { root: question.root }),
        },
      };
}

/**
 * 显式 root 的用户确认闸（官方自带的确认接口，**默认关**）。
 *
 * 为什么必须是 `tools/pre-execute` 而不是 `tools.guard`：`ToolGuard` 的返回只有
 * `string | undefined`（一串拒绝理由），它能**拒**但不能**问**——没有「允许」这个结果。
 * 能问的只有 pre-execute 瀑布：返回 `{ kind: 'ask' }` 后由宿主路由到 `ctx.approval.request()`，
 * 用户点「允许一次」才放行；approval 服务缺席、或策略是 `never`（danger-full-access 预设 /
 * 委派子代理）时，宿主把 ask **确定性降级成拒绝**（core/tools 的 serviceAsk）。
 *
 * 问的是哪一类调用：五个 zg 工具里，**显式给了 root**、且这次调用要靠 rootOf() 的
 * 「与会话工作区互为祖先/后代」那一条才放行——会话开在 /repo/pkg 而模型要去检索 /repo，
 * 用户最该被问一句的就是这种。判据与 rootOf **同源于 judgeRoot**，因此两类调用不再被误问：
 *   - 注定被拒的（越界、目录不存在、解析不了、没有会话工作区可作参照）：一次确认都换不来放行，
 *     弹窗只是让用户为一个无法兑现的承诺点按钮；
 *   - 无需授权的（root 就是会话工作区本身、或这台 daemon 已观测过）：本来就是用户自己开的路径。
 *
 * 这道闸**只加不减**：`rootOf` 的授权判据一字未改，root 越界照样被拒。
 * 用户在 ask 上的批准只放行当前这次调用；`rootOf` 不把显式 root 写进观测白名单，
 * 下一次调用仍按 `judgeRoot` 的现判据重新判断，满足询问条件时再次询问。
 * 会话工作目录的观测记录由 guard 与执行前的 `trackObservedRoot` 负责，与本次批准无关。
 */
function registerRootApproval(runtime: PluginRuntime): void {
  const { config, host, ledger, messages: localeMessages } = runtime;
  host.on("tools/pre-execute", (execution: ToolExecution, next) => {
    if (!config.requireApprovalForExplicitRoot) {
      return next();
    }
    if (!isZgToolName(execution.name)) {
      return next();
    }
    const ask = explicitRootAsk(execution, ledger, localeMessages(), runtime.platform);
    return ask === undefined ? next() : Promise.resolve(ask);
  });
}

/**
 * search-first 门禁是同步的 `tools.guard`，而命令构造前的 zg 版本下限需要先探测。
 * `tools/pre-execute` 是异步阶段且先于 guard 执行，在这里先预热版本缓存，让首次
 * grep/rg 的 guard 与后续命令构造拿到已探测版本。索引格式是否需要重建不按版本猜：
 * 清单文件只校验本包识别的格式下限，实时重建状态由 zg status 给出（见 zg-status.ts）。
 */
function registerSearchGateVersionPreload(runtime: PluginRuntime): void {
  const { config, host, platform, versionGate } = runtime;
  host.on("tools/pre-execute", async (execution: ToolExecution, next) => {
    if (searchFirstProbesIndex(execution, readEnforceSearchFirst(config), platform)) {
      await versionGate.prime();
    }
    return next();
  });
}

function registerToolGuards(runtime: PluginRuntime): void {
  const { config, host, indexProbe, ledger, messages: localeMessages, rebuilds, unlocks } = runtime;
  host.tools.guard((execution) => {
    trackObservedRoot(ledger, execution);
    const messages = localeMessages();
    const zg = zgGuard(execution, messages, runtime.platform);
    if (zg !== undefined) {
      return zg;
    }
    return searchFirstGuard(
      execution,
      {
        enabled: readEnforceSearchFirst(config),
        platform: runtime.platform,
        // 探测走 apply 里的按目录缓存（P2）：同一工作区的连续 guard 调用命中
        // 同一串祖先目录，最多 9 次 existsSync 降为 0 次；失效策略见 createIndexProbeCache。
        indexProbe,
        now: () => Date.now(),
        grepBudget: readGrepBudget(config),
        windowMin: readUnlockWindowMin(config),
        lookupUnlock: (indexRoot) => unlocks.lookup(quotaKeyOf(runtime, execution), indexRoot),
        consumeGrep: (unlock) => {
          unlocks.consume(unlock);
        },
        // 重建期放行：重建持有该根的写锁时语义检索必然失败（zg 的锁不等），门禁若仍
        // 要求「先成功检索」，模型在重建窗口内会被两个方向同时堵死——检索失败、
        // grep/rg 也被拦。只对**覆盖该索引根的活跃重建**放行，且不消耗既有配额；
        // 外部路径判定与索引根范围判定仍由门禁自己把关，这里不碰。
        // 用 covering 与等待/状态投影同源：祖先根在重建时，模型对子目录发检索也等得到，
        // 两边不会一个放行一个干等（indexRoot 是 findIndexRoot 找到的祖先索引根）。
        rebuildBypass: (indexRoot) => rebuilds.covering(indexRoot, messages) !== undefined,
      },
      messages,
    );
  });
}

function apply(ctx: Context, config: Config): void {
  // inject 宿主服务运行期保证存在；守卫理论不失败，失败即硬错快速暴露。
  if (!isZvecGrepHost(ctx)) {
    throw new Error(
      "[zvec-grep] required services (settings/shell/tools/systemPrompt/timer/get) missing",
    );
  }
  const host = ctx;
  const platform = runtimePlatform();

  // 双路径装载的自保：market 热挂子树（`mkt-*`，走 file:// 直连 host.js）与 bundle 层会各跑
  // 一次 apply，第二遍的工具/section/服务注册会撞「同名已注册」并把这条 fiber 打成 failed
  // （插件页显示「启动失败」）。抢不到锁就整份让路：注册面已经由在册的那一份提供了，再注册
  // 一遍本来也不可能成功。锁随那一份的 fiber 卸载自动释放，所以后续装配仍能抢到。
  // 顺序上「后到者让路」与持久性天然一致：双挂只发生在用户经 market 现场启用插件的那一次会话
  // 里（`hot-*.yml` 每次 boot 被 wipe），下一次启动只剩 bundle 层一条，自己就会恢复。
  // 直接交原始宿主上下文，保留公开 provide / 符号服务注册表宿主；claimInstance 自带能力探测。
  if (!claimInstance(host, INSTANCE_LOCK_KEY)) {
    console.warn(
      "[zvec-grep] 检测到本插件已在同一作用域内装载：本次装配让路，工具与设置卡由在册的那一份提供。",
    );
    return;
  }

  configureSettingsPage(host);
  const localeMessages = createLocaleMessages(host);
  // 工作区白名单只认本 daemon 真实观测到过的会话工作区（见 createRootLedger）。
  const ledger = createRootLedger(
    localeMessages(),
    MAX_LEDGER_ROOTS,
    Date.now,
    LEDGER_TTL_MS,
    platform,
  );

  // zg 索引探测的按目录缓存（P2）与 search-first 解锁表都随 apply 闭包生死（重载即清空），
  // guard 与五枚工具的执行为此共用同一份实例——选型论证见 createIndexProbeCache。
  const daemonState = { startedByUs: false };
  const daemonUrl = readDaemonUrl(config.daemonUrl, localeMessages());
  const tokenFile = tokenFilePath();
  const credentials = createDaemonCredentials(tokenFile);
  const { tokenOf, load: loadPersistedToken, setToken, env: daemonEnv } = credentials;
  void loadPersistedToken();
  const initialTokenSource = resolveTokenSource(tokenFile);
  // 版本与 help 探测不经过 daemonEnv，也不转发 TOKEN_FILE；tokenOf 是同步读取，文件尚未加载时
  // 不会在探测中等待文件 I/O。直接变量或已缓存 token 存在时，probe 函数仍注入 SERVER_TOKEN。
  // index/search/status/关系命令由 daemonEnv 解析文件路径与相对工作目录。
  const versionGate = createZgVersionGate(host, config, tokenOf);
  // 缓存口径键是本包识别的磁盘清单格式下限（固定值）。zg 自身要求的重建版本不在这里
  // 推断：它随 status 输出与版本不匹配错误变化，由 zg_status 结果与重建流程处理。
  const indexProbe = createVersionedIndexProbe(
    (dir) => indexProbeOf(dir, platform),
    () => MINIMUM_MANIFEST_INDEX_VERSION,
  );
  const serverGate = createZgServerGate(daemonUrl, loadPersistedToken);
  const runtime: PluginRuntime = {
    host,
    platform,
    config,
    messages: localeMessages,
    ledger,
    unlocks: createUnlockLedger(config, Date.now, platform),
    indexProbe,
    rebuilds: createRebuildRegistry({ platform }),
    versionGate,
    serverGate,
    daemon: createDaemonHandle({
      host,
      config,
      daemonUrl,
      tokenFile,
      tokenSource: initialTokenSource,
      tokenOf,
      loadToken: loadPersistedToken,
      setToken,
      markStarted: () => {
        daemonState.startedByUs = true;
      },
      serverGate,
      daemonEnv,
    }),
    daemonEnv,
    daemonClient: createDaemonClient({ url: daemonUrl, tokenOf }),
    // 官方会话存储是**可选**服务：非 web/agent 宿主可能压根没装，故只按需取、不进 inject
    // 依赖表（进了就是硬性要求，宿主缺它时本包会直接 apply 失败）。取不到就退化成
    // 「有父用父、无父用自己」，见 quotaKeyOf。
    jobsOf: () => host.get("jobs"),
    records: new Map<string, RebuildRecord>(),
    sessionParent: (id) => {
      const sessions: SessionsFace | undefined = host.get("sessions");
      const found =
        sessions === undefined ? undefined : sessions.list().find((entry) => entry.id === id);
      return found === undefined
        ? undefined
        : { parentSession: found.header.parentSession, origin: found.header.origin };
    },
  };

  // 注册期文案（工具描述 + 参数说明）：语言取 apply 当时的官方偏好，与 parameters
  // 同生死（宿主按注册时的描述喂模型）；执行期回显则每次 execute 现取。
  const registered = localeMessages();
  registerZvecTools(runtime, registered);
  registerRoutingSection(host, registered);
  registerToolGuards(runtime);
  registerSearchGateVersionPreload(runtime);
  registerRootApproval(runtime);
  // 卸载收尾先注册（cordis 的 disposer 逆序执行）⇒ 卸载时先回收重建作业，再停自启 daemon。
  registerDaemonShutdown({
    host,
    config,
    tokenFile,
    tokenOf,
    startedByUs: () => daemonState.startedByUs,
  });
  // 设置卡的重建读取接口：构造即注册到本插件 fiber 上，卸载效应随 apply 的 fiber统一处理。
  installRebuildRemote(host, {
    host: rebuildHostOf(host),
    platform,
    config,
    messages: localeMessages,
    jobsOf: runtime.jobsOf,
    records: runtime.records,
    rebuilds: runtime.rebuilds,
    versionGate: runtime.versionGate,
    ledger,
    serverGate: runtime.serverGate,
    daemonEnv,
  });
}

export default {
  inject: ["settings", "shell", "tools", "systemPrompt", "std:timer"],
  // 隐式注册靠的就是这个键：宿主按它校验行 config、投影 volatile 字段（ns = 条目 id）。
  Config: configSchema,
  apply,
};
