// lib/zg-version.ts —— zg CLI 的**版本下限**判据（纯逻辑，无宿主依赖）。
//
// 为什么要这道门槛：本包下发的命令形态与旗标名是照 zvec-grep 的某个版本写的。装了一个
// 更老的 zg 时，最糟的失败方式不是「报个错」，而是**命令被当成别的东西执行**——用户
// 看到的是一份看起来正常、实则什么都没查的结果。这道门槛把那种失败提前到命令构造之前，
// 换成一句能照着做的指引。
//
// 取值规则（`zg --version` 实测，0.3.0 现量）：stdout 只有版本号一行，形如 `0.3.0`，
// exit 0（上游 `zg/src/main.rs` 的 `CliPlan::Version => writeln!(stdout, "{}", env!("CARGO_PKG_VERSION"))`，
// 无产品名前缀——`zg --help` 首行的 `zvec-grep 0.3.0` 是另一处输出，与它不同源）。
// 解析只认「整串就是一个三段数字版本（`v` 前缀可有可无）」这一种形状：多一行前缀、
// pre-release 段或比较符说明上游改了输出形态，那时**判为「探测不到」**而不是猜一个
// 版本出来——这道门槛只拦「确知太老」，绝不拦「没读懂」。`v` 前缀单独容忍：最该被这道
// 门槛拦住的老 zg 若恰好输出 `v0.1.0`，把它当「读不懂」等于对最坏的那一档 fail-open；
// 形态变化的代价（误判为更老而报错）远小于误放行。探测不到时按当前行为放行（见
// host.ts 的 probeZgVersion）。
//
// 版本下限的实数依据与取舍：0.3.0 是上游 Rust 重写后**破坏性**变更 CLI 形态的第一版
// （`zg index/status/query/server` 子命令全部改成 `--index/--status/裸词/--server`，
// 实测旧形态要么 unknown option 退出、要么把 "index" 当成搜索文本）；0.3.1 新增本包
// 下发的 `--graph[=true|false]` 与 `--callers/--callees` 关系查询，并把保存型扫描规则
// 旗标（--hidden/--no-ignore/--nested-git/--follow）改成接受 `=true|false` 显式清除。
// 本包下发的每一条命令都按 0.3.1 的形态书写——装了 0.3.0 时，新生成的旗标与关系命令
// 会退化成 clap unknown-argument 错误，因此下限钉在 0.3.1。「本包下发的旗标被真 zg 接受」
// 由 test/e2e/zg-cli.test.ts 的真二进制用例兜住。

import { versionAtLeast as sharedVersionAtLeast } from "@jayyuen66/dsh-plugin-shared/tool";

/**
 * 版本下限本体：比较用的对象是唯一事实来源，回显用的字符串由它派生——两处在编译期
 * 就不可能漂移，改下限只改这一个字面量。
 */
const MINIMUM: ZgVersion = { major: 0, minor: 3, patch: 1 };

/** 版本号的字面形态（回显用：版本过低的提示要让用户看得见自己装的是哪个版本）。 */
export function formatZgVersion(version: ZgVersion): string {
  return `${version.major}.${version.minor}.${version.patch}`;
}

/** 本包按之书写的 zg 语义版本（字面形态，给文案回显）。低于它一律在命令构造前拒绝。 */
export const MINIMUM_ZG_VERSION = formatZgVersion(MINIMUM);

/** 一个解析出来的语义版本号。只三段：zg 的 `--version` 不给 pre/build 段。 */
export interface ZgVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

/**
 * 形状：整串就是一个三段数字版本，`v` 前缀可有可无，可带前后的空白与换行。
 * 分量至多 9 位数字：`Number()` 对超长数字串会丢精度乃至得到 Infinity，畸形输入
 * 会被当成「版本极大」而放行——把「读不懂」当成「够新」是 fail-open。仍不接受
 * `0.2.2-rc.1` / `>=0.2.2` / 带标题前缀这类——真出现了就说明输出形态变了，那属于
 * 「读不懂」，归到 undefined 由调用方按「探测不到」处理。
 */
const VERSION_SHAPE = /^\s*v?(?<major>\d{1,9})\.(?<minor>\d{1,9})\.(?<patch>\d{1,9})\s*$/u;

/**
 * 不是版本号时用的哨兵：版本分量恒非负，故负数只可能来自「没解析出来」。
 * `parseZgVersion` 收敛成**单一 return**（`return a` 与 `return undefined` 混排会被本仓的
 * consistent-return 判成两种返回形态），故用哨兵而不是提前 return；其它函数不受此约束。
 */
const UNPARSED = -1;

/** 版本分量名。收成字面量联合，组名写错在编译期就红，不会退化成「永远读不懂」。 */
type VersionPart = "major" | "minor" | "patch";

/** 取一段具名捕获组；组不存在时给哨兵。 */
function segment(found: RegExpExecArray | null, name: VersionPart): number {
  const raw = found?.groups?.[name];
  return raw === undefined ? UNPARSED : Number(raw);
}

/** 解析 `zg --version` 的 stdout；形状不符即 undefined（**不猜**）。 */
export function parseZgVersion(stdout: string): ZgVersion | undefined {
  const found = VERSION_SHAPE.exec(stdout);
  const major = segment(found, "major");
  const minor = segment(found, "minor");
  const patch = segment(found, "patch");
  const parsed: ZgVersion | undefined =
    major < 0 || minor < 0 || patch < 0 ? undefined : { major, minor, patch };
  return parsed;
}

/** actual 是否 >= minimum：比较实现已收进 shared（`versionAtLeast`）；本仓保留导出名。 */
export function versionAtLeast(actual: ZgVersion, minimum: ZgVersion): boolean {
  return sharedVersionAtLeast(actual, minimum);
}

/**
 * 下限判定：够新（或读不懂）返回 undefined；确知太老则交回实际版本，供文案回显。
 * 「读不懂」与「太老」必须分开：前者放行、后者拒绝，混在一起就成了用一个猜出来的
 * 版本去拦真实用户。
 */
export function tooOldZgVersion(stdout: string): ZgVersion | undefined {
  const parsed = parseZgVersion(stdout);
  const verdict = parsed === undefined || versionAtLeast(parsed, MINIMUM) ? undefined : parsed;
  return verdict;
}

/** 解析出的版本是否低于本包下限（探测不到时由调用方按「未知」处理，不进这里）。 */
export function isBelowMinimumZgVersion(version: ZgVersion): boolean {
  return !versionAtLeast(version, MINIMUM);
}

/**
 * 上游未发布 HEAD 把 `CURRENT_INDEX_VERSION` 从 2 抬到 3（manifest 多出 PDF provenance
 * 等字段），新 zg 遇到旧 v2 索引直接要求重建、不再可查。上游当时版本号仍是 0.3.1；
 * 这里按「下一个发布版本 ≥ 0.3.2」给阈值，版本未知时仍按下限 2（fail-open），
 * v3 清单在两种下限下都能通过（3 ≥ 2 且 3 ≥ 3）。
 */
const INDEX_VERSION_3_SINCE: ZgVersion = { major: 0, minor: 3, patch: 2 };

/** 当前 zg 版本下可查索引的最低 indexVersion：0.3.2+ 要求 3，更老或未知按 2。 */
export function minimumIndexVersion(version?: ZgVersion): number {
  return version !== undefined && versionAtLeast(version, INDEX_VERSION_3_SINCE) ? 3 : 2;
}
