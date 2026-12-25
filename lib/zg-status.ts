// lib/zg-status.ts —— 从 `zg --status` 文本或 MCP status 结构化结果里判断索引是否需要重建。
//
// 为什么不再按 zg 版本猜 indexVersion 阈值：上游在未发布的 HEAD 把 `CURRENT_INDEX_VERSION`
// 从 2 抬到 3（rust/crates/zg-engine/src/workspace/mod.rs），但 `zg --version` 的 Cargo
// 版本号在这段时间仍是 0.3.1。按「下一个发布版本 >= 0.3.2」推断会把 HEAD 自编译构建和
// 正式版错判成同一档。真正的权威信号是 zg 自己的状态：
//   - CLI 文本在覆盖率行给出 `(rebuild required)`（0.3.1 对缺失索引数据的清单也会这样报，
//     见 rust/crates/zg-cli/src/status.rs 的 `IndexStatus::RebuildRequired`）；
//   - 版本不匹配时引擎报错 `unsupported index version <actual>; expected <expected>`
//     （rust/crates/zg-engine/src/workspace/manifest.rs）；
//   - MCP status 输出带 `index_version` 字段（rust/crates/zg-transport-mcp/src/lib.rs 的
//     `WorkspaceIndexOutput`；磁盘清单用的是驼峰 `indexVersion`）。
// 本模块只做保守解析与判定：读不到版本号时不猜，是否重建以 zg 明确给出的状态/错误为准。

import { isRecord } from "@jayyuen66/dsh-plugin-shared/tool";

/** 一次 status 输出里与索引格式有关的事实。 */
export interface ZgStatusIndex {
  /** 解析到的实际索引版本；文本状态没有数字版本、JSON 也缺字段时为 undefined。 */
  readonly indexVersion: number | undefined;
  /** zg 是否明确要求重建（状态标记、下划线/驼峰枚举、或版本不匹配错误任一命中）。 */
  readonly rebuildRequired: boolean;
  /** 版本不匹配错误里的实际/期望版本；没有该错误时为 undefined。 */
  readonly unsupportedVersion: { readonly actual: number; readonly expected: number } | undefined;
}

const EMPTY_STATUS_INDEX: ZgStatusIndex = Object.freeze({
  indexVersion: undefined,
  rebuildRequired: false,
  unsupportedVersion: undefined,
});

/** CLI 覆盖率行的 `(rebuild required)`，以及 MCP 可能的 `rebuild_required` / `rebuildRequired`。 */
const REBUILD_REQUIRED_PATTERN = /rebuild[\s_]?required/iu;

/** 上游 manifest.rs 的版本不匹配文案：`unsupported index version 2; expected 3`。 */
const VERSION_MISMATCH_PATTERN =
  /unsupported index version\s+(?<actual>\d+)\s*;\s*expected\s+(?<expected>\d+)/iu;

const DIRECT_INDEX_VERSION_KEYS = ["indexVersion", "index_version"] as const;
const NESTED_INDEX_VERSION_KEYS = ["index", "workspace", "status"] as const;

function safeNonNegativeInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function directIndexVersion(record: Record<string, unknown>): number | undefined {
  let version: number | undefined;
  for (const key of DIRECT_INDEX_VERSION_KEYS) {
    const candidate = safeNonNegativeInteger(record[key]);
    if (candidate !== undefined) {
      version = candidate;
      break;
    }
  }
  return version;
}

function nestedIndexRecords(record: Record<string, unknown>): unknown[] {
  return NESTED_INDEX_VERSION_KEYS.flatMap((key) => {
    const nested = record[key];
    return isRecord(nested) ? [nested] : [];
  });
}

/** 从 MCP 结构化状态里取 index_version；兼容磁盘清单的驼峰键与常见嵌套对象。 */
function indexVersionFromJson(value: unknown): number | undefined {
  let version: number | undefined;
  const pending: unknown[] = [value];
  while (version === undefined && pending.length > 0) {
    const current = pending.shift();
    if (isRecord(current)) {
      version = directIndexVersion(current);
      if (version === undefined) {
        pending.push(...nestedIndexRecords(current));
      }
    }
  }
  return version;
}

/** 解析 `zg --status` 文本或 MCP status JSON；任何无法识别的形状都回落成「无明确信号」。 */
export function parseZgStatusOutput(output: string): ZgStatusIndex {
  if (typeof output !== "string" || output.length === 0) {
    return EMPTY_STATUS_INDEX;
  }

  let jsonVersion: number | undefined;
  try {
    jsonVersion = indexVersionFromJson(JSON.parse(output));
  } catch {
    // gates-allow: 纯文本状态不是 JSON，版本号只能靠下面的不匹配错误提取。
  }

  const mismatchMatch = VERSION_MISMATCH_PATTERN.exec(output);
  const unsupportedVersion =
    mismatchMatch?.groups?.["actual"] !== undefined &&
    mismatchMatch.groups["expected"] !== undefined
      ? {
          actual: Number(mismatchMatch.groups["actual"]),
          expected: Number(mismatchMatch.groups["expected"]),
        }
      : undefined;

  const rebuildRequired = REBUILD_REQUIRED_PATTERN.test(output) || unsupportedVersion !== undefined;

  const indexVersion = jsonVersion ?? unsupportedVersion?.actual;
  if (indexVersion === undefined && unsupportedVersion === undefined && !rebuildRequired) {
    return EMPTY_STATUS_INDEX;
  }

  return { indexVersion, rebuildRequired, unsupportedVersion };
}

/** zg 状态是否要求重建。版本号本身不做跨发布猜测：只有明确的重建状态/错误才判 true。 */
export function statusRequiresRebuild(status: ZgStatusIndex): boolean {
  return status.rebuildRequired;
}
