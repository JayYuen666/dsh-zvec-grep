// test/permission-probe.ts —— 「本机能造出属主也读不了的文件吗」的唯一判据。
//
// 为什么单列：vitest.config.ts 要在**配置求值期**决定收集面，而 test/integration/host-stack.ts
// 会把真 Cordis / ToolRuntime 拖进配置加载。这里只读 process.platform 与 process.getuid，
// 不 import 任何宿主包；host-stack.ts 原样转出同一份，避免配置层与测试层两处漂移。

/**
 * 本环境能不能造出「属主也读不了」的文件（mode 000）。
 *
 * 两种环境造不出来：root 绕过 DAC 权限（mode 000 对 root 仍可读，且真 zg 也读得了
 * ⇒ 本就不构成损坏）；windows 的 chmod 只翻只读位、并不挡属主读取。
 *
 * @returns 能把文件 chmod 成当前进程读不了时为 true
 */
export function canMakeUnreadableFile(): boolean {
  if (process.platform === "win32") {
    return false;
  }
  return !(typeof process.getuid === "function" && process.getuid() === 0);
}

// 编辑声明（fact-gate）：
// 受影响导出：新增 test/permission-probe.ts 的 canMakeUnreadableFile()（无既有公共函数/类型改造；
//   test/integration/host-stack.ts 的同名导出改为从这里转出，签名与语义一字不变）。
// 需同步改的测试/文档：test/integration/host-stack.ts（改为转出）；承载该判据用例的
//   平台目录文件将由本模块的谓词在配置层门控；文档无提及（docs/ 与 README 探查零命中）。
// 用户指令原文："平台/权限语义（win32 的 mode 与符号链接、darwin 专属行为、root 下造不出不可读文件、
//   ELOOP 不可用）→ 把该用例或整组移进 test/platform/<平台>/ 目录，vitest.config.ts 按谓词追加排除路径。"
