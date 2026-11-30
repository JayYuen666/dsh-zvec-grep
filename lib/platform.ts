// lib/platform.ts —— 路径与 shell 方言的平台档位。
//
// 纯函数默认取 "posix"，由宿主在 apply 时按 process.platform 传入实际值。为什么不让
// lib 直接读 process.platform：单测要能在任意测试机上钉住两档语义（win32 的分支覆盖率
// 不该依赖 CI 恰好有一格 Windows），而生产调用方只有一个——host.ts 的 runtimePlatform()。
//
// 只分两档：Windows 用 pwsh 与盘符/UNC 路径；其余（darwin/linux/…）用 bash 与 POSIX
// 路径。本包不处理 cmd.exe，也不把 Git Bash 的 /c/... 映射进盘符路径——dsh 在 Windows
// 上的 shell 执行器是 dsh-pwsh-local（README「on Windows, dsh-pwsh-local …」）。

/** 路径与命令方言：posix = `/` 分隔 + bash；win32 = 盘符/UNC + pwsh。 */
export type PathPlatform = "posix" | "win32";

/** 把 Node 的 platform 收成两档：win32 单独一档，其余都按 POSIX。 */
export function runtimePlatform(value: NodeJS.Platform = process.platform): PathPlatform {
  return value === "win32" ? "win32" : "posix";
}

/**
 * 一个反斜杠字符。写成 `String.fromCodePoint` 而不是 `"\\"`：后者会被
 * prefer-string-raw 要求改成模板串，而模板串里单个反斜杠无法表达（会转义反引号）。
 */
export const BACKSLASH = String.fromCodePoint(92);

/**
 * 去掉末尾的 `/`。从尾部逐字符扫描，整体 O(n)。
 *
 * 不用 `/+$/`：无 `^` 锚定的尾量词会在「一长串 `/` 后跟非 `/`」的输入上
 * 从每个起点重扫，实测 8 万个 `/` 要 2.6s，是可被路径/端点值触发的多项式
 * 回溯（CodeQL js/polynomial-redos）。这里只做一次反向扫描。
 * @param value - 原串
 * @returns 去掉末尾 `/` 的串；没有可去字符时原样返回
 */
export function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.codePointAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

/**
 * 去掉末尾的 `/` 或 `\`（win32 的两种分隔符）。同样是一次反向扫描。
 * @param value - 原串
 * @returns 去掉末尾分隔符的串；没有可去字符时原样返回
 */
export function stripTrailingSeparators(value: string): string {
  let end = value.length;
  while (end > 0) {
    const code = value.codePointAt(end - 1);
    if (code !== 47 && code !== 92) {
      break;
    }
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}
