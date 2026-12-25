// Client half of the zvec-grep settings card（TS 源码，build-client.mjs 打包）。
// React 由模块系统 require('react') 提供（rolldown external）；只用 createElement。
// 卡片注册进 keyed plugins.bundle.config 槽的 **bundle 包名**键（`@jayyuen66/dsh-zvec-grep`，
// 见 BUNDLE_PKG），读写走 ctx.configForms.get('zvec-grep')——0.1.7 起 settings 命名空间
// 就是 profile 条目 id（host.ts 只导出带 .volatile() 字段的 Config，不再 register），
// 两侧同一个 id 即同源；
// <select> 候选来自 lib/embedding-catalog.ts（单一数据源）。
// 「工作区重建」：经官方 Typert Remote 读宿主侧重建服务（roots / rebuild / status），
// 卡片轮询同一个读取接口直到后台进程结束（读取器见 src/rebuild-reader.ts）。
// 取值/判定逻辑全部在 lib/card-logic.ts（草稿、终态判据、应答体检），本文件只渲染。
//
// 界面文案双语：apply 里把 src/ui-messages.ts 的两语字典注册进官方
// @deepseek-ai/dsh-client-locale（ctx.locale.register + bind），translator 以 `t`
// 随 slots.register 的 inject payload 下发给卡片；切语言由宿主重渲染槽位，无需重载页面。
//
// 元素树用中间变量 + 抽 helper 逐层构造（避免 createElement 深层嵌套触发
// unicorn/max-nested-calls 与 max-statements/complexity）；网络回调统一
// async/await + try/catch，避免 then/catch 链回调（promise/prefer-await-to-callbacks）。

import { createElement, useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";
import type { Context } from "@deepseek-ai/cordis";
import type { BuiltInLocaleId } from "@deepseek-ai/dsh-client-locale/client";
import type { LocaleDictOf } from "@deepseek-ai/dsh-client-ui-slots/client";
import type { SlotRegistry } from "@deepseek-ai/dsh-client-ui-renderer/client";
import { RELEASED_BASELINE_EMBEDDING_CATALOG } from "../lib/embedding-catalog.ts";
import type {
  EmbeddingCatalogResolution,
  LocalEmbeddingBackend,
} from "../lib/embedding-catalog.ts";

import {
  BUDGET_MAX,
  DEFAULT_GREP_BUDGET,
  DEFAULT_UNLOCK_WINDOW_MIN,
  LIMIT_MAX,
  LIMIT_MIN,
  WINDOW_MAX,
} from "../lib/limits.ts";
import {
  Callout,
  CardForm,
  Field,
  FieldTwoCol,
  KpiGrid,
  KpiTile,
  LogPanel,
  NumberField,
  ProgressBar,
  SaveBar,
  Section,
  SelectField,
  StatusDot,
  TextField,
  ToggleField,
  diffTouched,
  errorText,
  numberBoundsOf,
  splitHint,
  useCardDraft,
} from "@jayyuen66/dsh-plugin-shared/client";
import type { SelectOption } from "@jayyuen66/dsh-plugin-shared/client";
import {
  BUDGET_SCHEMA,
  LIMIT_SCHEMA,
  WINDOW_SCHEMA,
  cardStore,
  daemonNoteKey,
  daemonTone,
  draftFields,
  parseRebuildPoll,
} from "../lib/card-logic.ts";
import type { CardFields, CardSnapshot, SettingScope } from "../lib/card-logic.ts";
import { createRebuildReader } from "./rebuild-reader.ts";
import type { RebuildReader } from "./rebuild-reader.ts";
import type { RebuildRoots } from "../lib/rebuild-shape.ts";
import { EMBEDDING_MIRROR_URL, UI_MESSAGES } from "./ui-messages.ts";
import type { LocaleNs, Translate, UiMessages } from "./ui-messages.ts";

export { cardStore, draftFields, parseRebuildPoll } from "../lib/card-logic.ts";

/** 一个反斜杠字符（客户端不引 lib/platform.ts：那份模块带 Node 的 process 类型）。 */
const BACKSLASH = String.fromCodePoint(92);

/** 卡片侧只做形状提示：win32 盘符绝对路径（`C:\…` / `C:/…`）。 */
const WIN32_ABSOLUTE_ROOT = /^[A-Za-z]:[\\/]/u;

const NS: LocaleNs = "zvec-grep";
/**
 * `plugins.bundle.config` 的 key = **bundle 的 npm 包名**（不是裸条目 id）。
 * 派发证据（installed dsh 0.2.1-rc.2，按符号核对）：
 *   · dsh-client-ui-plugin-manager 的 client.js 里 `renderSlot("plugins.bundle.config",
 *     { view: "page" }, { entryKey: pkg.name })`——pkg.name 是 bundle 包名；
 *   · 同文件里 `configured: ledger.bundles.has(openPkg.name)` 与 `packageView()` 的
 *     `name: bundle.name`（= bundle 包），所以没有第二条可匹配的 key；
 *   · 同包 lib/types/client/slot-contract.d.ts「A bundle's own configuration,
 *     **keyed by the bundle's package name**」，且 kind 为 `keyed` → `key` 必填；
 *   · dsh-client-ui-renderer 的 `entriesOfSlot(...).find((e) => e.options.key === opts?.entryKey)`
 *     是逐字相等匹配，错一个字符就是「整张卡不渲染」（不是回落、不是报错）。
 * 行槽（本包未用）则是 `<pkg>#<rowId>`（同包的 `rowConfigKey(bundle, rowId)`）。
 * 值 = 本包 package.json 的 name，且必须出现在 profile 的 `dsh.profile.bundles` 里；
 * test/build-client.test.ts 从 `~/.dsh/profiles/web/package.json` 解析校验，不在此处硬抄。
 * 设置命名空间**不跟着改**：`ctx.configForms.get(entryId)` 仍吃裸条目 id（见 apply）。
 */
const BUNDLE_PKG = "@jayyuen66/dsh-zvec-grep";
/** 重建轮询间隔（宿主后台进程，2s 足够跟上 zg 的进度输出）。 */
const REBUILD_POLL_MS = 2000;
const BACKENDS: readonly LocalEmbeddingBackend[] = [
  "llama-cpp",
  "transformers-js",
  "model2vec",
  "bekko",
];

/** 重建 root 输入框的候选列表 id（与 <datalist> 配对）。 */
const ROOT_OPTIONS_ID = "zgc-rebuild-root-options";

/** 候选按后端分组，供 <optgroup> 使用（文案取自 UI 字典，这里只留键）。 */
const BACKEND_LABEL_KEY: Record<LocalEmbeddingBackend, keyof UiMessages> = {
  "llama-cpp": "backendLlamaCpp",
  "transformers-js": "backendTransformersJs",
  model2vec: "backendModel2Vec",
  bekko: "backendBekko",
};

/** 取设置卡快照的配置值子对象（快照契约 {status, writable, value:{...}}）。
 *  独立函数保持字面量 `snap.value`（build-client.test 内容契约锁定该形态）。 */
function snapshotValue(snap: CardSnapshot): Record<string, unknown> {
  return snap.value;
}

interface RebuildState {
  phase: "idle" | "running" | "done" | "error";
  output: string;
}

interface CardSlotProps {
  /** 取文案（官方 ctx.locale.bind 的结果，见 apply）。 */
  t: Translate;
  useCard: <Type>(selector: (snap: CardSnapshot) => Type) => Type;
  /**
   * 注入由本文件自己构造（见 apply 的 writeField / unsetField）：0.1.7 的
   * `ConfigForm.set/unset` 回 Promise<boolean> 受理结果（installed
   * config-form-types.d.ts 的 `set(field: string, value: unknown): Promise<boolean>` 与
   * `unset(field: string): Promise<boolean>` 两位；true=宿主受理，false=拒绝或写入被跳过，传输失败
   * 才 reject）——受理结果**原样透传**给卡片，由 save() 消费（false → saveRejected 文案
   * 且不清 touched，fail-closed 不会静默丢掉修改；reject → saveFailed）。unset 必带
   *（清空即回组合层 / schema 的 .default(...)）。
   */
  set: (field: string, value: unknown) => Promise<boolean>;
  unset: (field: string) => Promise<boolean>;
  /**
   * 宿主重建读取接口（官方 Remote 的消费侧，见 src/rebuild-reader.ts）。
   * `undefined` = 连读取器都无从构造（ctx 缺 get 面）：卡片照常渲染，点重建时给出错误。
   * remote 服务与命名空间的缺席不在这里——读取器在每次调用时现读并给出点名文案。
   */
  rebuildRemote: RebuildReader | undefined;
}

/** ZgCard 主体所依赖的派生值 + 回调（供 buildCardBody 使用，规避过大函数体）。 */
interface CardDeps {
  /** 取文案（官方 ctx.locale.bind 的结果）。 */
  t: Translate;
  fields: CardFields;
  writable: boolean;
  /**
   * 正文控件能否改：既要有写权限、又不能有保存条在途。
   * 保存期间的修改会被 await 回来后的 `setTouched(next)` 整份覆盖掉（`next` 由
   * 发起保存那一刻的 `touched` 算出），用户看到的字被弹回，且没有任何提示。
   */
  editable: boolean;
  /** 重建端点白名单候选（来自 rebuild-roots 引导端点）。 */
  roots: string[];
  /** 守护进程就绪态（同样来自引导端点；undefined = 这一档未知，不显示）。 */
  serverReady: boolean | undefined;
  /**
   * 宿主按实际 `zg --help models`/版本/实验开关解析的模型目录；缺省（旧宿主或探测失败）
   * 时回落到 0.3.1 基线，避免把 HEAD-only 模型暴露给旧 CLI。
   */
  embeddingCatalog?: EmbeddingCatalogResolution | undefined;
  root: string;
  rebuild: RebuildState;
  dirty: boolean;
  /** 有字段越界：这次提交会把它静默丢掉，所以整张卡不给保存。 */
  blocked: boolean;
  /** 保存/撤销后自增一次，把数字框里的越界草稿清回已提交值。 */
  resetToken: number;
  /** 数字框把「本字段现在越界」上报进来（越界草稿不进 touched，只能另记一份）。 */
  reportInvalid: (field: string, invalid: boolean) => void;
  /** 本次待保存的字段条数（保存条上的「已修改 N 项」）。 */
  dirtyCount: number;
  busy: boolean;
  saveError: string | null;
  setField: (field: string, draft: unknown) => void;
  setRoot: (root: string) => void;
  onSave: () => void;
  onDiscard: () => void;
  onRebuild: () => void;
}

/**
 * embedding 候选项文本（官方 locale 的 {name} 插值）。提成模块级函数是为了不把
 * t() 嵌进 createElement（unicorn/max-nested-calls 上限 3）。
 */
function modelOptionText(t: Translate, reference: string, dimension: number): string {
  return t("modelOption", { reference, dimension });
}

/** 重建行的整行提示（同上：把带插值的 t() 挪出 createElement）。 */
function rebuildHintText(t: Translate, embedding: string, hasRoots: boolean): string {
  return t("rebuildHint", {
    embedding,
    roots: t(hasRoots ? "rootsNoteWith" : "rootsNoteEmpty"),
  });
}

/** embedding 候选的显示文本与分组（供共享 SelectField 的 options）：本地按后端三组 + 远程一组。
 * 候选集合来自宿主按当前 zg 实际能力解析的目录；缺省回落 0.3.1 基线，HEAD-only 的
 * flash/embeddinggemma-2 不会出现在旧 CLI 的卡片里。
 * 当前已保存的默认值若形如 `http/<名称>`（自定义远程模型，不在内置清单里），补一条候选把它
 * 显示出来——卡片本身不提供新增自定义模型的入口，定义住在 zg 全局 config.json；能否真正
 * 索引由 host 侧远程授权、实验开关与 zg 校验决定，这里只避免已保存值在下拉里消失。 */
function embeddingOptions(
  t: Translate,
  current: string,
  catalog: EmbeddingCatalogResolution = RELEASED_BASELINE_EMBEDDING_CATALOG,
): SelectOption[] {
  const options: SelectOption[] = [];
  for (const backend of BACKENDS) {
    for (const entry of catalog.local) {
      if (entry.backend === backend) {
        options.push({
          value: entry.reference,
          label: modelOptionText(t, entry.reference, entry.dimension),
          group: t(BACKEND_LABEL_KEY[backend]),
        });
      }
    }
  }
  // 远程组（0.3.0 新增的 qwen 模型）：与本地组并列渲染，组标题自带「内容出本机」的
  // 前提说明——能不能真正选中由 host 侧部署配置（allowRemoteEmbedding）把守，卡片不复制
  // 那道判据，只把后果讲清楚。
  for (const entry of catalog.remote) {
    options.push({
      value: entry.reference,
      label: modelOptionText(t, entry.reference, entry.dimension),
      group: t("backendRemote"),
    });
  }
  if (current.startsWith("http/") && !options.some((entry) => entry.value === current)) {
    options.push({
      value: current,
      label: current,
      group: t("backendRemote"),
    });
  }
  return options;
}

/** 传输三档的闭集（与 host 侧 readTransport 同域；label 取 UI 字典）。 */
const TRANSPORT_OPTIONS: readonly { readonly value: "auto" | "cli" | "mcp" }[] = [
  { value: "auto" },
  { value: "cli" },
  { value: "mcp" },
];

const TRANSPORT_LABEL_KEY: Record<"auto" | "cli" | "mcp", keyof UiMessages> = {
  auto: "transportAuto",
  cli: "transportCli",
  mcp: "transportMcp",
};

/** 传输三档的 SelectField 候选。 */
function transportOptions(t: Translate): SelectOption[] {
  return TRANSPORT_OPTIONS.map((entry) => ({
    value: entry.value,
    label: t(TRANSPORT_LABEL_KEY[entry.value]),
  }));
}

/** 数字草稿串 → 控件值：区间由 zod schema 判定；空串是「清空 = 恢复默认」，不是 0。 */
function numberDisplay(display: string, schema: z.ZodNumber): number | undefined {
  const parsed = schema.safeParse(display === "" ? Number.NaN : Number(display));
  return parsed.success ? parsed.data : undefined;
}

/** 检索模型小节：embedding 下拉（按本地后端分组）+ 每组结果数。 */
function buildModelSection(deps: CardDeps): ReactNode {
  const { editable, fields, setField, t } = deps;
  const embedding = createElement(SelectField, {
    label: t("embeddingLabel"),
    ...splitHint(t("embeddingHint")),
    field: "defaultEmbedding",
    value: fields.embedding,
    options: embeddingOptions(t, fields.embedding, deps.embeddingCatalog),
    disabled: !editable,
    onChange: (next: string): void => {
      setField("defaultEmbedding", next);
    },
  });
  const limit = createElement(NumberField, {
    label: t("limitLabel"),
    hint: t("limitInvalid", { min: LIMIT_MIN, max: LIMIT_MAX }),
    field: "defaultLimit",
    value: numberDisplay(fields.limitDisplay, LIMIT_SCHEMA),
    ...numberBoundsOf(LIMIT_SCHEMA, { min: LIMIT_MIN, max: LIMIT_MAX }),
    step: 1,
    unit: t("unitResults"),
    invalidHint: t("outOfRange"),
    disabled: !editable,
    resetToken: deps.resetToken,
    onInvalidChange: (invalid: boolean): void => {
      deps.reportInvalid("defaultLimit", invalid);
    },
    onChange: (next: number | undefined): void => {
      setField("defaultLimit", next);
    },
  });
  // 计数徽章随字段增减维护。
  return createElement(
    Section,
    { title: t("modelSection"), count: t("fieldCount", { count: "2" }) },
    embedding,
    limit,
  );
}

/** 重建行：root 输入（白名单候选进 <datalist>）+ 触发按钮（在跑时禁用）。 */
function buildRebuildField(deps: CardDeps): ReactNode {
  const { fields, rebuild, root, roots, setRoot, t } = deps;
  const rootOptions = roots.map((entry) => createElement("option", { key: entry, value: entry }));
  const rootDatalist = createElement("datalist", { id: ROOT_OPTIONS_ID }, ...rootOptions);
  const rebuildInput = createElement("input", {
    className: "dsu-input dsu-grow",
    value: root,
    list: ROOT_OPTIONS_ID,
    placeholder: t("rebuildInputPlaceholder"),
    onChange: (ev: { target: { value: string } }) => {
      setRoot(ev.target.value);
    },
  });
  const rebuildButton = createElement(
    "button",
    {
      type: "button",
      className: "dsu-btn",
      "data-field": "rebuild",
      disabled: rebuild.phase === "running",
      onClick: deps.onRebuild,
    },
    rebuild.phase === "running" ? t("rebuildRunning") : t("rebuildButton"),
  );
  return createElement(
    Field,
    {
      label: t("rebuildLabel"),
      ...splitHint(rebuildHintText(t, fields.embedding, roots.length > 0)),
      wide: true,
    },
    rootDatalist,
    createElement("div", { className: "dsu-inlineRow" }, rebuildInput, rebuildButton),
  );
}

/**
 * 守护进程（`zg --server`）就绪态一行，取自 rebuild-roots 引导端点。
 *
 * 为什么值得单独占一行：daemon 缺席时检索按直连模式逐次冷加载 embedding 模型，而
 * `refresh=background`、索引增量刷新与常驻模型池都不存在——本包因此在命令构造期就拒
 * background。把这一档摆在「工作区重建」旁边，用户才不至于从「检索怎么这么慢」倒推。
 * `undefined` 那一档**不渲染**：旧版 host 的应答没有这个字段，说成「未就绪」是谎称。
 */
function buildDaemonNote(deps: CardDeps): ReactNode | null {
  const { t } = deps;
  const key = daemonNoteKey(deps.serverReady);
  if (key === undefined) {
    return null;
  }
  // 第三方守护进程的检查结论：就绪 ok、未就绪 warn；旧宿主未报这一位时整行不画（不谎称未就绪）。
  return createElement(
    "div",
    { className: "dsu-inlineRow", "data-field": "daemon-status" },
    createElement(StatusDot, { tone: daemonTone(deps.serverReady === true) }),
    createElement("p", { className: "dsu-hint" }, t(key)),
  );
}

/** 重建状态节点：phase 非 idle 才出现；错误走警示条，进度/回执走日志面板。 */
function buildRebuildStatusRow(deps: CardDeps): ReactNode | null {
  const { rebuild, t } = deps;
  if (rebuild.phase === "idle") {
    return null;
  }
  if (rebuild.phase === "error") {
    return createElement(Callout, { tone: "err" }, rebuild.output);
  }
  // 轮询解析器保证 running 态的输出非空；空输出只可能是 done（或 error，已经在上面分支走掉），
  // 所以这里只按输出判空，不重复判 phase。
  const displayText = rebuild.output === "" ? t("rebuildDone") : rebuild.output;
  const panel = createElement(
    LogPanel,
    {
      label: t("rebuildStatusTitle"),
      tone: rebuild.phase === "done" ? "ok" : "mute",
      semanticLines: true,
      copyText: displayText,
      copyLabel: t("copy"),
      copiedLabel: t("copied"),
    },
    displayText,
  );
  // 重建是轮询等待的后台作业：运行期给一枚不定态进度条，让「还在跑」不只是一行可滚动的日志。
  if (rebuild.phase !== "running") {
    return panel;
  }
  return createElement(
    "div",
    null,
    panel,
    createElement(ProgressBar, { label: t("rebuildRunning") }),
  );
}

/** 网络与索引小节：传输三档、镜像地址、search-first 开关、配额与时效、工作区重建与守护进程状态。 */
function buildIndexSection(deps: CardDeps): ReactNode {
  const { editable, fields, setField, t } = deps;
  const transport = createElement(SelectField, {
    label: t("transportLabel"),
    ...splitHint(t("transportHint")),
    field: "transport",
    value: fields.transport,
    options: transportOptions(t),
    disabled: !editable,
    onChange: (next: string): void => {
      setField("transport", next);
    },
  });
  const endpoint = createElement(TextField, {
    label: t("endpointLabel"),
    ...splitHint(t("endpointHint")),
    field: "hfEndpoint",
    value: fields.hfEndpoint,
    placeholder: EMBEDDING_MIRROR_URL,
    monospace: true,
    disabled: !editable,
    onChange: (next: string): void => {
      setField("hfEndpoint", next.trim() === "" ? undefined : next.trim());
    },
  });
  const enforce = createElement(ToggleField, {
    label: t("enforceLabel"),
    ...splitHint(t("enforceHint")),
    field: "enforceSearchFirst",
    checked: fields.enforceSearchFirst,
    disabled: !editable,
    onChange: (next: boolean): void => {
      setField("enforceSearchFirst", next);
    },
  });
  const budget = createElement(NumberField, {
    label: t("budgetLabel"),
    ...splitHint(t("budgetHint", { default: DEFAULT_GREP_BUDGET })),
    field: "grepBudgetPerSearch",
    value: numberDisplay(fields.grepBudget, BUDGET_SCHEMA),
    ...numberBoundsOf(BUDGET_SCHEMA, { min: LIMIT_MIN, max: BUDGET_MAX }),
    step: 1,
    unit: t("unitTimes"),
    invalidHint: t("outOfRange"),
    disabled: !editable,
    resetToken: deps.resetToken,
    onInvalidChange: (invalid: boolean): void => {
      deps.reportInvalid("grepBudgetPerSearch", invalid);
    },
    onChange: (next: number | undefined): void => {
      setField("grepBudgetPerSearch", next);
    },
  });
  const window = createElement(NumberField, {
    label: t("windowLabel"),
    ...splitHint(t("windowHint", { default: DEFAULT_UNLOCK_WINDOW_MIN })),
    field: "unlockWindowMin",
    value: numberDisplay(fields.unlockWindow, WINDOW_SCHEMA),
    ...numberBoundsOf(WINDOW_SCHEMA, { min: LIMIT_MIN, max: WINDOW_MAX }),
    step: 1,
    unit: t("unitMinutes"),
    invalidHint: t("outOfRange"),
    disabled: !editable,
    resetToken: deps.resetToken,
    onInvalidChange: (invalid: boolean): void => {
      deps.reportInvalid("unlockWindowMin", invalid);
    },
    onChange: (next: number | undefined): void => {
      setField("unlockWindowMin", next);
    },
  });
  return createElement(
    Section,
    { title: t("indexSection"), count: t("fieldCount", { count: "5" }) },
    transport,
    endpoint,
    enforce,
    // 并发预算与解锁窗口是两个数字，按设计稿双列成对。
    createElement(FieldTwoCol, null, budget, window),
    buildDaemonNote(deps),
    buildRebuildField(deps),
    buildRebuildStatusRow(deps),
  );
}

/** 卡片主体：检索模型 / 网络与索引两节 + 保存条。 */
function buildCardBody(deps: CardDeps): ReactNode {
  const { t } = deps;
  const saveBar = createElement(SaveBar, {
    dirty: deps.dirty,
    blocked: deps.blocked,
    busy: deps.busy,
    writable: deps.writable,
    error: deps.saveError ?? (deps.blocked ? t("invalidFields") : null),
    saveLabel: t("save"),
    savingLabel: t("saving"),
    revertLabel: t("revert"),
    dirtyLabel: t("dirtyCount", { count: deps.dirtyCount }),
    cleanLabel: t("statusClean"),
    readOnlyLabel: t("statusReadOnly"),
    onSave: deps.onSave,
    onDiscard: deps.onDiscard,
  });
  return createElement(CardForm, null, buildModelSection(deps), buildIndexSection(deps), saveBar);
}

/** 显式字段写入（schema-coverage 门禁按 set('字段名') 字面量识别绑定）。 */

/** 读取器缺席时的可行动文案（只剩 ctx.get 缺席这一档；remote/命名空间的缺席由读取器现抛）。 */
function requireReader(reader: RebuildReader | undefined, t: Translate): RebuildReader {
  if (reader === undefined) {
    throw new Error(t("rebuildUnavailable"));
  }
  return reader;
}

interface RebuildAccess {
  roots: string[];
  /**
   * 守护进程就绪态。`undefined` = 引导读取接口读不出这一位，那一档在卡上**不显示**，
   * 而不是说成「未就绪」——把「不知道」讲成「没有」正是本包一直在避免的那类谎称。
   */
  serverReady: boolean | undefined;
  /** 宿主解析的模型目录；缺省回落卡片内置基线。 */
  embeddingCatalog?: EmbeddingCatalogResolution | undefined;
}

const NO_ACCESS: RebuildAccess = { roots: [], serverReady: undefined };

/** 重建视图（ZgCard 渲染所需 + start 动作）。 */
interface RebuildView {
  root: string;
  roots: string[];
  /** 守护进程就绪态（undefined = 读取接口没交出这一档，见 RebuildAccess.serverReady）。 */
  serverReady: boolean | undefined;
  embeddingCatalog?: EmbeddingCatalogResolution | undefined;
  state: RebuildState;
  setRoot: (value: string) => void;
  /** 点击「重建」：async 状态机，调用方 fire-and-forget（面板自己推进 phase）。 */
  start: () => Promise<void>;
}

/**
 * 「工作区重建」状态机：取白名单 → 起一条重建 → 2s 轮询到终态。
 * 从 ZgCard 拆出，保持组件体在一屏内可读。
 * @param t - 取文案（官方 locale 的 translator，随卡片一起下发）。
 * @param reader - 宿主重建读取接口；`undefined` = 当前部署没有远程通道（点重建时报错）。
 */
function useRebuild(t: Translate, reader: RebuildReader | undefined): RebuildView {
  const [root, setRoot] = useState("");
  const [access, setAccess] = useState<RebuildAccess>(NO_ACCESS);
  const [rebuild, setRebuild] = useState<RebuildState>({ phase: "idle", output: "" });
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // 在途守卫与挂载位：setInterval 不等上一发回来就又触发一次，慢响应下多枚 status
  // 会同时在飞、按完成先后乱序 setRebuild——后回来的旧结果把 phase 覆写回 running，
  // 已经到终态的面板于是永远不会停。卸载后也要拒绝再写 state。
  const pollingRef = useRef(false);
  // 当前轮询的作业代次：只有这一代 jobId 的应答能写入板。原实现 stopPolling 只清 interval，
  // 既不取消在飞请求、也不认作业归属——上一轮的 status 迟到回来时：phase 仍是 running 就与
  // 新一轮竞写（旧输出覆掉新进度）；phase 到了终态就 stopPolling，把**新一轮**的 interval
  // 掐断，面板永久卡在 running。start() 先作废旧代次，pollStatus 回来再对一次。
  const jobRef = useRef<string | null>(null);
  const mountedRef = useRef<boolean>(true);
  // 经函数读：直接写 `mountedRef.current` 时类型检查把它收窄成字面量 `true`（赋值发生在
  // 另一个闭包里，tsc 看不见），于是「已卸载」这一支会被判成永远为假。
  const isMounted = (): boolean => mountedRef.current;

  function stopPolling(): void {
    // 代次一并作废：这一代在飞的那一发回来时会因 jobRef 不匹配而被丢弃。
    jobRef.current = null;
    if (pollRef.current !== null) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }

  // 卸载时一定停轮询：卡片关闭后继续 setInterval 会一直打 status。
  // 挂载位同样在这里落回 false：已经在飞的那一发回来时不许再 setRebuild。
  useEffect(() => {
    // effect 重跑/StrictMode 双调用时，这一次挂载必须重新把标志置真；
    // 只在 cleanup 里置假会让第二次挂载的轮询永久失效。
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopPolling();
    };
  }, []);

  /** 拉白名单 + 就绪态。失败**不**改重建面板：面板 idle 时冒一个红字只是噪音，
   *  用户真点「重建」时 start() 会把同一错误显示出来。 */
  // useCallback 稳定化：t 与 reader 每次 apply 各只有一个稳定实例，依赖只留这两位；
  // 效果是 refreshAccess 跨渲染代同一引用，挂载拉取拿到同一支。
  const refreshAccess = useCallback(async (): Promise<RebuildAccess> => {
    const next = await requireReader(reader, t).roots();
    const view: RebuildAccess = {
      roots: [...next.roots],
      serverReady: next.serverReady,
      embeddingCatalog: next.embeddingCatalog,
    };
    setAccess(view);
    return view;
  }, [reader, t]);

  useEffect(() => {
    // await 形态取代 .catch 链（promise/prefer-await-to-then）：useEffect 的回调按官方契约
    // 只能返回 cleanup 或 undefined，不能是 Promise，所以 await 装在这枚立即执行的 async
    // 箭头里；失败仍只做「面板不动」的静默复位，与旧的 .catch 同一条道。
    void (async () => {
      try {
        await refreshAccess();
      } catch {
        // gates-allow: 读不到权限按"没有权限"显示；挂载 effect 没有可返回的结果
        setAccess(NO_ACCESS);
      }
    })();
    // refreshAccess 经 useCallback 稳定（t 与 reader 都是 apply 期一次性实例），入依赖后
    // 行为不变：仍只在挂载时拉一次。
  }, [refreshAccess]);

  async function pollStatus(jobId: string): Promise<void> {
    if (pollingRef.current || !isMounted() || jobRef.current !== jobId) {
      return;
    }
    pollingRef.current = true;
    try {
      const body = await requireReader(reader, t).status(jobId);
      // await 期间可能已经换了代（用户又点了一次重建）或卸载：这一发是旧作业的答案，
      // 既不许写入板，也不许 stopPolling——那会掐断新一轮自己的 interval。
      if (!isMounted() || jobRef.current !== jobId) {
        return;
      }
      const poll = parseRebuildPoll(body, t);
      if (poll.phase !== "running") {
        stopPolling();
      }
      setRebuild({ phase: poll.phase, output: poll.output });
    } catch (error) {
      if (!isMounted() || jobRef.current !== jobId) {
        return;
      }
      stopPolling();
      setRebuild({ phase: "error", output: errorText(error) });
    } finally {
      pollingRef.current = false;
    }
  }

  /** 发起一次重建；成功后进入轮询。 */
  async function startOnce(): Promise<void> {
    const started = await requireReader(reader, t).rebuild(root.trim());
    const parsedStarted = z.object({ jobId: z.string() }).safeParse(started);
    if (!parsedStarted.success) {
      throw new TypeError(t("rebuildMissingJobId"));
    }
    const { jobId } = parsedStarted.data;
    // 登记代次之后才开表：两次 start 之间在飞的那一发会带着旧 jobId 回来，它对不上这一代。
    jobRef.current = jobId;
    pollRef.current = setInterval(() => {
      void pollStatus(jobId);
    }, REBUILD_POLL_MS);
  }

  async function start(): Promise<void> {
    const trimmedRoot = root.trim();
    // 卡片只做「像不像绝对路径」的前置提示；真正的根判据在宿主（按平台）。POSIX `/…`、
    // win32 盘符 `C:\…`/`C:/…` 与 UNC `\\server\share` 三种都放行到宿主再判。
    const absolute =
      trimmedRoot.startsWith("/") ||
      WIN32_ABSOLUTE_ROOT.test(trimmedRoot) ||
      trimmedRoot.startsWith(BACKSLASH + BACKSLASH);
    if (!absolute) {
      setRebuild({ phase: "error", output: t("rebuildRootNotAbsolute") });
      return;
    }
    stopPolling();
    setRebuild({ phase: "running", output: t("rebuildStarting") });
    try {
      await startOnce();
    } catch (error) {
      // gates-allow: 重建启动失败已经显示在卡片上；事件回调没有可返回的结果
      stopPolling();
      setRebuild({ phase: "error", output: errorText(error) });
    }
  }

  return {
    root,
    roots: access.roots,
    serverReady: access.serverReady,
    embeddingCatalog: access.embeddingCatalog,
    state: rebuild,
    setRoot,
    start,
  };
}

function ZgCard(props: CardSlotProps): ReactNode {
  const { t } = props;
  const snap = props.useCard((state) => state);
  // 快照契约 {status, writable, value:{...}}：配置值在 snap.value 内。
  // 旧实现 `value = snap` 取整个快照顶层，配置永远读不到（恒显示默认值）
  // ——对齐同类卡片的 snap.value 解构。
  const { status, writable: isSnapWritable } = snap;
  const writable = status === "ready" && isSnapWritable;
  const value = snapshotValue(snap);

  // 保存条状态：touched = 用户动过的字段（defaultLimit: undefined = 清空 → unset）
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const rebuildView = useRebuild(t, props.rebuildRemote);
  const { touched, setTouched, setField, discard, invalid, dirtyKeys } = useCardDraft(value, {
    onDiscard: () => {
      setSaveError(null);
    },
  });

  // 七个字段一律走草稿层（lib/card-logic.draftFields）：任何字段绑回已提交快照，
  // 该字段的受控输入就会吞键击（select 弹回旧值、input 改不动），而旁边的字段却
  // 能改——同一张卡两种行为，用户只能理解为「这个设置改了没用」。
  const fields = draftFields(touched, value);
  // 越界字段集 / 重置信号：越界草稿压根不进 touched（`NumberField` 对它不调 `onChange`），
  // 不单独记就与「草稿为空」在保存条上同形 —— 用户点保存，别的字段写出去、这一格静默丢掉。
  // 越界集与重置信号由 shared 的 `useCardDraft()` 提供（与其他带数字字段的卡共用同一套判定）。
  const { blocked, fields: invalidFields, resetToken, reportInvalid } = invalid;
  // 计数按字段去重：一个字段可以先写进合法草稿（进 touched）再改成越界草稿，两处都记
  // 会把「已修改 N 项」多算一格。shared 的 `InvalidFields.fields` 就是给这一步用的。
  const dirtyCount = new Set([...dirtyKeys, ...invalidFields]).size;
  const dirty = dirtyCount > 0 || blocked;

  const save = async (): Promise<void> => {
    const keys = diffTouched(touched, value);
    if (keys.length === 0 || blocked) {
      return;
    }
    setBusy(true);
    setSaveError(null);
    // 发起保存那一刻的越界集：写请求在途期间字段仍可编辑，这期间新上报的越界草稿
    // 不能因为「保存成功」被 clear 连带抹掉。`clear(guard)` 按引用判「期间有没有人上报过」，
    // 不一致就整次作废（集合与 resetToken 都不动），用户的新草稿与保存门禁一起保住。
    const invalidAtSubmit = invalid.fields;
    const ops: Promise<boolean>[] = [];
    for (const key of keys) {
      const draft = touched[key];
      if (draft === undefined) {
        // unset 语义：defaultLimit 清空 → 回默认值（行 config 里给的那一份优先，其次 schema
        // 的 .default()，值源在 lib/limits.ts）
        ops.push(props.unset(key));
      } else {
        ops.push(props.set(key, draft));
      }
    }
    try {
      const results = await Promise.all(ops);
      // 受理结果消费：任一字段 false（宿主拒绝/写入被跳过）→ saveRejected 且**整批保留
      // touched**（fail-closed：不区分"哪些成了"，宁可让用户重按一次保存，也不静默丢
      // 修改）；传输失败 rejection → saveFailed（带原因）。
      if (results.some((accepted) => !accepted)) {
        setBusy(false);
        setSaveError(t("saveRejected"));
        return;
      }
    } catch (error) {
      setBusy(false);
      setSaveError(t("saveFailed", { reason: errorText(error) }));
      return;
    }
    const savedKeys = new Set(keys);
    const next = Object.fromEntries(
      Object.entries(touched).filter(([entryKey]) => !savedKeys.has(entryKey)),
    );
    setBusy(false);
    setTouched(next);
    invalid.clear({ guard: invalidAtSubmit });
  };

  const deps: CardDeps = {
    t,
    fields,
    writable,
    editable: writable && !busy,
    roots: rebuildView.roots,
    serverReady: rebuildView.serverReady,
    embeddingCatalog: rebuildView.embeddingCatalog,
    root: rebuildView.root,
    rebuild: rebuildView.state,
    dirty,
    blocked,
    resetToken,
    reportInvalid,
    dirtyCount,
    busy,
    saveError,
    setField,
    setRoot: rebuildView.setRoot,
    onSave: () => {
      void save();
    },
    onDiscard: discard,
    onRebuild: () => {
      void rebuildView.start();
    },
  };
  return buildCardBody(deps);
}

/**
 * 官方 `LocaleRuntime.register` **类型化**重载的字典参数，取在本包命名空间上：
 * `Record<BuiltInLocaleId, LocaleDictOf<'zvec-grep'>>`——两语（官方 `BuiltInLocaleId`
 * = `LOCALE_IDS` 的 `"zh" | "en"`）必须齐、每语的键集必须等于 `UiMessages`，都由官方
 * 表达式给出，本地不再抄字典形状。
 */
export type LocaleCatalog = Record<BuiltInLocaleId, LocaleDictOf<typeof NS>>;

/** 会话侧栏小节槽位名（与下面 SlotMap 声明及宿主契约逐字一致）。 */
const SESSION_PANEL_SECTION = "conversation.session.panel.section";

/**
 * session-panel 的 SlotMap 合并来自 @deepseek-ai/dsh-client-ui-session-panel/client。
 * 本包不声明该 UI 包作依赖（它只在宿主里提供槽位，不进本包发布面），这里按
 * `lib/types/client/slots.d.ts` 的 list 契约就地补一条声明。
 */
declare module "@deepseek-ai/dsh-client-ui-slots/client" {
  interface SlotMap {
    "conversation.session.panel.section": {
      kind: "list";
      scope: "session";
      owner: {
        readonly presentation: "docked" | "overlay";
        readonly dismissOverlay: () => void;
      };
    };
  }
}

/** 会话侧栏的索引小节：只读宿主 daemon 的候选根与服务状态。 */
function ZgPanelSection(props: {
  readonly t: Translate;
  readonly reader: RebuildReader | undefined;
}): ReactNode {
  const { t, reader } = props;
  const [roots, setRoots] = useState<RebuildRoots | null>(null);
  useEffect(() => {
    let live = true;
    const load = async (): Promise<void> => {
      if (reader === undefined) {
        return;
      }
      try {
        const next = await reader.roots();
        if (live) {
          setRoots(next);
        }
      } catch {
        // gates-allow: 侧栏小节允许静默缺席：读不到就不画。
      }
    };
    void load();
    return () => {
      live = false;
    };
  }, [reader]);
  if (reader === undefined || roots === null) {
    return null;
  }
  const ready = roots.serverReady === true;
  return createElement(
    KpiGrid,
    null,
    createElement(KpiTile, {
      label: t("panelRoots"),
      value: roots.roots.length,
      count: roots.roots.length,
    }),
    createElement(KpiTile, {
      label: t("panelServer"),
      value: ready ? t("panelReady") : t("panelNotReady"),
    }),
  );
}

export interface ClientCtx {
  /**
   * cordis 官方效应面（installed `@deepseek-ai/cordis/lib/types/fiber.d.ts` 的
   * `interface Context extends Pick<Fiber, 'effect'>`，同文件 :157/:159 两个重载）。
   * 原先这里抄的是 `(factory: () => (() => void) | undefined, label?: string) => void`：
   * 官方的工厂只收 `SyncEffect` / `Effect`（同文件 :49-51），两者都**不含** `undefined`
   * （:152 还明写 `execute` 返回非法形状时抛 `TypeError`），返回类型更是可 await 的
   * disposer（`Disposable<Promise<void>>` / `AsyncDisposable<Promise<void>>`）而不是
   * `void`——那一份抄写把 cordis 的入参与返回都挡在了编译期之外。
   */
  effect: Context["effect"];
  /**
   * 显式读一个**可选**客户端服务（`ctx.get`，不受 cordis 的 inject 门禁约束）。本卡只用它
   * 取远程通道：没装远程通道的部署里卡片仍要照常渲染，把 `remote` 写进 inject 会让整条入口
   * 不激活（见 src/rebuild-reader.ts 的文件头）。
   */
  get?: (name: string, strict?: boolean) => unknown;
  /**
   * 官方 `SlotRegistry`（renderer 把它增强进 cordis `Context`，installed
   * `dsh-client-ui-renderer/lib/types/client/index.d.ts`）的**方法子集投影**。取 `Pick`
   * 而不是 `Context["slots"]` 整类型：`SlotRegistry` 是带 private 字段的 cordis
   * `Service` 类（同目录 `registry.d.ts` 的 `private readonly _core` 等），TS 对它
   * 做名义比较，测试替身无法满足。`register` 逐字复用 `SlotCore['register']`（同文件 :85
   * `readonly register: SlotCore['register']`，两个重载），`inject` 是「按槽位声明生命
   * 周期装 effect」那一位（disposer 随 collapse 重跑工厂的语义就写在它的 doc 里）。
   * 合并进 `SlotMap` 的槽位键在这里是**编译期受检**的：`inject` 的 key 参数域就是
   * `keyof SlotMap & string`，`KindOptions`（`@deepseek-ai/dsh-client-ui-slots` 的
   * index.d.ts）再按 `SlotMap[K]['kind']` 分发——`plugins.bundle.config` 是
   * keyed 槽 → 注册项的 `key` **必填**（原来照抄的 `{ name: string; key?: string }`
   * 允许漏 key，而漏 key 的注册在宿主里根本匹配不上）。
   * ⚠ 本包不 merge 任何槽位：`plugins.bundle.config` 这条 key 由**属主包**
   * plugin-manager 交出（installed `dsh-client-ui-plugin-manager/lib/types/client/
   * slot-contract.d.ts`，文件头明写「A registrant merges this contract with
   * `import type` and registers through `ctx.slots`; it never imports this package at
   * runtime」）。本包把它载入 program 的入口是 `lib/card-logic.ts` 顶部那条
   * `import type { ConfigPageForm }`（本卡的快照状态位就从那里取，见其 `CardSnapshot`）；
   * 没有它，官方 key 域里只剩 renderer 自己 merge 的 `'root'`，下面那一处
   * `slots.inject("plugins.bundle.config", …)` 与 register 项里的同名 `name` 都会当场红
   * （实测 TS2345：`Argument of type '"plugins.bundle.config"' is not assignable to
   * parameter of type '"root"'`）。
   */
  slots: Pick<SlotRegistry, "inject" | "register">;
  /**
   * 0.1.7 的配置表单服务（installed
   * `dsh-client-ui-settings/lib/types/client/config-form.d.ts` 交出
   * `Context.configForms`，`get(entryId)` 按 profile 条目 id 取那张共享表单，实现就是
   * `new ConfigFormController(this.owner, { namespace: entryId }, …)`——入参原样当作 settings
   * 命名空间，与本包 host 侧的隐式命名空间同源）：取代已被宿主移除的
   * `settingsScope`（installed 全树零命中）。注入只需 `configForms` 本身——写侧的
   * `remote.settings` 由 provider 自己的 fiber 承担（`config-form.d.ts` 明写
   * 「letting a shared form write through the caller's context would make every caller
   * declare `remote.settings`」，故此处不必声明）。
   *
   * ⚠ 只用 `get` 这一位，故按方法子集投影——官方 `ConfigForms` 是带 private 字段的
   * Service 类，TS 对其做名义比较，测试替身无法满足，**不得**写成 `ConfigForms`。
   * 返回类型 `SettingScope` 现在是官方 `ConfigForm<Record<string, unknown>>` 的别名
   * （见 lib/card-logic.ts），快照字段一名一改这里就会编译失败。
   */
  configForms: {
    get: (entryId: string) => SettingScope;
  };
  /**
   * 官方 `@deepseek-ai/dsh-client-locale` 的 client 面（installed
   * `dsh-client-locale/lib/types/client/index.d.ts`）在**类型化**那两条重载上的投影：
   * - `register`：`register<N extends Extract<keyof LocaleNamespaceMap, string>>(ns: N,
   *   dicts: Record<BuiltInLocaleId, LocaleDictOf<N>>): () => void`（:199，`class
   *   LocaleRuntime` 起）。取在
   *   `typeof NS` 上：字典参数就是上面那个 `LocaleCatalog`，两语必须一次交齐、每语键集
   *   必须等于本包 `UiMessages`，都由官方表达式给出。返回的是**一个** disposer——官方实现
   *   对对象形式的入参 `Object.entries(dicts)` 逐语登记、并回一条撤掉本次全部语言的回收
   *   函数（installed `dsh-client-locale/lib/client.js` 的 `register(ns, localeOrDicts,
   *   dict)`：`const pairs = typeof localeOrDicts === "string" ? [[localeOrDicts, dict]] :
   *   Object.entries(localeOrDicts)`，然后 `return () => { … for (const [locale, entries]
   *   of pairs) … }`），与逐语两次注册 + 两个 disposer 的旧写法等价。
   *   ⚠ 不走官方那条**未类型化**的三参重载（`register(ns, locale, dict: LocaleDict)`，
   *   同文件；`LocaleDict = Record<string, string>`，同文件）：`UiMessages` 按本包 lint 的
   *   `consistent-type-definitions` 必须是 `interface`，而 interface 没有隐式索引签名，
   *   交不进那条扁平字典（实测 TS2345：`Argument of type 'UiMessages' is not assignable to
   *   parameter of type 'LocaleDict'. Index signature for type 'string' is missing in type
   *   'UiMessages'`）。走有限键映射那条既满足官方契约，又让「少一门语言」「多一个键」
   *   都在编译期红。
   * - `bind`：官方**类型化**那条（`bind<N …>(ns: N): TranslateNS<N>`），取在
   *   `typeof NS` 上就是 `TranslateNS<'zvec-grep'>`（见 ui-messages.ts 的 `Translate`）。
   *   本包命名空间已 merge 进 `LocaleNamespaceMap`，所以这条重载可用；顺带白拿一根漂移
   *   针——`NS` 与那条 merge 的表键分叉时，两条重载都对不上（类型化的约束不满足；
   *   未类型化的回 `Translate<string>`，与窄键集不兼容）。
   */
  locale: {
    register: (ns: typeof NS, dicts: LocaleCatalog) => () => void;
    bind: (ns: typeof NS) => Translate;
  };
}

const inject = ["slots", "configForms", "locale"];

function apply(ctx: ClientCtx): void {
  // 本条目的共享表单：条目 id == cordis.patch.yml 里的裸 id `zvec-grep`（0.1.7 起
  // settings 命名空间即条目 id，不再有独立的 register 命名空间），与 host 半隐式注册的
  // 命名空间同源，故直接复用 NS。表单生命周期归 provider（消费者这边没有 dispose）。
  const scope = ctx.configForms.get(NS);
  const store = cardStore(scope);
  // 卡片文案交给官方 locale：把本包两语字典**一次性**交给类型化那条 register 重载
  // （官方要求每个内置 locale 都在、键集等于本包字典，缺一门即编译期红；它回**一个**
  // disposer，撤掉这一次调用登记的全部语言，随本 effect 回收），再 bind 出稳定的取文案
  // 函数交给卡片。语言切换由宿主驱动 slot 重渲染，无需重载页面。
  ctx.effect(() => ctx.locale.register(NS, UI_MESSAGES), "zvec-grep-card: locale dictionaries");
  const t = ctx.locale.bind(NS);
  // 远程读取接口的读取器在 apply 期造一次；remote 服务与 $mount 都由读取器在调用时现取
  // （apply 期它们可能还没注册，见 src/rebuild-reader.ts）。错误文案按当前 locale 现取。
  const rebuildRemote = createRebuildReader(ctx, {
    remoteMissing: () => t("rebuildRemoteMissing"),
    namespaceMissing: (serviceKey: string) => t("rebuildNamespaceMissing", { serviceKey }),
  });
  // 写通道受理结果**原样透传**给卡片（消费在 save()：false → saveRejected 且整批保留
  // touched；这里只补字段级 console.error 供排查，rejection 照旧上抛给 save 的
  // Promise.all 统一处理成 saveFailed 文案）。
  const writeField = async (field: string, valueDraft: unknown): Promise<boolean> => {
    try {
      return await scope.set(field, valueDraft);
    } catch (error) {
      console.error(`[zvec-grep] set ${field} failed:`, error);
      throw error;
    }
  };
  const unsetField = async (field: string): Promise<boolean> => {
    try {
      return await scope.unset(field);
    } catch (error) {
      console.error(`[zvec-grep] unset ${field} failed:`, error);
      throw error;
    }
  };
  ctx.slots.inject(SESSION_PANEL_SECTION, () =>
    ctx.slots.register(
      {
        name: SESSION_PANEL_SECTION,
        id: "zvec-index",
        order: 130,
        label: () => t("indexSection"),
        inject: () => ({ t, reader: rebuildRemote }),
      },
      ZgPanelSection,
    ),
  );
  ctx.slots.inject("plugins.bundle.config", () => {
    const unregister = ctx.slots.register(
      {
        // 0.1.6：settings.plugin.item 已删除；plugins.bundle.config 按 bundle 包名 keyed。
        // 0.1.7 复核：槽位仍在（installed dsh-client-ui-plugin-manager/lib/types/client/
        // slot-contract.d.ts），故本段仍在——换掉的只是它读写的表单来源。
        // 键值已定案（此处曾留 `⚠ 键值待议`）：owner 派发的是
        // `entryKey: pkg.name`，pkg.name 就是 bundle 的 npm 包名（installed
        // dsh-client-ui-plugin-manager 的 `renderSlot(...)` 与
        // `ledger.bundles.has(openPkg.name)`；slot-contract.d.ts「keyed by the
        // bundle's package name」）。按裸条目 id 注册 = renderer 的
        // `e.options.key === opts?.entryKey` 匹配不到 entry =
        // bundle 页面上这张卡**完全不渲染**，所以这里必须是 BUNDLE_PKG。
        // 表单侧不变：上面 `ctx.configForms.get(NS)` 仍吃裸条目 id（installed
        // dsh-client-ui-settings 的 `get(entryId)` 把入参原样当 settings 命名空间）。
        name: "plugins.bundle.config",
        key: BUNDLE_PKG,
        inject: () => ({
          t,
          hooks: { card: store },
          set: writeField,
          unset: unsetField,
          rebuildRemote,
        }),
      },
      ZgCard,
    );
    // 只注销这一次声明：slots.inject 的回调在槽位声明被收回、再次声明时会再次运行（installed
    // dsh-client-ui-renderer/lib/types/client/registry.d.ts "Collapse disposes the
    // effect and a later declaration runs it again"），而 scope/store 是每次 apply 只建
    // 一次的共享物。0.1.7 里也无从 dispose：`configForms.get()` 交回的是 provider 持有
    // 的共享表单（installed config-form.d.ts "The entry's form, owned by this
    // provider"），`ConfigForm` 接口（config-form-types.d.ts）没有 dispose，销毁
    // 由 provider 在自己的 teardown 统一做（installed dsh-client-ui-settings 里的
    // `Promise.all([...this.forms.values()].map((form) => form.dispose()))`）。表单共享且长活，所以工厂重跑后
    // 写入依然写到磁盘；旧 `settingsScope` 那种「离开插件页一次之后 scope 永久 disposed、
    // 保存看起来成功却一条都没写进去」的坑（0.1.6 的 fiber 级 dispose + enqueue 对
    // disposed 直接 resolve）随该服务一起消失。
    return unregister;
  });
}

export { inject, apply };
