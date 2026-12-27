// lib/zg-status.ts 的单元测试：status 文本 / MCP JSON 里的实际 indexVersion 与重建信号。
// 不猜 zg 发布版本；上游字段形状以 rust/crates/zg-cli/src/status.rs、
// zg-engine/src/workspace/manifest.rs、zg-transport-mcp/src/lib.rs 为准。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { parseZgStatusOutput, statusRequiresRebuild } from "../lib/zg-status.ts";

describe("parseZgStatusOutput", () => {
  it("空输出与非字符串不抛错，且不编造版本", () => {
    assert.deepEqual(parseZgStatusOutput(""), {
      indexVersion: undefined,
      rebuildRequired: false,
      unsupportedVersion: undefined,
    });
    // type-escape: 故意传入非字符串，验证运行时防御分支；公开签名只接受 string。
    // @ts-expect-error 运行时防御：调用方理论上只传 string
    assert.equal(statusRequiresRebuild(parseZgStatusOutput(undefined)), false);
  });

  it("普通就绪报告没有重建信号时返回空事实（CLI 文本不打印数字版本）", () => {
    const text = ["Workspace: /ws", "Status: Ready", "Coverage: 100.0%", "Files indexed: 42"].join(
      "\n",
    );
    const parsed = parseZgStatusOutput(text);
    assert.equal(parsed.indexVersion, undefined);
    assert.equal(parsed.rebuildRequired, false);
    assert.equal(parsed.unsupportedVersion, undefined);
    assert.equal(statusRequiresRebuild(parsed), false);
  });

  it("cli 覆盖率行的 rebuild required 标记判为需要重建（0.3.1 缺索引数据也这样报）", () => {
    const parsed = parseZgStatusOutput("Coverage: Unavailable (rebuild required)");
    assert.equal(parsed.rebuildRequired, true);
    assert.equal(parsed.indexVersion, undefined);
    assert.equal(parsed.unsupportedVersion, undefined);
  });

  it("兼容下划线与驼峰枚举形式（MCP status 序列化）", () => {
    for (const text of [
      '{"index_status":"rebuild_required"}',
      '{"indexStatus":"rebuildRequired"}',
      "status=rebuild_required",
    ]) {
      assert.equal(parseZgStatusOutput(text).rebuildRequired, true, text);
    }
  });

  it("版本不匹配错误给出实际/期望版本，并据此判定重建", () => {
    const text = [
      "Error[ZG.ENGINE.INDEX_INCOMPATIBLE]: unsupported index version 2; expected 3",
      "Help: rebuild the index with zg index --rebuild",
    ].join("\n");
    const parsed = parseZgStatusOutput(text);
    assert.equal(parsed.rebuildRequired, true);
    assert.deepEqual(parsed.unsupportedVersion, { actual: 2, expected: 3 });
    // 错误里的实际版本同时作为 indexVersion 暴露，供解释文案使用。
    assert.equal(parsed.indexVersion, 2);
  });

  it("zg 0.3.1 的旧 manifestVersion 普通状态不打印版本，--debug 诊断给出 1→2", () => {
    const normal = [
      "Coverage    Unavailable (rebuild required)",
      "",
      "Embedding   Not configured",
      "FTS         Not configured",
      "",
      "Storage     .zvec-grep/index",
    ].join("\n");
    const normalParsed = parseZgStatusOutput(normal);
    assert.equal(normalParsed.rebuildRequired, true);
    assert.equal(normalParsed.indexVersion, undefined);
    assert.equal(normalParsed.unsupportedVersion, undefined);

    const debug = [
      "Status diagnostics: {",
      '  "state": "rebuild_required",',
      '  "compatibility": {',
      '    "status": "rebuild_required",',
      '    "actual_version": 1,',
      '    "expected_version": 2,',
      '    "reason": "unsupported index version 1; expected 2"',
      "  }",
      "}",
    ].join("\n");
    const debugParsed = parseZgStatusOutput(debug);
    assert.equal(debugParsed.rebuildRequired, true);
    assert.equal(debugParsed.indexVersion, 1);
    assert.deepEqual(debugParsed.unsupportedVersion, { actual: 1, expected: 2 });
  });

  it("mcp JSON 的 snake_case index_version 与嵌套 index 对象可解析", () => {
    const flat = parseZgStatusOutput(JSON.stringify({ status: "ready", index_version: 3 }));
    assert.equal(flat.indexVersion, 3);
    assert.equal(flat.rebuildRequired, false);

    const nested = parseZgStatusOutput(
      JSON.stringify({ workspace: { index: { indexVersion: 2 } } }),
    );
    assert.equal(nested.indexVersion, 2);
  });

  it("磁盘清单的驼峰键在 status JSON 中同样识别", () => {
    const parsed = parseZgStatusOutput(JSON.stringify({ indexVersion: 3 }));
    assert.equal(parsed.indexVersion, 3);
  });

  it("非法 JSON 回落为文本解析，不影响错误文案识别", () => {
    const text = "not json\nunsupported index version 1; expected 2";
    const parsed = parseZgStatusOutput(text);
    assert.equal(parsed.indexVersion, 1);
    assert.equal(parsed.rebuildRequired, true);
  });

  it("非法版本数字（负数/小数/字符串）不被当成有效 indexVersion", () => {
    const parsed = parseZgStatusOutput(JSON.stringify({ index_version: -1 }));
    assert.equal(parsed.indexVersion, undefined);
    assert.equal(parsed.rebuildRequired, false);

    const decimal = parseZgStatusOutput(JSON.stringify({ indexVersion: 2.5 }));
    assert.equal(decimal.indexVersion, undefined);
  });

  it("JSON 里的布尔/数组/字符串等非记录形状不抛错", () => {
    for (const text of ["[1,2,3]", '"hello"', "true", "42", "null"]) {
      const parsed = parseZgStatusOutput(text);
      assert.equal(parsed.rebuildRequired, false, text);
      assert.equal(parsed.indexVersion, undefined, text);
    }
  });
});
