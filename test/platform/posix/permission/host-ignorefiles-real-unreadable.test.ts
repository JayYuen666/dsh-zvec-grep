// ignoreFiles 的「存在但读不了」那一档，交给**真 zg**（同一个 000 文件，statSync 看不出来、
// accessSync 才看得出来）。
//
// 为什么单独成文件：这一档必须真能 chmod 出「属主也读不了」的文件 —— win32 的 chmod 只翻只读位
// （属主照样读得到）、root 又绕过 DAC ⇒ 那两种环境下前置根本不成立。前置放在配置层
// （vitest.config.ts 按 canMakeUnreadableFile() 把本目录移出收集面），用例正文不自报跳过：
// 『没跑』与『跑了并跳过』是两种读数，混同之后覆盖率与门禁都失去意义。
//
// 与本目录同名的 host-ignorefiles-unreadable.test.ts 走的是 mock shell（只看预检这一段）；这一份
// 起真宿主、真执行器，断的是「一条 zg 都不该起来」在真命令行上的形态。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import path from "node:path";
import { startHost } from "../../../integration/host-stack.ts";
import {
  INDEX_CALL_PREFIX,
  expectNoCommand,
  workspace as workspaceIn,
} from "../../../integration/tools-real-support.ts";

/** 本条用例的工作区都登记在这枚 cleanups 里（support 模块按调用方给的名单回收）。 */
const cleanups: (() => void)[] = [];

describe("真实宿主：ignoreFiles 预检的可读性（POSIX 权限位）", () => {
  it("存在但读不了的 ignore 文件也被拦下（statSync 看不出来，accessSync 才看得出来）", async () => {
    // mode 000 的文件 statSync().isFile() 照样为真，而真 zg open 它会 EACCES ⇒ 整次索引
    // 失败并把坏路径写进工作区状态（与"不存在"同一种永久损坏，见 e2e 那条）。预检以
    // accessSync(R_OK) 在前把"当前进程真能读"这半段一并判掉，与"不存在/是目录"合成同一句
    // 文案（可读性那档在 windows/root 下造不出来 —— 那两种环境由配置层整目录移出收集面，
    // 不是让这条用例自报跳过）。
    const host = await startHost();
    const name = "unreadable.ignore";
    const ws = workspaceIn(cleanups, { [name]: "*.log\n" });
    const target = path.join(ws, name);
    chmodSync(target, 0o000);
    try {
      const outcome = await host.call(
        "zg_index",
        { confirm: true, ignoreFiles: [name] },
        host.agentOf(ws),
      );
      assert.ok(outcome.isError, host.textOf(outcome));
      const text = host.textOf(outcome);

      assert.ok(text.includes(name), text);
      // 与"不存在"共用那句「不是一份存在且当前进程可读的文件」文案（点名成因覆盖面）。
      assert.ok(text.includes("存在且当前进程可读"), text);

      // 一条 zg 都不该起来（起了一次就是一次被弄坏的工作区）。
      expectNoCommand(host, INDEX_CALL_PREFIX);
    } finally {
      chmodSync(target, 0o644);
      await host.dispose();
      for (const cleanup of cleanups.splice(0).toReversed()) {
        cleanup();
      }
    }
  }, 60_000);
});
