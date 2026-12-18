// lib/zg-capabilities.ts 单元测试：help 文本解析、能力表、参数需求判定。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  NO_ZG_CAPABILITIES,
  ZG_INDEX_OPTION_FLAGS,
  parseZgIndexHelp,
  requestedIndexOptions,
} from "../lib/zg-capabilities.ts";

const HEAD_HELP = [
  "Usage:",
  "  zg --index [root] [options]",
  "",
  "Index options:",
  "  --index-dir <DIR>                 Save the full workspace storage directory",
  "  --rebuild                         Rebuild the existing index",
  "  --graph[=true|false]               Enable or disable graph indexing",
  "  --fts-lang <name>                  Expand an FTS language preset",
  "  --fts-tokenizer <name>             Native tokenizer name for this workspace",
  "  --fts-filter <filters>             Ordered comma-separated native filters",
  "  --no-auto-code-filter              Skip automatic insertion of the code filter",
  "  --fts-extra-params <json>           JSON object of analysis parameters; {} clears",
  "  --drop                            Permanently remove the workspace index",
  "  --mode <direct|server|auto>       Select indexing transport",
  "",
  "Existing data is not moved. Mentioning --index-dir in prose must not count.",
].join("\n");

const OLD_HELP = [
  "Usage:",
  "  zg --index [root] [options]",
  "",
  "Index options:",
  "  --rebuild                         Rebuild the existing index",
  "  --graph[=true|false]               Enable or disable graph indexing",
  "  --drop                            Permanently remove the workspace index",
  "  --mode <direct|server|auto>       Select indexing transport",
].join("\n");

describe("parseZgIndexHelp", () => {
  it("HEAD 帮助文本：六个新索引选项全部识别为支持", () => {
    assert.deepEqual(parseZgIndexHelp(HEAD_HELP), {
      indexDir: true,
      ftsLang: true,
      ftsTokenizer: true,
      ftsFilters: true,
      autoCodeFilter: true,
      ftsExtraParams: true,
    });
  });

  it("0.3.1 帮助文本与空串：全部判不支持（正文里提到的旗标不算证据）", () => {
    assert.deepEqual(parseZgIndexHelp(OLD_HELP), NO_ZG_CAPABILITIES);
    assert.deepEqual(parseZgIndexHelp(""), NO_ZG_CAPABILITIES);
  });

  it("行首旗标精确匹配：前缀相近的旗标不串名", () => {
    const caps = parseZgIndexHelp(
      "  --fts-filter-v2 <x>\n  --fts-extra-params-extra <y>\n  --fts-lang <name>\n",
    );
    assert.equal(caps.ftsFilters, false);
    assert.equal(caps.ftsExtraParams, false);
    assert.equal(caps.ftsLang, true);
  });

  it("能力键与旗标映射完整且互不重复", () => {
    const flags = Object.values(ZG_INDEX_OPTION_FLAGS);
    assert.equal(flags.length, 6);
    assert.equal(new Set(flags).size, flags.length);
  });
});

describe("requestedIndexOptions", () => {
  it("缺省/undefined/null 不触发；autoCodeFilter=true 不需要支持", () => {
    assert.deepEqual(requestedIndexOptions({}), []);
    assert.deepEqual(
      requestedIndexOptions({
        indexDir: null,
        ftsLang: undefined,
        autoCodeFilter: true,
      }),
      [],
    );
  });

  it("给出的键按固定顺序列出；autoCodeFilter=false 单独计入", () => {
    assert.deepEqual(
      requestedIndexOptions({
        ftsExtraParams: {},
        indexDir: "/store",
        autoCodeFilter: false,
        ftsFilters: [],
        ftsTokenizer: "jieba",
        ftsLang: "zh",
      }),
      ["indexDir", "ftsLang", "ftsTokenizer", "ftsFilters", "ftsExtraParams", "autoCodeFilter"],
    );
  });
});
