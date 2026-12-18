// shq 经真 POSIX shell 的往返（转义唯一性的现实验证）。
//
// 为什么单独成文件：转义器打给 `bash -c` 走单引号语义，Windows 的 cmd.exe 不是引号语义同族
// ⇒ 真 shell oracle 只在 POSIX 上成立。这条前置放在配置层（vitest.config.ts 按平台谓词把
// test/platform/posix/** 移出收集面），用例正文不自报跳过：「没跑」与「跑了并跳过」是两种读数。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import type { ChildProcess } from "node:child_process";
import type { Readable } from "node:stream";
import { assert as fcAssert, property as fcProperty, string as fcString } from "fast-check";

import { shq } from "../../../lib/argv-guard.ts";

/** 读完一路流（空流端视为空串），同 test/e2e/zg-cli.test.ts 的手法。 */
async function drain(stream: Readable | null): Promise<string> {
  if (stream === null) {
    return "";
  }
  let text = "";
  for await (const chunk of stream) {
    text += String(chunk);
  }
  return text;
}

/** 跑一条 bash 命令取 stdout（非零退出即抛：oracle 只认成功还原）。 */
async function runBash(command: string): Promise<string> {
  const child: ChildProcess = execFile("bash", ["-c", command], { encoding: "utf8" });
  const [stdout] = await Promise.all([drain(child.stdout), once(child, "close")]);
  return stdout;
}

describe("shq 经真 POSIX shell 的往返（转义唯一性的现实验证）", () => {
  it("任意不含 NUL/孤立代理项的串，shq 后经 bash 原样还原", async () => {
    await fcAssert(
      fcProperty(
        fcString({ maxLength: 60 }).filter(
          (content) => !content.includes("\u0000") && content.isWellFormed(),
        ),
        async (content) => {
          const command = `printf '%s' ${shq(content)}`;
          const restored = await runBash(command);
          assert.equal(restored, content, JSON.stringify({ content, command }));
        },
      ),
      { numRuns: 25 },
    );
  });
});
