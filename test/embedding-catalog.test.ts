// lib/embedding-catalog.ts 单元测试：清单完整性 + 默认值 + 引用查找判据。
// 清单只有数据（引用/后端/维度）；候选的体积与语言规则是选型说明，留在
// lib/embedding-catalog.ts 的注释里——卡片 <select> 只渲染「引用（N维）」，
// 没有第二处需要翻译的地方，故这里不再对一张文案表配对。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  DEFAULT_EMBEDDING,
  DEFAULT_EMBEDDING_CATALOG,
  LOCAL_EMBEDDINGS,
  RELEASED_BASELINE_EMBEDDING_CATALOG,
  LOCAL_EMBEDDING_BACKENDS,
  REMOTE_EMBEDDING_CATALOG,
  embeddingReferenceAllowed,
  isCustomHttpEmbedding,
  isKnownEmbedding,
  isLocalEmbedding,
  isRemoteClassEmbedding,
  parseModelHelp,
  resolveEmbeddingCatalog,
} from "../lib/embedding-catalog.ts";

const VALID_BACKENDS = new Set<string>(LOCAL_EMBEDDING_BACKENDS);
/** 边界用例与快照共用同一串引用：字面量只写一次。 */
const POTION_CODE = "local/potion-code-16m-v2";
const POTION_MULTILINGUAL = "local/potion-multilingual-128m";
const CUSTOM_HTTP_REFERENCE = "http/private";
const QWEN3_EMBEDDING = "local/qwen3-embedding-0.6b";
const HEAD_LOCAL_REFERENCE = "local/embeddinggemma-2";
const FLASH_REFERENCE = "qwen/qwen3.7-text-embedding-flash";

describe("本地候选清单（LOCAL_EMBEDDINGS）", () => {
  it("候选集快照（数量与内容一起锁，红时 diff 直接点名增删/改名的那条）", () => {
    const [LLAMA_CPP, TRANSFORMERS_JS, MODEL2VEC, BEKKO] = LOCAL_EMBEDDING_BACKENDS;
    // 快照按 lib 清单原序逐条抄：reference/backend/dimension 三位对齐 zg catalog 实量。
    assert.deepEqual(
      LOCAL_EMBEDDINGS.map((entry) => [entry.reference, entry.backend, entry.dimension]),
      [
        [QWEN3_EMBEDDING, LLAMA_CPP, 1024],
        ["local/embeddinggemma-300m", LLAMA_CPP, 768],
        [HEAD_LOCAL_REFERENCE, LLAMA_CPP, 768],
        [POTION_CODE, MODEL2VEC, 256],
        [POTION_MULTILINGUAL, MODEL2VEC, 256],
        ["local/potion-retrieval-32m", MODEL2VEC, 512],
        ["local/bge-small-en-v1.5", TRANSFORMERS_JS, 384],
        ["local/all-minilm-l6-v2", TRANSFORMERS_JS, 384],
        ["local/multilingual-e5-small", TRANSFORMERS_JS, 384],
        ["local/jina-embeddings-v2-base-code", TRANSFORMERS_JS, 768],
        ["local/gte-modernbert-base", TRANSFORMERS_JS, 768],
        ["local/nomic-embed-text-v1.5", TRANSFORMERS_JS, 768],
        ["local/bekko-256-int8", BEKKO, 256],
      ],
      "清单与快照漂移：合法增删模型时请连同这条快照一起改——它是本仓与 zg catalog 对齐的门禁",
    );
  });

  it("reference 唯一", () => {
    const refs = LOCAL_EMBEDDINGS.map((entry) => entry.reference);
    assert.equal(new Set(refs).size, refs.length);
  });

  it("每个条目 backend 合法、维度与 zg catalog 逐条一致、reference 带 local/ 前缀", () => {
    for (const entry of LOCAL_EMBEDDINGS) {
      assert.ok(VALID_BACKENDS.has(entry.backend), `bad backend: ${entry.reference}`);
      // 维度只验 >0 时，把 1024 改成 1025 或把 all-minilm 写成 512 都照样绿——
      // 恰好漏掉这条门最该守的漂移；具体值已由上面的快照逐条钉死，这里保留
      // 「维度为正」作为形状兜底。
      assert.ok(entry.dimension > 0, `bad dimension: ${entry.reference}`);
      assert.ok(
        entry.reference.startsWith("local/"),
        `reference 必须 local/ 前缀: ${entry.reference}`,
      );
    }
  });
});

// 套件名写 DEFAULT_EMBEDDING 的**值**：与下面那条用例钉在同一个串上，值漂移时这里与
// 用例各红一次。（valid-title 只收字符串字面量，故引用常量而不是模板串。）
describe(`local/qwen3-embedding-0.6b`, () => {
  it("默认是本地最强 qwen3-embedding-0.6b", () => {
    assert.equal(DEFAULT_EMBEDDING, QWEN3_EMBEDDING);
  });

  it("默认值在候选清单中", () => {
    assert.ok(isLocalEmbedding(DEFAULT_EMBEDDING));
  });
});

describe("isLocalEmbedding", () => {
  it("候选内返回 true", () => {
    assert.ok(isLocalEmbedding("local/potion-code-16m-v2"));
    assert.ok(isLocalEmbedding("local/multilingual-e5-small"));
  });

  it("候选外返回 false", () => {
    assert.equal(isLocalEmbedding("qwen/text-embedding-v4"), false);
    assert.equal(isLocalEmbedding("local/nope"), false);
  });

  it("匹配语义：输入先 trim 再精确比对（大小写敏感、不做前缀匹配）", () => {
    const base = POTION_CODE;
    // 实现是 `reference.trim()` 后 ===：尾随空格命中是**设计内的宽容**（照抄引用常见），
    // 这里钉住的是这个语义而不是想象中的严格 ===；大小写与前缀仍须不命中。
    assert.equal(isLocalEmbedding(`${base} `), true, "尾随空格被 trim 后命中");
    assert.equal(isLocalEmbedding(base.toUpperCase()), false, "大小写变形不命中");
    assert.equal(isLocalEmbedding(`${base}-extra`), false, "仅前缀不命中");
  });
});

describe("低层默认目录", () => {
  it("只含已发布 0.3.1 的 12 个本地和 3 个远程模型，不含 HEAD-only 或 HTTP 放行", () => {
    assert.equal(DEFAULT_EMBEDDING_CATALOG, RELEASED_BASELINE_EMBEDDING_CATALOG);
    assert.equal(DEFAULT_EMBEDDING_CATALOG.local.length, 12);
    assert.equal(DEFAULT_EMBEDDING_CATALOG.remote.length, 3);
    assert.equal(DEFAULT_EMBEDDING_CATALOG.customHttpModels, false);
    assert.equal(
      DEFAULT_EMBEDDING_CATALOG.local.some((entry) => entry.reference === HEAD_LOCAL_REFERENCE),
      false,
    );
    assert.equal(
      DEFAULT_EMBEDDING_CATALOG.remote.some((entry) => entry.reference === FLASH_REFERENCE),
      false,
    );
    assert.equal(
      embeddingReferenceAllowed(CUSTOM_HTTP_REFERENCE, DEFAULT_EMBEDDING_CATALOG, true),
      false,
    );
    assert.equal(
      embeddingReferenceAllowed(QWEN3_EMBEDDING, DEFAULT_EMBEDDING_CATALOG, false),
      true,
    );
  });
});

describe("远程候选清单（HEAD 新增 flash）", () => {
  it("原始数据保留 flash 与 headOnly 标记；0.3.1 基线目录不暴露它", () => {
    assert.deepEqual(
      REMOTE_EMBEDDING_CATALOG.find((entry) => entry.reference === FLASH_REFERENCE),
      { reference: FLASH_REFERENCE, dimension: 1024, headOnly: true },
    );
    assert.equal(isKnownEmbedding(FLASH_REFERENCE), true);
    assert.equal(
      RELEASED_BASELINE_EMBEDDING_CATALOG.remote.some(
        (entry) => entry.reference === FLASH_REFERENCE,
      ),
      false,
    );
  });

  it("help 实际列出时按 zg 输出过滤；未列出的 HEAD 模型不进入目录", () => {
    const help = [
      "Models available in this build:",
      `  ${QWEN3_EMBEDDING}    1024`,
      "  qwen/qwen3.7-text-embedding-flash    1024",
    ].join("\n");
    const parsed = parseModelHelp(help);
    assert.equal(parsed.references.includes(FLASH_REFERENCE), true);
    const catalog = resolveEmbeddingCatalog({
      version: { major: 0, minor: 3, patch: 1 },
      modelHelp: help,
    });
    assert.equal(catalog.helpParsed, true);
    assert.equal(catalog.source, "zg-help");
    assert.equal(
      catalog.remote.some((entry) => entry.reference === FLASH_REFERENCE),
      true,
    );
  });

  it("0.3.1 实际帮助不含 HEAD 模型时，即使版本门为 0.3.1 也只放行帮助中的目录", () => {
    const actualHelp = [
      "Supported text embedding models (one per workspace):",
      "  MODEL                               RUNTIME  INPUT       DIMS  TOKENS  BACKEND",
      "  ----------------------------------  -------  ----------  ----  ------  ---------------",
      "  local/all-minilm-l6-v2              local    text         384     256  transformers",
      "  local/bekko-256-int8                local    text         256   32768  bekko",
      "  local/bge-small-en-v1.5             local    text         384     512  transformers",
      "  local/embeddinggemma-300m           local    text         768    2048  llama-cpp",
      "  local/gte-modernbert-base           local    text         768    8192  transformers",
      "  local/jina-embeddings-v2-base-code  local    text         768    8192  transformers",
      "  local/multilingual-e5-small         local    text         384     512  transformers",
      "  local/nomic-embed-text-v1.5         local    text         768    8192  transformers",
      "  local/potion-code-16m-v2            local    text         256    1024  model2vec",
      "  local/potion-multilingual-128m      local    text         256    1024  model2vec",
      "  local/potion-retrieval-32m           local    text         512    1024  model2vec",
      "  local/qwen3-embedding-0.6b          local    text        1024    8192  llama-cpp",
      "  qwen/qwen3-vl-embedding             remote   text        2560   32000  qwen",
      "  qwen/qwen3.7-text-embedding         remote   text        1024  128000  qwen",
      "  qwen/text-embedding-v4              remote   text        1024    8192  qwen",
    ].join("\n");

    const parsed = parseModelHelp(actualHelp);
    assert.equal(parsed.references.length, 15);
    assert.equal(parsed.references.includes("MODEL"), false);

    const catalog = resolveEmbeddingCatalog({
      version: { major: 0, minor: 3, patch: 1 },
      modelHelp: actualHelp,
    });
    assert.equal(catalog.source, "zg-help");
    assert.equal(catalog.local.length, 12);
    assert.equal(catalog.remote.length, 3);
    assert.equal(catalog.customHttpModels, false);
    assert.equal(
      catalog.local.some((entry) => entry.reference === HEAD_LOCAL_REFERENCE),
      false,
    );
    assert.equal(
      catalog.remote.some((entry) => entry.reference === FLASH_REFERENCE),
      false,
    );
  });

  it("版本表与实验开关决定 http 自定义模型；远程授权仍独立生效", () => {
    const baseline = resolveEmbeddingCatalog({ version: { major: 0, minor: 3, patch: 1 } });
    assert.equal(baseline.customHttpModels, false);
    assert.equal(
      embeddingReferenceAllowed(DEFAULT_EMBEDDING, baseline, false),
      true,
      "目录内本地模型不要求远程授权",
    );
    assert.equal(embeddingReferenceAllowed(CUSTOM_HTTP_REFERENCE, baseline, true), false);

    const experimental = resolveEmbeddingCatalog({
      version: { major: 0, minor: 3, patch: 1 },
      experimentalHeadCli: true,
    });
    assert.equal(experimental.customHttpModels, true);
    assert.equal(experimental.source, "experimental-override");
    assert.equal(embeddingReferenceAllowed(CUSTOM_HTTP_REFERENCE, experimental, false), false);
    assert.equal(embeddingReferenceAllowed(CUSTOM_HTTP_REFERENCE, experimental, true), true);

    const newer = resolveEmbeddingCatalog({ version: { major: 0, minor: 3, patch: 2 } });
    assert.equal(newer.customHttpModels, true);
    assert.equal(
      newer.remote.some((entry) => entry.reference === FLASH_REFERENCE),
      true,
    );
  });
});

describe("自定义 http/<名称> 远程引用", () => {
  it("形状合法时命中（trim 后精确匹配），并归入远程类需要 allowRemoteEmbedding", () => {
    for (const reference of [
      CUSTOM_HTTP_REFERENCE,
      "http/my-model_1.0",
      ` ${CUSTOM_HTTP_REFERENCE} `,
    ]) {
      assert.equal(isCustomHttpEmbedding(reference), true, reference);
      assert.equal(isRemoteClassEmbedding(reference), true, reference);
      assert.equal(isKnownEmbedding(reference), false, "自定义模型不在内置清单内");
    }
  });

  it("纯数字的维度/说明列和表头不会被误判成模型引用", () => {
    const parsed = parseModelHelp(
      [
        "Models available in this build:",
        "  MODEL                               RUNTIME  DIMS",
        "  ----------------------------------  -------  ----",
        `  ${QWEN3_EMBEDDING}    local    1024`,
        "  123    dimensions",
      ].join("\n"),
    );
    assert.deepEqual(parsed.references, [QWEN3_EMBEDDING]);
  });

  it("非法形状不命中（空名、多段路径、非法字符、其它 provider）", () => {
    for (const reference of [
      "http/",
      "http/a/b",
      "http/bad name",
      "http/名字",
      "https/private",
      "evil/http://attacker/x",
      "local/private",
      "",
    ]) {
      assert.equal(isCustomHttpEmbedding(reference), false, reference);
    }
  });
});
