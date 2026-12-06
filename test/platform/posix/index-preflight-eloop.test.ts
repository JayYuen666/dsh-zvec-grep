// 符号链接环（ELOOP）在真盘上的那一条：环境类故障必须原样上抛，不被说成「文件不可用」。
//
// 为什么单独成文件：ELOOP 要靠真符号链接造出来，而 Windows 上造它的前提（开发者模式/管理员
// 权限）不成立 ⇒ 这条前置放在配置层（vitest.config.ts 按平台谓词把 test/platform/posix/**
// 移出收集面），用例正文不自报跳过。
import { afterEach, describe, it } from "vitest";
import assert from "node:assert/strict";
import { accessSync, constants, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { assertIgnoreFilesExist } from "../../../lib/index-preflight.ts";
import { MESSAGES } from "../../../lib/messages.ts";

const zhMessages = MESSAGES.zh;

/** 本轮建过的临时工作区；由本组 `afterEach` 逐个删掉（自指软链留着会让后续扫描多走冤枉路）。 */
const created: string[] = [];

/** 每个用例一座临时工作区（登记进 `created`，由 afterEach 负责回收）。 */
function workspace(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "zg-preflight-eloop-"));
  created.push(dir);
  return dir;
}

/** 跑一次并交回落下来的错误；没抛就是 undefined。 */
function thrownBy(run: () => void): unknown {
  let thrown: unknown;
  try {
    run();
  } catch (error) {
    thrown = error;
  }
  return thrown;
}

describe("符号链接环（环境类故障）", () => {
  // hook 挂在 describe 里：它只服务本组用例（vitest 的 require-top-level-describe 要求
  // 用例与 hook 都落在 describe 内，顶层 afterEach 会被判成无主回收）。
  afterEach(() => {
    for (const dir of created.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("环境类故障（符号链接环 ELOOP）原样上抛，不被说成「文件不可用」", () => {
    // 自指软链让 accessSync 以 ELOOP 失败：把 fd 耗尽、符号链接成环这类与用户输入无关的
    // 故障归并进「请给一个真实存在的文件」，会把排查引向错误的方向。
    // 标题、断言与「前置确认」都从 test/index-preflight.test.ts 原样搬来，未放宽。
    const root = workspace();
    symlinkSync("loop", path.join(root, "loop"));
    const probe = path.join(root, "loop");
    assert.throws(
      () => {
        accessSync(probe, constants.R_OK);
      },
      (error: unknown) => (error as { code?: string }).code === "ELOOP",
      "前置确认：夹具真的以 ELOOP 失败",
    );
    const thrown = thrownBy(() => {
      assertIgnoreFilesExist({ root, ignoreFiles: ["loop"] }, root, zhMessages);
    });
    assert.ok(thrown !== undefined, "ELOOP 必须上抛，而不是被归进「文件不可用」");
    assert.equal((thrown as { code?: string }).code, "ELOOP");
  });
});
