// lib/routing.ts —— systemPrompt 硬规则段 + tools.guard 安全兜底谓词 +
// search-first 门禁（工作区已建 zg 索引时，grep/rg 前必须先成功 zg_search；
// 每次 zg_search 只解锁 N 次 grep/rg 配额、M 分钟内有效，用尽/过期再拦）。
// 纯数据/纯函数，可独立单测。规则文本移植自 zg 0.3.1 的上游 MCP 指令与工具说明
// （rust/crates/zg-transport-mcp/src/lib.rs），并按 dsh 的原生工具名（grep/glob/read）改写。
// 门禁不直接触盘、不看时钟、不持状态：indexProbe / now / lookupUnlock /
// consumeGrep 由宿主注入（host.ts 用 existsSync + Date.now + 会话解锁表实现）。
// 拒绝理由与规则段的文案双语：消息表（lib/messages.ts 的一份）由调用点注入，
// 规则段本身即 messages.routingText（本文件不再有文案常量）。
// 判据不写在本文件里：命令文本这一层 / 目标路径这一层 / 解锁额度这一层三件纯判定定义在
// lib/search-predicates.ts，本文件只做门禁的编排（向上找索引根、扣额度、拼拦截文案）。
// 剩下的跨模块依赖只有 lib/cli.ts 的 assertAbsoluteRoot——guard 与 execute
// 必须用同一套 root 判据，否则「guard 放行、execute 抛错」会把同一件事说两遍。

import type { ToolExecution } from "@deepseek-ai/dsh-tools";
import type { Context } from "@deepseek-ai/cordis";
import path from "node:path";
import { assertAbsoluteRoot, normalizeAbsolutePath } from "./cli.ts";
import { fill } from "./messages.ts";
import type { ZvecGrepMessages } from "./messages.ts";
import {
  normalizeRoot,
  isGrepRgCommand,
  pathInsideRoot,
  hasExternalTarget,
  unlockActive,
} from "./search-predicates.ts";
import type { SearchUnlock } from "./search-predicates.ts";
import {
  isRecord,
  sessionWorkingDirectory as sharedSessionWorkingDirectory,
  errorText,
} from "@jayyuen66/dsh-plugin-shared/tool";
import { BACKSLASH } from "./platform.ts";
import type { PathPlatform } from "./platform.ts";

/** 紧跟 TOOL_GREP(1500) 之后、TOOL_JOBS(1600) 之前。 */
export const ROUTING_ORDER = 1550;
export const ROUTING_NAME = "zvec-grep-routing";

/**
 * 本包注册的 zg_* 工具名。不外露：集合只在本文件被消费（下面两位），真正的登记发生在
 * host.ts 的 registerTool，注册名由 test/host.test.ts 从 ctx 的注册轨迹上钉——把这份
 * 常量再 export 给测试，等于让 guard 侧的名单自己给自己作证。
 */
const ZG_TOOLS = ["zg_search", "zg_index", "zg_status", "zg_callers", "zg_callees"] as const;
type ZgToolName = (typeof ZG_TOOLS)[number];

/**
 * `ZG_TOOLS` 的集合视图 + 窄化判据。
 *
 * 为什么要它：`zgGuard` 原本写的是 `(ZG_TOOLS as readonly string[]).includes(name)`，
 * 判定通过后 `name` 仍是 `string` —— 于是下游 `name === "zg_index"` 这类比较与
 * `ZG_TOOLS` 之间**没有任何编译期绑定**。工具改名或这里少打一个字符，比较就静默
 * 永不相等，"zg_index 必须 confirm=true" 这道闸会无声失效（不报错、测试也照样绿）。
 * 窄化成 `ZgToolName` 之后，取值集合只由 `ZG_TOOLS` 一处决定，写错名字当场编译不过。
 *
 * 判据本身不收 `as`：集合按 `string` 建，`has` 的入参就是 `string`，无需说服编译器。
 */
const ZG_TOOL_NAMES: ReadonlySet<string> = new Set<string>(ZG_TOOLS);

/**
 * 运行时判定 + 类型窄化：`name` 是否是本包注册的 zg_* 工具。
 *
 * 也被 host.ts 的 pre-execute 确认闸用（只对 zg_* 发问，别家的工具不该被本插件拦）。
 * 判据仍只有 ZG_TOOLS 一处来源，故那边不再抄一份工具名单。
 */
export function isZgToolName(name: unknown): name is ZgToolName {
  return typeof name === "string" && ZG_TOOL_NAMES.has(name);
}

// ── 官方 ToolExecution 的本包读取的部分 ────────────────────────────────────────
//
// 键与值都经**索引访问**从官方声明链上取（agent → session → header → cwd，以及 name /
// arguments）：链上任一环改名或换形状，这里立即编译失败，而不是运行时静默读到 undefined。
// 不直接把参数类型写成官方 `ToolExecution`，有两个真实原因：
//   1. 官方 `agent?: Agent` 的 `Agent.session` 是 dsh-session 的 **Session 类**（`private log`
//      / `private surfaceManager` → TS 对带 private 成员的类按名义比较），结构替身造不出
//      真 Session；本包单测与宿主注入都只能按成员读，故这一位必须是结构投影。
//   2. 「必选 → 可选」这一层放宽是**运行时容错**，不是类型疏漏：`arguments` 官方本就是
//      `unknown`（模型产出的 JSON），`session.id` 的类型品牌只是编译期标记
//      （`string & { [BRAND] }`，宿主从磁盘 header 复原的值不经校验），而无 agent 的执行体
//      （`agent?: Agent`）确实存在。放宽的部分由读点补偿：sessionWorkingDirectory / sessionKeyOf
//      先 `const x: unknown = …` 再 typeof 收窄（与 shared/lib/tool-events.ts 的 usableCallId
//      同一种做法），不用类型去说服运行时。

/** 官方 `ToolExecution.agent` 去掉可选后的 Agent（经 ToolExecution 取：本包未声明 dsh-agent 依赖）。 */
export type OfficialAgent = NonNullable<ToolExecution["agent"]>;

/** 官方 `Agent.session`（dsh-session 的 Session 类）——只取其成员类型，不做名义赋值。 */
export type OfficialSession = OfficialAgent["session"];

/** 会话类型上本包真正读到的两位。值域比官方宽的地方都是**运行时容错**（见上），不是疏漏。 */
export type SessionFace = {
  /** 官方 `Session.id`（类型 `SessionId` = 编译期 `brand` 标记的 string）。这里只借它的**键名**：
   *  把 string 变成 `SessionId` 的 `SessionId(x)` 不改值，宿主从磁盘 header 复原出来的 id
   *  不经任何校验，而本包的会话分片键对非字符串 id 有显式兜底（sessionKeyOf；
   *  test/routing.test.ts 钉着 `id: 42` 与 NaN）。官方把它改名/删掉时，下面那行 `Pick` 就是编译错误。 */
  readonly [Key in keyof Pick<OfficialSession, "id">]?: unknown;
} & {
  /** 官方 `Session.header: SessionHeader`（必选；无 store 底座时宿主也合成一份），其
   *  `cwd?: string` 是「会话创建工作目录」的唯一来源。整条 session → header → cwd 链由索引
   *  访问钉死；这里把 header 留可选，是因为 agent 无 session 的执行体真实存在。 */
  readonly header?: {
    readonly cwd?: OfficialSession["header"]["cwd"];
    /**
     * 官方 `SessionHeader.parentSession?`：「本会话从哪一个会话分叉而来」。子代理会话就是
     * 这样挂到主会话下面的，故它是「同一棵委派树」的权威依据。
     * 与 `cwd` 同一种做法按 `unknown` 读：宿主从磁盘 header 复原的值不经任何校验，未必真是
     * 那个带 `brand` 标记的 string；真要用时 `rootSessionKeyOf` 先 typeof 收窄，非字符串按「没有父」处理。
     */
    readonly parentSession?: unknown;
    /**
     * 官方 `SessionHeader.origin?: 'subagent' | 'side' | 'rewind'`：**唯一**的委派树分类依据。
     * `parentSession` 也记录 side 与 rewind 的源会话，只有这一位明确写成 `subagent` 的才是
     * 子代理；side、rewind 与普通会话各用自身键（见 `rootSessionKeyOf`）。
     */
    readonly origin?: unknown;
  };
};

/**
 * tools.guard 谓词（以及工具体，见 host.ts 的 ToolExec）读到的一次执行上下文。
 * 加宽理由与出处见文件头讲读取范围的那段注释。
 */
export interface GuardExecution {
  /** 官方 `ToolExecution.name`（必选 string）；可缺 = 替身/未构造完整的执行体。 */
  readonly name?: ToolExecution["name"] | undefined;
  /** 官方 `unknown`：模型产出的已解析参数，逐字段取值仍要 isRecord 收窄。 */
  readonly arguments?: ToolExecution["arguments"];
  /** 官方 `agent?: Agent`；`| null` 保留既有容错（agent 交回 null 时按无会话工作区处理）。
   *  `ctx` 只用来把执行体换算成步骤准入的作用域键（见 `searchAdmitted`）。 */
  readonly agent?: { readonly session?: SessionFace; readonly ctx?: Context } | null;
  /** 步骤准入集合（alpha.3 的 `toolStep`；alpha.2 的 `toolSet` 已删除）。 */
  readonly toolStep?: ToolExecution["toolStep"] | undefined;
}

/** search-first 门禁要求先调用的工具名（与注册表里的名字同源）。 */
const ZG_SEARCH_NAME = "zg_search";

/**
 * `zg_search` 在本步骤是否可执行。宿主不交步骤准入（rc 线）时按既有的「可执行」处理：
 * 没有准入信息就不该凭空放行。有准入时按该 Agent 的作用域查视图——受限子代理的
 * 拒绝与条件工具的未准入都在这里显形，门禁不再强迫模型去调一个本步骤调不动的工具。
 */
function searchAdmitted(execution: GuardExecution): boolean {
  const { toolStep } = execution;
  if (toolStep === undefined) {
    return true;
  }
  // `toolStep` 是宿主在模型步骤开始时按该 Agent 作用域捕获的准入集合；
  // 按声明名查即可，不再需要自己拿 ctx 去查视图。
  return toolStep.declarations.some((definition) => definition.name === ZG_SEARCH_NAME);
}

/** 会话**当前**工作区：活目录优先（`ctx.workingDirectory.get(session)`），服务缺席或
 *  给不出非空串时回落 `header.cwd`（创建期快照）。判据本体在 shared `lib/session-cwd`；
 *  宿主 `cd` 之后只有前者会跟着变，相对 root 的判据必须按它解析。 */
export function sessionWorkingDirectory(execution: GuardExecution): string | undefined {
  return sharedSessionWorkingDirectory(execution.agent);
}

/** 本次调用是否会在 search-first 门禁里走到索引探测（供宿主 pre-execute 预热版本）。 */
export function searchFirstProbesIndex(
  execution: GuardExecution,
  enabled: boolean,
  platform: PathPlatform = "posix",
): boolean {
  const { name } = execution;
  if (!enabled || sessionWorkingDirectory(execution) === undefined || !searchAdmitted(execution)) {
    return false;
  }
  if (name === "grep") {
    return true;
  }
  if (name !== "bash" && name !== "pwsh") {
    return false;
  }
  const args = isRecord(execution.arguments) ? execution.arguments : {};
  const command = typeof args["command"] === "string" ? args["command"] : "";
  return isGrepRgCommand(command, 0, platform);
}

/**
 * root 判据（与 execute 的 assertAbsoluteRoot 完全同源）：合法返回 undefined；
 * 非法时返回可直接给模型的原因。
 */
function rootProblem(
  name: ZgToolName,
  root: unknown,
  messages: ZvecGrepMessages,
  platform: PathPlatform,
): string | undefined {
  try {
    assertAbsoluteRoot(root, messages, platform);
  } catch (error) {
    return fill(messages.guardRootRejected, { name, reason: errorText(error) });
  }
  return undefined as string | undefined;
}

/** 单个 zg_* 调用的拒绝原因（confirm / root 两道，见 zgGuard 的注释）。 */
function zgToolProblem(
  name: ZgToolName,
  args: Record<string, unknown>,
  execution: GuardExecution,
  messages: ZvecGrepMessages,
  platform: PathPlatform,
): string | undefined {
  const { root } = args;
  let problem: string | undefined;
  if (name === "zg_index" && args["confirm"] !== true) {
    problem = messages.guardIndexConfirmRequired;
  } else if (root === undefined || root === null || root === "") {
    // root 缺失但 execution.agent 提供会话 cwd → 放行（execute 内 resolveRoot 兜底）。
    problem =
      sessionWorkingDirectory(execution) === undefined
        ? fill(messages.guardAbsoluteRootRequired, { name })
        : undefined;
  } else {
    problem = rootProblem(name, root, messages, platform);
  }
  return problem;
}

/**
 * 安全兜底 guard：只拦截 zg_* 工具，其它工具一律放行（返回 undefined）。
 * - zg_index 无 confirm=true → 拒绝（防静默建/删索引）。
 * - 所有 zg_* 无 root 且无会话工作区可回退 → 拒绝（快速失败，比 shell 报错更清晰）。
 * - root 非法（相对路径 / NUL / 越界 `..` / 文件系统根）→ 拒绝，判据与 execute 同源。
 * - root 缺失但 execution.agent 提供会话 cwd → 放行（execute 内 resolveRoot 兜底）。
 * @param execution - tools.guard 收到的执行体。
 * @param messages - 拒绝理由的文案表（宿主按语言注入）。
 * @returns 拒绝理由；undefined = 放行。
 */
export function zgGuard(
  execution: GuardExecution,
  messages: ZvecGrepMessages,
  platform: PathPlatform = "posix",
): string | undefined {
  const { name } = execution;
  const args = isRecord(execution.arguments) ? execution.arguments : {};
  let reason: string | undefined;
  if (isZgToolName(name)) {
    reason = zgToolProblem(name, args, execution, messages, platform);
  }
  return reason;
}

// ── search-first 门禁：工作区已建 zg 索引时，grep/rg 前必须先成功 zg_search ──

/** zg 索引库目录名（`zg --index` 的写到磁盘位置：<root>/.zvec-grep/）。 */
export const INDEX_DIR_NAME = ".zvec-grep";

/**
 * 工作区索引的判别文件名（上游 `@zvec/zvec` 的 `WORKSPACE_MANIFEST_FILE`，同名同值）：
 * 写在 `<root>/.zvec-grep/manifest.json`。**只判目录名不足以认出索引**——
 * `.zvec-grep` 这个名字同时被 zg 自己的全局 home 征用
 * （`ZVEC_GREP_HOME ?? ~/.zvec-grep`，装的是 config.json / locks / models），
 * 于是一个从没建过索引、只是祖先目录撞名的普通工作区也会被当成「已建索引」。
 */
export const WORKSPACE_MANIFEST_FILE = "manifest.json";

/** win32 的完整限定路径（盘符绝对或 UNC）。 */
const WIN32_ABSOLUTE_PATH = /^[A-Za-z]:[\\/]/u;

/** 起点是否是本平台的绝对路径（相对路径无从向上找索引根）。 */
function isAbsoluteStart(dir: string, platform: PathPlatform): boolean {
  if (platform === "win32") {
    return WIN32_ABSOLUTE_PATH.test(dir) || dir.startsWith(BACKSLASH + BACKSLASH);
  }
  return dir.startsWith("/");
}

/** 上一级目录：POSIX 到 `/` 停，win32 交给 path.win32.dirname（盘符/UNC 根自返）。 */
function parentDirectory(dir: string, platform: PathPlatform): string {
  if (platform === "win32") {
    return path.win32.dirname(dir);
  }
  if (dir === "/") {
    return "/";
  }
  const cut = dir.lastIndexOf("/");
  return cut <= 0 ? "/" : dir.slice(0, cut);
}

/**
 * 从 startDir 向上找含 zg 索引库的最近祖先（含自身），返回该索引根。
 * 会话工作区可能是索引根的子目录（如索引在仓库根、会话开在子包）——不向上走
 * 会漏拦。probe 注入（宿主用 existsSync），本函数保持纯函数可单测。
 * 相对路径无从向上判（祖先链不是文件系统事实），按「探测不到」处理：返回 undefined，
 * 与「上一层没有索引」同形，门禁按无索引放行。
 */
export function findIndexRoot(
  startDir: string,
  probe: (dir: string) => boolean,
  maxDepth = 8,
  platform: PathPlatform = "posix",
): string | undefined {
  let found: string | undefined;
  if (isAbsoluteStart(startDir, platform)) {
    let dir = normalizeRoot(startDir, platform);
    for (let depth = 0; depth <= maxDepth; depth += 1) {
      if (probe(dir)) {
        found = dir;
        break;
      }
      const parent = parentDirectory(dir, platform);
      if (parent === dir) {
        break;
      }
      dir = parent;
    }
  }
  return found;
}

/** 无会话身份时的共享桶名（沿用旧常量，不另起一个同义值）。 */
export const SHARED_SESSION_KEY = "__anonymous__";

/** 会话状态分片键：session.id（字符串/数字）→ 稳定键；无 id 归入共享桶。 */
export function sessionKeyOf(execution: GuardExecution | undefined): string {
  // 官方是 `Session.id: SessionId`（带 `brand` 标记的 string），值域按 unknown 读：`brand`
  // 只是编译期标记，数字 / NaN 这些非字符串形状仍归共享桶而不是抛错（见 SessionFace 的容错说明）。
  const id: unknown = execution?.agent?.session?.id;
  if (typeof id === "string" && id.length > 0) {
    return id;
  }
  if (typeof id === "number" && Number.isSafeInteger(id)) {
    return String(id);
  }
  return SHARED_SESSION_KEY;
}

/**
 * 会话沿父链上溯时最多走多少跳。官方把「委派深度」持久化在 header 上，正是为了让递归预算
 * 跨重启存活；这里自己也要一道上限，因为链是运行时读回来的、可能不完整（中间某个会话已经
 * 落定不再 live）。到顶就停，退化成「当前这一跳」——宁可共享范围偏小，也不把配额并到一个
 * 说不清是谁的桶里。
 */
export const MAX_PARENT_WALK = 32;

/**
 * 会话的**根**标识：只有 `origin === "subagent"` 的子代理才沿 `header.parentSession`
 * 上溯到最顶层那一跳；side 与普通 fork 的 `parentSession` 只是「来源」，一律使用自身 id。
 *
 * 为什么不用自己的 id 分片：子代理各自持有独立会话，于是「主代理搜过 → 放行 3 次 grep/rg」
 * 变成「主代理那 3 次」，子代理一次都没有——门禁想建立的「语义检索优先」在多代理下直接失效。
 * 按根分片后，同一棵委派树共享同一份额度，语义检索的证据也随之共享。
 *
 * 为什么必须按 `origin` 而不是「有 parentSession 就算儿子」：宿主
 * `packages/core/session/README.md` 明确 `parentSession` 同时记录子代理创建者与 side 的
 * 源会话，历史普通 fork 也可能保留来源；只有 `origin` 是产品分类。side / 普通 fork 是
 * 用户另开的会话，把它们并进源会话的检索配额会让一次搜索同时影响两个独立对话。
 *
 * 降级是三级的，都不抛错：
 *   - 自身不是 subagent（含 origin 缺失、side、普通 fork）→ 用自己的 id。
 *   - 上溯到某一跳时查不到它的父（会话已落定、或 `lookup` 根本不存在——宿主没装会话存储）
 *     → 停在**已知的最后一跳**，不猜。
 *   - 链上出现环 → 停在首次重复前的位置。
 *
 * lookup 交回的 `origin` 是**该跳自己**的 header 分类：父会话若不是 subagent（普通主会话、
 * side 或普通 fork），当前这一跳就是这棵委派树的边界，停在那里。
 */
export function rootSessionKeyOf(
  execution: GuardExecution | undefined,
  lookup?: (id: string) => { parentSession?: unknown; origin?: unknown } | undefined,
): string {
  const own = sessionKeyOf(execution);
  if (own === SHARED_SESSION_KEY) {
    // 连自己的 id 都没有：无从谈父链，直接落共享桶（与旧行为同）。
    return own;
  }
  const header = execution?.agent?.session?.header;
  if (header?.origin !== "subagent") {
    // side 与普通 fork 的 parentSession 只是来源，不是委派树；origin 缺失也按普通会话处理。
    return own;
  }
  const parent: unknown = header.parentSession;
  if (typeof parent !== "string" || parent.length === 0) {
    return own;
  }
  // 已见到过的 id：既防环，也天然给出跳数上限。
  const seen = new Set<string>([own, parent]);
  let cursor = parent;
  for (let hop = 0; hop < MAX_PARENT_WALK; hop += 1) {
    if (lookup === undefined) {
      // 宿主没有会话查询接口：无从再往上，退回已知的最后一跳。
      return cursor;
    }
    // lookup 是宿主注入的会话存储读取接口，可能抛（存储读失败）。本函数承诺降级不抛错：
    // 读不出父就停在已知的最后一跳，绝不让一次存储故障把整条门禁变成「所有检索都报错」。
    let parentView: { parentSession?: unknown; origin?: unknown } | undefined;
    try {
      parentView = lookup(cursor);
    } catch {
      // gates-allow: 读不出父就停在已知的最后一跳；return 会跳过下面的委派树判定
      parentView = undefined;
    }
    if (parentView === undefined || parentView.origin !== "subagent") {
      // 当前这一跳是普通主会话 / side / 普通 fork，委派树到此为止。
      return cursor;
    }
    const next: unknown = parentView.parentSession;
    if (typeof next !== "string" || next.length === 0 || seen.has(next)) {
      return cursor;
    }
    seen.add(next);
    cursor = next;
  }
  return cursor;
}

/** 内置默认阈值（可在设置里覆盖：grepBudgetPerSearch / unlockWindowMin）。
 *  值源在 lib/limits.ts（与宿主 schema、设置卡同源），这里只转出既有的消费入口。 */
export { DEFAULT_GREP_BUDGET, DEFAULT_UNLOCK_WINDOW_MIN } from "./limits.ts";

export interface SearchFirstDeps {
  enabled: boolean;
  /**
   * 路径与命令方言：缺省 posix。宿主按 process.platform 传 win32 时，命令切词按 pwsh
   * （反引号转义、反斜杠是路径分隔符），路径比较按盘符/UNC 与大小写不敏感。
   */
  platform?: PathPlatform;
  /**
   * 目录是否是一个**已建索引的索引根**（宿主注入 indexProbeOf）：判据是
   * `<dir>/.zvec-grep/manifest.json` 存在且 manifest 覆盖该 root。只判目录名会把
   * zg 自己的全局 home（`~/.zvec-grep`）撞成索引，门禁就在没有索引可搜的工作区里拦人。
   */
  indexProbe: (dir: string) => boolean;
  /** 时钟注入（Date.now），单测可控过期。 */
  now: () => number;
  /** 每次成功 zg_search 发放的 grep/rg 次数（仅用于拒绝消息文案）。 */
  grepBudget: number;
  /** 解锁时效（分钟，仅用于拒绝消息文案）。 */
  windowMin: number;
  /** 查本会话在某索引根上的当前解锁额度（宿主注入会话解锁表）。 */
  lookupUnlock: (indexRoot: string) => SearchUnlock | undefined;
  /**
   * 放行一条 grep/rg 时扣减额度（宿主注入，副作用：grepsLeft -= 1）。
   * 直接拿 lookupUnlock 已命中的对象：宿主侧不必按索引根二次查表，也就没有
   * 「两次查表结果不一致」这种伪分支要防。
   */
  consumeGrep: (unlock: SearchUnlock) => void;
  /**
   * 该索引根当前是否有一次活跃重建（宿主注入，读统一状态源）。
   * 为真时门禁放行根内检索：重建持有写锁期间语义检索必然失败，若门禁仍要求
   * 「先成功检索」，模型会被两个方向同时堵死——检索报错、grep/rg 也被拦。
   * 只放宽配额这一道，索引根范围与外部路径判定仍由本门禁自己把关。
   */
  rebuildBypass?: (indexRoot: string) => boolean;
  /**
   * 向上探测索引根的最大层数（缺省 8，见 findIndexRoot）。索引根在更深处的
   * 工作区由部署显式放宽；不注入时保持缺省，门禁不为此自作主张。
   */
  findIndexDepth?: number;
}

// search-first 门禁（硬约束）：拦截对象为
// - bash/pwsh：命令串里出现 grep/rg 检索调用（isGrepRgCommand），且目标未被
//   hasExternalTarget 判定为索引根之外；
// - 原生 grep 工具：检索目标位于索引根之内（按索引根判，理由见 buildSearchFirstReason）。
// 会话工作区（含祖先）存在 zg 索引且当前无可用解锁额度（从未 zg_search、配额
// 用尽或已过期）→ 拒绝并给出可行动出路。解锁额度按「会话 × 索引根」计，
// 每次成功的 zg_search 重置为 N 次、M 分钟有效——保证语义检索频率与 grep
// 用量成正比，而不是一次放行终身豁免。
// 已知近似：bash 自由文本无法可靠区分模式与相对路径 token，hasExternalTarget
// 只认明确的路径形状，`../` 形态的模式词可能被误判为外部目标而放行（漏拦，
// 安全方向）；混合目标（如 `rg foo /repo/src /tmp/x`）整体放行。

/**门禁一次裁决的目标：shell 工具给命令串（按文本判），原生 grep 工具给检索目标（按路径判）。 */
type SearchScope =
  | { readonly kind: "shell"; readonly command: string }
  | { readonly kind: "native"; readonly target: string | undefined };

/**
 * 原生 grep 工具的目标是否落在索引根之内。相对路径先按**会话工作区**解析成绝对路径，
 * 再按索引根判内外——按索引根直接拼相对段会把 `../other` 拼进索引根内部，方向判反。
 * `..` 越出文件系统根：目标必然不在索引根之内（判范围不判合法性，同 pathInsideRoot）。
 */
/** 目标按 cwd 补成绝对路径：win32 的盘符/UNC 原样用，其余按 base 拼接。 */
function absoluteTargetOf(cwd: string, target: string, platform: PathPlatform): string {
  const base = normalizeRoot(cwd, platform);
  if (platform === "win32") {
    return WIN32_ABSOLUTE_PATH.test(target) || target.startsWith(BACKSLASH + BACKSLASH)
      ? target
      : `${base}\\${target}`;
  }
  return target.startsWith("/") ? target : `${base}/${target}`;
}

function nativeTargetInsideRoot(
  cwd: string,
  indexRoot: string,
  target: string | undefined,
  messages: ZvecGrepMessages,
  platform: PathPlatform,
): boolean {
  if (target === undefined || target.trim().length === 0) {
    return true;
  }
  const text = target.trim();
  let absolute: string;
  try {
    absolute = normalizeAbsolutePath(absoluteTargetOf(cwd, text, platform), messages, platform);
  } catch {
    return false;
  }
  return pathInsideRoot(absolute, indexRoot, messages, platform);
}

/** 索引根已定且这棵树的范围判定要走门禁时的那句拒绝理由；交回 undefined 即放行。 */
function gateReasonAt(
  indexRoot: string,
  cwd: string,
  scope: SearchScope,
  deps: SearchFirstDeps,
  messages: ZvecGrepMessages,
): string | undefined {
  const platform = deps.platform ?? "posix";
  const inScope =
    scope.kind === "shell"
      ? !hasExternalTarget(indexRoot, scope.command, messages, platform)
      : nativeTargetInsideRoot(cwd, indexRoot, scope.target, messages, platform);
  let reason: string | undefined;
  if (inScope) {
    // 重建占着这棵树的写锁，此刻语义检索读不到索引，所以直接放行；放行不消耗既有配额——
    // 重建造成的等待不该记在用户的检索额度上。配额判定整体收在 !rebuilding 里，
    // 不放行时才去查解锁记录。
    const rebuilding = deps.rebuildBypass?.(indexRoot) === true;
    if (!rebuilding) {
      const unlock = deps.lookupUnlock(indexRoot);
      if (unlock !== undefined && unlockActive(unlock, deps.now())) {
        // 有解锁额度：放行并把这份记录扣减一次（同一对象，无需二次查表）。
        deps.consumeGrep(unlock);
      } else {
        let state: string;
        if (unlock === undefined) {
          state = messages.gateNeverSearched;
        } else if (unlock.grepsLeft <= 0) {
          state = messages.gateQuotaExhausted;
        } else {
          state = messages.gateUnlockExpired;
        }
        reason = fill(messages.gateReason, {
          state,
          indexRoot,
          indexDir: INDEX_DIR_NAME,
          budget: deps.grepBudget,
          windowMin: deps.windowMin,
        });
      }
    }
  }
  return reason;
}

/**
 * 索引根已定后的门禁裁决：无索引根 / 检索索引根之外 / 有可扣额度 → 放行
 * （undefined）；否则返回拦截文案。放行会触发 consumeGrep 副作用。
 * 两道拦截的「之内/之外」都以**索引根**为准（不是会话工作区）：会话开在索引根的
 * 子目录时，`../sibling` 或 `/repo/other` 相对 cwd 出界、相对索引根却在界内——shell 工具
 * 的 hasExternalTarget 本来就按索引根判，原生 grep 工具若按 cwd 判，同样的目标会从
 * 工具这一层绕过门禁，两边各说各话。
 */
function buildSearchFirstReason(
  cwd: string,
  scope: SearchScope,
  deps: SearchFirstDeps,
  messages: ZvecGrepMessages,
): string | undefined {
  const indexRoot = findIndexRoot(
    cwd,
    deps.indexProbe,
    deps.findIndexDepth,
    deps.platform ?? "posix",
  );
  return indexRoot === undefined ? undefined : gateReasonAt(indexRoot, cwd, scope, deps, messages);
}

/**
 * shell 工具（bash/pwsh）的一次检索裁决：命令串里真出现 grep/rg 才交给门禁，
 * 否则放行。`command` 非字符串（模型产出的是 unknown）按空串处理，与旧实现同形。
 */
function shellSearchProblem(
  args: Record<string, unknown>,
  cwd: string,
  deps: SearchFirstDeps,
  messages: ZvecGrepMessages,
): string | undefined {
  const commandRaw = args["command"];
  const command = typeof commandRaw === "string" ? commandRaw : "";
  return isGrepRgCommand(command, 0, deps.platform ?? "posix")
    ? buildSearchFirstReason(cwd, { kind: "shell", command }, deps, messages)
    : undefined;
}

/**
 * 原生 grep 工具这一层的一次检索裁决：目标在索引根之外 = 不是本工作区的检索 → 放行
 * （与 pathInsideRoot 的「判范围不判合法性」同侧）。无 path 参数按搜整个工作区。
 */
function nativeGrepProblem(
  args: Record<string, unknown>,
  cwd: string,
  deps: SearchFirstDeps,
  messages: ZvecGrepMessages,
): string | undefined {
  const target = typeof args["path"] === "string" ? args["path"] : undefined;
  return buildSearchFirstReason(cwd, { kind: "native", target }, deps, messages);
}

/**
 * search-first 门禁入口。
 * @param execution - tools.guard 收到的执行体。
 * @param deps - 判据依赖（索引探测/时钟/额度表，全部宿主注入）。
 * @param messages - 拦截文案的字典（宿主按语言取一份传进来）。
 * @returns 拦截理由；undefined = 放行。
 */
export function searchFirstGuard(
  execution: GuardExecution,
  deps: SearchFirstDeps,
  messages: ZvecGrepMessages,
): string | undefined {
  const { name } = execution;
  const args = isRecord(execution.arguments) ? execution.arguments : {};
  const cwd = sessionWorkingDirectory(execution);
  let reason: string | undefined;
  // 门禁关着、执行体没有会话工作区（无从判「索引根之内」）、或本步骤根本调不动
  // `zg_search` → 两道拦截都无从谈起（强迫先调一个不可执行的工具是死路）。
  if (deps.enabled && cwd !== undefined && searchAdmitted(execution)) {
    if (name === "bash" || name === "pwsh") {
      reason = shellSearchProblem(args, cwd, deps, messages);
    } else if (name === "grep") {
      reason = nativeGrepProblem(args, cwd, deps, messages);
    }
  }
  return reason;
}
