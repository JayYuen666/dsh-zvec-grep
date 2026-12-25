// lib/argv-guard.ts —— 交给 `zg` 的 argv 的**唯一一道校验**：转义、规模上限、默认排除片段。
//
// 为什么从 lib/cli.ts 拆出来：这三族东西共同回答一个问题——「这串用户可控输入能不能
// 进最终命令」。它们被本包四个命令构造器（search/index/status/relationship）与工具的生产路径
// 逐条消费，判据本身与「命令长什么样」无关，故与 cli.ts 分家；此前 export 只因单测也按
// 这层边界取用，`fallow --production` 因此把它们判成「只被测试养着的导出」。
//
// 报错文案双语：与 lib/cli.ts 同一种做法——消息表（lib/messages.ts 的一份）由调用点作入参
// 注入，纯函数不读设置；本模块的校验文本原样回显给模型（工具失败信息）。

import { shq as sharedShq } from "@jayyuen66/dsh-plugin-shared/tool";
import { fill } from "./messages.ts";
import type { ZvecGrepMessages } from "./messages.ts";
import type { PathPlatform } from "./platform.ts";

// ── 命令规模上限（防 E2BIG / 防单条超长 query 打爆 argv）────────────────────
// 三档上限与 zg 自己对外的契约取齐（[MCP_MAX_QUERY_GROUPS / MCP_MAX_QUERY_CHARS /
// MCP_MAX_PATH_FILTERS / MCP_MAX_PATH_CHARS]），不是本包自己拍的数：插件是 zg 的入口，
// 放得比上游宽只会让模型拿到一个「本插件允许、但 zg 侧本来就该拒」的参数形状，收窄到
// 闭集里则能在构造阶段就报出人话。`MAX_QUERY_ROUTES` 与 `LIMIT_MAX` 原本已取齐。
//
// MAX_COMMAND_BYTES 是本包自己的一档：POSIX 上整条命令经 `bash -c <command>` 作为
// **单个** argv 项传给内核，Linux MAX_ARG_STRLEN≈128KB、macOS ARG_MAX 总量 1MB，取
// 64K **UTF-8 字节**留一半余量（判据按字节比：多字节内容一个码元可占 3~4 字节，按码元
// 数比会放过 E2BIG）。win32 走 `pwsh -Command`，整条命令同样是一个 argv 项，受
// CreateProcess 的 32767 码元上限约束——那里改用 lib/cli.ts 的 MAX_COMMAND_BYTES_WIN32。
export const MAX_COMMAND_BYTES = 64_000;
/** 检索路由（query/queries/fts/vector）合计组数上限。 */
export const MAX_QUERY_ROUTES = 32;
/** 单条 query 文本上限（再长属误用：zg 的语义检索按句切分）。 */
export const MAX_QUERY_CHARS = 4000;
/** 过滤类数组（globs/types/…）单项条数上限。只在本模块作 `stringList` 的缺省档，不外露。 */
const MAX_FILTER_ITEMS = 128;
/** 过滤类数组单项长度上限（glob 不该长成文章）。 */
export const MAX_FILTER_CHARS = 1024;
/**
 * 时间过滤串（`--modified-after` / `--modified-before`）上限：与上游 MCP `TimeInput` 的
 * string 分支 `maxLength` 一致（0.3.0 `tools/list` 实测 128）。CLI 与 MCP 两条通道共用
 * 同一道闸，免得同一份入参因传输不同而一收一拒。
 */
export const MAX_TIME_CHARS = 128;
/**
 * 关系查询符号名上限：与 zg 0.3.1 `RelationshipOptions::validate` 的
 * `MAX_RELATIONSHIP_SYMBOL_CHARS` 一致。MCP 输入校验也复用同一引擎上限。
 */
export const MAX_SYMBOL_CHARS = 1024;

/**
 * 单引号转义（实现已收进 shared `lib/cli-safety`）。
 *
 * shared 版本同时承担两件事：保留 POSIX / PowerShell 两种方言；在函数内拒 NUL（此前这里
 * 靠上游 `optionalText`/`stringList` 先挡，是调用顺序维持的隐式不变量）。缺省 "posix" 仍
 * 是给纯函数单测与 lib 内部调用的确定值；宿主按 `runtimePlatform()` 传入。
 * @param value 待转义的原文
 * @param platform 壳方言（win32 = pwsh）
 * @returns 可直接拼进命令的单引号串
 */
export function shq(value: string, platform: PathPlatform = "posix"): string {
  return sharedShq(value, platform);
}

function textLength(value: string, countCodePoints: boolean): number {
  if (!countCodePoints) {
    return value.length;
  }
  // 上游按 Rust `chars().count()` 计数；这里需要码位数，不能用 UTF-16 长度。
  // oxlint-disable-next-line unicorn/prefer-spread
  return Array.from(value).length;
}

/** 长度上界校验（超限即抛，避免整条命令撑爆 argv）。 */
function assertTextLen(
  value: string,
  name: string,
  messages: ZvecGrepMessages,
  maxChars: number,
  countCodePoints = false,
): string {
  const actual = textLength(value, countCodePoints);
  if (actual > maxChars) {
    throw new TypeError(fill(messages.textTooLong, { name, maxChars, actual }));
  }
  return value;
}

/**
 * 可选文本取值：未给 → 空串；非字符串 → 报错（绝不会静默降级成默认值）；
 * 去首尾空白并校验 NUL 与长度。
 */
export function optionalText(
  value: unknown,
  name: string,
  messages: ZvecGrepMessages,
  maxChars: number,
  countCodePoints = false,
): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    throw new TypeError(fill(messages.mustBeString, { name, received: typeof value }));
  }
  if (value.includes("\u0000")) {
    throw new Error(fill(messages.noNulBytes, { name }));
  }
  return assertTextLen(value.trim(), name, messages, maxChars, countCodePoints);
}

/**
 * 字符串数组规范化：非数组报错；**非字符串项报错**（旧实现静默丢弃，模型写
 * `globs:["src/**", 5]` 时用户以为 5 那条过滤生效了）；含 NUL 报错；超条数/
 * 超长度报错；trim 后空串丢弃。
 */
export function stringList(
  value: unknown,
  name: string,
  messages: ZvecGrepMessages,
  maxItems: number = MAX_FILTER_ITEMS,
  maxChars: number = MAX_FILTER_CHARS,
): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new TypeError(fill(messages.mustBeStringArray, { name }));
  }
  // 逐项校验先于条数上限：数组既超长又混入非字符串项时，首条报错要指向真正的原因（类型错），
  // 否则用户按「最多 N 项」删完还会在同一个类型错上再撞一次。
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      throw new TypeError(fill(messages.nonStringItem, { name, received: typeof item }));
    }
    if (item.includes("\u0000")) {
      throw new Error(fill(messages.noNulBytes, { name }));
    }
    const trimmed = assertTextLen(item.trim(), name, messages, maxChars);
    if (trimmed.length > 0) {
      out.push(trimmed);
    }
  }
  if (out.length > maxItems) {
    throw new TypeError(fill(messages.tooManyItems, { name, maxItems, actual: out.length }));
  }
  return out;
}

/**
 * 路径过滤类参数的取值：单值与数组两种形态都收，规范化成数组后交给 `stringList` 走同
 * 一套校验（trim / 去空串 / NUL / 条数 / 长度）。
 *
 * 兼容单值是因为上游就这么收：zg 自己的对外声明里 globs / insensitiveGlobs / fileTypes /
 * excludedFileTypes / ignoreFiles 都是「一个字符串或一个字符串数组」的并集，只收数组
 * 会让模型按上游习惯写单个 glob 时撞上「必须是字符串数组」——形状没错、形状太严。
 * 其余类型错误（非字符串、非数组的其它值）仍然照旧报错，不做任何静默降级。
 */
export function singleOrList(
  value: unknown,
  name: string,
  messages: ZvecGrepMessages,
  maxItems: number = MAX_FILTER_ITEMS,
  maxChars: number = MAX_FILTER_CHARS,
): string[] {
  // 缺席（undefined/null）仍交 stringList 回空数组——那是「字段没给」的合法形状。
  // 其余既非字符串也非数组的坏值单独报「两种合法形态」：交给 stringList 会说成
  // 「必须是字符串数组」，而单值形态本就是本入口的合法输入，那条文案会误导。
  if (value !== undefined && value !== null && typeof value !== "string" && !Array.isArray(value)) {
    throw new TypeError(fill(messages.mustBeStringOrArray, { name }));
  }
  return stringList(
    typeof value === "string" ? [value] : value,
    name,
    messages,
    maxItems,
    maxChars,
  );
}

/**
 * 默认密钥排除：只收无歧义的私钥/密钥库格式（实测这类文件常既不在
 * .gitignore、也不以 `.` 开头，会躲过 zg 默认规则被索引，把私钥带进向量库并
 * 可能回显到模型上下文）。刻意不含 `*secret*` / `*credential*` 这类宽泛词
 * 模式——它们会误伤正常源码与文档，造成"为什么搜不到"的隐性困惑。
 *
 * 这里只给**模式**，用哪个旗标发出由调用方决定：调用方必须以大小写不敏感形式
 * （--iglob）发出并排在用户规则之后。实测 `.p12` / `.pfx` / `.keystore` 都有混合
 * 大小写变体（`secret.P12` / `secret.PfX` / `secret.KEYSTORE` 皆会入索引），
 * 大小写敏感的 `--glob` 排除不掉；`id_rsa*` 这类无扩展名规则还额外依赖「排在
 * 用户正向 --iglob 之后」才能不被覆盖。详见 lib/cli.ts 的 pushIndexGlobs。
 *
 * 残留缺口：扩展名规则覆盖不到无扩展名的密钥文件（如 `myprivatekey`、
 * `rsa_private`），id_rsa* / id_ed25519* 只覆盖 OpenSSH 默认命名。这类文件需走
 * ignoreFiles（--ignore-file），由使用者显式声明，不在此处用宽泛词模式兜底。
 * excludeSecrets=false 可整体关闭。
 */
export const SECRET_EXCLUDE_GLOBS: readonly string[] = [
  "!*.pem",
  "!*.key",
  "!*.p12",
  "!*.pfx",
  "!*.keystore",
  "!*.jks",
  "!*.ppk",
  "!id_rsa*",
  "!id_ed25519*",
];
