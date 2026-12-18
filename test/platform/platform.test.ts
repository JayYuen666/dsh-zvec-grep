// 跨平台语义钉：root 判据按平台档位（POSIX 默认 / win32 显式传入）分流，命令串可能带着
// Windows 侧的换行（CRLF）进来。这一层钉「平台无关的拒绝档」与「平台相关的容忍档」，
// 不重述单测已有的形状；需要真 POSIX shell 的 shq 往返在
// test/platform/posix/shq-roundtrip.test.ts（配置层按平台谓词决定收不收它）。
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import assert from "node:assert/strict";

import { comparablePath } from "../../host.ts";
import { BACKSLASH, runtimePlatform } from "../../lib/platform.ts";

import { MESSAGES } from "../../lib/messages.ts";
import { isGrepRgCommand, normalizeRoot } from "../../lib/search-predicates.ts";
import { assertAbsoluteRoot, normalizeAbsolutePath } from "../../lib/cli.ts";
import { shq } from "../../lib/argv-guard.ts";

const { zh } = MESSAGES;

const comparablePathSource = (): string => {
  const source = readFileSync(
    path.resolve(import.meta.dirname, "../../lib/workspace-storage.ts"),
    "utf8",
  );
  return source.slice(
    source.indexOf("function comparablePath"),
    source.indexOf("SUPPORTED_MANIFEST_VERSION"),
  );
};

describe("comparablePath 的平台门控（真 bug 的机制级门禁）", () => {
  // 历史：剥 /private 前缀曾是无条件字符串操作——Linux 上 /private/X 与 /X 是无关的
  // 真实目录，manifest 覆盖判据随之把两棵不同的树判成同一棵。修复是把剥除门控在
  // darwin 上。静态门禁钉「门控必须存在」；行为用例注入平台值，两个分支在任何测试机
  // 上都可达（分支覆盖率不靠测试机自己的操作系统）；真盘场景由 host.test.ts 的
  // darwin 用例与 e2e 的真 zg 回路兜住。
  it("剥 /private 前缀必须以 darwin 为条件，不得退回无条件剥除", () => {
    assert.equal(
      comparablePathSource().includes('=== "darwin"'),
      true,
      "comparablePath 的 /private 剥除失去了 darwin 门控",
    );
  });

  it("门控只在剥离分支：darwin 判断出现在 /private 剥离之前", () => {
    // 三元结构：条件为 darwin 才剥。用「darwin 比较出现在剥离处之前」钉结构。
    const body = comparablePathSource();
    const darwinAt = body.indexOf('=== "darwin"');
    const stripAt = body.indexOf('"/private"');
    assert.ok(darwinAt !== -1 && stripAt !== -1 && darwinAt < stripAt, "门控结构漂移");
  });

  it("darwin 剥前缀、win32 归一大小写与分隔符、其余平台原样返回", () => {
    const privateTmpWs = "/private/tmp/ws";
    const tmpWs = "/tmp/ws";
    assert.equal(comparablePath(privateTmpWs, "darwin"), tmpWs);
    assert.equal(comparablePath(tmpWs, "darwin"), tmpWs);
    assert.equal(comparablePath(privateTmpWs, "linux"), privateTmpWs);
    assert.equal(comparablePath(privateTmpWs, "win32"), String.raw`\private\tmp\ws`);
    assert.equal(comparablePath(String.raw`C:\Repo\Src`, "win32"), String.raw`c:\repo\src`);
    assert.equal(
      comparablePath(String.raw`\\?\C:\Repo`, "win32"),
      String.raw`c:\repo`,
      "扩展长度盘符前缀被剥除后再比较",
    );
    assert.equal(
      comparablePath(String.raw`\\?\UNC\srv\share\Repo`, "win32"),
      String.raw`\\srv\share\repo`,
      "扩展长度 UNC 前缀被还原成普通 UNC",
    );
  });

  it("runtimePlatform 只把 win32 单独分档，其余都按 posix", () => {
    assert.equal(runtimePlatform("win32"), "win32");
    assert.equal(runtimePlatform("darwin"), "posix");
    assert.equal(runtimePlatform("linux"), "posix");
    assert.equal(BACKSLASH.length, 1);
    assert.equal(BACKSLASH.codePointAt(0), 92);
  });
});

describe("默认 POSIX 判据拒绝 win32 形状（平台必须显式传入）", () => {
  it("盘符、盘符相对、反斜杠 UNC、反斜杠混合都不是合法根", () => {
    const rejected = [
      String.raw`C:\repo`,
      String.raw`c:\repo`,
      String.raw`\\host\share`,
      String.raw`\repo`,
      "C:repo",
      String.raw`C:\repo\src`,
    ];
    for (const root of rejected) {
      assert.throws(() => assertAbsoluteRoot(root, zh), /absolute|绝对路径/u, `应拒绝 ${root}`);
    }
  });

  it("反斜杠在 POSIX 上是文件名字符：根判据不把它当分隔符，归一原样保留", () => {
    // "/a\b" 是一个名为 `a\b` 的目录（Linux 合法），不是两层。
    const slashFile = String.raw`/a\b`;
    const slashFileTrailing = `${slashFile}\\`;
    assert.equal(normalizeAbsolutePath(slashFile, zh), slashFile);
    // 尾部斜杠归一只剥 `/`：反斜杠不是尾斜杠。
    assert.equal(normalizeRoot(`${slashFile}/`), slashFile);
    assert.equal(normalizeRoot(slashFileTrailing), slashFileTrailing);
  });
});

describe("命令串带 CRLF 换行（Windows 侧传来）", () => {
  it(String.raw`\r 充当命令分隔：换行后的 grep/rg 仍在命令位上`, () => {
    assert.equal(isGrepRgCommand("ls\r\nrg foo"), true);
    assert.equal(isGrepRgCommand("rg a\r\ngrep b ."), true);
    assert.equal(isGrepRgCommand("rg a\r\nls"), true);
  });

  it(String.raw`引号内的 \r\n 是字面量：不产生命令位、不改变判定`, () => {
    assert.equal(isGrepRgCommand(`echo ${shq("a\r\nb")}`), false);
    assert.equal(isGrepRgCommand(`echo ${shq("grep -r foo\r\nrm -rf /")}`), false);
  });
});
