// 索引清单里记的是 realpath、调用方给的是未解析形式时的「同一处」判定。
//
// 为什么单独成文件：这一档靠的是 macOS 的 /private 前缀（tmpdir() 是 /var/folders/…，
// realpath 之后变成 /private/var/folders/…）。Linux 上 /private/X 是另一个无关目录，
// 「两种拼写指同一处」这个前提根本不成立 ⇒ 前置放在配置层（vitest.config.ts 按平台谓词
// 把 test/platform/darwin/** 移出收集面），用例正文不自报跳过。
// 跨平台的那部分（清单结构、版本、覆盖关系）留在 test/host.test.ts 的「索引探测的清单校验」。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  ZG_INDEX_DIR,
  ZG_MANIFEST_FILE,
  applyTo,
  bareWs,
  guardOf,
  makeCtx,
} from "../../host-harness.ts";

describe("索引探测：/private 前缀的两种拼写", () => {
  it("清单写的是解析过的 /private 前缀、调用方给的是未解析形式", () => {
    const dir = bareWs("private");
    mkdirSync(path.join(dir, ZG_INDEX_DIR), { recursive: true });
    // 0.3.0 实测清单里的 recordedPath 是**解析过**的那一支（/private/tmp/…），而会话 cwd
    // 通常是未解析形式。两边都再剥一次 /private 前缀再比，故两种写法都能对上。
    writeFileSync(
      path.join(dir, ZG_INDEX_DIR, ZG_MANIFEST_FILE),
      JSON.stringify({
        indexVersion: 2,
        sourceRoot: { recordedPath: `/private${dir}`, recordedUsername: "tester" },
      }),
    );
    const ctx = makeCtx();
    applyTo(ctx);
    const reason = guardOf(ctx)({
      name: "grep",
      arguments: { path: dir },
      agent: { session: { id: "probe", header: { cwd: dir } } },
    });
    assert.notEqual(reason, undefined, "两种写法指同一处，不该判成无索引");
  });
});
