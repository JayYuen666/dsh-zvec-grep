// lib/messages.ts —— host 半文案字典（中英双语）。
//
// 只管 host 半：设置卡的 UI 文案走官方 @deepseek-ai/dsh-client-locale
// （client 侧 `ctx.locale.register(ns, dicts)` + `bind`/`t`，见 src/client-entry.ts）。
// host 侧没有官方 i18n 面，工具描述、参数说明、工具回显与 guard 拒绝理由只能自带字典；
// 语言取官方 settings 的 `locale.preference`（shared 的 resolveLocalePreference），未注册即中文。
//
// 键集一致由 tsc 保证：zh / en 两份都标注同一个 ZvecGrepMessages 类型，少键多键在编译期红。
// 带变量的文案用 `{name}` 占位符 + fill() 填（与官方 locale 的插值语法同源，两侧一套写法），
// 字典本身是扁平字符串表。console.* 的日志、注释、索引路径/命令 argv/枚举值不在此列。
// 这张表就是 host 半的全部文案：没有渲染点的文案不建表（卡片的 <select> 只显示「引用（维度）」，
// 那一行人读规则写在 lib/embedding-catalog.ts 的注释里）。

import { type MessagesCatalog, fillPlaceholders } from "@jayyuen66/dsh-plugin-shared/tool";

/** 本包 host 侧产出的全部人读文案（工具描述、工具回显、guard 理由、重建读取接口的拒绝）。 */
export interface ZvecGrepMessages {
  // ── 工具描述（模型可见）──────────────────────────────────────────────────────
  /** zg_search 的 description。 */
  readonly searchToolDescription: string;
  /** zg_index 的 description。 */
  readonly indexToolDescription: string;
  /** zg_status 的 description。 */
  readonly statusToolDescription: string;
  /** zg_callers 的 description。 */
  readonly callersToolDescription: string;
  /** zg_callees 的 description。 */
  readonly calleesToolDescription: string;

  // ── 工具参数说明（模型可见）──────────────────────────────────────────────────
  /** zg_search 的 root。 */
  readonly rootSearchDescription: string;
  /** zg_index 的 root。 */
  readonly rootIndexDescription: string;
  /** zg_status 的 root。 */
  readonly rootStatusDescription: string;
  /** zg_callers / zg_callees 的 root。 */
  readonly rootRelationshipDescription: string;
  readonly queryDescription: string;
  readonly queriesDescription: string;
  readonly ftsDescription: string;
  readonly vectorDescription: string;
  readonly fuseDescription: string;
  readonly limitDescription: string;
  /** zg_search 的 preview（含取值域与缺省）。 */
  readonly previewDescription: string;
  /** zg_search 的 refresh（没有守护进程或 clientMode 被钉死时在命令构造前拒绝）。 */
  readonly refreshDescription: string;
  /** zg_search 的 globs（带示例）。 */
  readonly globsDescription: string;
  /** zg_index 的 globs。 */
  readonly globsIndexDescription: string;
  readonly insensitiveGlobsDescription: string;
  /** zg_search 的 fileTypes（带示例）。 */
  readonly fileTypesDescription: string;
  /** zg_index 的 fileTypes。 */
  readonly fileTypesIndexDescription: string;
  readonly excludedFileTypesDescription: string;
  readonly symbolTypesDescription: string;
  readonly preferSymbolDescription: string;
  readonly modifiedAfterDescription: string;
  readonly modifiedBeforeDescription: string;
  readonly deviceDescription: string;
  /** zg_search 的 files（文件发现模式，0.3.0 `zg --rg --files`）。 */
  readonly filesDescription: string;
  /** zg_search 的 category（引擎分类过滤，0.3.0 新增）。 */
  readonly categoryDescription: string;
  /** zg_search 的 categoryNot。 */
  readonly categoryNotDescription: string;
  /** zg_index 的 nestedGit（0.3.0 新增扫描规则）。 */
  readonly nestedGitDescription: string;
  readonly resetPathsDescription: string;
  readonly confirmDescription: string;
  readonly embeddingDescription: string;
  readonly rebuildDescription: string;
  readonly graphDescription: string;
  /** zg_callers / zg_callees 的 symbol。 */
  readonly symbolDescription: string;
  /** zg_callers / zg_callees 的 limit。 */
  readonly relationshipLimitDescription: string;
  readonly dropDescription: string;
  readonly ignoreFilesDescription: string;
  readonly excludeSecretsDescription: string;
  readonly hiddenDescription: string;
  readonly noIgnoreDescription: string;
  readonly maxDepthDescription: string;
  readonly maxFileSizeBytesDescription: string;
  readonly followDescription: string;
  readonly embeddingConcurrencyDescription: string;
  readonly indexDirDescription: string;
  readonly ftsLangDescription: string;
  readonly ftsTokenizerDescription: string;
  readonly ftsFiltersDescription: string;
  readonly autoCodeFilterDescription: string;
  readonly ftsExtraParamsDescription: string;

  // ── systemPrompt 注入段 + skill 正文 ───────────────────────────────────────
  /** 工作区检索规则**全文**：注册成虚拟 skill 的正文，模型按需加载。
   *  它不再常驻提示词——常驻的是下面那份摘要。 */
  readonly routingText: string;
  /** 工作区检索硬规则**摘要**：常驻 systemPrompt 的那一段。
   *  只保留「不照做就会被门禁拒绝」的规范；机制细节（配额算法、重建流程、embedding
   *  选择、root 授权的完整口径）留在 routingText 里由 skill 按需加载。 */
  readonly routingSummary: string;
  /** skill 目录里那行说明（模型据此决定要不要加载 `routingText`）。
   *  与 systemPrompt 摘要分开写：摘要是「你不照做就会被拦」，这行是「什么时候值得读全文」。 */
  readonly skillDescription: string;

  // ── 工具入参形状错误 ───────────────────────────────────────────────────────
  /** 入参不是 JSON 对象：`{name}` 工具名、`{received}` 收到的类型。 */
  readonly argsMustBeObject: string;
  /** 缺必填参数：`{name}` 工具名、`{fields}` 逗号连接的字段名。 */
  readonly missingRequiredArgs: string;

  // ── shell 执行回显 ─────────────────────────────────────────────────────────
  /** 沙箱事实后缀模板：`{mode}`、`{enforcement}`（已填好的 enforcement 片段）。 */
  readonly sandboxFacts: string;
  /** enforcement 片段：`{value}` 沙箱执行强度。 */
  readonly sandboxEnforcement: string;
  /** 沙箱 runner 启动失败（zg 未被执行）：`{facts}` 沙箱事实。 */
  readonly runnerFailed: string;
  /** 沙箱策略拒绝一次文件操作：`{facts}` 沙箱事实。 */
  readonly sandboxDenied: string;
  /** 沙箱策略未随会话下发时的尾注：`{reason}` 具体原因。 */
  readonly sandboxPolicyDegraded: string;
  /** 降级原因：本次调用没有会话。 */
  readonly sandboxPolicyNoSession: string;
  /** 降级原因：宿主没有 sandboxPolicy 服务。 */
  readonly sandboxPolicyServiceMissing: string;
  /** 降级原因：sandboxPolicy.resolve 抛错。 */
  readonly sandboxPolicyResolveFailed: string;
  /** 超长错误首尾各留一段：`{head}`、`{tail}`。 */
  readonly detailMiddle: string;
  /** 执行超时（--refresh wait 的代价与出路）。 */
  readonly timeoutFailure: string;
  /** 执行被中止。 */
  readonly abortedFailure: string;
  /** 等待同根重建落定超时：`{root}`、`{seconds}`。*/
  readonly rebuildWaitTimeout: string;
  /** 等待同根重建落定期间被取消：`{root}`。*/
  readonly rebuildWaitAborted: string;
  /** 索引锁被非重建操作占用（常见是增量刷新）：`{op}`（占锁方自报操作名）。 */
  readonly lockBusyOtherOperation: string;
  /**
   * 远程 embedding 授权被拒（0.3.0 `ZG.ENGINE.PERMISSION_DENIED`）时的补注：上游报错
   * 原文自带可照抄的 `zg --auth grant` 命令，这里补本部署侧的两条出路（部署开关或 grant）。
   */
  readonly remoteAuthDenied: string;
  /**
   * `transport=mcp` 档拉起守护进程失败：`{detail}`。这一档不静默回退 CLI——用户显式
   * 选了 MCP 就是显式承担了 daemon 的存在；失败要交代两条出路（手动 `zg --server on`、
   * 或换回 auto/cli 档），以及 token 文件丢失这种需要手工收尾的已知形态。
   */
  readonly daemonStartFailed: string;
  /** MCP 端点配置非法（形状与允许值）。 */
  readonly daemonUrlInvalid: string;
  /** MCP 传输上收到 `device` 参数（daemon 侧无此面）：`{field}`。 */
  readonly deviceUnsupportedOnDaemon: string;
  /** MCP 调用本身失败（网络/会话/协议层，非 zg 错误文本）：`{detail}`。 */
  readonly mcpCallFailed: string;
  /** auto 档 daemon 失败后同调用回退 CLI 的可见说明。 */
  readonly daemonFallbackNote: string;
  /** 该根正在重建时的状态投影：`{root}`、`{jobId}`。*/
  readonly statusRebuilding: string;
  /** `--check-ready` 判出未就绪时的收尾注脚（报告已在上方）：`{root}`、`{detail}`。 */
  readonly statusNotReady: string;
  /** status 明确要求重建时追加的指引；`{version}` 为实际/期望版本说明，可能为空串。 */
  readonly statusIndexRebuildRequired: string;
  /** zg_status 的 checkReady 参数说明。 */
  readonly checkReadyDescription: string;
  /** zg_search 的 trace 参数说明。 */
  readonly traceDescription: string;
  /** 模型侧后台索引已启动：`{root}`、`{jobId}`、`{command}`。 */
  readonly indexBackgroundStarted: string;
  /** zg_index 的 background 参数说明。 */
  readonly backgroundDescription: string;
  /** 同根重建正在进行中、无法跟随其作业时的应答。 */
  readonly endpointRebuildInFlight: string;
  /** 前台重建撞上同根在飞重建时的工具回执：`{root}`。 */
  readonly indexRebuildInFlight: string;
  /** root 未获授权：`{root}`、`{cwd}`。 */
  readonly rootNotAuthorized: string;
  /** 无会话工作区时的 `{cwd}` 占位说法。 */
  readonly rootNoSession: string;
  /** 策略拒绝导致的失败：`{exit}`、`{denied}`、`{detail}`。 */
  readonly deniedFailure: string;
  /** zg 未安装（exit 127）：`{detail}`。 */
  readonly notInstalledFailure: string;
  /** zg 版本低于下限：`{actual}`、`{minimum}`。 */
  readonly zgVersionTooOld: string;
  /** 显式 root 的用户确认理由（喂官方 approval）：`{root}`、`{cwd}`。 */
  readonly rootApprovalReason: string;
  /** 显式 root 的用户确认提示（两语各一份，随 displayReason 交给 UI）：`{root}`。 */
  readonly rootApprovalPrompt: string;
  /** 通用失败：`{exit}`、`{detail}`。 */
  readonly genericFailure: string;
  /** 详情尾巴（「 详情：…」句式）：`{detail}` 错误正文。 */
  readonly detailPrefix: string;
  /** 详情尾巴（「：…」紧贴句式，通用失败用）：`{detail}`。 */
  readonly detailColon: string;
  /**
   * 无 `Code:` 行的失败补的那条 `--debug` 指引（接在通用失败之后，无占位符）。
   * 上游不带 `--debug` 时会把两类失败塌成一句没有错误码的文案，本包的按码归因在那一刻
   * 正好失效——所以这条只说「怎么拿到可归因的文本」，不猜原因。
   */
  readonly noErrorCodeHint: string;
  /** stdout 截尾：`{maxBytes}`、`{spill}` 写到磁盘提示。 */
  readonly outputTruncated: string;
  /** 完整输出写到磁盘位置：`{path}`。 */
  readonly spillNote: string;
  /** 成功但被拒过文件操作的警告：`{denied}`。 */
  readonly sandboxWarning: string;
  /** stderr 回显（降级提示常在这里）：`{marked}`、`{tail}`。 */
  readonly stderrNote: string;
  /** 命中摘要（0.3.0：组计数维度已消失，只剩去重位置）：`{unique}`、`{limit}`、`{truncated}`。 */
  readonly hitSummary: string;
  /** 命中摘要的「输出已截尾」片段（计数只含保留部分）。 */
  readonly hitTruncated: string;
  /** root 目录不存在：`{root}`。 */
  readonly rootMissing: string;

  // ── 后台重建任务的输出标记 ─────────────────────────────────────────────────
  /** 任务输出按内存上限截尾的标记。 */
  readonly jobOutputTruncated: string;
  /** 执行器缓冲区溢出丢过字节的标记。 */
  readonly jobOutputLost: string;
  /** 重建进程的 runner 失败：`{facts}`。 */
  readonly rebuildRunnerFailed: string;
  /** 重建过程中的策略拒绝：`{denied}`。 */
  readonly rebuildDenied: string;
  /** 超时强杀：`{minutes}` 分钟数。 */
  readonly rebuildTimeout: string;
  /**
   * 写进官方注册表 `detail` 的超时理由（**模型侧** job_list/job_output 读得到）：
   * `{minutes}` 分钟数。注册表把它追加在生产者结局之后（实测 `signal: SIGTERM; …`），
   * 不带它就与"用户手工 job_kill 掉了这次重建"完全同形。
   */
  readonly jobReasonTimeout: string;
  /** 写进官方注册表 `detail` 的卸载理由（无变量）。 */
  readonly jobReasonUnload: string;

  // ── 重建读取接口（Typert Remote 的三个方法）回显给人的拒绝 ──────────────────────
  /** root 参数不合法：`{reason}`。 */
  readonly endpointRootInvalid: string;
  /** root 不在观测白名单内：`{root}`。 */
  readonly endpointRootUntracked: string;
  /** root 目录已消失：`{root}`。 */
  readonly endpointRootGone: string;
  /** 启动重建进程失败：`{reason}`。 */
  readonly endpointStartFailed: string;
  /** 宿主没提供 ctx.jobs（官方注册表未装载）⇒ 重建动作端点直接回答不可用，无降级形态。 */
  readonly endpointJobsUnavailable: string;
  /**
   * 官方容量闸拒了这次启动（未拥有作业共用一只桶，实测满员是**拒绝**而不是淘汰在跑的）：
   * `{limit}` 是宿主给的上限。取的是错误里那个数字，不把宿主英文原话贴进卡片。
   */
  readonly endpointJobsAtCapacity: string;
  /** jobId 已移出历史窗口：`{maxJobs}`。 */
  readonly unknownJobId: string;
  /** 应答只回尾部若干字符：`{shown}`、`{total}`。 */
  readonly jobOutputView: string;

  // ── lib/cli.ts 的入参校验文本（纯函数用，字典由调用点注入）────────────────
  /** 文本超上限：`{name}`、`{maxChars}`、`{actual}`。 */
  readonly textTooLong: string;
  /** 非字符串：`{name}`、`{received}`。 */
  readonly mustBeString: string;
  /** 含 NUL 字节：`{name}`。 */
  readonly noNulBytes: string;
  /** 非布尔：`{name}`、`{received}`。 */
  readonly mustBeBoolean: string;
  /** 传输模式非法：`{received}`、`{allowed}`。 */
  readonly clientModeInvalid: string;
  /** 预览档位非法：`{received}`、`{allowed}`。 */
  readonly previewInvalid: string;
  /** 刷新策略非法：`{received}`、`{allowed}`。 */
  readonly refreshInvalid: string;
  /**
   * `refresh=background` 在守护进程缺席时**不再静默降级**，而是构造期即拒：
   * 上游对 `--refresh background` 在直连模式下只往 stderr 打一行 warning 就当过了，
   * 模型以为自己启用了后台刷新、其实索引一动不动。`{root}` 是这次检索的工作区。
   */
  readonly refreshBackgroundNeedsServer: string;
  /** zg_status 末尾补的守护进程就绪态（就绪那一条分支）：无占位符。 */
  /**
   * `refresh=background` 被**部署钉死的 `clientMode: direct`** 挡住时的那句（`{root}`）。
   * 与守护进程缺席分开：那一档叫用户去 `zg --server on` 是对的，这一档那么说就是指错方向
   * ——模式是部署在 cordis.yml 的行 config 里定的，得回那里改。
   */
  readonly refreshBackgroundPinnedDirect: string;
  /** zg_status 末尾补的守护进程就绪态（就绪那一条分支）：无占位符。 */
  readonly serverReadyNote: string;
  /** zg_status 末尾补的守护进程就绪态（未就绪那一条分支）：无占位符。 */
  readonly serverUnavailableNote: string;
  /** 符号类型不在 zg 闭集内：`{received}`、`{allowed}`。 */
  readonly symbolTypeInvalid: string;
  /** `..` 越出文件系统根：`{path}`。 */
  readonly rootEscapesFs: string;
  /** root 非字符串：`{received}`。 */
  readonly rootMustBeString: string;
  /** root 缺失（内部调用）。 */
  readonly rootRequired: string;
  /** root 非绝对路径：`{path}`。 */
  readonly rootMustBeAbsolute: string;
  /** root 是文件系统根目录。 */
  readonly rootIsFsRoot: string;
  /** root 缺失（可省略时的完整出路）。 */
  readonly rootRequiredWithFallback: string;
  /** limit 给了但不是非负整数（缺失是合法用法，走默认值）。 */
  readonly limitInvalid: string;
  /** limit 越出允许区间被拒绝：`{min}`、`{max}`。 */
  readonly limitOutOfRange: string;
  /** 非字符串数组：`{name}`。 */
  readonly mustBeStringArray: string;
  readonly mustBeStringOrArray: string;
  /** 非纯 JSON 对象：`{name}`、`{received}`。 */
  readonly mustBeJsonObject: string;
  /** 数组超条数：`{name}`、`{maxItems}`、`{actual}`。 */
  readonly tooManyItems: string;
  /** 数组含非字符串项：`{name}`、`{received}`。 */
  readonly nonStringItem: string;
  /** 整条命令超字节上限（UTF-8 计，防 E2BIG）：`{length}`、`{maxBytes}`。 */
  readonly commandTooLong: string;
  /** 检索路由超上限：`{count}`、`{max}`。 */
  readonly tooManyQueryRoutes: string;
  /** zg_search 一条路由都没有。 */
  readonly searchNeedsQuery: string;
  /** 关系查询缺 symbol 或为空白。 */
  readonly symbolRequired: string;
  /** 穷举模式缺 pattern：`{name}`。 */
  readonly exhaustiveNeedsPattern: string;
  /** 穷举模式收到索引侧参数：`{names}`。 */
  readonly exhaustiveConflicts: string;
  /** 文件发现模式收到用不上的参数：`{names}`。 */
  readonly filesConflicts: string;
  /** 显式 embedding 不在本地清单、且部署未开放远程：`{reference}`、`{choices}`。 */
  readonly embeddingNotAllowed: string;
  /** 引用属于当前 zg 不具备的 HEAD 模型/http 能力（实验开关或升级指引）：`{reference}`。 */
  readonly embeddingCliUnsupported: string;
  /** 实验性 HEAD CLI 能力未开启：`{feature}`。 */
  readonly experimentalHeadCliDisabled: string;
  /** `zg --rg --rev` 只能用于穷举/文件发现通道。 */
  readonly revisionRequiresRg: string;
  /** 图片索引开关取值非法。 */
  readonly imageScanInvalid: string;
  /** 定义查询 preview 取值非法。 */
  readonly definitionPreviewInvalid: string;
  /** zg_search 的 revision 参数说明（仅实验开关开启时进入 schema）。 */
  readonly revisionDescription: string;
  /** zg_index 的 imageScan 参数说明。 */
  readonly imageScanDescription: string;
  /** zg_index 的 imageEmbedding 参数说明。 */
  readonly imageEmbeddingDescription: string;
  /** zg_definitions 工具说明。 */
  readonly definitionsToolDescription: string;
  /** zg_definitions 的 preview 参数说明。 */
  readonly definitionPreviewDescription: string;
  /** drop 与 resetPaths 互斥。 */
  readonly dropWithResetPaths: string;
  /** drop 携带了索引用不上的参数：`{names}` 点名列表。 */
  readonly dropWithIndexArgs: string;
  /** 解析后的忽略文件目标不是「存在且当前进程可读的文件」（{path}：相对条目按 root 解析、
   *  绝对条目原样；不存在 / 是目录 / 读不了都算；真 zg 遇到读不成的忽略文件会整次索引失败
   *  并把坏路径写进索引状态，之后这条树再也起不来）。 */
  readonly ignoreFileMissing: string;
  /** 无索引时自动改走穷举检索的前置说明。 */
  readonly exhaustiveFallbackNote: string;
  /** 穷举检索不发放 grep/rg 配额；穷举模式参数说明（模型侧）。 */
  readonly rgDescription: string;
  /** 整数旗标（收到值也交代）：`{name}`、`{min}`、`{received}`。 */
  readonly intWithReceived: string;
  /** 整数旗标：`{name}`、`{min}`。 */
  readonly intRequired: string;
  /** 索引目录参数不是绝对路径：`{name}`、`{received}`。 */
  readonly indexDirMustBeAbsolute: string;
  /** 当前 zg 不支持所传新选项：`{option}`。 */
  readonly indexOptionUnsupported: string;

  // ── lib/routing.ts 的 guard 拒绝理由 ──────────────────────────────────────
  /** root 判据与 execute 同源：`{name}`、`{reason}`。 */
  readonly guardRootRejected: string;
  /** zg_index 未确认。 */
  readonly guardIndexConfirmRequired: string;
  /** 既无 root 也无会话工作区：`{name}`。 */
  readonly guardAbsoluteRootRequired: string;
  /** 门禁状态：从未 zg_search。 */
  readonly gateNeverSearched: string;
  /** 门禁状态：配额用尽。 */
  readonly gateQuotaExhausted: string;
  /** 门禁状态：解锁过期。 */
  readonly gateUnlockExpired: string;
  /** 门禁拒绝正文：`{state}`、`{indexRoot}`、`{indexDir}`、`{budget}`、`{windowMin}`。 */
  readonly gateReason: string;
}

/** 中文侧「绝对路径 + 可操作范围」那句共用文案（四个 root 参数同义、同一份判据）。 */
const ABSOLUTE_ROOT_HINT_ZH =
  "工作区绝对路径（可选：缺省=当前会话工作区；显式传入时须在可操作范围内——" +
  "当前会话工作区本身、其上级或下级目录，或本 daemon 观测到的会话工作目录）。" +
  "已观测的会话工作目录可跨调用复用；单次用户确认仅对当次调用有效，" +
  "不会登记为可复用授权，下一次调用仍按同一判据处理。";

/** 英文侧「绝对路径 + 可操作范围」那句共用文案（四个 root 参数同义）。 */
const ABSOLUTE_ROOT_HINT =
  "Absolute workspace path (optional: default = current session workspace; when passed explicitly it " +
  "must stay inside the operable scope — the current session workspace itself, its parents or " +
  "children, or a session workspace this daemon has observed). Observed session working directories " +
  "remain reusable across calls; a one-time user confirmation applies to that call only, is not " +
  "saved as a reusable grant, and later calls are evaluated by the same rules.";

export const MESSAGES: MessagesCatalog<ZvecGrepMessages> = {
  zh: {
    searchToolDescription:
      "对已建索引的工作区做语义/混合检索（BM25+向量+RRF），用于精确查找无法回答的问题：架构、调用链、依赖、生命周期、数据流/控制流、设计意图、跨文件对比与综合。已知符号名要查谁调用它或它调用谁时，改用 zg_callers / zg_callees（要求该根已开启图索引）；符号名未知或问题跨多个符号时仍先用本工具定位。root 缺省为当前会话工作区；显式传入时必须落在可操作范围内（当前会话工作区本身、它的上级或下级目录，或本 daemon 观测到的会话工作目录）。检索会自动同步既有索引的新鲜度（--refresh wait），因此改完代码无需先手动 zg_index 也能搜到新内容；从未建索引的 root 也不会被静默建索引：调用会改走穷举词法检索，并在结果里显式声明这一点。每个命中都带**有界源码片段**（--preview short：锚点行 + 少量上下文），足够时视为已读证据，需要更多上下文再 read。精确字面/正则/文件名/报错串查找请用原生 grep/glob。大型工作区请用 globs/fileTypes 缩小范围，否则可能超时。至少提供 query/queries/fts/vector 之一。已建索引的工作区 grep/rg 受 search-first 门禁约束：每次成功的 zg_search 会为当前会话解锁 grepBudgetPerSearch 次 grep/rg（unlockWindowMin 分钟内有效），配额用尽或过期后需换一个更准确的 query/fts 重新检索。",
    indexToolDescription:
      "为工作区 root 创建/增量更新/重建/删除持久检索索引（建后 zg_search 才可用）。仅在用户明确要求建/重建/删索引时调用，且 confirm 必须为 true；绝不静默建索引。root 缺省为当前会话工作区；显式传入时必须落在可操作范围内——当前会话工作区本身、它的上级或下级目录，或本 daemon 观测到的会话工作目录；其余绝对路径一律拒绝（一个合法绝对路径不构成授权）。用户对当次调用的确认不登记为可复用授权。embedding 默认用设置里的 defaultEmbedding，也可显式指定：本地候选清单内的模型直接可选；远程模型（qwen/*，或已在 zg 全局 config.json 的 models 表里定义的 http/<名称>）仅在用户于部署配置里打开 allowRemoteEmbedding 后可选（远程 embedding 会把工作区内容送到外部端点，首次索引还需用户执行一次 zg --auth grant 授权，模型侧无法开启）；切换 embedding 需 rebuild=true 才重新生效。graph 控制图索引：true 开启、false 关闭、省略保留已保存的设置（新索引默认关闭）；既有索引改变 graph 需 rebuild=true 才生效，开启后 zg_callers / zg_callees 可用。删除传 drop=true。要清掉这个根继承来的文件选择设置传 resetPaths=true。",
    statusToolDescription:
      "查询工作区 root 的索引状态（是否已建、覆盖范围 Coverage、embedding、FTS、存储占用与活动任务）。用于索引缺失/失败/取消后的诊断或显式进度监控；普通搜索前不要调用。",
    callersToolDescription:
      "查询符号的调用方（incoming call sites）：列出调用方定义与调用点位置（位于调用方文件中）。已知符号名且该根已开启图索引时优先用本工具；图索引未开启时 zg 会报 graph support is disabled，需要用户明确要求后调用 zg_index(graph=true, rebuild=true)。空结果不证明关系不存在（未解析的引用会被排除）。不发放 grep/rg 配额。",
    calleesToolDescription:
      "查询符号调用了谁（outgoing call sites）：列出被调用方定义与调用点位置（位于当前调用方文件中）。已知符号名且该根已开启图索引时优先用本工具；图索引未开启时 zg 会报 graph support is disabled，需要用户明确要求后调用 zg_index(graph=true, rebuild=true)。空结果不证明关系存在或不存在（未解析的引用会被排除）。不发放 grep/rg 配额。",
    // 四个 root 参数走同一个 rootOf()，放行路径是同四条，故**共用一条文案**而不是抄四份：
    // 少写一条，模型就会以为某条合法路径被拒而绕路（第二组要求的「文案与行为完全一致」）。
    rootSearchDescription: ABSOLUTE_ROOT_HINT_ZH,
    rootIndexDescription: ABSOLUTE_ROOT_HINT_ZH,
    rootStatusDescription: ABSOLUTE_ROOT_HINT_ZH,
    rootRelationshipDescription: ABSOLUTE_ROOT_HINT_ZH,
    queryDescription: "单个混合查询（语义+词法）",
    queriesDescription: "多个混合查询组",
    ftsDescription: "词法查询组（如标识符、报错串）",
    vectorDescription: "纯语义查询组",
    fuseDescription: "融合所有组为单一排名",
    limitDescription:
      "每组最大条数 1-50，默认 10；越出区间直接报错；穷举词法与文件发现通道不接受该参数",
    previewDescription:
      "每条命中带的源码片段大小：none 只给锚点行、short 给锚点加一段有界上下文（默认）、full 给整段源码、detail 另附符号/签名/Range 等结构化字段并按文件分组",
    refreshDescription:
      "检索前如何刷新索引：wait 等刷新到最新（默认）、off 不刷新、background 交给守护进程后台刷新。background 只在守护进程就绪时可用：没有守护进程时这一档在命令构造前就被拒绝（直连模式下 zg 只会静默关掉刷新并留一行 stderr warning，那等于把「没刷新」说成「后台在刷」），要它请先在终端执行 `zg --server on`",
    globsDescription: "路径 glob（如 src/**），单个字符串或数组",
    globsIndexDescription: "路径 glob",
    insensitiveGlobsDescription: "大小写不敏感 glob",
    fileTypesDescription: "文件类型（如 ts、py）",
    fileTypesIndexDescription: "文件类型",
    excludedFileTypesDescription: "排除的文件类型",
    symbolTypesDescription: "符号类型过滤",
    preferSymbolDescription: "优先精确符号",
    modifiedAfterDescription: "只搜该时间后修改的文件",
    modifiedBeforeDescription: "只搜该时间前修改的文件",
    deviceDescription:
      "auto/cpu/metal/vulkan/cuda；默认 auto（Metal 加速，失败自动回退 CPU）。仅 CLI 索引传输消费：MCP 传输（守护进程）的检索面没有这一位，穷举词法与文件发现通道也不接受该参数",
    filesDescription:
      "文件发现模式（对应 zg --rg --files）：不搜索内容，按当前过滤规则（globs/fileTypes/modifiedAfter/…）列出文件清单——默认感知 .gitignore/.ignore/.rgignore，无条数上限（--limit 不适用），输出顺序不保证。与 query/queries/fts/vector/fuse/limit/preview/refresh 及全部索引侧参数互斥，也不发放 grep/rg 配额",
    categoryDescription: "引擎分类过滤（如 code、document），单个字符串或数组",
    categoryNotDescription: "排除的引擎分类，单个字符串或数组",
    nestedGitDescription:
      "扫描嵌套 Git 仓库与子模块：true 开启、false 清除已保存的设置、省略保留已保存值（新索引默认不含）",
    resetPathsDescription:
      "清掉这个根继承来的文件选择设置（globs/fileTypes/hidden/… 全部回到未设置），只影响本次写入的索引配置；可与 globs/fileTypes 同传（先清干净再按这次的规则选），但与 drop 互斥",
    confirmDescription: "用户已明确要求本次建/重建/删索引，必须为 true",
    embeddingDescription:
      "embedding 模型引用（默认取设置 defaultEmbedding）。本地清单内的模型直接可选；远程模型（qwen/*，或已在 zg 全局 config.json 的 models 表里定义的 http/<名称>）须由用户在部署配置里打开 allowRemoteEmbedding 才可选（远程会把工作区内容送到外部端点，首次索引还要用户执行一次 zg --auth grant 授权），本插件不接受模型侧自行开启",
    rebuildDescription: "重建已有索引（切换 embedding 或改变 graph 时必须为 true）",
    graphDescription:
      "图索引开关（0.3.1）：true 开启、false 关闭、省略保留已保存的设置；新索引默认关闭。既有索引改变这一位必须同时传 rebuild=true（如 --rebuild --graph）；开启后 zg_callers / zg_callees 可用",
    symbolDescription:
      "符号名或带作用域的名字（如 Class::method 或 Class.method；::name 只匹配顶层定义），trim 后 1-1024 个 Unicode 字符",
    relationshipLimitDescription: "每个匹配符号的最大调用点数 1-50，默认 20；越出区间直接报错",
    dropDescription: "删除索引（与其它索引选项互斥）",
    ignoreFilesDescription:
      "额外的 ignore 文件路径（如 .gitignore 之外的排除清单），透传 zg --ignore-file",
    excludeSecretsDescription:
      "是否排除私钥/密钥库格式（*.pem/*.key/*.p12/*.pfx/*.keystore/*.jks/*.ppk/id_rsa*），默认 true。本插件的排除规则排在用户正向 glob 之后，用户规则覆盖不掉它——所以这一位是「要不要索引私钥」的唯一开关：置 false 会把这批文件灌进向量库，此后检索可以把它们回显到上下文。只有用户明确要求索引密钥夹具时才给 false",
    hiddenDescription:
      "包含隐藏文件：true 开启、false 清除已保存的设置、省略保留已保存值（新索引默认不含；隐藏密钥文件因此已被排除）",
    noIgnoreDescription:
      "不读 ignore 文件：true 开启、false 清除已保存的设置、省略保留已保存值（新索引默认读 ignore 文件）",
    maxDepthDescription: "最大目录深度",
    maxFileSizeBytesDescription: "单文件大小上限（字节）",
    followDescription:
      "跟随符号链接：true 开启、false 清除已保存的设置、省略保留已保存值（新索引默认不跟随）",
    embeddingConcurrencyDescription: "embedding 并发数",
    indexDirDescription:
      "显式指定该工作区的持久索引存储目录（绝对路径，对应 zg 的 --index-dir）：写入 zg 全局 config.json 的 workspaceStorage 映射；需要支持该选项的 zg",
    ftsLangDescription:
      "全文检索分词语言（对应 zg 的 --fts-lang，如 english、chinese）；需要支持该选项的 zg",
    ftsTokenizerDescription:
      "全文检索分词器名称（对应 zg 的 --fts-tokenizer）；需要支持该选项的 zg",
    ftsFiltersDescription:
      "全文检索过滤器列表（对应 zg 的 --fts-filter，逗号拼接；空数组发送空串以清除基础过滤器）；需要支持该选项的 zg",
    autoCodeFilterDescription:
      "是否自动追加代码类过滤器（对应 zg 的 --no-auto-code-filter；false 时跳过自动追加，true 保持默认）；需要支持该选项的 zg",
    ftsExtraParamsDescription:
      "全文检索索引的额外参数（JSON 对象，对应 zg 的 --fts-extra-params；传空对象清除）；需要支持该选项的 zg",
    routingText: [
      "# zvec-grep（zg）工作区检索规则",
      "",
      "本环境的工作区检索路由：",
      "- 工作区已建 zg 索引（存在 .zvec-grep/manifest.json）时：所有检索必须先调用 zg_search（语义/混合，命中更全更准）；grep/rg 只作为 zg_search 之后的精确字面/正则补充。每次成功的 zg_search 解锁少量 grep/rg 配额（次数/时效见设置），配额用尽或过期后门禁会再次拦截，此时应换一个更准确的 query/fts 重新 zg_search。门禁同时覆盖 bash 里的 grep/rg 命令与原生 grep 工具。",
      "- 无索引工作区：zg_search 会自动改走**穷举词法检索**（逐行字面匹配，结果里会有一条前置声明）。" +
        "精确查找（单个定义、字面量、文件名、配置键、报错信息、正则、穷举列表）用 zg_search 就够，" +
        "不必先 zg_index（那要先下载 embedding 权重）。也可显式 rg=true 强制它，或 rg=false 拒绝改道。" +
        "穷举检索是纯字面匹配，回答不了「这个模块的职责是什么」这类语义问题——那类问题仍应先建索引。",
      "- 穷举检索**不发放** grep/rg 配额：它不读索引，不构成「先用过语义检索」的证据。" +
        "有索引的工作区想用 grep/rg，仍要先走一次索引检索。",
      "- 语义/关系/跨文件/多跳证据（架构、调用链、依赖、生命周期、数据流或控制流、设计意图、对比、跨文件综合）→ 必须先调用 zg_search。",
      "- 已知符号名要查谁调用它或它调用谁 → 用 zg_callers / zg_callees。" +
        "它们要求该根已开启图索引：未开启时 zg 会报 graph support is disabled，需用户明确要求后调用 zg_index(graph=true, rebuild=true)。" +
        "空结果不证明关系不存在（未解析的引用会被排除）；符号名未知时先用 zg_search 定位。关系查询不发放 grep/rg 配额。",
      "- zg_status 只用于索引缺失/失败/取消后的诊断或显式进度监控；普通搜索前不要调用。",
      "",
      "zg 规则：",
      "1. 有索引的工作区先用 zg_search 定向发现，不要先做宽泛的文件枚举或直接 grep。",
      "2. zg_search 结果已含有界源片段，视为已读证据；仅当所需细节在片段外时才用 read 打开对应文件/行段。",
      "3. 证据足够即停止搜索，不为重复确认而重复相似查询或扩大排查。",
      "4. zg_index 仅在用户明确要求建/重建/删索引时调用，且 confirm 必须为 true；绝不静默建索引。",
      "5. 新建索引用用户选定的 embedding，未选定时不得臆测；切换 embedding 需 rebuild 才生效。",
      "6. zg_* 的 root 可省略：缺省为当前会话工作区（绝对路径）。显式传入时必须落在可操作范围内——" +
        "当前会话工作区本身、它的上级或下级目录，或本 daemon 观测到的会话工作目录；其余绝对路径会被拒绝。" +
        "对单次调用的用户确认只放行该次调用，不登记为可复用授权。",
    ].join("\n"),
    routingSummary: [
      "# zvec-grep（zg）工作区检索规则",
      "",
      "- 工作区**已建 zg 索引**（存在 .zvec-grep/manifest.json）时：所有检索必须先调用 zg_search；" +
        "grep/rg 只作为它之后的精确字面/正则补充。门禁会拦下未经 zg_search 的 grep/rg（bash 里的" +
        "命令与原生 grep 工具都算），被拦时按拒绝理由办：换一个更准确的 query/fts 重新 zg_search。",
      "- 语义/关系/跨文件/多跳证据（架构、调用链、依赖、生命周期、数据流或控制流、设计意图、" +
        "对比、跨文件综合）→ 必须先调用 zg_search。",
      "- 已知符号名查调用方/被调用方 → 用 zg_callers / zg_callees；该根须已开启图索引" +
        "（zg_index graph=true，既有索引加 rebuild=true）。空结果不证明关系不存在；" +
        "未解析的引用会被排除。关系查询不发放 grep/rg 配额。",
      "- **无索引工作区**：zg_search 自动改走穷举词法检索，精确查找用它就够，不必先 zg_index" +
        "（那要先下载 embedding 权重）。穷举检索不发放 grep/rg 配额。",
      "- zg_index 仅在用户明确要求建/重建/删索引时调用，且 confirm 必须为 true；绝不静默建索引。",
      "- zg_status 只在诊断索引缺失/失败/取消或显式监控进度时调用，普通搜索前不要调。",
      "- zg_* 的 root 可省略：缺省为当前会话工作区（绝对路径）。显式传入时必须落在" +
        "可操作范围内——当前工作区本身、它的上级或下级目录，或本 daemon 观测到的会话工作目录；" +
        "其余绝对路径被拒绝。对单次调用的用户确认只放行该次调用，不登记为可复用授权。",
      "",
      "配额算法、重建流程、embedding 选择、检索结果的证据判读等完整规则见 skill `zvec-grep`" +
        "（用 skill 工具按名加载）。",
    ].join("\n"),
    skillDescription:
      "zvec-grep 工作区检索的完整规则：索引/免索引两条路由、grep/rg 门禁与配额算法、" +
      "zg_callers / zg_callees 关系查询与图索引要求、重建与 embedding 选择、检索结果的证据判读。" +
      "开始在本工作区做检索前先加载它，尤其当你准备用 grep/rg/glob、语义检索、关系查询，" +
      "或要建/重建索引时。",
    argsMustBeObject: "zg {name}: 参数必须是一个 JSON 对象（收到 {received}）",
    missingRequiredArgs: "zg {name}: 缺少必填参数 {fields}（缺失即拒绝，不产生副作用）",
    sandboxFacts: "（沙箱 mode={mode}{enforcement}）",
    sandboxEnforcement: "、enforcement={value}",
    runnerFailed:
      "zg 未执行：沙箱 runner 启动失败{facts}。请检查沙箱后端配置（这与 zg 是否安装无关）。",
    sandboxDenied: "沙箱策略拒绝了一次文件操作{facts}",
    sandboxPolicyDegraded:
      "[zvec-grep] 沙箱策略未随会话下发（{reason}）：zg 以宿主默认策略执行，workspace-write 下工作区可能被判只读。",
    sandboxPolicyNoSession: "本次调用没有会话",
    sandboxPolicyServiceMissing: "宿主未提供 sandboxPolicy 服务",
    sandboxPolicyResolveFailed: "sandboxPolicy.resolve 抛错",
    detailMiddle: "{head} …[中间省略]… {tail}",
    timeoutFailure:
      "zg 执行超时：检索默认带 --refresh wait（同步刷新既有索引），大型工作区可能耗时过长。" +
      "请用 globs / fileTypes 缩小范围后重试，或先用手写 grep/glob。",
    abortedFailure: "zg 执行被中止",
    rebuildWaitTimeout:
      "等待 {root} 的重建完成超时（约 {seconds} 秒），重建可能仍在进行；请稍后重试。" +
      "本次不会发放 grep/rg 配额——重建期间索引不可读，先等它结束。",
    rebuildWaitAborted: "等待 {root} 的重建完成时被中止。",
    lockBusyOtherOperation:
      "zg 索引锁正被其他操作占用（operation: {op}），本命令没有等待它结束：这类操作（如索引刷新）可能耗时很久，稍后重试或等它落定后再查",
    remoteAuthDenied:
      "[zvec-grep] 这次索引被 zg 以远程授权拦下（上游报错原文里带有可照抄的 `zg --auth grant` 命令）。两条出路：让用户在持有终端时执行那条 grant（对工作区持久授权），或在插件部署配置里打开 allowRemoteEmbedding 并配好端点与凭据环境变量后重试——本插件不会替用户把工作区内容送出本机。",
    daemonUrlInvalid:
      "daemonUrl 不是可用的 MCP 端点：{received}。需要 `http(s)://<host>[:<port>]/mcp`（默认 `http://127.0.0.1:7999/mcp`）；transport=mcp 自启 daemon 时还会把它的 host:port 作为 `--listen`。改回合法端点或把 transport 换回「自动」/「仅 CLI」后重载插件。",
    daemonStartFailed:
      "transport=mcp 需要守护进程，但自动拉起失败：{detail}。出路：在持有终端时手动执行 `zg --server on`（daemonUrl 不是默认端点时补 `--listen <host:port>`）后重试；或把设置卡的传输方式换回「自动」/「仅 CLI」。插件把自启 token 持久化在 `<ZVEC_GREP_HOME 或 ~/.zvec-grep>/dsh-zvec-grep.token`（0600），正常崩溃/重启会复用它；该文件丢失时才需要手工收尾：`zg --server status` 不需要令牌，可读到 PID，终止那个进程（POSIX `kill <pid>`；Windows `Stop-Process -Id <pid>`）后让本插件重新拉起；`zg --server off` 同样需要那枚已丢失的令牌。",
    deviceUnsupportedOnDaemon:
      "device 参数仅 CLI 传输消费：守护进程（MCP 传输）的检索面没有这一位。去掉该参数重试，或改用「仅 CLI」传输档。",
    mcpCallFailed: "zg 守护进程调用失败：{detail}",
    daemonFallbackNote:
      "[zvec-grep] 守护进程调用失败，本次已回退到 CLI 通道（下次会重新探测守护进程）：{detail}",
    statusRebuilding:
      "{root} 正在重建中（作业 {jobId}）。重建期间索引不可读，检索会自动等待它完成后重试。" +
      "如需查看实时输出，请在设置卡的工作区重建面板里观察。此刻即使问「索引是否就绪」也是否定的答案——重建落定后再问。",
    statusNotReady:
      "[zvec-grep] {root} 的索引**未就绪**（上面是 zg 的完整就绪报告）。这不是执行失败，" +
      "而是 checkReady=true 要的那个结论：{detail}" +
      " 若刷新反复失败（报告里出现 `read only mode` 一类写入被拒的措辞），那是该索引自身的" +
      '状态问题，重建即可恢复：zg_index(root="…", confirm=true, rebuild=true)。',
    statusIndexRebuildRequired:
      "[zvec-grep] zg 报告该工作区的索引需要重建{version}。zg 0.3.1 遇到旧版清单或不兼容索引时，" +
      "普通状态可能只显示 `Coverage Unavailable (rebuild required)`；索引检索和关系查询会失败，" +
      "并输出 `This index is incompatible with the current version of zg.` 以及 " +
      "`zg --index --rebuild <root>`。" +
      '请执行 zg_index(root="…", confirm=true, rebuild=true) 重建，或在设置卡的工作区重建面板操作。',
    checkReadyDescription:
      "就绪判定：就绪报告照常给出，另行判定索引是否 ready 并在结论里明说。未就绪不是执行失败，报告仍会返回",
    traceDescription:
      "排障用：每条命中附一行检索轨迹，说明它被哪几路召回、在各组里名次如何，并给出分值。输出会明显变长；穷举检索（rg）模式不支持该参数",
    indexBackgroundStarted:
      "已在后台为 {root} 启动索引（作业 {jobId}），命令：{command}。索引落定前该根的语义检索会等它完成再重试，grep/rg 在这段时间不受门禁限制。用 zg_status 查就绪与否；本次调用不发放 grep/rg 配额",
    backgroundDescription:
      "后台执行：起一条 zg 进程并把可轮询的作业号交回，本次调用立即返回。建索引可能要下载 embedding 权重、等很久，后台执行免得工具调用一直挂着。落定前该根的语义检索会自动等它完成再重试",
    endpointRebuildInFlight: "该工作区已有一条重建正在进行，请稍后再试。",
    indexRebuildInFlight:
      "{root} 已有一条重建在进行中，本次未执行——并发重建会互相顶掉并双双失败。" +
      "请等它结束后再试，或用 zg_status 查看那条重建的状态。",
    rootNotAuthorized:
      "root 未获授权：{root} 不在可操作范围内（当前会话工作区：{cwd}）。" +
      "只能检索/建索引当前会话工作区本身、它的上级或下级目录，以及本 daemon 观测到的会话工作目录。" +
      "若确实需要另一个工作区，请让用户新开一个会话到那里。",
    rootNoSession: "（无会话工作区）",
    deniedFailure:
      "zg 执行失败（exit={exit}）：{denied}——本次检索目标不在该会话可读写范围内，" +
      "请换工作区或让用户批准更宽的文件策略。{detail}",
    notInstalledFailure: "zg 未安装或不在 PATH：请先 `npm install -g @zvec/zvec-grep`。{detail}",
    rootApprovalReason:
      "模型为 {root} 指定的路径与当前会话工作区位于同一目录树，但不是工作区本身，" +
      "也不是本 daemon 观测到的会话目录（当前会话工作区：{cwd}）。" +
      "该路径会把这个目录的内容读进上下文。",
    rootApprovalPrompt:
      "允许这一次对 {root} 建立/读取 zg 索引吗？该目录的内容会进入本次会话上下文。" +
      "批准仅对本次调用生效，不会登记为可复用授权；下一次调用仍按当前规则判断，" +
      "满足询问条件时会再次请求确认。",
    zgVersionTooOld:
      "zg 版本过低：当前 {actual}，本插件要求 >= {minimum}。本插件下发的命令形态与旗标名按该版本书写，太老的 zg 可能把命令当成别的东西执行、给出看起来正常实则什么都没查的结果——所以在发命令前就停在这里。请先升级：`npm install -g @zvec/zvec-grep@latest`，然后重试。",
    genericFailure: "zg 执行失败（exit={exit}）{detail}",
    detailPrefix: " 详情：{detail}",
    detailColon: "：{detail}",
    noErrorCodeHint:
      "（这条失败没有 zg 的结构化 `Error[码]:` 行，本包无法按码归因。上游对部分失败会塌成一句无码文本；要拿到可归因的完整输出，请让持有终端的用户把同一条命令加上 `--debug` 复跑一次）",
    outputTruncated:
      "[zvec-grep] 注意：输出超过 {maxBytes} 字节上限，已截断，仅保留尾部{spill}。" +
      "如需完整结果请缩小检索范围（更精确的 query / 更小的 limit / 更窄的 root）。",
    spillNote: "（完整输出已落盘：{path}）",
    sandboxWarning:
      "[zvec-grep] 警告：{denied}——下面的结果可能缺少被拒读写的文件，" +
      "别把它当成全工作区的完整检索结论。",
    stderrNote:
      "[zvec-grep] zg stderr（可能含降级提示，如退化为纯词法检索 / 跳过 --refresh）：{marked}{tail}",
    hitSummary:
      "[zvec-grep] 命中摘要：去重后 {unique} 个不同位置（请求 --limit {limit}{truncated}）",
    hitTruncated: "；输出已截尾，计数只含保留部分",
    rootMissing: "root 目录不存在（zg 需要真实存在的工作区路径）：{root}",
    jobOutputTruncated: "\n[zvec-grep] 输出过长，已截断，只保留尾部",
    jobOutputLost:
      "\n[zvec-grep] 注意：执行器缓冲区溢出，zg 输出有**丢失**（下方不是完整日志）；" +
      "完整过程请看 zg 自身日志或缩小重建范围。",
    rebuildRunnerFailed: "\n[zvec-grep] 重建失败：沙箱 runner 启动失败{facts}（zg 未被执行）。",
    rebuildDenied:
      "\n[zvec-grep] 重建过程中{denied}，索引可能不完整——请检查该会话的文件策略" +
      "（read-only 下 zg 无法写 .zvec-grep/）。",
    rebuildTimeout: "\n[zvec-grep] 重建超时（超过 {minutes} 分钟）已被强制终止",
    jobReasonTimeout: "重建超过 {minutes} 分钟，由 zvec-grep 回收",
    jobReasonUnload: "zvec-grep 插件卸载",
    endpointRootInvalid: "root 无效：{reason}",
    endpointRootUntracked: "root 不在本 daemon 观测到的工作区白名单内：{root}（可从卡片候选里选）",
    endpointRootGone: "root 目录已不存在：{root}",
    endpointStartFailed: "启动重建失败：{reason}",
    endpointJobsUnavailable:
      "后台重建不可用：宿主未提供 ctx.jobs（@deepseek-ai/dsh-jobs-local 未装载），本插件不再自带任务注册表",
    endpointJobsAtCapacity:
      "后台作业已满（宿主上限 {limit} 条，进行中与正在收尾的都计数），本次重建未启动：" +
      "请先在模型侧用 job_kill 收掉不再需要的作业，再重新发起重建",
    unknownJobId:
      "unknown jobId（这条重建记录已移出历史窗口：本插件只保留最近 {maxJobs} 条已结束的重建，" +
      "超限时最老的已结束记录先被移除；进行中的重建不会被顶掉，但并发满员时新的启动请求会被直接拒绝。" +
      "请重新发起重建）",
    jobOutputView: "\n[zvec-grep]（仅显示尾部 {shown} 字符，共 {total} 字符）",
    textTooLong: "{name} 超过 {maxChars} 字符上限（实际 {actual}）",
    mustBeString: "{name} 必须是字符串（收到 {received}）",
    noNulBytes: "{name} 不能包含 NUL 字节",
    mustBeBoolean: "{name} 必须是布尔值（收到 {received}）",
    clientModeInvalid: "zg 传输模式非法：{received}（合法取值：{allowed}）",
    previewInvalid: "预览档位非法：{received}（合法取值：{allowed}）",
    refreshInvalid: "刷新策略非法：{received}（合法取值：{allowed}）",
    refreshBackgroundNeedsServer:
      "{root} 没有可用的 zg 守护进程，`refresh=background` 因此被拒绝——它只在守护进程" +
      "模式下成立。缺了守护进程时这次调用要的是 background，而上游只会往 stderr 打一行 " +
      "warning 就把**刷新整个关掉**，所以这里不再替它把「没刷新」说成「后台在刷」。" +
      "两条出路：按默认 refresh=wait（检索前同步刷到最新，直连模式可用），或在持有终端时" +
      "先执行 `zg --server on` 再来要后台刷新——后者还会顺带带来索引增量刷新与常驻的模型池。",
    refreshBackgroundPinnedDirect:
      "{root} 这次检索把 `refresh=background` 拒绝了：本 daemon 的传输模式被部署钉死在 " +
      "direct（行 config 的 `clientMode: direct`），而后台刷新只在 server 模式下存在。这一档" +
      "**不是**起一个守护进程能解决的——出路是把行 config 的 clientMode 改回 auto 或 server，" +
      "或按缺省的 refresh=wait 检索。",
    serverReadyNote:
      "[zvec-grep] 守护进程：就绪（检索可走 server 模式：索引增量刷新、embedding 模型池常驻）",
    serverUnavailableNote:
      "[zvec-grep] 守护进程：未就绪。检索因此按直连模式逐次冷加载 embedding 模型（大工作区" +
      "会更慢，且 refresh=background 不可用）；需要增量索引与常驻模型池时，请在持有终端执行" +
      " `zg --server on`",
    symbolTypeInvalid: "符号类型非法：{received}（合法取值：{allowed}，只接受小写）",
    rootEscapesFs: "root 含越界的 .. 段：{path}",
    rootMustBeString: "root 必须是字符串（收到 {received}）",
    rootRequired: "root 必填，且为工作区绝对路径",
    rootMustBeAbsolute: "root 必须是绝对路径：{path}",
    rootIsFsRoot: "root 不能是文件系统根目录",
    rootRequiredWithFallback: "root 必填，且为工作区绝对路径（可省略：缺省为当前会话工作区）",
    limitInvalid: "limit 必须是非负整数（省略则用默认值）",
    limitOutOfRange: "limit 超出允许范围 {min}–{max}（省略则用默认值）",
    mustBeStringArray: "{name} 必须是字符串数组",
    mustBeStringOrArray: "必须是字符串或字符串数组",
    mustBeJsonObject: "{name} 必须是 JSON 对象（收到 {received}）",
    tooManyItems: "{name} 最多 {maxItems} 项（实际 {actual}）",
    nonStringItem: "{name} 含非字符串项（{received}）",
    commandTooLong: "zg 命令总长 {length} 字节，超过 {maxBytes} 字节上限，请缩小检索范围",
    tooManyQueryRoutes: "检索路由合计 {count} 组，超过 {max} 组上限",
    searchNeedsQuery: "zg_search 需要 query/queries/fts/vector 至少其一",
    symbolRequired: "symbol 必填，且不能为空字符串（符号名或带作用域的名字）",
    exhaustiveNeedsPattern: "穷举检索（rg=true）需要一个 query 作为匹配模式",
    exhaustiveConflicts:
      "穷举检索（rg=true）与下列参数互斥：{names}。穷举是纯词法匹配，不支持这些参数（上游 --rg 直接透传内嵌 ripgrep，limit 与 device 没有对应旗标）；把它们去掉，或先建索引（zg_index）再用索引检索",
    filesConflicts:
      "文件发现模式（files=true）与这些参数互斥：{names}。它只列文件、不搜内容——query 会被当成路径、limit 没有意义（上游明拒）、device 不参与文件发现；请去掉这些参数后重发",
    embeddingNotAllowed:
      "embedding 引用 {reference} 不在候选清单内。可选本地模型：{choices}；远程模型（qwen/* 或 http/<名称>，后者需先在 zg 全局 config.json 的 models 表中定义）需在部署配置里打开 allowRemoteEmbedding 才可选，且首次索引要用户授权（zg --auth grant <root> --capability embedding --scope workspace）。未知前缀的引用在任何开关下都不放行——远程端点会把工作区内容送出本机，这个决定必须由用户显式做出。",
    embeddingCliUnsupported:
      "embedding 引用 {reference} 不在当前 zg 实际提供的模型目录里（常见于仅存在于未发布 HEAD 的模型，或需要运行时 HTTP 模型配置的 http/<名称> 自定义引用）。请改用设置卡列出的模型，或升级 zg 后重试；若确认本机是包含该能力的未发布构建，可在部署配置显式打开 experimentalHeadCli，且 http 模型仍需 allowRemoteEmbedding 与 zg 侧授权。",
    experimentalHeadCliDisabled:
      "实验性 HEAD 命令面未启用，{feature} 不能使用。该能力在本包随附的 zg 0.3.1 基线上未完成真机验证；若部署的是包含对应提交的未发布 zvec-grep 构建，可在 cordis 配置显式设置 experimentalHeadCli: true 后重试，否则请去掉该参数或升级正式版。",
    revisionRequiresRg:
      "revision（--rev）只能用于穷举词法或文件发现通道（zg --rg --rev <版本>）；语义索引检索不接受该参数。请把 rg=true 或 files=true 与 revision 一起使用，或去掉 revision。",
    imageScanInvalid:
      "imageScan 只接受 auto、true、false（裸 true 等价开启；命令行上必须写成 --image=auto/--image=true/--image=false 的等号形式）。",
    definitionPreviewInvalid:
      "preview 只接受 none、short、full 之一；缺省为 short（有界源码），none 仅返回签名，full 返回完整实体。",
    revisionDescription:
      "仅在穷举/文件发现通道使用的 Git 修订（对应 zg --rg --rev <rev>），如提交哈希、分支或 HEAD~1。需要未发布 HEAD 构建与 experimentalHeadCli 开关；0.3.1 不支持。",
    imageScanDescription:
      "图片索引策略（对应 zg index 的 --image=auto|true|false）：auto 由 zg 推断，true 要求索引图片，false 关闭图片索引。需要未发布 HEAD 构建与 experimentalHeadCli 开关；0.3.1 不支持。",
    imageEmbeddingDescription:
      "图片专用 embedding 引用（对应重复的 --embedding image=<模型>），通常是远程多模态模型；与默认文本 embedding 分开指定。需要 experimentalHeadCli、allowRemoteEmbedding 以及 zg 侧远程授权。",
    definitionsToolDescription:
      "查询某个符号的定义位置（对应 zg --find-definition）。返回文件、行列与可选代码片段。需要未发布 HEAD 构建与 experimentalHeadCli 开关；0.3.1 仅提供调用方/被调用方查询。",
    definitionPreviewDescription:
      "定义结果的展开粒度：none（仅签名）、short（默认，有界源码）或 full（完整实体/代码片段）。",
    indexDirMustBeAbsolute: "{name} 必须是绝对路径（收到 {received}）",
    indexOptionUnsupported:
      "当前安装的 zg 不支持 {option}。该选项需要支持它的新版 zvec-grep；请升级 zg 后重试，或去掉这个参数。",
    dropWithResetPaths:
      "drop 与 resetPaths 互斥：--drop 整条命令只有删除索引一件事，resetPaths 无处安放（上游 zg 也拒这一对）。要清继承的文件选择设置，请不要传 drop。",
    dropWithIndexArgs:
      "drop 与这些索引侧参数互斥：{names}。--drop 整条命令只有删除索引一件事，它们不会被使用（静默收下只会让人以为过滤/重建生效了）；请去掉这些参数后重发删除。",
    ignoreFileMissing:
      "ignoreFiles 里的 {path} 不是一份「存在且当前进程可读的文件」（不存在、是目录、或有文件但读不了都算）。0.3.0 的 zg 对读不成的忽略文件会静默容忍——索引照常建立，但那条排除规则悄悄不生效（你以为它在挡文件，实际什么都没排除），本包因此在构造前就把坏路径拦下。请给一个真实存在、当前用户可读的忽略文件路径。",
    exhaustiveFallbackNote:
      "[zvec-grep] 该工作区（含向上各级）尚无 zg 索引，已自动改用穷举词法检索（rg 模式）。结果是逐行字面匹配，不是语义相关度排序；需要语义检索请先 zg_index 建索引。",
    rgDescription:
      "穷举词法检索（对应 zg --rg）：不需要索引，逐行字面匹配。留空则在工作区无索引时自动改用它、有索引时照常走索引检索。显式 false 可要求只用索引检索（无索引即报错）。它不支持 preview / refresh / fuse / symbolTypes / preferSymbol / fts / vector / queries / category / limit / device，且不发放 grep/rg 配额",
    intWithReceived: "{name} 必须是 >= {min} 的整数（收到 {received}）",
    intRequired: "{name} 必须是 >= {min} 的整数",
    guardRootRejected: "{name} 的 root 不被接受：{reason}",
    guardIndexConfirmRequired:
      "zg_index 会创建/重建/删除持久索引，必须由用户明确要求且 confirm 为 true 才能调用",
    guardAbsoluteRootRequired: "{name} 需要绝对 root 路径（可省略：缺省为当前会话工作区）",
    gateNeverSearched: "尚未执行过 zg_search",
    gateQuotaExhausted: "grep/rg 配额已用尽",
    gateUnlockExpired: "上一次 zg_search 的解锁已过期",
    gateReason:
      "[zvec-grep] 工作区检索门禁（{state}）：当前工作区已建 zg 索引（{indexRoot}/{indexDir}），" +
      "直接 grep/rg 字面检索经常漏检。请先调用 zg_search（语义/混合检索，覆盖面与相关性更好；" +
      "把当前检索目标作为 query/fts），每次成功的 zg_search 解锁 {budget} 次 grep/rg" +
      "（{windowMin} 分钟内有效），用于精确字面/正则补充。",
  },
  en: {
    searchToolDescription:
      "Semantic/hybrid search (BM25 + vector + RRF) over an indexed workspace, for questions exact " +
      "lookup cannot answer: architecture, call chains, dependencies, lifecycles, data/control flow, " +
      "design intent, cross-file comparison and synthesis. For a known symbol name, use " +
      "zg_callers / zg_callees to find who calls it or what it calls (their root must have graph " +
      "indexing enabled); when the symbol name is unknown or the question spans several symbols, " +
      "start with this tool. root defaults to the current session " +
      "workspace; an explicit one must fall inside this session's operable range — the session " +
      "workspace itself, a root the daemon has already observed, or an ancestor/descendant of the " +
      "session workspace (the result then says which relation was used). A path being absolute, or " +
      "already indexed, is not authorization by itself. Search refreshes the " +
      "existing index automatically (--refresh wait), so code edited moments ago is searchable " +
      "without re-running zg_index; a root that was never indexed is not indexed silently " +
      "either: the call switches to exhaustive literal search and says so in the result. Every hit carries a **bounded source snippet** (--preview short: " +
      "anchor line plus a little context) — treat it as read evidence when enough, otherwise read " +
      "for more context. Use the native grep/glob for exact literal/regex/filename/error-string " +
      "lookups. Narrow large workspaces with globs/fileTypes or the search may time out. Provide at " +
      "least one of query/queries/fts/vector. In indexed workspaces grep/rg is gated by " +
      "search-first: each successful zg_search unlocks grepBudgetPerSearch grep/rg calls for the " +
      "current session (valid for unlockWindowMin minutes); once the quota is spent or expired, " +
      "re-search with a more precise query/fts.",
    indexToolDescription:
      "Create / incrementally update / rebuild / delete the persistent search index for workspace " +
      "root (zg_search only works after that). Call it only when the user explicitly asks to " +
      "build/rebuild/drop the index, and confirm must be true; never index silently. root defaults " +
      "to the current session workspace; another absolute path is allowed only inside the operable " +
      "scope — the current workspace or a parent/child of it, or a session workspace this daemon has " +
      "observed — and anything else is refused (a path merely existing is not an authorization). " +
      "A user confirmation for a single call is not saved as a reusable grant. embedding defaults to the configured defaultEmbedding " +
      "and may be set explicitly: local catalog models are always selectable; remote models " +
      "(qwen/*, or http/<name> defined in the models table of the zg global config.json) are " +
      "selectable only after the user turns on allowRemoteEmbedding in the deployment config " +
      "(remote embedding sends workspace content to an external endpoint and a first index also " +
      "requires a one-time zg --auth grant; the model side cannot turn it on); switching embedding only takes effect " +
      "with rebuild=true. graph controls graph indexing: true enables, false disables, omitted " +
      "keeps the saved setting (new indexes default to off); changing graph on an existing index " +
      "requires rebuild=true, and enabling it makes zg_callers / zg_callees available. Pass " +
      "drop=true to delete. Pass resetPaths=true to clear the file-selection settings this root " +
      "inherited.",
    statusToolDescription:
      "Query the index status of workspace root (indexed or not, coverage, embedding, FTS, " +
      "storage usage and running jobs). Use it to diagnose a missing/failed/cancelled index or " +
      "to watch progress explicitly; do not call it before a normal search.",
    callersToolDescription:
      "Incoming call sites for a symbol: lists caller definitions and call-site locations in the " +
      "caller files. For a known symbol name in a graph-enabled workspace, prefer this tool; when " +
      "graph indexing is off zg reports `graph support is disabled`, and enabling it requires the " +
      "user's explicit request (zg_index(graph=true, rebuild=true)). Empty results do not prove " +
      "absence (unresolved references are excluded). Grants no grep/rg quota.",
    calleesToolDescription:
      "Outgoing call sites for a symbol: lists callee definitions and call-site locations in the " +
      "caller file. For a known symbol name in a graph-enabled workspace, prefer this tool; when " +
      "graph indexing is off zg reports `graph support is disabled`, and enabling it requires the " +
      "user's explicit request (zg_index(graph=true, rebuild=true)). Empty results do not prove " +
      "absence (unresolved references are excluded). Grants no grep/rg quota.",
    rootSearchDescription: ABSOLUTE_ROOT_HINT,
    rootIndexDescription: ABSOLUTE_ROOT_HINT,
    rootStatusDescription: ABSOLUTE_ROOT_HINT,
    rootRelationshipDescription: ABSOLUTE_ROOT_HINT,
    queryDescription: "Single hybrid query (semantic + lexical)",
    queriesDescription: "Multiple hybrid query groups",
    ftsDescription: "Lexical query groups (identifiers, error strings)",
    vectorDescription: "Purely semantic query groups",
    fuseDescription: "Fuse all groups into a single ranking",
    limitDescription:
      "Max hits per group, 1-50, default 10; a value outside that range is refused. The exhaustive and file-discovery channels do not accept it",
    previewDescription:
      "How much source each hit carries: none anchor line only, short anchor plus a bounded context window (default), full the whole chunk, detail adds symbol/signature/Range metadata grouped per file",
    refreshDescription:
      'How the index is refreshed before searching: wait refreshes to the latest (default), off does not refresh, background hands it to the daemon. background needs a ready daemon: without one it is refused before the command is built (in direct mode zg silently turns refreshing off and leaves one stderr warning, which would report "refreshing in the background" when nothing refreshes) — run `zg --server on` in a terminal to get it',
    globsDescription: "Path globs (e.g. src/**), a single string or an array",
    globsIndexDescription: "Path globs",
    insensitiveGlobsDescription: "Case-insensitive globs",
    fileTypesDescription: "File types (e.g. ts, py)",
    fileTypesIndexDescription: "File types",
    excludedFileTypesDescription: "File types to exclude",
    symbolTypesDescription: "Symbol kind filter",
    preferSymbolDescription: "Prefer exact symbol matches",
    modifiedAfterDescription: "Only search files modified after this time",
    modifiedBeforeDescription: "Only search files modified before this time",
    deviceDescription:
      "auto/cpu/metal/vulkan/cuda; default auto (Metal acceleration, falls back to CPU on failure). Consumed by the CLI indexed transport only: the daemon (MCP transport) search surface has no such knob, and the exhaustive and file-discovery channels do not accept it either",
    filesDescription:
      "File discovery mode (zg --rg --files): no content search — lists the files matching the current filters (globs/fileTypes/modifiedAfter/…). Respects .gitignore/.ignore/.rgignore by default; the list is uncapped (--limit does not apply) and its order is not guaranteed. Conflicts with query/queries/fts/vector/fuse/limit/preview/refresh and every index-side parameter, and grants no grep/rg quota",
    categoryDescription:
      "Engine category filter (e.g. code, document), a single string or an array",
    categoryNotDescription: "Engine categories to exclude, a single string or an array",
    nestedGitDescription:
      "Scan nested Git repositories and submodules: true enables, false clears the saved setting, " +
      "omitted keeps the saved value (new indexes exclude them by default)",
    resetPathsDescription:
      "Clear the file-selection settings this root inherited (globs/fileTypes/hidden/… all go back " +
      "to unset), affecting only the index config written this time. May be combined with " +
      "globs/fileTypes (clear first, then apply this call's rules), but conflicts with drop",
    confirmDescription: "The user explicitly asked for this index build/rebuild/drop; must be true",
    embeddingDescription:
      "Embedding model reference (defaults to defaultEmbedding setting). Local catalog models are " +
      "always selectable; remote models (qwen/*, or http/<name> defined in the models table of " +
      "the zg global config.json) require allowRemoteEmbedding turned on in the deployment " +
      "config (remote embedding sends workspace content to an external endpoint, and the first " +
      "index build needs a one-time user authorization via zg --auth grant) — this plugin never " +
      "lets the model side enable it",
    rebuildDescription:
      "Rebuild the existing index (must be true when switching embedding or changing graph)",
    graphDescription:
      "Graph indexing switch (0.3.1): true enables, false disables, omitted keeps the saved " +
      "setting; new indexes default to off. Changing it on an existing index requires " +
      "rebuild=true (e.g. --rebuild --graph); once enabled zg_callers / zg_callees become available",
    symbolDescription:
      "Symbol name or scope-qualified name (e.g. Class::method or Class.method; ::name selects " +
      "only top-level definitions), 1-1024 Unicode characters after trim",
    relationshipLimitDescription:
      "Maximum call sites per matching symbol, 1-50, default 20; a value outside that range is refused",
    dropDescription: "Delete the index (mutually exclusive with the other index options)",
    ignoreFilesDescription:
      "Extra ignore-file paths (exclusion lists beyond .gitignore), passed through as " +
      "zg --ignore-file",
    excludeSecretsDescription:
      "Whether to exclude private-key/keystore formats (*.pem/*.key/*.p12/*.pfx/" +
      "*.keystore/*.jks/*.ppk/id_rsa*), default true. These exclusion rules are evaluated after user " +
      "include globs, so no user glob can bring the files back: this flag is the only switch " +
      "for indexing private keys, and false feeds them into the vector store, from where " +
      "search can echo them back into context. Set false only when the user explicitly asks " +
      "to index key fixtures",
    hiddenDescription:
      "Include hidden files: true enables, false clears the saved setting, omitted keeps the saved " +
      "value (new indexes exclude them by default, which also drops hidden key files)",
    noIgnoreDescription:
      "Do not read ignore files: true enables, false clears the saved setting, omitted keeps the " +
      "saved value (new indexes read ignore files by default)",
    maxDepthDescription: "Maximum directory depth",
    maxFileSizeBytesDescription: "Per-file size limit (bytes)",
    followDescription:
      "Follow symbolic links: true enables, false clears the saved setting, omitted keeps the " +
      "saved value (new indexes do not follow by default)",
    embeddingConcurrencyDescription: "Embedding concurrency",
    indexDirDescription:
      "Explicit persistent index storage directory for this workspace (absolute path, zg " +
      "--index-dir): recorded in the zg global config.json workspaceStorage map; needs a zg that " +
      "supports this option",
    ftsLangDescription:
      "Full-text search stemming/analysis language (zg --fts-lang, e.g. english, chinese); needs " +
      "a zg that supports this option",
    ftsTokenizerDescription:
      "Full-text search tokenizer name (zg --fts-tokenizer); needs a zg that supports this option",
    ftsFiltersDescription:
      "Full-text search filters (zg --fts-filter, joined with commas; an empty array sends an " +
      "empty string to clear the base filters); needs a zg that supports this option",
    autoCodeFilterDescription:
      "Whether to append the automatic code filter (zg --no-auto-code-filter; false skips it, " +
      "true keeps the default); needs a zg that supports this option",
    ftsExtraParamsDescription:
      "Extra full-text index parameters (JSON object, zg --fts-extra-params; pass an empty " +
      "object to clear); needs a zg that supports this option",
    routingText: [
      "# zvec-grep (zg) workspace search rules",
      "",
      "Search routing for this environment:",
      "- When the workspace has a zg index (a .zvec-grep/manifest.json exists): every search must call " +
        "zg_search first (semantic/hybrid, broader and more precise hits); grep/rg only as the exact " +
        "literal/regex follow-up after zg_search. Each successful zg_search unlocks a small grep/rg " +
        "quota (count/window in the settings); once it is spent or expired the gate blocks again and " +
        "you should re-run zg_search with a more precise query/fts. The gate covers both grep/rg " +
        "commands inside bash and the native grep tool.",
      "- Workspaces without an index: zg_search falls back to **exhaustive lexical search** " +
        "(literal line-by-line matching, with a note saying so in front of the results). For exact " +
        "lookups (a single definition, literals, file names, config keys, error messages, regexes, " +
        "exhaustive lists) zg_search is enough — there is no need to zg_index first, which would " +
        "mean downloading embedding weights. Pass rg=true to force it, or rg=false to refuse the " +
        'fallback. Exhaustive search is purely literal and cannot answer questions like "what is ' +
        'this module responsible for" — for those, build an index first.',
      "- Exhaustive search grants **no** grep/rg quota: it reads no index, so it is not evidence " +
        "that semantic search has been used. In an indexed workspace, still run one indexed search " +
        "before reaching for grep/rg.",
      "- Semantic / relational / cross-file / multi-hop evidence (architecture, call chains, " +
        "dependencies, lifecycles, data or control flow, design intent, comparisons, cross-file " +
        "synthesis) → always call zg_search first.",
      "- For a known symbol name, use zg_callers / zg_callees for incoming/outgoing call sites. " +
        "They require graph indexing on that root: when it is off zg reports `graph support is " +
        "disabled`, and enabling it needs the user's explicit request (zg_index(graph=true, " +
        "rebuild=true)). Empty results do not prove absence (unresolved references are excluded); " +
        "when the symbol name is unknown, locate it with zg_search first. Relationship queries " +
        "grant no grep/rg quota.",
      "- zg_status is only for diagnosing a missing/failed/cancelled index or explicit progress " +
        "watching; do not call it before a normal search.",
      "",
      "zg rules:",
      "1. In an indexed workspace start with zg_search to aim the discovery; do not enumerate files " +
        "broadly or grep first.",
      "2. zg_search results already carry bounded source snippets — treat them as read evidence; " +
        "only use read when the detail you need lies outside the snippet.",
      "3. Stop searching once the evidence is sufficient; do not repeat similar queries or widen the " +
        "hunt just to re-confirm.",
      "4. Call zg_index only when the user explicitly asks to build/rebuild/drop the index, and " +
        "confirm must be true; never index silently.",
      "5. Use the embedding the user picked for a new index; never guess when none was chosen. " +
        "Switching embedding requires rebuild to take effect.",
      "6. root may be omitted for zg_* tools: it defaults to the current session workspace (absolute " +
        "path). When passed explicitly it must stay inside the operable scope — the current workspace " +
        "itself, its parents or children, or a session workspace this daemon has observed; any other " +
        "absolute path is rejected. A confirmation for one call is not registered as a reusable grant.",
    ].join("\n"),
    routingSummary: [
      "# zvec-grep (zg) workspace search rules",
      "",
      "- When the workspace **has a zg index** (a .zvec-grep/manifest.json exists): every search " +
        "must call zg_search first; grep/rg only as the exact literal/regex follow-up. The gate " +
        "refuses grep/rg that did not follow a zg_search (both the bash command and the native " +
        "grep tool); when it refuses, take the way out it names: re-run zg_search with a more " +
        "precise query/fts.",
      "- Semantic / relational / cross-file / multi-hop evidence (architecture, call chains, " +
        "dependencies, lifecycles, data or control flow, design intent, comparisons, cross-file " +
        "synthesis) → always call zg_search first.",
      "- For a known symbol name, use zg_callers / zg_callees to find callers/callees; graph " +
        "indexing must be enabled on that root (zg_index graph=true; add rebuild=true for an " +
        "existing index). Empty results do not prove absence; unresolved references are excluded. " +
        "Relationship queries grant no grep/rg quota.",
      "- Workspaces **without an index**: zg_search falls back to exhaustive lexical search, " +
        "which is enough for exact lookups — no need to zg_index first (that would download " +
        "embedding weights). Exhaustive search grants no grep/rg quota.",
      "- Call zg_index only when the user explicitly asks to build/rebuild/drop the index, and " +
        "confirm must be true; never index silently.",
      "- Call zg_status only to diagnose a missing/failed/cancelled index or to watch progress " +
        "explicitly; not before a normal search.",
      "- root may be omitted for zg_* tools: it defaults to the current session workspace " +
        "(absolute path). When passed explicitly it must stay inside the operable scope — the " +
        "current workspace itself, its parents or children, or a session workspace this daemon " +
        "has observed; any other absolute path is rejected. A confirmation for one call is not " +
        "registered as a reusable grant.",
      "",
      "The full rules (quota arithmetic, rebuild flow, embedding choice, how to read result " +
        "evidence) live in the skill `zvec-grep`: load it by name with the skill tool.",
    ].join("\n"),
    skillDescription:
      "The full zvec-grep workspace search rules: both routes (indexed and index-free), the " +
      "grep/rg gate and its quota arithmetic, zg_callers / zg_callees relationship queries and " +
      "graph indexing requirements, rebuild and embedding choice, and how to read result " +
      "evidence. Load it before searching in this workspace, especially before reaching for " +
      "grep/rg/glob, semantic search or relationship queries, or before building/rebuilding an index.",
    argsMustBeObject: "zg {name}: arguments must be a JSON object (received {received})",
    missingRequiredArgs:
      "zg {name}: missing required arguments {fields} (refused outright, no side effects)",
    sandboxFacts: " (sandbox mode={mode}{enforcement})",
    sandboxEnforcement: ", enforcement={value}",
    runnerFailed:
      "zg never ran: the sandbox runner failed to start{facts}. Check the sandbox backend " +
      "configuration (this is unrelated to whether zg is installed).",
    sandboxDenied: "the sandbox policy denied a file operation{facts}",
    sandboxPolicyDegraded:
      "[zvec-grep] the sandbox policy was not resolved for this session ({reason}): zg runs under the host default policy, so workspace-write may treat the workspace as read-only.",
    sandboxPolicyNoSession: "this call has no session",
    sandboxPolicyServiceMissing: "the host exposes no sandboxPolicy service",
    sandboxPolicyResolveFailed: "sandboxPolicy.resolve threw",
    detailMiddle: "{head} …[middle omitted]… {tail}",
    timeoutFailure:
      "zg timed out: search defaults to --refresh wait (it refreshes the existing index " +
      "synchronously), which can take long on large workspaces. Retry with a narrower globs / " +
      "fileTypes range, or use hand-written grep/glob first.",
    abortedFailure: "zg execution was aborted",
    rebuildWaitTimeout:
      "timed out after about {seconds}s waiting for the rebuild of {root}; it may still be running. " +
      "Retry later. No grep/rg quota is granted: the index is unreadable while the rebuild runs.",
    rebuildWaitAborted: "aborted while waiting for the rebuild of {root} to finish",
    lockBusyOtherOperation:
      "the zg index lock is held by another operation (operation: {op}); this command did not wait for it: such operations (e.g. an index refresh) can run very long — retry later, or query again once it settles",
    remoteAuthDenied:
      "[zvec-grep] zg refused this indexing on remote-authorization grounds (the upstream error text carries a ready-to-copy `zg --auth grant` command). Two ways out: have the user run that grant in a terminal (persistent per-workspace authorization), or turn on allowRemoteEmbedding in the plugin's deployment config with the endpoint and credential env configured, then retry — this plugin never sends workspace content off the machine on its own.",
    daemonUrlInvalid:
      "daemonUrl is not a usable MCP endpoint: {received}. Expected `http(s)://<host>[:<port>]/mcp` (default `http://127.0.0.1:7999/mcp`); transport=mcp also passes its host:port as `--listen` when it starts the daemon. Fix the endpoint or switch transport back to auto/CLI, then reload the plugin.",
    daemonStartFailed:
      "transport=mcp needs the daemon but auto-starting it failed: {detail}. Either run " +
      "`zg --server on` in a terminal (add `--listen <host:port>` when daemonUrl is not the " +
      "default endpoint) and retry, or switch the card's transport back to auto/CLI. The plugin " +
      "persists its self-start token at `<ZVEC_GREP_HOME or ~/.zvec-grep>/dsh-zvec-grep.token` " +
      "(0600) and reuses it after a crash/restart; only when that file is gone do you need to " +
      "recover manually: `zg --server status` needs no token and prints the PID — terminate that " +
      "process (POSIX `kill <pid>`; Windows `Stop-Process -Id <pid>`), then let the plugin start " +
      "a new one; `zg --server off` also requires that lost token.",
    deviceUnsupportedOnDaemon:
      "the device parameter is consumed by the CLI transport only: the daemon (MCP transport) search surface has no such knob. Drop the parameter and retry, or switch the transport to CLI-only.",
    mcpCallFailed: "the zg daemon call failed: {detail}",
    daemonFallbackNote:
      "[zvec-grep] the daemon call failed; this call fell back to the CLI transport (the next call probes the daemon again): {detail}",
    statusRebuilding:
      "{root} is being rebuilt (job {jobId}). The index is unreadable while the rebuild runs; " +
      "searches wait for it to finish and retry. Watch live output in the settings card rebuild panel. " +
      "Asking whether the index is ready right now would get a negative answer anyway — ask again " +
      "once the rebuild settles.",
    statusNotReady:
      "[zvec-grep] the index for {root} is **not ready** (the full zg readiness report is above). " +
      "This is not an execution failure, it is the conclusion checkReady=true asked for: {detail}" +
      " If refreshes keep failing (wording like `read only mode` means writes are refused), that is " +
      'the index\'s own state — rebuild it to recover: zg_index(root="…", confirm=true, rebuild=true).',
    statusIndexRebuildRequired:
      "[zvec-grep] zg reports that this workspace index must be rebuilt{version}. With zg 0.3.1, " +
      "an older manifest or incompatible index may appear only as " +
      "`Coverage Unavailable (rebuild required)` in normal status output; indexed searches and " +
      "relationship queries fail with `This index is incompatible with the current version of zg.` " +
      "and suggest `zg --index --rebuild <root>`. Rebuild with " +
      'zg_index(root="…", confirm=true, rebuild=true), or use the workspace rebuild panel in settings.',
    checkReadyDescription:
      "Readiness verdict: the readiness report is still returned, and the tool additionally states " +
      "whether the index is ready. Not-ready is not an execution failure — the report still comes back",
    traceDescription:
      "For troubleshooting: every hit carries a search trace saying which routes recalled it, its rank " +
      "in each group, and its score. Output gets noticeably longer; exhaustive (rg) search does not " +
      "support this parameter",
    indexBackgroundStarted:
      "Indexing for {root} started in the background (job {jobId}), command: {command}. Until it " +
      "settles, semantic search on that root waits for it and retries, and grep/rg are not subject to " +
      "the gate during that window. Use zg_status to check readiness; this call grants no grep/rg quota",
    backgroundDescription:
      "Run in the background: starts a zg process, hands back a pollable job id and returns " +
      "immediately. Building an index may download embedding weights and take a long time, so " +
      "background execution keeps the tool call from hanging. Semantic search on that root waits for " +
      "it to settle and retries",
    endpointRebuildInFlight: "a rebuild of this workspace is already running; retry shortly.",
    indexRebuildInFlight:
      "a rebuild of {root} is already running, so this call was not executed — concurrent rebuilds " +
      "cancel each other. Retry after it finishes, or check it with zg_status.",
    rootNotAuthorized:
      "root is not authorized: {root} is outside the operable scope (session workspace: {cwd}). " +
      "Only the current session workspace, its parents and children, and session workspaces this " +
      "daemon has observed may be searched or indexed. To work on another workspace, ask the user to " +
      "start a new session there.",
    rootNoSession: "(no session workspace)",
    deniedFailure:
      "zg failed (exit={exit}): {denied} — this search target is outside what the session may read " +
      "and write; switch workspace or ask the user to approve a broader file policy. {detail}",
    notInstalledFailure:
      "zg is not installed or not on PATH: run `npm install -g @zvec/zvec-grep` first. {detail}",
    rootApprovalReason:
      "the model named {root} for this call. The path lies in the same directory tree as the current " +
      "session workspace, but it is not the workspace itself or a session directory this daemon has " +
      "observed (current session workspace: {cwd}). That path reads that directory's content into " +
      "the conversation context.",
    rootApprovalPrompt:
      "Allow this one call to build/read the zg index for {root}? Its content enters this session's " +
      "context. The approval applies to this call only and is not saved as a reusable grant; a later " +
      "call is judged again and may ask for confirmation again.",
    zgVersionTooOld:
      "zg is too old: found {actual}, this plugin requires >= {minimum}. The command shape and flag " +
      "names this plugin sends are written against that version, and an older zg may execute them " +
      "as something else — returning results that look normal but searched nothing — so the call " +
      "stops here before any command is sent. Upgrade with " +
      "`npm install -g @zvec/zvec-grep@latest`, then retry.",
    genericFailure: "zg failed (exit={exit}){detail}",
    detailPrefix: " details: {detail}",
    detailColon: ": {detail}",
    noErrorCodeHint:
      "(this failure carries no structured `Error[<code>]:` line from zg, so it cannot be attributed " +
      "by code. Upstream collapses some failures into a single uncode line — have a user with a " +
      "terminal re-run the same command with `--debug` for attributable output)",
    outputTruncated:
      "[zvec-grep] note: output exceeded the {maxBytes} byte limit and was truncated, only the " +
      "tail is kept{spill}. Narrow the search for full results (sharper query / smaller limit / " +
      "narrower root).",
    spillNote: " (full output spilled to {path})",
    sandboxWarning:
      "[zvec-grep] warning: {denied} — the result below may be missing files that were denied; " +
      "do not treat it as a complete whole-workspace conclusion.",
    stderrNote:
      "[zvec-grep] zg stderr (may contain degradation notes, e.g. falling back to pure lexical " +
      "search / skipping --refresh): {marked}{tail}",
    hitSummary:
      "[zvec-grep] hit summary: {unique} distinct location(s) after dedup (requested --limit {limit}{truncated})",
    hitTruncated: "; output truncated, the count covers only the kept part",
    rootMissing: "root directory does not exist (zg needs a real workspace path): {root}",
    jobOutputTruncated: "\n[zvec-grep] output too long, truncated — only the tail is kept",
    jobOutputLost:
      "\n[zvec-grep] note: the executor's buffer overflowed, so zg output **lost** bytes (below is " +
      "not the full log); read zg's own log or narrow the rebuild.",
    rebuildRunnerFailed:
      "\n[zvec-grep] rebuild failed: the sandbox runner did not start{facts} (zg was never executed).",
    rebuildDenied:
      "\n[zvec-grep] during the rebuild {denied} — the index may be incomplete; check this " +
      "session's file policy (read-only cannot write .zvec-grep/).",
    rebuildTimeout: "\n[zvec-grep] rebuild killed after exceeding {minutes} minutes",
    jobReasonTimeout: "rebuild reclaimed by zvec-grep after {minutes} minutes",
    jobReasonUnload: "zvec-grep plugin unloaded",
    endpointRootInvalid: "invalid root: {reason}",
    endpointRootUntracked:
      "root is not in the workspace whitelist this daemon observed: {root} (pick one of the card's " +
      "candidates)",
    endpointRootGone: "root directory no longer exists: {root}",
    endpointStartFailed: "failed to start the rebuild: {reason}",
    endpointJobsUnavailable:
      "background rebuild unavailable: the host provides no ctx.jobs (dsh-jobs-local is not loaded); " +
      "this plugin no longer ships its own job registry",
    endpointJobsAtCapacity:
      "background jobs are at the host's limit ({limit} slots; running and stopping both count), so this " +
      "rebuild never started: stop what you no longer need with job_kill, then start the rebuild again",
    unknownJobId:
      "unknown jobId (this rebuild record left the history window: the plugin keeps the most recent " +
      "{maxJobs} finished rebuilds and drops the oldest settled one first; running rebuilds are never " +
      "displaced, but a start request is refused outright once the concurrent limit is reached. " +
      "Start the rebuild again)",
    jobOutputView: "\n[zvec-grep] (showing only the last {shown} of {total} characters)",
    textTooLong: "{name} exceeds the {maxChars} character limit (actual {actual})",
    mustBeString: "{name} must be a string (received {received})",
    noNulBytes: "{name} must not contain NUL bytes",
    mustBeBoolean: "{name} must be a boolean (received {received})",
    clientModeInvalid: "invalid zg client mode: {received} (allowed: {allowed})",
    previewInvalid: "invalid preview mode: {received} (allowed: {allowed})",
    refreshInvalid: "invalid refresh policy: {received} (allowed: {allowed})",
    refreshBackgroundNeedsServer:
      "{root} has no available zvec-grep daemon, so `refresh=background` was refused — it only " +
      "holds in server mode. Without a daemon the CLI prints one stderr warning and silently " +
      'turns refreshing **off**, which this plugin will not report as "refreshing in the ' +
      'background". Either keep the default refresh=wait (synchronous refresh before the search, ' +
      "works in direct mode) or run `zg --server on` in a terminal first — the daemon also brings " +
      "incremental indexing and a resident embedding model pool.",
    refreshBackgroundPinnedDirect:
      "{root}: `refresh=background` was refused because this daemon's transport mode is pinned " +
      "to direct by the deployment (the row config's `clientMode: direct`), while background " +
      "refreshing only exists in server mode. Starting a daemon would not help here — either set " +
      "clientMode back to auto/server in the row config, or search with the default refresh=wait.",
    serverReadyNote:
      "[zvec-grep] daemon: ready (searches can use server mode: incremental index refresh, " +
      "resident embedding model pool)",
    serverUnavailableNote:
      "[zvec-grep] daemon: not ready. Searches therefore run in direct mode and cold-load the " +
      "embedding model every call (slower on large workspaces, and refresh=background is " +
      "unavailable); run `zg --server on` in a terminal for incremental indexing and a resident " +
      "model pool",
    symbolTypeInvalid: "invalid symbol type: {received} (allowed: {allowed}; lowercase only)",
    rootEscapesFs: "root contains a .. segment that escapes the filesystem root: {path}",
    rootMustBeString: "root must be a string (received {received})",
    rootRequired: "root is required and must be an absolute workspace path",
    rootMustBeAbsolute: "root must be an absolute path: {path}",
    rootIsFsRoot: "root must not be the filesystem root",
    rootRequiredWithFallback:
      "root is required and must be an absolute workspace path (it may be omitted: defaults to the " +
      "current session workspace)",
    limitInvalid: "limit must be a non-negative integer (omit it to use the default)",
    limitOutOfRange: "limit is out of the allowed range {min}–{max} (omit it to use the default)",
    mustBeStringOrArray: "must be a string or an array of strings",
    mustBeStringArray: "{name} must be an array of strings",
    mustBeJsonObject: "{name} must be a JSON object (received {received})",
    tooManyItems: "{name} allows at most {maxItems} items (actual {actual})",
    nonStringItem: "{name} contains a non-string item ({received})",
    commandTooLong:
      "the zg command is {length} bytes, over the {maxBytes} byte limit — narrow the search",
    tooManyQueryRoutes: "{count} query routes in total, over the limit of {max}",
    searchNeedsQuery: "zg_search needs at least one of query/queries/fts/vector",
    symbolRequired:
      "symbol is required and must not be empty (a symbol name or scope-qualified name)",
    exhaustiveNeedsPattern: "exhaustive search (rg=true) needs a query to use as the pattern",
    exhaustiveConflicts:
      "exhaustive search (rg=true) conflicts with these parameters: {names}. " +
      "Exhaustive search is pure lexical matching and does not support them (upstream --rg forwards " +
      "flags to embedded ripgrep; limit and device have no corresponding flags); drop them, or build " +
      "an index first (zg_index) and search the index",
    filesConflicts:
      "file discovery (files=true) conflicts with these parameters: {names}. It only lists files " +
      "and never searches content — query would be read as a path, limit is meaningless (upstream " +
      "refuses it outright), and device plays no part in file discovery; drop them and resend",
    embeddingNotAllowed:
      "embedding reference {reference} is not in the catalog. Local choices: {choices}; remote " +
      "models (qwen/* or http/<name>, the latter must be defined in the models table of the zg " +
      "global config.json) require allowRemoteEmbedding turned on in the deployment config (and " +
      "a one-time user authorization, zg --auth grant <root> --capability embedding --scope " +
      "workspace). References with unknown prefixes are refused under every switch — a remote " +
      "endpoint sends workspace content off the machine, and that decision belongs to the user.",
    embeddingCliUnsupported:
      "Embedding reference {reference} is absent from the model catalog of the installed zg " +
      "(typically an unreleased HEAD-only model or an http/<name> runtime custom model). Choose " +
      "a model offered by the settings card, or upgrade zg. If this is a pre-release build that " +
      "does provide the capability, explicitly enable experimentalHeadCli in deployment config; " +
      "http models still require allowRemoteEmbedding and zg-side authorization.",
    experimentalHeadCliDisabled:
      "The experimental HEAD CLI surface is disabled, so {feature} is unavailable. This capability is not verified against the bundled zg 0.3.1 baseline; if the deployment runs an unreleased zvec-grep build containing the relevant commits, explicitly set experimentalHeadCli: true in cordis config, otherwise remove the parameter or upgrade to a release that provides it.",
    revisionRequiresRg:
      "revision (--rev) is only supported on the exhaustive lexical or file-listing channels (zg --rg --rev <rev>); indexed semantic search does not accept it. Set rg=true or files=true with revision, or drop revision.",
    imageScanInvalid:
      "imageScan must be one of auto, true, or false (bare true means enabled; on the command line use the equals form --image=auto/--image=true/--image=false).",
    definitionPreviewInvalid:
      "preview must be one of none, short, or full. Default is short (bounded source); none returns signatures only, and full returns complete entities.",
    revisionDescription:
      "Git revision for the exhaustive or file-listing channel (zg --rg --rev <rev>), such as a commit hash, branch, or HEAD~1. Requires an unreleased HEAD build and experimentalHeadCli; unsupported on 0.3.1.",
    imageScanDescription:
      "Image indexing policy (zg index --image=auto|true|false): auto lets zg infer it, true requires image indexing, false disables it. Requires an unreleased HEAD build and experimentalHeadCli; unsupported on 0.3.1.",
    imageEmbeddingDescription:
      "Embedding reference dedicated to images (a repeated --embedding image=<model>). Usually a remote multimodal model, specified separately from the text embedding. Requires experimentalHeadCli, allowRemoteEmbedding, and zg-side remote authorization.",
    definitionsToolDescription:
      "Find the definition locations of a symbol (zg --find-definition), including file, line/column, and optional snippets. Requires an unreleased HEAD build and experimentalHeadCli; 0.3.1 only provides callers/callees queries.",
    definitionPreviewDescription:
      "Expansion level for definition results: none (signatures only), short (default, bounded source), or full (complete entities and snippets).",
    indexDirMustBeAbsolute: "{name} must be an absolute path (received {received})",
    indexOptionUnsupported:
      "The installed zg does not support {option}. This option needs a newer zvec-grep that " +
      "provides it; upgrade zg and retry, or drop the parameter.",
    dropWithResetPaths:
      "drop conflicts with resetPaths: --drop does nothing but delete the index, so resetPaths has " +
      "nowhere to go (upstream zg rejects the pair too). To clear inherited file-selection settings, " +
      "do not pass drop.",
    dropWithIndexArgs:
      "drop conflicts with these index-side parameters: {names}. --drop does nothing but delete the " +
      "index, so they would never be used (accepting them silently only suggests the filters/rebuild " +
      "took effect); remove them and resend the drop.",
    ignoreFileMissing:
      "{path} is not an existing file the current process can read (missing, a " +
      "directory, or present-but-unreadable all count). zg 0.3.0 silently tolerates an unreadable " +
      "ignore file — indexing succeeds, but that exclusion rule quietly does nothing (you believe " +
      "it is filtering files while nothing is excluded), so this plugin refuses the bad path " +
      "before the command is built. Give a path that really exists and that the current user can read.",
    exhaustiveFallbackNote:
      "[zvec-grep] This workspace (and every directory above it) has no zg index, so the search fell " +
      "back to exhaustive lexical matching (rg mode). Results are literal line matches, not ranked by " +
      "semantic relevance; run zg_index first if you need semantic search.",
    rgDescription:
      "Exhaustive lexical search (zg --rg): needs no index, matches literal text line by line. " +
      "Leave it unset to fall back to it automatically when the workspace has no index, and to use " +
      "the index when one exists. An explicit false demands indexed search only (an error when there " +
      "is no index). It does not support preview / refresh / fuse / symbolTypes / preferSymbol / fts " +
      "/ vector / queries / category / limit / device, and it grants no grep/rg quota",
    intWithReceived: "{name} must be an integer >= {min} (received {received})",
    intRequired: "{name} must be an integer >= {min}",
    guardRootRejected: "the root given to {name} is not accepted: {reason}",
    guardIndexConfirmRequired:
      "zg_index creates/rebuilds/deletes a persistent index and requires an explicit user request " +
      "with confirm true",
    guardAbsoluteRootRequired:
      "{name} needs an absolute root path (it may be omitted: defaults to the current session workspace)",
    gateNeverSearched: "no zg_search has run yet",
    gateQuotaExhausted: "the grep/rg quota is spent",
    gateUnlockExpired: "the unlock from the last zg_search has expired",
    gateReason:
      "[zvec-grep] workspace search gate ({state}): this workspace already has a zg index " +
      "({indexRoot}/{indexDir}), and plain grep/rg frequently misses things. Call zg_search first " +
      "(semantic/hybrid, better coverage and relevance; pass the current target as query/fts). Each " +
      "successful zg_search unlocks {budget} grep/rg calls valid for {windowMin} minutes, to be used " +
      "for exact literal/regex follow-up.",
  },
};

/**
 * `{name}` 占位符插值（与官方 locale 的 Translate 参数语义同源）。
 *
 * 实现已收进 shared 的 `@jayyuen66/dsh-plugin-shared/tool`。本包此前缺键即替空串，
 * 现在统一成「缺值保留原文」：写错占位符时原样留着的 `{xxx}` 一眼可见，比一句悄悄塌掉的
 * 文案好排障。`null` 仍照实渲染成 `"null"`（`exitCode` 这类字段的正常取值）。
 * @param template - 字典里的模板。
 * @param params - 占位符名 → 值。
 * @returns 填好的文本。
 */
export function fill(template: string, params: Record<string, string | number | null>): string {
  return fillPlaceholders(template, params);
}
