// lib/zg-capabilities.ts —— 从 `zg --help index` 输出解析当前安装的 zg 支持哪些索引参数。
//
// 为什么是运行时探测而不是版本号阈值：这些参数（--index-dir 与 FTS 选项族）目前只在
// zvec-grep 上游 HEAD 里，已发布的 0.3.1 不包含它们；按版本门槛会在「HEAD 源码自编译」与
// 「下个正式版」之间错判。直接看 help 里的旗标行是当前二进制自己声明的能力面。
// 解析保持保守：只认行首旗标（空白后紧跟 `--flag`，其后为空白、`=`、`<` 或行尾），
// 不认正文里提到的旗标名，避免一段说明文字被当成支持证据。

/** 索引侧运行时能力表：每个字段对应一个 zg index 旗标。 */
export interface ZgCapabilities {
  readonly indexDir: boolean;
  readonly ftsLang: boolean;
  readonly ftsTokenizer: boolean;
  readonly ftsFilters: boolean;
  readonly autoCodeFilter: boolean;
  readonly ftsExtraParams: boolean;
}

export const NO_ZG_CAPABILITIES: ZgCapabilities = Object.freeze({
  indexDir: false,
  ftsLang: false,
  ftsTokenizer: false,
  ftsFilters: false,
  autoCodeFilter: false,
  ftsExtraParams: false,
});

/** 能力键到 CLI 旗标的映射：报错文案点名具体旗标时也取这份。 */
export const ZG_INDEX_OPTION_FLAGS: Readonly<Record<keyof ZgCapabilities, string>> = Object.freeze({
  indexDir: "--index-dir",
  ftsLang: "--fts-lang",
  ftsTokenizer: "--fts-tokenizer",
  ftsFilters: "--fts-filter",
  autoCodeFilter: "--no-auto-code-filter",
  ftsExtraParams: "--fts-extra-params",
});

const HELP_LINE_BREAK = /\r?\n/u;
const HELP_FLAG_LINE = /^(?<flag>--[a-z0-9-]+)(?:[ \t=<]|$)/iu;

/** 解析 `zg --help index` 的标准输出；空串或非法形状按「什么都不支持」处理。 */
export function parseZgIndexHelp(stdout: string): ZgCapabilities {
  const seen = new Set<string>();
  for (const line of stdout.split(HELP_LINE_BREAK)) {
    const match = HELP_FLAG_LINE.exec(line.trimStart());
    const flag = match?.groups?.["flag"];
    if (flag !== undefined) {
      seen.add(flag);
    }
  }
  return {
    indexDir: seen.has(ZG_INDEX_OPTION_FLAGS.indexDir),
    ftsLang: seen.has(ZG_INDEX_OPTION_FLAGS.ftsLang),
    ftsTokenizer: seen.has(ZG_INDEX_OPTION_FLAGS.ftsTokenizer),
    ftsFilters: seen.has(ZG_INDEX_OPTION_FLAGS.ftsFilters),
    autoCodeFilter: seen.has(ZG_INDEX_OPTION_FLAGS.autoCodeFilter),
    ftsExtraParams: seen.has(ZG_INDEX_OPTION_FLAGS.ftsExtraParams),
  };
}

/** 只读插件索引参数里「是否给了需要新能力的选择」的键。 */
export interface IndexOptionArgs {
  indexDir?: unknown;
  ftsLang?: unknown;
  ftsTokenizer?: unknown;
  ftsFilters?: unknown;
  autoCodeFilter?: unknown;
  ftsExtraParams?: unknown;
}

/**
 * 本次参数里实际用到的新能力键（按固定顺序）。
 * - autoCodeFilter 只有显式 false 才会发 --no-auto-code-filter；true 保持默认、不需要支持。
 * - 其余键只要给了非 null/undefined 值就算用到（即使空串/空数组：空串表达清除语义）。
 */
export function requestedIndexOptions(args: IndexOptionArgs): (keyof ZgCapabilities)[] {
  const keys: (keyof ZgCapabilities)[] = [];
  for (const key of [
    "indexDir",
    "ftsLang",
    "ftsTokenizer",
    "ftsFilters",
    "ftsExtraParams",
  ] as const) {
    if (args[key] !== undefined && args[key] !== null) {
      keys.push(key);
    }
  }
  if (args.autoCodeFilter === false) {
    keys.push("autoCodeFilter");
  }
  return keys;
}
