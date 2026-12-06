// test/zg-available.ts —— 「真 zg CLI 可不可用」的唯一探测。
//
// 为什么单列：vitest.config.ts 要在**配置求值期**决定收集面，而 test/integration/host-stack.ts
// 会把真 Cordis / ToolRuntime 拖进配置加载。这里只做一次真 spawn（`zg --version`），
// 不 import 任何宿主包；host-stack.ts 与 e2e 都从这里取同一份判据，避免两处漂移。
//
// 为什么不是 existsSync：本机实测过一态——PATH 上的 zg 是一个 shim，`existsSync` 为真，
// 而它 exec 的目标 `bin/zg.exe` 已被换掉，`zg --version` 退 126「No such file or directory」。
// 只判存在性会让那台机器把真 zg 的两层收进收集面然后整片红；反过来更糟——装着旧版 zg 时
// 本包下发的命令行会被当成别的东西执行，用户看到的是看起来正常、实则什么都没查的结果。
// 所以判据必须是**真跑一次**并且**看版本**。
//
// 判据的边界：这里只回答「能不能把真 zg 的层收进收集面」，不替代插件自己的运行期门槛。
// 两者的下限同源（都读 lib/zg-version.ts 的 MINIMUM_ZG_VERSION），但「读不懂」的处置相反：
// 运行期放行（绝不拦「没读懂」），这里不收集（收进来的一层要靠 zg 的输出逐字对照，
// 读不懂的版本等于没有可对照的事实）。这个方向差写在两处注释里，别把它当成不一致。
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { MINIMUM_ZG_VERSION, parseZgVersion, tooOldZgVersion } from "../lib/zg-version.ts";

/** 探测预算：`zg --version` 是毫秒级的，给 20 秒只为冷启动与慢盘不至于误判。 */
const PROBE_TIMEOUT_MS = 20_000;

/** PATH 上要找的可执行名。Windows 上 pnpm 装出来的是 `.cmd` 垫片，原生的才是 `.exe`。 */
const CANDIDATES = process.platform === "win32" ? ["zg.cmd", "zg.exe", "zg"] : ["zg"];

/** `encoding: "utf8"` 那一支的回执形状（stdout / stderr 都是字符串，不是 Buffer）。 */
type Utf8Result = SpawnSyncReturns<string>;

/** 一次探测的结论：可不可用，以及不可用时那句能照做的理由。 */
export interface ZgProbe {
  /** 真 zg 可用且版本不低于下限。 */
  readonly available: boolean;
  /** 一句话结论；可用时也写，供配置层打印「这一层为什么收进来了」。 */
  readonly reason: string;
}

/** 进程内 memo：配置求值期与各文件会问很多次，真 spawn 只该发生一次。 */
let cached: ZgProbe | undefined;

/**
 * 把一次失败的 spawn 收成一句点名成因的话。
 *
 * 三种失败分开说，因为它们该照做的动作不同：起不来（没装 / shim 断了）要去装或修 PATH，
 * 读不懂（输出形态变了）要去看上游改了什么，太老要去升级。合成一句「zg 不可用」等于让人自己猜。
 *
 * @param name - 试过的可执行名
 * @param result - spawnSync 的回执
 * @returns 理由
 */
function describeFailure(name: string, result: Utf8Result): string {
  if (result.error !== undefined) {
    const code = (result.error as NodeJS.ErrnoException).code ?? result.error.message;
    return `zg 起不来（${name}：${code}）`;
  }
  const stderr = result.stderr.trim().split("\n").slice(-3).join(" ");
  return `zg --version 退出码 ${String(result.status)}${stderr === "" ? "" : `：${stderr}`}`;
}

/**
 * 判 `zg --version` 的输出。
 *
 * 输出形态由 lib/zg-version.ts 的 VERSION_SHAPE 钉住（整串就是一个三段版本号）。
 * 「读不懂」在运行期放行、在这里拒绝——理由写在文件头。
 *
 * @param stdout - `zg --version` 的标准输出
 * @returns 探测结论
 */
function judgeVersion(stdout: string): ZgProbe {
  const parsed = parseZgVersion(stdout);
  if (parsed === undefined) {
    return {
      available: false,
      reason: `zg --version 的输出读不懂（${JSON.stringify(stdout.trim())}）：这两层要靠它逐字对照，不收进收集面`,
    };
  }
  const rendered = `${String(parsed.major)}.${String(parsed.minor)}.${String(parsed.patch)}`;
  const tooOld = tooOldZgVersion(stdout);
  if (tooOld !== undefined) {
    return {
      available: false,
      reason: `zg ${rendered} 低于下限 ${MINIMUM_ZG_VERSION}：升级后再跑真 zg 的两层`,
    };
  }
  return { available: true, reason: `zg ${rendered}` };
}

/**
 * 逐个候选名真跑一次，取第一个 `status === 0` 的输出判版本。
 *
 * 写成「命中即 return」而不是「失败就 continue」：后者会被 eslint(no-continue) 判红，
 * 而这支本来就只有一个出口值得走（第一个跑成功的候选名）。
 *
 * @returns 探测结论
 */
function runProbe(): ZgProbe {
  let lastFailure = "PATH 上找不到 zg";
  for (const name of CANDIDATES) {
    // oxlint-disable-next-line node/no-sync -- 配置求值期判据：vitest.config.ts 要在收集前同步决定这几层收不收，异步探测接不上这个钩子
    const result = spawnSync(name, ["--version"], {
      encoding: "utf8",
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true,
    });
    // 起不来（ENOENT / EACCES / 目标缺失）时 status 是 null 且带 error：换下一个候选名。
    if (result.error === undefined && result.status === 0) {
      return judgeVersion(result.stdout);
    }
    lastFailure = describeFailure(name, result);
  }
  return { available: false, reason: lastFailure };
}

/**
 * 探测结论（含理由），进程内只 spawn 一次。
 *
 * @returns 探测结论
 */
export function probeZg(): ZgProbe {
  cached ??= runProbe();
  return cached;
}

/**
 * 真 zg CLI 在不在 PATH 上、且够不够新。
 *
 * 名字保留 `zgOnPath`：调用方（host-stack.ts 的 `zgAvailable()`）与配置层都按这个名字取判据，
 * 改名只是把一处漂移换成两处。
 *
 * @returns 可用于真跑那两层时为 true
 */
export function zgOnPath(): boolean {
  return probeZg().available;
}

/**
 * 不可用的理由（可用时给可用那句）。配置层在排除整片文件时把它打到 stdout——
 * 「少收了哪几层」必须是看得见的一行，而不是一个静默变小的收集面。
 *
 * @returns 一句话结论
 */
export function zgProbeReason(): string {
  return probeZg().reason;
}
