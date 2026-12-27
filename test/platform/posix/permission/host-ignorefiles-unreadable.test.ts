// ignoreFiles 的「存在但读不了」那一档（mode 000 造出来的 EACCES）。
//
// 为什么单独成文件：这一档要靠 POSIX 权限位把文件变成当前进程不可读，而 win32 的 chmod
// 只翻只读位（属主照样读得到）、root 又绕过 DAC ⇒ 那两种环境下这条前置根本不成立。
// 前置放在配置层（vitest.config.ts 按平台/权限谓词把 test/platform/posix/** 移出收集面），
// 用例正文不自报跳过：『没跑』与『跑了并跳过』是两种读数，混同之后覆盖率与门禁都失去意义。
//
// 跨平台能跑的两档（相对/绝对写法、文件不存在）留在 test/host.test.ts 的同名 describe 里；
// 真 zg 那一档（同一个 000 文件交给真命令行）在 test/platform/posix/permission/
// host-ignorefiles-real-unreadable.test.ts。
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
