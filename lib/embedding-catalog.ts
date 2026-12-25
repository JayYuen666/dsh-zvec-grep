// lib/embedding-catalog.ts —— embedding 候选清单（本地 + 远程两组）。
// 数据源：zvec-grep 0.3.1 的模型目录（`zg --help models` 现量）加未发布 HEAD 新增的两项
// （`local/embeddinggemma-2` 与 `qwen/qwen3.7-text-embedding-flash`，同 `models/catalog/entries.rs`）。
// 静态全表包含 13 个本地、4 个远程条目，其中各有一个 HEAD-only；运行时可用目录由
// resolveEmbeddingCatalog 过滤，0.3.1 保守基线只有 12 个本地和 3 个远程。
// 本地组取 provider === 'local' 的条目（引用、后端、维度三列与上游目录逐条核对一致）；
// 远程组取 provider === 'remote'/qwen 的条目（引用与维度同源核对），另有全局配置
// `models["http/<名称>"]` 定义的自定义远程模型（引用形如 `http/<名称>`，不经本清单枚举）。
// 这是卡片的单一数据源：host.ts（默认值校验）
// 与 src/client-entry.ts（<select> 候选）都从这里取；zg 自身在 index 时还会
// 二次校验，未知引用会拒绝，双保险。
//
import type { ZgVersion } from "./zg-version.ts";
import { versionAtLeast } from "./zg-version.ts";

// 本文件只有**数据与纯解析**：模型引用、后端枚举、维度、版本能力过滤。卡片的 <select>
// 只渲染这三位的投影（引用 + 维度，见 src/client-entry.ts），所以「哪档模型多大、要什么
// 后端」是**选型说明**而不是文案：它写在下面的分组注释里，不另立一张没有消费者的双语字典。
//
// 版本能力分层（2026-12 核对）：`zg --help models` 现量的 0.3.1 目录是 12 个本地 +
// 3 个远程；`local/embeddinggemma-2`、`qwen/qwen3.7-text-embedding-flash` 与运行时
// `http/<名称>` 自定义模型是 0.3.1 之后才合入的 HEAD 能力（http 见上游提交 e0c09420，
// 未进入 v0.3.1）。静态全表仍是「已知引用闭集」，但**卡片与命令构造是否放行**由
// `resolveEmbeddingCatalog` 按实际帮助输出、已发布版本表与显式实验开关决定；不能把 HEAD
// 条目直接暴露给本机 0.3.1。`isKnownEmbedding` 只表示引用属于记录过的内置模型，不表示
// 当前版本、实际帮助或部署开关已授权使用。

/** 本地后端白名单（单一来源）：联合类型由它推导，测试与运行时判据共用同一份。 */

export const LOCAL_EMBEDDING_BACKENDS = [
  "llama-cpp",
  "transformers-js",
  "model2vec",
  "bekko",
] as const;
export type LocalEmbeddingBackend = (typeof LOCAL_EMBEDDING_BACKENDS)[number];

/** 字段全 readonly：候选清单是不可变数据，消费者改写条目会造出「卡片显示的维度与
 *  zg 实际索引维度不一致」这类无报错的漂移，约束必须落在类型上。 */
export interface LocalEmbeddingOption {
  readonly reference: string;
  readonly backend: LocalEmbeddingBackend;
  readonly dimension: number;
  /** 仅存在于未发布 HEAD、0.3.1 帮助目录里没有的模型；默认版本表会过滤，实际帮助命中时可暴露。 */
  readonly headOnly?: true;
}

/** 默认模型：本地最强（1024 维 / 8192 上下文 / 中英通用），约 640MB 一次性下载。 */
export const DEFAULT_EMBEDDING = "local/qwen3-embedding-0.6b";

/**
 * transformers.js 后端的 id。清单里 384/768 维的那批纯 JS ONNX 小模型都挂这一档，
 * 故取值归一处；带 `LocalEmbeddingBackend` 标注，枚举成员改名时这里当场编译红，
 * 而不是静默产出一个不在联合里的字符串。
 */
const TRANSFORMERS_JS_BACKEND: LocalEmbeddingBackend = "transformers-js";

/**
 * 本地候选清单，按后端分四档（体积/语言规则，清单与 zg 0.3.1 及 HEAD 的 `zg --help models` 现量核对）：
 *   - llama-cpp：qwen3-embedding-0.6b 约 640MB（本包默认）、
 *     embeddinggemma-300m 约 300MB（英文）、embeddinggemma-2（768 维、8192 上下文，HEAD 新增）
 *     ——都要原生件，Metal 加速由 zg 侧 device=auto 试；
 *   - model2vec：potion-code-16m-v2 约 32MB（代码专用、最轻最快）、potion-multilingual-128m
 *     （多语言轻量）、potion-retrieval-32m（通用检索）——纯 JS worker，零原生依赖；
 *   - transformers-js：其余 ONNX 小模型，384 维那批是英文/多语言轻量档，768 维那批里
 *     jina 面向代码、gte/nomic 面向 8192 长文；
 *   - bekko：bekko-256-int8 约 52MB 的 256 维 int8 ONNX 模型，长上下文（32768 tokens），
 *     面向纯文本工作区的轻量本地方案。
 */
const EMBEDDINGS: LocalEmbeddingOption[] = [
  {
    reference: "local/qwen3-embedding-0.6b",
    backend: "llama-cpp",
    dimension: 1024,
  },
  {
    reference: "local/embeddinggemma-300m",
    backend: "llama-cpp",
    dimension: 768,
  },
  {
    reference: "local/embeddinggemma-2",
    backend: "llama-cpp",
    dimension: 768,
    headOnly: true,
  },
  {
    reference: "local/potion-code-16m-v2",
    backend: "model2vec",
    dimension: 256,
  },
  {
    reference: "local/potion-multilingual-128m",
    backend: "model2vec",
    dimension: 256,
  },
  {
    reference: "local/potion-retrieval-32m",
    backend: "model2vec",
    dimension: 512,
  },
  {
    reference: "local/bge-small-en-v1.5",
    backend: TRANSFORMERS_JS_BACKEND,
    dimension: 384,
  },
  {
    reference: "local/all-minilm-l6-v2",
    backend: TRANSFORMERS_JS_BACKEND,
    dimension: 384,
  },
  {
    reference: "local/multilingual-e5-small",
    backend: TRANSFORMERS_JS_BACKEND,
    dimension: 384,
  },
  {
    reference: "local/jina-embeddings-v2-base-code",
    backend: TRANSFORMERS_JS_BACKEND,
    dimension: 768,
  },
  {
    reference: "local/gte-modernbert-base",
    backend: TRANSFORMERS_JS_BACKEND,
    dimension: 768,
  },
  {
    reference: "local/nomic-embed-text-v1.5",
    backend: TRANSFORMERS_JS_BACKEND,
    dimension: 768,
  },
  {
    reference: "local/bekko-256-int8",
    backend: "bekko",
    dimension: 256,
  },
];

export const LOCAL_EMBEDDINGS: readonly LocalEmbeddingOption[] = Object.freeze(
  EMBEDDINGS.map((entry) => Object.freeze(entry)),
);

export function isLocalEmbedding(reference: string): boolean {
  const normalized = reference.trim();
  return LOCAL_EMBEDDINGS.some((entry) => entry.reference === normalized);
}

/**
 * 远程 embedding 候选清单（0.3.0 的三个 qwen 远程模型加 HEAD 新增的 flash，`zg --help models` 现量）。
 * 远程模型的语义与本地完全不同：索引/查询向量会把**工作区内容**送到上游端点，因此本包
 * 对它有三道独立的闸（见 lib/cli.ts 的 indexEmbedding 与 host.ts 的 allowRemoteEmbedding）：
 * 部署配置显式开放 + 命令带 `--allow-remote`（或用户预先 `zg --auth grant` 持久授权）+
 * 凭据只走环境变量。清单收进来的意义是「开放后能选哪些」是**闭集**——`allowRemote=true`
 * 放行的是这张清单与形如 `http/<名称>` 的自定义远程模型（需在 zg 全局 config.json 的
 * `models["http/<名称>"]` 定义），不是任意前缀的引用（`evil/http://attacker/x` 这类值在
 * 任何开关下都不放行）。
 */
/** 远程条目（维度与 token 上限取自上游帮助的 DIMS/TOKENS 两列）。 */
export interface RemoteEmbeddingOption {
  readonly reference: string;
  readonly dimension: number;
  /** 同 LocalEmbeddingOption.headOnly：0.3.1 远程目录之外的 HEAD 条目。 */
  readonly headOnly?: true;
}

const REMOTE_EMBEDDINGS: RemoteEmbeddingOption[] = [
  { reference: "qwen/qwen3-vl-embedding", dimension: 2560 },
  { reference: "qwen/qwen3.7-text-embedding", dimension: 1024 },
  {
    reference: "qwen/qwen3.7-text-embedding-flash",
    dimension: 1024,
    headOnly: true,
  },
  { reference: "qwen/text-embedding-v4", dimension: 1024 },
];

export const REMOTE_EMBEDDING_CATALOG: readonly RemoteEmbeddingOption[] = Object.freeze(
  REMOTE_EMBEDDINGS.map((entry) => Object.freeze(entry)),
);

export function isRemoteEmbedding(reference: string): boolean {
  const normalized = reference.trim();
  return REMOTE_EMBEDDING_CATALOG.some((entry) => entry.reference === normalized);
}

/** 构造期 allowlist 的全集：本地 ∪ 远程。未知引用在任何部署开关下都不放行。 */
export function isKnownEmbedding(reference: string): boolean {
  return isLocalEmbedding(reference) || isRemoteEmbedding(reference);
}

/**
 * 自定义 HTTP 远程模型引用：`http/<名称>`，名称字符集与 zg 的 `valid_model_reference`
 * 对齐（ASCII 字母数字与 `.` `_` `-`，非空）。模型定义住在 zg 全局 config.json 的
 * `models["http/<名称>"]`，因此这里只能校验形状，能否解析由 zg 自己判。
 */
const CUSTOM_HTTP_EMBEDDING_SHAPE = /^http\/[\w.-]+$/u;

/** 是否是 `http/<名称>` 形状的自定义远程模型引用（trim 后精确匹配）。 */
export function isCustomHttpEmbedding(reference: string): boolean {
  return CUSTOM_HTTP_EMBEDDING_SHAPE.test(reference.trim());
}

/** 远程类引用（内置 qwen 远程模型或自定义 http 模型），都需要 allowRemoteEmbedding 放行。 */
export function isRemoteClassEmbedding(reference: string): boolean {
  return isRemoteEmbedding(reference) || isCustomHttpEmbedding(reference);
}

// ── 按实际 zg 能力/目录动态过滤 ──────────────────────────────────────────────
//
// `zg --help models` 在 0.3.1 上把模型分 Local/Remote 两段列出，首列是不带 provider
// 前缀的 id（如 `all-minilm-l6-v2`、`qwen3-vl-embedding`）；本文件的引用则带
// `local/`、`qwen/` 前缀，故用「完整引用或末段 id」双向匹配。自定义 `http/<名称>`
// 是用户在 zg 配置里定义的，不会出现在 help 目录中，只能按版本能力表或显式实验开关放行。

/** 已发布基线：v0.3.1 的模型目录（12 本地 + 3 远程）。 */
export const RELEASED_BASELINE_VERSION: ZgVersion = { major: 0, minor: 3, patch: 1 };
/**
 * 已知的下一个发布线。未发布 HEAD 仍报告 Cargo 版本 0.3.1（实测 `zg --version` 不含
 * 预发布后缀），因此这一档只用于「help 探测失败且版本确实更新」的情况；HEAD 自编译
 * 与 0.3.1 无法用版本区分，动态 help 与实验开关才是对应判据。
 */
const NEXT_RELEASE_VERSION: ZgVersion = { major: 0, minor: 3, patch: 2 };

/** `zg --help models` 解析结果。 */
export interface ParsedModelHelp {
  /** 首列出现的模型 id（保留原始大小写/斜杠形态）。 */
  readonly references: readonly string[];
  /** 帮助是否明确声明仅支持文本输入（0.3.1 行为；HEAD 多模态能力是另一档）。 */
  readonly textOnly: boolean;
}

const MODEL_ID_PATTERN = /^\w[\w./-]*$/u;
const NUMERIC_ID_PATTERN = /^\d+$/u;
const DIMENSION_PATTERN = /^\d{1,9}$/u;
const INDENTED_COLUMNS_PATTERN = /^ {2,}/u;
const COLUMN_SEPARATOR_PATTERN = / {2,}/u;
const LINE_SEPARATOR_PATTERN = /\r?\n/u;
const TEXT_ONLY_PATTERN = /text input only/iu;

/**
 * 解析 `zg --help models` 文本；无法识别出任何模型行时返回空集合（由调用方回落版本表）。
 * 模型行至少有缩进、合法首列 id 和独立数字维度列；表头与分隔线因此不会被当成模型。
 */
export function parseModelHelp(output: string): ParsedModelHelp {
  const references: string[] = [];
  for (const line of output.split(LINE_SEPARATOR_PATTERN)) {
    if (INDENTED_COLUMNS_PATTERN.test(line)) {
      const [id, ...columns] = line.trim().split(COLUMN_SEPARATOR_PATTERN);
      const hasDimension = columns.some((column) => DIMENSION_PATTERN.test(column));
      if (
        id !== undefined &&
        MODEL_ID_PATTERN.test(id) &&
        !NUMERIC_ID_PATTERN.test(id) &&
        hasDimension
      ) {
        references.push(id);
      }
    }
  }
  return Object.freeze({
    references: Object.freeze(references),
    textOnly: TEXT_ONLY_PATTERN.test(output),
  });
}

function referenceMatchesHelp(reference: string, helpIds: ReadonlySet<string>): boolean {
  if (helpIds.has(reference)) {
    return true;
  }
  const bareId = reference.split("/").pop();
  return bareId !== undefined && helpIds.has(bareId);
}

/** 动态目录解析后的可用模型与自定义 HTTP 开关。 */
export interface EmbeddingCatalogResolution {
  readonly local: readonly LocalEmbeddingOption[];
  readonly remote: readonly RemoteEmbeddingOption[];
  /**
   * 是否允许 `http/<名称>` 自定义远程模型。该能力在 0.3.1 之后合入（上游 e0c09420），
   * 且不在内置模型 help 中枚举；版本未知或停留在 0.3.1 时，只有显式实验开关能打开，
   * 打开后仍受 `allowRemoteEmbedding` 与 zg 侧授权/凭据约束。
   */
  readonly customHttpModels: boolean;
  /** 模型 help 是否解析出了非空目录（false 时用已知版本表）。 */
  readonly helpParsed: boolean;
  /** 实际采用的过滤来源，供排障与测试断言。 */
  readonly source: "zg-help" | "known-version-table" | "experimental-override";
}

export interface ResolveEmbeddingCatalogInput {
  readonly version?: ZgVersion | undefined;
  /** `zg --help models` 的 stdout；缺省/空串表示没探到。 */
  readonly modelHelp?: string | undefined;
  /** 显式打开尚未在本机 zg 0.3.1 验证过的 HEAD 能力（部署级开关）。 */
  readonly experimentalHeadCli?: boolean;
}

function withoutHeadOnly<Entry extends { readonly headOnly?: true }>(
  entries: readonly Entry[],
): readonly Entry[] {
  return entries.filter((entry) => entry.headOnly !== true);
}

/**
 * 决定设置卡与命令构造可见的模型集合：
 * 1. help 能解析时，以内置 help 实际列出的引用为准（HEAD 二进制自然包含新模型，
 *    旧版自然不包含）；
 * 2. help 不可解析时，已发布 0.3.1（或更老/未知版本）只给基线，明确更新的发布线
 *    与显式实验开关才纳入 HEAD 条目；
 * 3. `http/<名称>` 不进 help，按版本能力或实验开关放行，且远程部署开关由调用方另判。
 */
export function resolveEmbeddingCatalog(
  input: ResolveEmbeddingCatalogInput = {},
): EmbeddingCatalogResolution {
  const help =
    input.modelHelp !== undefined && input.modelHelp.length > 0
      ? parseModelHelp(input.modelHelp)
      : undefined;
  const helpIds = help === undefined ? undefined : new Set(help.references);
  const helpParsed = help !== undefined && help.references.length > 0;
  const newerRelease =
    input.version !== undefined && versionAtLeast(input.version, NEXT_RELEASE_VERSION);
  const experimental = input.experimentalHeadCli === true;
  const includeUnreleased = helpParsed ? true : newerRelease || experimental;

  const filterByHelp = <Entry extends { readonly reference: string; readonly headOnly?: true }>(
    entries: readonly Entry[],
  ): readonly Entry[] => {
    if (helpParsed && helpIds !== undefined) {
      return entries.filter((entry) => referenceMatchesHelp(entry.reference, helpIds));
    }
    return includeUnreleased ? entries : withoutHeadOnly(entries);
  };

  let source: EmbeddingCatalogResolution["source"];
  if (helpParsed) {
    source = "zg-help";
  } else if (experimental && !newerRelease) {
    source = "experimental-override";
  } else {
    source = "known-version-table";
  }

  return Object.freeze({
    local: Object.freeze(filterByHelp(LOCAL_EMBEDDINGS)),
    remote: Object.freeze(filterByHelp(REMOTE_EMBEDDING_CATALOG)),
    customHttpModels: newerRelease || experimental,
    helpParsed,
    source,
  });
}

/** 0.3.1 基线目录（卡片在拿不到宿主能力快照时的保守回落）。 */
export const RELEASED_BASELINE_EMBEDDING_CATALOG: EmbeddingCatalogResolution =
  resolveEmbeddingCatalog({
    version: RELEASED_BASELINE_VERSION,
    modelHelp: "",
    experimentalHeadCli: false,
  });

/**
 * 低级别命令构造器在没有宿主能力快照时的默认口径：只保留已发布 0.3.1 基线。
 * HEAD-only 模型和 `http/<名称>` 不能靠静态全表默认放行；需要它们的调用方必须传入由
 * 实际帮助、明确更新版本或 `experimentalHeadCli` 解析出的目录。生产路径（host 执行
 * zg_index/重建）始终传入该解析结果。
 */
export const DEFAULT_EMBEDDING_CATALOG: EmbeddingCatalogResolution =
  RELEASED_BASELINE_EMBEDDING_CATALOG;

/**
 * 一次引用是否允许在当前能力/部署配置下使用。内置模型按解析后的目录；远程类还要
 * `allowRemoteEmbedding`，自定义 `http/` 另外要求 `customHttpModels`（HEAD 能力）。
 * 仅做引用形状与闭集判断，模型能否真正加载仍由 zg 二次校验。
 */
export function embeddingReferenceAllowed(
  reference: string,
  catalog: EmbeddingCatalogResolution,
  allowRemoteEmbedding: boolean,
): boolean {
  const normalized = reference.trim();
  if (catalog.local.some((entry) => entry.reference === normalized)) {
    return true;
  }
  if (!allowRemoteEmbedding) {
    return false;
  }
  if (catalog.remote.some((entry) => entry.reference === normalized)) {
    return true;
  }
  return catalog.customHttpModels && isCustomHttpEmbedding(normalized);
}
