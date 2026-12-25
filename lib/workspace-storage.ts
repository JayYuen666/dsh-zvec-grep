// lib/workspace-storage.ts —— 工作区索引位置与版本门槛。
//
// 默认索引库位于 `<root>/.zvec-grep/manifest.json`；zg 0.3.2+ 支持在全局配置
// `$HOME/.zvec-grep/config.json` 的 `workspaceStorage` 段把某些 root 映射到外置目录，
// 此时 manifest 位于 `<storageDir>/manifest.json`。本模块负责读映射、按可比路径匹配、
// 再按当前 zg 版本要求的最低索引版本校验 manifest。

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { isRecord } from "@jayyuen66/dsh-plugin-shared/tool";
import { runtimePlatform, stripTrailingSeparators } from "./platform.ts";
import type { PathPlatform } from "./platform.ts";
import { INDEX_DIR_NAME, WORKSPACE_MANIFEST_FILE } from "./routing.ts";
import { normalizeRoot } from "./search-predicates.ts";

/** win32 比较键：剥扩展长度前缀、统一 `\`、去尾分隔符并转小写（NTFS 大小写不敏感）。 */
function comparableWin32Path(root: string): string {
  let extended = root;
  if (root.startsWith("\\\\?\\UNC\\")) {
    extended = `\\\\${root.slice("\\\\?\\UNC\\".length)}`;
  } else if (root.startsWith("\\\\?\\")) {
    extended = root.slice(4);
  }
  return stripTrailingSeparators(extended.replaceAll("/", "\\")).toLowerCase();
}

/**
 * 归一路径的跨平台可比形式：
 *   - win32：统一 `\`、剥扩展长度前缀、去尾分隔符并转小写（NTFS 大小写不敏感）；
 *   - darwin：剥掉 `/private` 解析前缀（`/tmp` ⇄ `/private/tmp`）；
 *   - 其余原样。
 *
 * 剥 `/private` **只在 darwin 上成立**：darwin 的 `/private` 是 `/tmp` 等目录的 realpath
 * 前缀，两种拼写指同一目录；Linux 上 `/private/xxx` 是一个与 `/xxx` 无关的真实目录，
 * 无差别剥除会把两棵不同的树判成同一棵（manifest 覆盖判据随之错配）。win32 的
 * 大小写折叠同理必须门控在 win32 上：POSIX 文件名大小写敏感。
 *
 * `platform` 供测试注入：分支覆盖不依赖测试机自己的操作系统。导出只为可测。
 */
export function comparablePath(root: string, platform: string = process.platform): string {
  if (platform === "win32") {
    return comparableWin32Path(root);
  }
  return platform === "darwin" && root.startsWith("/private/")
    ? root.slice("/private".length)
    : root;
}

/**
 * 本包能识别的磁盘清单格式下限：0.3.0/0.3.1 实测为 `indexVersion: 2`。
 *
 * 这里只判「清单是不是本包认得的旧格式」，**不**按 zg 发布版本猜测更高的格式要求。
 * 上游在未发布的 HEAD 已把当前格式抬到 3（`CURRENT_INDEX_VERSION`），但那段时间
 * `zg --version` 仍是 0.3.1，版本号无法区分；新格式与旧索引是否需要重建，由 zg 自己的
 * `zg --status` 重建状态和版本不匹配错误决定（见 lib/zg-status.ts），zg_index 的
 * `rebuild=true` 是恢复入口。低于该下限的旧形状（含 0.2.x 的 `manifestVersion: 1`）
 * 仍判「无索引」；更高版本整数不做上界断言，根路径覆盖且 zg 报告可用时照常放行。
 */
export const MINIMUM_MANIFEST_INDEX_VERSION = 2;

const WIN32_ABSOLUTE = /^[A-Za-z]:[\\/]/u;

function isPlatformAbsolute(value: string, platform: PathPlatform): boolean {
  return platform === "win32"
    ? WIN32_ABSOLUTE.test(value) || value.startsWith(String.raw`\\`)
    : value.startsWith("/");
}

/**
 * 解析 zg 全局配置里的 workspaceStorage 段（`$HOME/.zvec-grep/config.json` 的
 * `workspaceStorage: { "<root>": "<storageDir>" }`）。与上游 `parse_workspace_storage`
 * 同形：version 必须为 1，段内每个键与值都必须是绝对路径字符串，否则整段作废（回落默认）。
 * 容错读取：配置文件缺失/坏 JSON 都交回空表，不影响探测。
 */
export function parseWorkspaceStorageConfig(
  config: unknown,
  platform: PathPlatform = runtimePlatform(),
): Record<string, string> {
  if (!isRecord(config) || config["version"] !== 1) {
    return {};
  }
  const section = config["workspaceStorage"];
  if (!isRecord(section)) {
    return {};
  }
  const entries: Record<string, string> = {};
  for (const [key, value] of Object.entries(section)) {
    if (
      typeof value !== "string" ||
      !isPlatformAbsolute(key, platform) ||
      !isPlatformAbsolute(value, platform)
    ) {
      return {};
    }
    entries[key] = value;
  }
  return entries;
}

/**
 * 读取当前用户 zg 全局配置的 workspaceStorage 映射；路径固定 `$HOME/.zvec-grep/config.json`。
 * `platform` 缺省取当前运行平台，供测试显式钉住两档解析口径。
 */
export function readWorkspaceStorageConfig(
  homeDir: string = homedir(),
  platform: PathPlatform = runtimePlatform(),
): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path.join(homeDir, ".zvec-grep", "config.json"), "utf8"));
  } catch {
    return {};
  }
  return parseWorkspaceStorageConfig(parsed, platform);
}

/** 在映射里按可比路径匹配 root，命中时交回外置索引存储目录。 */
export function workspaceStorageDirOf(
  dir: string,
  storage: Record<string, string>,
  platform: PathPlatform = "posix",
  osPlatform: NodeJS.Platform = process.platform,
): string | undefined {
  const target = comparablePath(normalizeRoot(dir, platform), osPlatform);
  let matched: string | undefined;
  for (const [root, storageDir] of Object.entries(storage)) {
    if (comparablePath(normalizeRoot(root, platform), osPlatform) === target) {
      matched = storageDir;
      break;
    }
  }
  return matched;
}

/**
 * 索引清单是否**真的**覆盖这个工作区。
 *
 * 只判「文件在不在」是不够的，两种实况都会把它判成有索引而实际检索必然失败：
 *   - 文件在，但内容不是一份清单（半截写入、被别的东西占了同名文件）——解析失败即不算。
 *   - 清单在，但索引的根路径不覆盖这个目录（例如指向另一个盘符/被改写过的路径）——此时
 *     在这个目录里检索会报「索引不可用」，而门禁却按「已建索引」拦着 grep/rg。
 *   - 清单的版本低于本包认的格式下限（2）——0.3.0 的 manifest 用 `indexVersion`；
 *     0.2.x 的 `manifestVersion: 1` 旧形状判成「无索引」。更高的 `indexVersion`
 *     （例如 HEAD 的 3）不在这里拒绝；它是否能被当前 zg 查询，以 zg status 的
 *     `rebuild required` 或版本不匹配错误为准（lib/zg-status.ts）。
 *
 * 认的结构只有真正用到的两处：`indexVersion` 是不小于下限的整数，
 * `sourceRoot.recordedPath` 非空。刻意不校验
 * scan/embedding 等字段——那些变了索引照样能用，判成「无索引」反而是错的。
 *
 * 覆盖判据是「归一后相等」。实测 macOS 上 0.3.0 的 `recordedPath` 写的是**解析过**的路径
 * （`/private/tmp/x`），会话 cwd 通常是未解析那一支；但调用方完全可能交来任一形式，
 * 故两边都再剥一次 `/private` 前缀再比。
 */
function manifestCoversRoot(
  manifestPath: string,
  dir: string,
  platform: PathPlatform,
  minVersion: number = MINIMUM_MANIFEST_INDEX_VERSION,
): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch {
    // 读不到 / 不是 JSON：当作没有索引，绝不因为一个坏文件把门禁关死。
    return false;
  }
  if (!isRecord(parsed)) {
    return false;
  }
  const version = parsed["indexVersion"];
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < minVersion) {
    return false;
  }
  const { sourceRoot } = parsed;
  if (!isRecord(sourceRoot)) {
    return false;
  }
  const recorded = sourceRoot["recordedPath"];
  return (
    typeof recorded === "string" &&
    recorded.length > 0 &&
    comparablePath(normalizeRoot(recorded, platform), process.platform) ===
      comparablePath(normalizeRoot(dir, platform), process.platform)
  );
}

/** zg 索引库存在性探测（search-first 门禁与 zg_search 登记共用）。
 *  必须连 workspace manifest 一起看：`<dir>/.zvec-grep/` 这个名字被 zg 自己的**全局
 *  home** 征用（`ZVEC_GREP_HOME ?? ~/.zvec-grep`，装的是 config.json / locks / models），
 *  只判目录存在的话，一个从没建过索引的工作区会因祖先目录撞名而被当成「已建索引」——
 *  门禁随即在没有任何索引可搜的情况下拦下 grep/rg，而 zg_search 也答不出任何东西。
 *  manifest 是上游写索引时落的那一份（`writeWorkspaceManifest`），只有它在场，
 *  才说明这个工作区真的建过索引。 */
export function indexProbeOf(
  dir: string,
  platform: PathPlatform = "posix",
  homeDir: string = homedir(),
): boolean {
  // path.join 是 OS 原生的：宿主传入的 dir 与当前进程同一平台，平台档位只影响后续
  // manifest 覆盖判据的归一，不需要在这里再分一次分隔符。
  const mapped = workspaceStorageDirOf(dir, readWorkspaceStorageConfig(homeDir), platform);
  const base = mapped ?? path.join(dir, INDEX_DIR_NAME);
  const manifestPath = path.join(base, WORKSPACE_MANIFEST_FILE);
  if (!existsSync(base) || !existsSync(manifestPath)) {
    return false;
  }
  return manifestCoversRoot(manifestPath, dir, platform, MINIMUM_MANIFEST_INDEX_VERSION);
}
