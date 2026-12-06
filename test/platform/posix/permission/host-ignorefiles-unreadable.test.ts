// ignoreFiles 的「存在但读不了」那一档（mode 000 造出来的 EACCES）。
//
// 为什么单独成文件：这一档要靠 POSIX 权限位把文件变成当前进程不可读，而 win32 的 chmod
// 只翻只读位（属主照样读得到）、root 又绕过 DAC ⇒ 那两种环境下这条前置根本不成立。
// 前置放在配置层（vitest.config.ts 按平台/权限谓词把 test/platform/posix/** 移出收集面），
// 用例正文不自报跳过：『没跑』与『跑了并跳过』是两种读数，混同之后覆盖率与门禁都失去意义。
//
// 跨平台能跑的两档（相对/绝对写法、文件不存在）留在 test/host.test.ts 的同名 describe 里；
// 真 zg 那一档（同一个 000 文件交给真命令行）在 test/platform/posix/permission/
// host-ignorefiles-real-unreadable.test.ts。编辑声明（fact-gate）：受影响公共面 = 无（纯用例文件，
// 未改任何导出）；需同步改的测试 = 无（本文件只是从 test/platform/posix/ 移到 permission/ 子目录，
// 相对 import 由 ../../host-harness.ts 改为 ../../../host-harness.ts）；需同步改的文档 = 无。
// 逐字引用的用户指令：「平台/权限语义（win32 的 mode 与符号链接、darwin 专属行为、root 下造不出
// 不可读文件、ELOOP 不可用）→ 把该用例或整组移进 test/platform/<平台>/ 目录，vitest.config.ts 按谓词
// 追加排除路径。」
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { applyTo, execOf, makeCtx, makeIndexed, tempDir, toolOf } from "../../../host-harness.ts";

describe("ignoreFiles 预检：存在但读不了（POSIX 权限位）", () => {
  it("mode 000：走同一条 catch，也被拒在起命令之前", async () => {
    const root = tempDir("zvec-ignorefiles-unreadable-");
    makeIndexed(root);
    const ctx = makeCtx();
    applyTo(ctx);
    const locked = path.join(root, "locked.ignore");
    writeFileSync(locked, "*.log\n");
    chmodSync(locked, 0o000);
    try {
      await assert.rejects(
        () =>
          toolOf(ctx, "zg_index").execute(
            { root, confirm: true, ignoreFiles: ["locked.ignore"] },
            execOf(root),
          ),
        /存在且当前进程可读/u,
      );
      assert.equal(ctx.shell.resolveCalls.length, 0, "预检没过就不该构造/发出任何命令");
    } finally {
      chmodSync(locked, 0o644);
    }
  });
});
