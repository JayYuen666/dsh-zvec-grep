// daemon token 文件的两条 POSIX 语义：目录只读时删不掉、写完的权限位是 0600。
//
// 为什么单独成文件：chmod 与权限位在 Windows 上不是同一套语义（只翻只读位、没有 0600）
// ⇒ 这两条前置放在配置层（vitest.config.ts 按平台谓词把 test/platform/posix/** 移出收集面），
// 用例正文不自报跳过。路径解析、读回与失败分支仍由 test/daemon-token.test.ts 跨平台钉住。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { claimPersistedToken, persistToken } from "../../../../lib/daemon-token.ts";

describe("daemon token 的 POSIX 权限语义", () => {
  it("坏文件删不掉时交回候选值", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-token-locked-"));
    const locked = path.join(dir, "locked");
    try {
      mkdirSync(locked);
      const file = path.join(locked, "token");
      writeFileSync(file, "broken");
      chmodSync(locked, 0o500);
      const candidate = "g".repeat(48);
      assert.deepEqual(await claimPersistedToken(file, candidate), {
        token: candidate,
        owned: false,
      });
    } finally {
      chmodSync(locked, 0o700);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("文件权限是 0600", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-token-mode-"));
    const file = path.join(dir, "token");
    try {
      await persistToken(file, "b".repeat(48));
      assert.equal(statSync(file).mode.toString(8).slice(-3), "600");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
