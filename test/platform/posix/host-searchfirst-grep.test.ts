// search-first 门禁对**原生 grep 工具**的拦截（bash 的 grep/rg 那几档留在 test/host.test.ts）。
//
// 为什么单独成文件：这条判据比对的是会话 cwd 与参数里 path 的「同一处」关系，而它的夹具
// 走 POSIX 字形（/tmp/... 与 /ws）——win32 的盘符/反斜杠方言由 test/win32-paths.test.ts 钉，
// 在这个文件里再跑一遍只是在验证另一套路径解析，与「原生 grep 同不同样被拦」无关。
// 前置放在配置层（vitest.config.ts 按平台谓词把 test/platform/posix/** 移出收集面），
// 用例正文不自报跳过：「没跑」与「跑了并跳过」是两种读数。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { applyTo, guardOf, makeCtx, makeIndexed, tempDir } from "../../host-harness.ts";

/** 起一个已建索引的工作区并 apply 一次：返回门禁与「本会话 cwd 就在这个工作区」的执行面。 */
function setup(): {
  guard: ReturnType<typeof guardOf>;
  agent: (id?: string | number) => {
    session: { id: string | number; header: { cwd: string } };
  };
} {
  const root = tempDir("zvec-grep-gate-grep-");
  makeIndexed(root);
  const ctx = makeCtx();
  applyTo(ctx);
  const agent = (
    id: string | number = "sess-1",
  ): { session: { id: string | number; header: { cwd: string } } } => ({
    session: { id, header: { cwd: root } },
  });
  return { guard: guardOf(ctx), agent };
}

describe("search-first 门禁：原生 grep 工具", () => {
  it("原生 grep 工具同样拦截；path 指向工作区外放行", () => {
    const { guard, agent } = setup();
    assert.notEqual(
      guard({ name: "grep", arguments: { pattern: "foo" }, agent: agent() }),
      undefined,
      "缺省 path 就是搜整个会话工作区，已建索引未 zg_search ⇒ 拦",
    );
    assert.equal(
      guard({
        name: "grep",
        arguments: { pattern: "foo", path: "/tmp/elsewhere" },
        agent: agent(),
      }),
      undefined,
      "path 指向工作区之外：那棵树没有本包索引，不算检索已建索引的工作区",
    );
    // path 非字符串按「缺省=搜整个工作区」处理 → 仍拦
    assert.notEqual(
      guard({ name: "grep", arguments: { pattern: "foo", path: 42 }, agent: agent() }),
      undefined,
    );
  });
});
