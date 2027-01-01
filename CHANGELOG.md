# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). The deviations below are deliberate: version headings carry no release date (publish times are recorded by the registry — `npm view <package> time`), and a release may add sections beyond the standard six, such as `Not changed, deliberately` and `Earlier`.

## 0.2.4

### dsh `0.4.1-alpha.2` 宿主线适配

#### Changed

- **宿主线前移到 `0.4.1-alpha.2`。** `engines.dsh`、dsh 家族 peer 与精确 devDependencies 统一到 `0.4.1-alpha.2`，cordis 家族、`cordis-plugin-timer` 与 schemastery 同步到 `alpha.3` 线；锁文件、工作区生成物与发布断言同步。两份 README 的宿主窗口与 shared 下限说明更新。
- **无状态宿主工具迁入 `dependencies`。** 按官方「无状态 dsh 工具放 dependencies、仅共享实例放 peerDependencies」口径，将 `@deepseek-ai/schemastery`、`@deepseek-ai/dsh-atomic-write` 与 `@deepseek-ai/dsh-typert-protocol` 移入 `dependencies`；移除不再直接导入的 `dsh-output-retention` peer/dev 声明（由 shared 普通依赖提供），peer 表保留承担 `HarnessError` 身份的 `dsh-error`、兼容性 `dsh` 与可选 `react`/`react-dom`。`test/publish-manifest.test.ts`、双语文档与 `THIRD_PARTY_NOTICES.md` 同步。
- **Remote 读取与服务注册口对齐新契约。** `src/rebuild-reader.ts`、`src/client-entry.ts` 去掉 `remoteMounterOf(ctx, true)` 与 `ctx.get(name, strict)` 的第二参；`lib/rebuild-remote.ts` 改用 `hasCordisServiceRegistry(ctx)`；`host.ts` 的 `claimInstance` 直接接收原始宿主上下文。`test/host-harness.ts` 复刻 `Symbol.for("cordis.services")` 与 reflect 同源注册表，`test/integration/tools-real.test.ts` 按 `FiberError(PENDING)` 断言缺 settings 注入的装载失败。

## 0.2.3

### 宿主 `0.4.1-alpha.1` 适配与 zg HEAD 契约对齐

#### Changed

- **宿主线前移到 `0.4.1-alpha.1`。** `engines.dsh`、dsh 家族 peer 与精确 devDependencies 统一到 `0.4.1-alpha.1`；`@deepseek-ai/cordis` 到 `4.3.1-alpha.1`、`@deepseek-ai/cordis-plugin-group` 到 `1.3.1-alpha.1`、`@deepseek-ai/cordis-plugin-timer` 到 `1.4.1-alpha.1`、`@deepseek-ai/schemastery` 到 `3.21.1-alpha.1`；shared 下限随根 catalog 抬到 `^0.3.11`。两份 README、锁文件、`pnpm-workspace.yaml` 与 `.gates/baseline.json` 同步。
- **宿主升级兼容面核对。** 逐项核对 `0.4.0-rc.2` 与 `0.4.1-alpha.1` 升级指南及宿主源码。插件未使用被移除或改名的 Cordis 生命周期接口，也未引用 `isBailed`、`fiber.uid`、`assertActive` 或 `fiber.signal`；未调用 `ctx.fs.writeText` / `writeBytes`；Remote 三个方法只返回 JSON，无二进制字段；`cordis.patch.yml` 未引用 `preset-cordis`；`tools/pre-execute` 监听器返回 `next()` 或 `{ kind: 'ask' }`。宿主升级本身未引起生产代码改动，测试台架的 `ctx.plugin()` 改为 `ctx.use()`。
- **`zg_definitions` 的 preview 枚举对齐上游 HEAD。** `preview` 从 `short|signatures|full` 改为 `none|short|full`，`none` 仅返回签名；工具 schema、命令构造、中英文案与测试同步。
- **穷举通道不再发送 `--limit` 与 `--device`。** 上游 HEAD 的 `--rg` 直接透传内嵌 ripgrep，没有这两个旗标；`lib/cli.ts` 在构造阶段把它们与索引侧参数一并列入冲突，`host.ts` 只在索引通道注入默认 `limit`，中英文案、README 与测试同步。
- **文件发现通道的排序说明对齐上游 HEAD。** `zg --rg --files` 不再保证排序，排序需显式 `--sort path`；`files` 的参数说明与 README 改为“输出顺序不保证”。
- **`lib/zg-version.ts` 注释中的上游路径更新为 `rust/crates/zg-cli/src/main.rs`。**

#### Tests

- 本仓 `check` 通过：57 个测试文件 / 1086 条用例，覆盖率四项 100%，装配冒烟与门禁通过；`verify:dsh-compat` 版本门 7/7 通过。

## 0.2.2

### 宿主 `0.4.0-rc.1` 适配与审批语义修复

#### Changed

- **宿主线前移到 `0.4.0-rc.1`。** `engines.dsh`、dsh 家族 peer 与精确 devDependencies 统一到 `0.4.0-rc.1`，`@deepseek-ai/cordis` 到 `4.3.0`；`cordis.patch.yml`、锁文件、两份 README 与发布断言同步。
- **共享依赖下限对齐 `^0.3.10`。** 伞根 catalog、两份 README 与发布清单使用同一范围；`0.3.10` 是首个对齐宿主 `0.4.0-rc.1` 线的版本，当前代码依赖的设置卡、远程服务、门禁基线和构建辅助接口均以该版本为发布下限。
- **显式 root 批准只对当次调用生效。** `host.ts` 的 `rootOf` 不再写入观测目录账本；`trackObservedRoot` 只登记会话工作目录，该目录可在 24 小时 TTL 内跨调用复用。设置卡候选说明、四个 root 参数描述、审批弹窗与中英文文案同步为“单次确认不登记为可复用授权”，`src/ui-messages.ts`、`lib/messages.ts`、`README.md`、`README.zh-CN.md` 一致。
- **测试反向锁定单次批准语义。** `test/host.test.ts`、`test/integration/guards-approval.test.ts`、`test/messages.test.ts` 覆盖两次调用分别询问、拒绝不登记、重建候选只收观测 cwd 等路径；`scripts/gates.mjs` 与 `test/host-harness.ts` 同步。
- **普通检索与关系查询的参数上限对齐 zg 0.3.1。** `zg_search`、`zg_callers`、`zg_callees` 的参数说明写明 `1-50`，执行前校验、设置项和中英文错误文案共用同一区间；README 与测试同步。当前宿主工具 Schema 子集不支持 `minimum`/`maximum`，因此不写入会被注册器拒绝的数值关键字。
- **旧索引重建提示对齐 zg 0.3.1 实测行为。** 普通状态可能只显示 `Coverage Unavailable (rebuild required)`，版本原因出现在 `--debug` 诊断中；检索与关系查询分别给出固定不兼容报告、`ZG.ENGINE.INDEX_INCOMPATIBLE` 和 `zg --index --rebuild <root>`。状态注记不再把所有重建原因笼统描述为索引数据不完整，README、中英文案和测试同步。

#### Fixed

- **外部鉴权 daemon 的 token 加载晚于首次探活和 CLI 调用。** 插件 apply 时异步只读持久化 token，首次 HTTP 就绪探测、`zg_index`、`zg_search`、`zg_status`、`zg_callers`、`zg_callees` 和后台索引在构造子进程环境前共享同一加载结果；内存尚无 token 时，业务命令还会同步兜底读取一次，并发首次调用合并为一次文件读取。只读版本与 help 探测不额外读取 token 文件。既有合法 token 不会被只读加载覆盖，文件缺失、不可读或形状非法时继续走无 token 的既有路径，加载失败不阻塞插件注册或卡片首屏。拉起失败后内存 token 立即收回，卸载不会从仍保留的磁盘文件重新读取并停止 daemon。卡片 `zvecGrepRebuild.roots()` 因此会在外部 token daemon 已就绪时返回 `serverReady: true`；token 不进入设置描述、Remote 响应、工具参数、作业名或日志。
- **支持 `ZVEC_GREP_SERVER_TOKEN_FILE`，并区分外部凭据文件与插件自管文件。** 凭据优先级对齐 zg 0.3.1 的 Rust 命令路径：直接 `ZVEC_GREP_SERVER_TOKEN` 存在时优先（包括空字符串），否则使用 `ZVEC_GREP_SERVER_TOKEN_FILE`，两者均未配置时才读取插件默认的 `<ZVEC_GREP_HOME 或 ~/.zvec-grep>/dsh-zvec-grep.token`。直接 token 不会被文件内容覆盖；显式文件的原始路径会转发给 zg CLI、后台索引和 `zg --server on` 子进程。外部文件只供插件读取，不写入、不删除、不重建、不进入 O_EXCL 认领或卸载清理，也不会停止对应 daemon；缺失、不可读或内容非法时，插件的 HTTP/MCP 探测按无凭据继续，而 zg 子进程仍可按上游规则报告显式文件错误。转发给 zg 的原始相对路径由对应子进程按该次业务命令的工作目录解析；插件首次成功读取后按来源缓存 token，同一进程切换工作目录且相对文件指向不同内容时，跨工作区配置应使用绝对路径。卡片全局探活按插件进程工作目录解析。插件自管默认文件的损坏内容仍只在 `transport=mcp` 的自启认领路径删除并重建；只读预热、业务 CLI 兜底和卸载清理不会删除它。token 校验改为与 Rust 一致的至少 32 字符且不含 ASCII 控制字符，文件首尾空白由读取层 trim，内部空格允许。zg 源码中的 TypeScript 旧服务端实现对空直接变量使用 truthy 判断，而 Rust daemon/CLI 使用变量是否存在判断；本包当前对齐实际 `zg --server` 命令使用的 Rust 行为。

## 0.2.1

### Added

- **符号名长度上限对齐 zg 0.3.1。** `MAX_SYMBOL_CHARS` 从 256 提高到 1024，并按 Unicode 码位计数；命令构造、工具参数说明、设置/错误文案与测试同步。
- **按实际 zg 能力过滤 embedding 目录。** 宿主解析 `zg --help models`、已知版本能力表、实验开关与远程授权，设置卡和重建引导接口只返回当前 CLI 可确认的模型；`local/embeddinggemma-2`、`qwen/qwen3.7-text-embedding-flash` 等 HEAD-only 模型不会作为 0.3.1 的新候选直接暴露，`http/<名称>` 自定义模型也按版本能力或 `experimentalHeadCli` 放行。
- **HEAD 命令面特性开关 `experimentalHeadCli`（默认关闭）。** 开启后才注册或暴露：`zg_search` 的 Git 修订 `revision`（`zg --rg --rev`，提交 `6db6e20c`）、`zg_definitions` 符号定义查询（`zg --find-definition`，提交 `c75e0c24`）、`zg_index` 的 `imageScan` 与 `imageEmbedding` 图片索引能力（`--image=auto|true|false` 与重复的 `--embedding image=<模型>`，提交 `ff78f881`、`18e6f1f1`）。默认关闭时工具 schema、工具数量与设置卡保持 0.3.1 形态；关闭状态下收到这些参数会得到明确的版本/开关提示。这些 HEAD 行为仅按上游源码与提交核对，**未在本机 zg 0.3.1 上完成运行时验证**。

### Changed

- **索引重建判断改为以 `zg status` 输出为准。** 删除按 `>=0.3.2` 预发布版本猜测 `indexVersion=3` 的阈值；磁盘清单只校验本包仍可识别的格式下限 `indexVersion>=2`。实时重建判定解析 `zg status` 的文本/JSON 字段（`indexVersion`、`index_version`、`rebuild required`、版本不匹配错误），`zg_status` 结果附带可执行的重建说明。旧版 `zg` 不支持的状态字段缺失时按“无法确认需要重建”处理，不用版本号替代实际状态。
- **重建远程服务键迁移到 shared 统一实现。** `src/rebuild-reader.ts` 改用 `remoteServiceKey("zvecGrepRebuild")`，生成 `remote:zvecGrepRebuild`（冒号分隔）；旧的点号键 `remote.zvecGrepRebuild` 不再作为网关服务键。测试保留 `remote:zvecGrepRebuild` 字面量的独立契约断言。
- **宿主依赖契约对齐。** 运行期值导入仅保留 `schemastery`、`@deepseek-ai/dsh-error`、`@deepseek-ai/dsh-atomic-write` 与 `@deepseek-ai/dsh-typert-protocol`；仅类型导入、测试专用或由 shared 传递提供的依赖不再重复声明。`fast-xml-parser` 仍由 shared 的 SVG 校验脚本使用，保留在 `devDependencies`。
- **宿主线迁移。** `engines.dsh`、dsh 家族 peer/dev 范围与 cordis 投影对齐到 `^0.4.0-alpha.1`（dev 精确版本为 `0.4.0-alpha.1`）；`@jayyuen66/dsh-plugin-shared` 下限抬到 `^0.3.8`，包含新增的 `remoteServiceKey` 导出；shared 0.3.8 已发布，伞根 catalog 现为 `^0.3.8`。

- **第三方依赖与 CI 工具链升级。** `fast-check` 5.0.0→5.0.1；根 catalog 工具链与 overrides 同步到 registry 最新；pnpm 版本升到 12.30.1，CI Node 矩阵覆盖 24.22.3 与 26.15.1，`engines.node` 对齐宿主支持范围 `^24.22.3 || >=26.13.1`（24.x 线为 24.22.3 及以上，或 26.13.1 及以上），workflow 的 `codeql-action` 锁版升到 v4.39.7。

### Fixed

- **修复 0.3.1 模型帮助探测不可达。** `zg --help models` 在 0.3.1 已存在，宿主现在对达到该基线的版本执行带 TTL 的探测；版本未知或更旧时仅在 `experimentalHeadCli` 开启时尝试。探测失败同样缓存，帮助解析要求数字维度列，避免把 `MODEL` 表头等误算成模型。
- **收紧低层 embedding 默认目录。** 命令构造器未收到运行时解析目录时只使用 0.3.1 的 12 个本地与 3 个远程模型；HEAD-only 模型和 `http/<名称>` 不能再靠静态全表默认放行。已保存的 HTTP 引用仍可用于兼容展示，但执行前必须取得实际帮助、更新版本证据或显式实验授权，并继续满足远程授权。
- **设置卡模型下拉跟随宿主实际能力。** 卡片通过重建引导接口获得解析后的本地/远程目录；旧宿主或目录探测失败时回落 0.3.1 基线。已经保存的 `http/<名称>` 兼容值仍显示，避免当前配置在下拉中消失，但不会成为新用户可选的未授权 HEAD 条目。

### Docs

- README 与中文 README、DETAIL、locale、测试期望同步：符号长度、动态模型目录、`status` 驱动的重建判断、`experimentalHeadCli` 的默认关闭语义与“未验证”范围、远程键和依赖边界。

## 0.2.0

### dsh 0.3.0-rc.3 宿主适配

- **宿主支持窗口抬到 `^0.3.0-rc.3`。** `engines.dsh`、peer 依赖与 dev 钉版从 `0.2.3-alpha.4` 迁到 `0.3.0-rc.3`；cordis / schemastery 同步到 `4.2.1` / `3.20.1`；`@jayyuen66/dsh-plugin-shared` 下限声明到 `^0.3.6`。
- **会话工作目录与来源字段。** 活动工作目录经共享 `sessionCwd` 读取 `ctx.workingDirectory.get(session)`，路由按 `origin === "subagent"` 判委派树；宿主 `SessionHeader.origin` 新增的 `rewind` 按非委派处理。
- **工具与客户端契约复核。** 工具执行参数、并发安全声明、超时与 `presentCall` 按 rc.3 类型面通过；`tools.guard`、Typert Remote、客户端 slot / locale / configForms 无需结构变更。
- **测试与构建面。** 仓内新增 `probe-install.mjs`；CI / 发布 workflow 同步到新宿主线并安装钉版 `zg 0.3.1`。

### Added

- **`zg_callers` / `zg_callees` 关系查询工具。** 对齐 zg 0.3.1 的 `--callers` / `--callees`：`symbol` 必填（trim 后 1–256 字符），`root` 可选，支持 `globs` / `insensitiveGlobs` 与 `limit`（默认 20，区间 1–50）；命令固定把旗标放在 `--` 前、符号与根放在 `--` 后。关系查询恒走 CLI 通道，不发放 grep/rg 配额；结果为空不证明关系不存在。
- **`zg_index` 的 `graph` 三态与保存型扫描规则。** `graph` 省略保留已保存值、`true` 开启、`false` 关闭，已有索引改该位需 `rebuild=true`；`hidden` / `noIgnore` / `nestedGit` / `follow` 支持 `false` 显式发送 `--flag=false` 清除已保存值，省略则保留。
- **`local/bekko-256-int8` 本地 embedding 与 `bekko` 后端。** 本地候选目录补齐 zg 0.3.1 的 12 枚模型（新增第 4 档后端，256 维 int8 ONNX），设置卡下拉与中英文案同步。
- **agent 工具集指令与文案。** 路由段、工具描述与参数说明加入关系查询、图索引授权要求与空结果语义。
- **zg 未发布 HEAD 兼容。** MCP 检索把 `globs` 与 `insensitiveGlobs` 合并为有序规则数组（上游 HEAD 删除 `insensitiveGlobs` 且 `deny_unknown_fields`，合计上限 128 项）；本地候选新增 `local/embeddinggemma-2`（768 维），远程候选新增 `qwen/qwen3.7-text-embedding-flash`（1024 维），并在 `allowRemoteEmbedding` 打开时放行 `http/<名称>` 自定义远程模型引用；`zg_index` 新增 `indexDir`、`ftsLang`、`ftsTokenizer`、`ftsFilters`、`autoCodeFilter`、`ftsExtraParams`，按 `zg --help index` 运行时能力探测（缓存 10 分钟）决定放行或点名拒绝；search-first 门禁读取 zg 全局 `workspaceStorage` 映射定位外置索引，并按 zg 版本最低索引版本（0.3.2+ 要求 `indexVersion >= 3`）。

### Changed

- **zg 版本下限抬到 `0.3.1`。** `lib/zg-version.ts` 的 `MINIMUM_ZG_VERSION` 由 `0.3.0` 改为 `0.3.1`；低于它的 zg 在下发命令前停住，避免把 `--graph` / 关系旗标交给不认识的旧版。
- **索引清单判据文档同步。** `indexVersion >= 2` 与 `sourceRoot.recordedPath` 的判据在 README 与 `THIRD_PARTY_NOTICES.md` 中更正（旧文档仍写 `manifestVersion` / `rootPaths`）。

### Docs

- 两份 README、DETAIL、第三方声明与能力图同步五工具、图索引、关系查询、四档后端与 zg `0.3.1` 契约。

## 0.1.25

### alpha.4 宿主适配

本版跟随 dsh `0.2.3-alpha.4` 宿主线。

### Added

- **门禁入口与三枚脚本。** `scripts/gates.mjs` 调 `gatesCli()`；`package.json` 增 `check:gates`（`node scripts/gates.mjs run --all`）、`check:close`（`run --close`，另跑 tests 与 lockfile）与 `check:report`（`run --report`，只报不阻塞），`check` 链改成两段式：`check:pre`（`run --pre`，16 道只要源码的门）排在 `build` 之前，所以带类型错误、lint 违规或格式差异的树不会先被打成产物；`check:post`（`run --post`，coverage 与 assembly-smoke）排在 `test` 之后——覆盖率门读的是 `test` 写出的 `coverage/coverage-summary.json`，排在它之前会把「产物旧于源码」判成红。`check:gates`（`run --all`）保留为一次跑全 18 道门的入口。
- **检查器表。** `typecheckChecks` 逐条 `presetTsc`，覆盖三个程序（`tsconfig.json` / `tsconfig.client.json` / `tsconfig.build-scripts.json`）；`lintChecks` 为 `presetOxlint()` + `presetMarkdownlint(markdownlintConfigPath())` + `presetSvglint()`；`formatChecks` 为 `presetOxfmt()`。`unchecked` 白名单逐条写 `checkedBy` 与 `reason`：`.gitattributes` / `.gitignore` / `.npmrc` / `LICENSE` / `pnpm-lock.yaml`。
- **`.gates/baseline.json` 入库，装配证据改为运行时生成。** 前者是 13 道门的棘轮基线（`lint` 不落条目，四道报告门只报不阻塞），装配冒烟的证据（真实宿主启动、探针 HTTP 200 且 JSON `ok` 为真、子进程存活）现在由 `node scripts/gates.mjs record --live` 现场取证写进 `.gates/assembly.json`，该路径已进 `.gitignore`、不再入库——证据证明的是「这台机器上的这一次」，提交进来只会让别人继承一份与自己产物无关的读数。CI 不跑这一段：它跑的是 `check:ci`（`check` 去掉末尾 `check:post`），装配证据由本机 `record --live` 现取现写。14 道门的基线条目现在全部为 0，`silent-skip` 也随之清空；棘轮只降不升，来源里再冒出 `skipIf` / `runIf` 会立刻撞红。
- **`devDependencies` 增 `markdownlint-cli2` 与 `svglint`**（走根 catalog）。
- **CI 装真 zg CLI。** `ci.yml` 与 `publish.yml` 各加 `env.ZG_VERSION: 0.3.1` 与一步「装真 zg CLI（真宿主 / 真 CLI 两层的前提）」：`npm install -g "@zvec/zvec-grep@${ZG_VERSION}"` 之后立刻 `command -v zg` 与 `zg --version`，让「装没装上、装上的是不是那一版」落成一行正向证据。钉到具体版本而非 `@latest` 的理由与 pnpm 同一条——浮动版本会让每周那一跑在没人动仓库的情况下换掉被对照的上游事实。本仓有两层（`test/integration/**` 与 `test/e2e/zg-cli*.test.ts`）要真 spawn `zg`，干净 runner 不装它时那两层被 `vitest.config.ts` 整片移出收集面；装上之后 CI 拿到的才是真跑的证据。装完后紧接着在临时工作区建一次 `--embedding local/potion-code-16m-v2` 的索引，把 31 MiB 权重预热进 `~/.zvec-grep`：不预热时重建与真实工具两层会在 60s 用例预算里边建索引边下载，红出来的是「作业没落定」而不是「缺权重」；重建接口台架的默认 embedding 也钉到同一枚权重，避免用例回落到 qwen 的百 MB 下载；真 zg 在场时 vitest 改为串行跑文件，别让 54 个真宿主共享同一份 daemon 与 CPU 把重建拖过 60s。

### Changed

- **发布 workflow 与 CI 同口径。** `publish.yml` 的验证步从完整 `check` 改为 `check:ci` + `node scripts/gates.mjs run --only coverage`：干净检出没有 `.gates/assembly.json`，完整 `check` 会在 assembly-smoke 判「无证据」而挡住发布；覆盖率仍由 coverage 门在打包前把关。
- **Node.js 下限统一为 `>=24.22.3`。** `engines.node` 从 `^24.22.3 || >=26.13.1` 改为 `>=24.22.3`，两份 README 与生成物口径同步；宿主自身仍按自己的 `engines.node` 决定能否启动。
- **Markdown 首次进 lint 面，存量 2 条清零。** `CHANGELOG.md` 的 MD032（列表前后缺空行）与 MD022（标题前后缺空行）就地改到 0；`markdownlint-cli2` 与 svglint 从此与 oxlint 并列在 `lint` 门里。
- **类型逃逸逐处写理由。** 46 处 `as unknown as` 在同一行注释里补 `type-escape: <理由>`；`type-escapes` 门四类各自计数、各自只降不升，缺理由即红。
- **静默吞异常的豁免显式化。** 22 处 catch 补 `gates-allow: <理由>`，写明为什么这里不处置异常；被免掉的命中仍进 `facts`，不再无声放过。
- **自报跳过清零，门控上移到收集面。** 用例体内的 `it.skipIf` / `describe.skipIf` / `it.runIf` / `ctx.skip()` 全部移除（`test` / `lib` / `src` / `scripts` 零命中）；四类前置改由 `vitest.config.ts` 的 `test.exclude` 整片移出收集面，并在配置求值期用 `console.warn` 点名排除了什么、为什么：平台（win32 排除 `test/platform/posix/**`、非 darwin 排除 `test/platform/darwin/**`、当前用户是 root 时排除 `test/platform/posix/permission/**`）、真 `zg`（`test/zg-available.ts` 真 spawn `zg --version` 并比对版本下限，以前那个 `existsSync` 判据在垫片指向缺失二进制时是假绿）、本地嵌入权重（`test/integration/index/**`、`test/integration/rebuild-endpoints.test.ts`、`test/integration/tools-real.test.ts` 与 `test/e2e/zg-cli-index.test.ts`）。拆分时把混在同一文件里的两类前提分开：只要真 `zg` 的用例留在原文件，建索引的用例进 `index` 子目录。有/无权重两态实测（54 files / 974 tests、48 files / 922 tests）覆盖率都是 100%，分母没动。
- **会话台架迁移到 alpha.4 会话包。** `SessionStore` 改为从 `@deepseek-ai/dsh-session-store` 值导入，devDependencies 同步；台架替身补 `session.readonlyView()` 的最小只读视图，使 `SandboxPolicyService.resolve` 能经 `sessionProjections` 读到会话状态，沙箱策略请求不再被降级掉。
- **清理失效的 `@deepseek-ai/dsh-scope` 依赖与文案。** 源码/产物零引用，`package.json`、`host.ts` 注释、两份 README 与发布清单测试中的 `scopeOf`/`dsh-scope` 一并删除；中文「六者」改「五者」。
- `engines.dsh`、peer 与开发钉版统一到 `0.2.3-alpha.4`；cordis / schemastery 随宿主族到 `4.2.0-alpha.3` / `3.20.0-alpha.3`，两份 README 同步。

#### Tests

- `shell-facts` 的沙箱策略用例恢复为「服务在场 → 请求带策略」；全量 vitest 通过，`host.js` / `client.js` 与版本号同步。

The repository now runs behind the shared gate engine. `scripts/gates.mjs` is the single entry point: typecheck, lint, format, dependency cycles, secrets, silent skips, silent catches, coverage, runtime DDL, relative escapes, I/O fault tolerance, type escapes and the assembly smoke all come from `@jayyuen66/dsh-plugin-shared/tool/gates`, and this repo contributes only the checker tables and the whitelist.

The rollout here landed in two batches. The entry point, the checker tables, the baseline files, the CI-side `zg` install and the move of every self-reported skip onto the collection surface are complete; `silent-skip` reads zero both in the source and in the baseline.

### Docs

- **README 精简。** 删除与设置卡重复的字段清单、内部装配细节与重复的 shared 下限段落；目录（TOC）退役，章节按「它做什么 → 安装 → 验证 → 不提供什么 → 用法/边界 → 设置 → 数据与隐私 → 已知边界 → 开发」收敛。
- **结构收敛。** `支持面` 的 CI/平台事实并入开发段；安装段的依赖叙述合成两条；设置段的 schema 计数句保留（`readme-parity.test.ts` 判据）。

## 0.1.24

shared moves to `^0.3.3` through the catalog (both READMEs and the notices follow); the dev-toolchain catalog and CI move to the current pins (oxfmt 0.81.0 / oxlint 1.96.0 / vite 8.4.1, pnpm 12.25.1).

### Fixed

- **保存成功后清空越界集改为带守卫**：设置卡在写请求在途期间仍可编辑，`useInvalidFields().clear({ guard: invalidAtSubmit })` 按引用判「期间有没有人上报过」——有人报过就整次作废（集合与 `resetToken` 都不动），用户新敲的越界草稿与保存门禁一起保住；没人动过才照旧清空并把数字框重置回已提交值。`<button onClick={state.clear}>` 会传事件对象，所以参数是选项对象而非位置参数。

### Tests

- `test/instance-lock.test.ts` 的单实例锁用例按 shared 0.3.3 的 `claimInstance` 契约拆成两条：`provide` 抛错但锁名随后读得到（被另一份抢走）→ 让路；`provide` 抛错且锁名读不到（fiber 已 dispose / 键非法）→ 原样上抛，异常实例保持同一性，不把整份插件安静关掉。

## 0.1.23

### Fixed

- **守护进程就绪探测改为 HTTP initialize 握手**：对 `daemonUrl` POST 一次 MCP `initialize`，`200 + mcp-session-id` 才算就绪；401、非 200、网络错与 10s 超时一律未就绪。旧判据 `zg --server status --check-ready` 依赖宿主 PID 可见性，DSH 沙箱（bwrap `--unshare-pid`）里活着的 daemon 会被误判为未就绪，mcp 档反复拉起撞端口、auto 档被拖去 CLI 冷加载；HTTP 探测不经 shell，PID namespace 隔离下仍能探到宿主 daemon。`zg_status` 的 `--check-ready` 诊断透传保持不变。

### Added

- **会话沙箱策略的三条真实宿主集成用例**：官方 `SandboxPolicyService` 在场时 `zg --status` 请求带 `workspaceRoot = 会话 cwd`；服务缺席时不带字段且命令照常执行；`zg --server on` 拉起 daemon 时刻意不带会话策略（Landlock 进程不可逆，单例 daemon 不能被某个会话的边界圈住）。设置卡重建路径另补一条「不带策略」的负断言。`devDependencies` 增 `@deepseek-ai/dsh-sandbox-policy@0.2.3-alpha.3`（仅测试用）。

### Changed

- **`shell-facts` 的索引检索判据从 `zg --rg` 改为 `zg --hybrid`**：`--rg` 是穷举/文件发现通道，不会出现在索引通道的检索里；旧写法在缺席分支永远 undefined、就绪分支从未跑到过，是潜伏的错判据。

## 0.1.22

Moved to the shared 0.3.1 runtime entry points (`./tool` / `./client`) and rebuilt the host through `toolImportTransform` (the client still externalises `/client`). Path validation/normalisation (`assertAbsoluteRoot`, `normalizeAbsolutePath`), `shq` and `versionAtLeast` now come from shared; `lib/cli.ts` keeps only the message-table adapters, and the win32 path regressions move to a dedicated test. Remote readers use shared `parseOrThrow` / `remoteMounterOf`; the settings card uses `useCardDraft`. `@deepseek-ai/dsh-fs-patch` and `@rolldown/plugin-transform-imports` were added to devDependencies (peer window kept in step). The root-session key now follows `parentSession` only when `origin` is `subagent`; side sessions and ordinary forks keep their own quota. The zg 0.3.x contract and the tool surface are unchanged.

- 发布面不再随包发 `types/` 声明；`exports["."]` 回到纯运行期映射。

### Fixed

- **sandboxPolicy 随会话下发（issue #4）**：`zg_search` / `zg_index` 前台与模型侧后台索引都按当前会话 `resolve({ session })` 并把结果交给 `shell.resolve`；此前不带字段时宿主回落到无会话默认策略（workspace-write 的 root 是部署目录），会话工作区里的 `.zvec-grep/locks/write-intent` 被判只读、检索与 grep/rg 门禁整体死锁。服务缺席、无会话、`resolve` 抛错三档都不带字段、不抛错，降级事实以结果尾注点名原因；远程重建那条入口没有会话，仍按「不带字段」处理。

## 0.1.21

宿主基线切到 `dsh 0.2.3-alpha.2`（Node `^24.22.3 || >=26.13.1`），shared 经 catalog 抬到 `^0.2.13`。root 判据改用会话的活动工作目录（`workingDirectory` 活值优先、服务缺席或无值回落 `header.cwd`），`cd` 之后相对 root 仍按当前目录解析。设置卡随 shared v3 视觉层更新，并新增 `ZgPanelSection` 会话面板段与 roots/server 就绪文案；客户端槽位/清理与路由用例同步。

## 0.1.20

宿主基线抬到 `0.2.2-rc.5`；daemon token 的原子落盘换官方件；上游 zg 0.3.1 的密钥跳过行为对齐。

### Changed

- **宿主依赖线抬到 `0.2.2-rc.5`**：devDependencies 全族精确钉 rc.5，`engines.dsh` 与 dsh 家族 peer 同一条窗口；shared 经 catalog 抬到 `^0.2.12`，`pnpm-lock.yaml` 经 `pnpm install --lockfile-only` 重解到 registry 现量；devDependencies 补 `react-dom`（`^19.3.0`，与 react 相邻）——shared 0.2.12 的 card-ui 经 `createPortal` 引 `react-dom`，客户端测试经 ESM 链解析到它（与 danger-guard / dir-prep / session-rescue 的既有供应同形）。两份 README 的支持窗口徽章同步。
- **`persistToken` 的原子替换换官方 `writeFileAtomic`**（devDependencies 加 `dsh-atomic-write`，peer 同窗口，产物保持裸说明符）：`wx` 独占创建保证新建 inode 必带 0600、随机后缀临时件、失败自带临时件清理、win32 对瞬态 rename 错误退避重试。「失败不外抛、返 boolean」的降级契约由本函数这一层保持——官方件抛错，写不进去时本会话仍用内存 token，恢复退化为 daemonStartFailed 的指引（变异验证：摘掉吞错层，失败路径用例当场红）。
- **上游 zg 0.3.1 的密钥跳过行为对齐**：0.3.0 默认把 binary/unsupported 两类都挡在索引外，0.3.1 实测只跳 `secret.pem`（binary），未知扩展名的 `.P12` 已随正常源码收进索引——插件的排除规则（README 密钥清单，含大小写不敏感的 `*.p12`）回到唯一防线，e2e 用例按 0.3.1 的实测行为改写（两种开关都真建索引、真检索对质）。
- **rebuild-reader 的 `RemoteHost` / `isRemoteMounter` 收编 shared `./lib/typert-client`**（七仓逐字副本的正主）。

## 0.1.19

将 `@jayyuen66/dsh-plugin-shared` 抬到 `^0.2.10`。设置卡吸底保存条的旧固定 id 冲突与底色随 shared 修复；shared 的 `registerSkill` 在 effect 挂不上时立即撤销注册并回 `false`，本包 skill 不会再在卸载后留在目录里。装载面反转 0.1.14 的内联取舍：`cordis.patch.yml` 显式插入固定 id `dsh-plugin-shared` 的供应行（停用后卡片失去 shared 组件供应），`package.json` 的 `dsh.client.external` 同步声明 `@jayyuen66/dsh-plugin-shared/client`，卡片组件改由 shared 客户端行供应；client bundle 开启 minify，产物 65,390 B → 23,818 B，体积预算按新实量重定。`registerRoutingSkill` 的入参改用 shared 的 `SkillRegistryContext`，让 `effect` 这条撤销权契约进类型。工具面与 grep/rg 门禁行为不变。

## 0.1.18

market 热挂与 bundle 层双路径装载时第二份 `apply` 整份让路（此前第二遍会撞「同名已注册」把 fiber 打成 failed）；设置卡接「有字段越界就不许保存」那道门禁；卡片样式改用 shared 的共享 `<style>`；shared 抬到 `^0.2.9`，输入框不再撑出容器、小节内补上纵向间距。工具面与 grep/rg 门禁的行为一字未变。

### Added

- **单实例锁**：`apply` 在首道宿主守卫之后用 shared 的 `claimInstance` 抢 `INSTANCE_LOCK_KEY = "@jayyuen66/dsh-zvec-grep/instance"`，抢不到就 `console.warn` 一行「本次装配让路，工具与设置卡由在册的那一份提供」并直接返回。成因是 dshmarket 运行期热装会在 `<profile>/.dsh-market/` 下造一棵它自己的 Include 子树（`mkt-*`，`file://` 直连 `host.js`），与 profile 的 bundle 层解析到同一份模块却各起一个 fiber ⇒ 同一进程里 `apply` 跑两遍，第二遍的三个工具、prompt section 与 Typert Remote 服务注册全部撞名。锁随在册那一份的 fiber 卸载自动释放。
- **回归测试 `test/instance-lock.test.ts`（6 条）**：空作用域抢到且锁名落进服务表 / 已有一份在册时让路且**不再尝试 provide** / `provide` 抛错时让路、不把异常抛给调用方 / 没有注册口时放行 / `reflect` 在但没有 `provide` 时放行 / 两个不同键互不影响。`test/host.test.ts` 另加一条装配级用例：「第二份装配必须安静让路，绝不能把 fiber 打成 failed」，断言工具数、section 数、Remote 服务三者不变且 `warn` 恰好一次。夹具的 `reflect.provide` 因此从「重复写入覆盖」改成「重复即抛」——真 cordis 的 `Service` 构造就走这里，第二遍若没被锁挡住会当场抛错，而不是静默覆盖。

### Changed

- **三处逐字重复收进 shared**：`lib/skill.ts` 的注册正文（取可选 `skills` 服务 → 判形状 → 空正文不注册 → `register`）换成 shared 的 `registerSkill(ctx, spec)`，本文件只剩 `SKILL_NAME` 与把正文收成 spec 的那一层；`lib/messages.ts` 的 `fill()` 换成 shared 的 `fillPlaceholders`；`lib/daemon-client.ts` 的私有 `isRecord` 换成 shared 的 `lib/record`（本包那份少了 `!Array.isArray`，数组会被判成 record —— 这次顺手修掉）。
- **`fill()` 的缺值语义从「替空串」改成「保留原文」**：漏传或写错占位符时原样留着的 `{xxx}` 一眼可见，比一句悄悄塌成残句的文案好排查。`null` 仍照实渲染成 `"null"`（`exitCode` 这类字段的正常取值）。两条既有断言随之改判。
- **卡片样式改用 shared 的 `ensureCardUiCss()`**：不再把 `CARD_UI_CSS` 整段拼进本仓的 `<style>`，改为固定 id `dsh-card-ui-css` 的幂等注入 + 引用计数。
- **运行时依赖 shared 抬到 `^0.2.9`**。

### Fixed

- **越界数字草稿会被静默丢掉**：`NumberField` 对越界草稿**不调 `onChange`**，于是它根本不进 `touched`。三个数字字段（`defaultLimit` / `grepBudgetPerSearch` / `unlockWindowMin`）现在都接 `onInvalidChange` 上报，卡片据此灰掉保存并在保存条上点名「有字段超出范围，先修正或撤销后再保存。」（`src/ui-messages.ts` 的 `invalidFields`）；`resetToken` 在保存/撤销后把框里的非法草稿清回已提交值。
- **越界时连撤销都点不动**：上一版把「有未保存改动」与「有越界字段」混成保存条的一个 `disabled`。现在 `SaveBar` 分开算：保存被 `blocked` 拦下，撤销保持可点。
- **「已修改 N 项」把越界字段算重**：一个字段先写进合法草稿（进 `touched`）再改成越界草稿时，草稿差异与越界集各算一次。现在按字段名去重（`InvalidFields.fields`），一格只算一项。
- **输入控件撑出容器**（shared 侧）：`.dsu-form` 整棵子树统一 `border-box`，否则 `.dsu-input` 的 `width:100%` 会连同左右 padding 一起撑出容器 26px。
- **小节内相邻元素间距为 0**（shared 侧）：`.dsu-form .dsu-section>*+*` 给 10px，`.dsu-sectionHint` 4px，`.dsu-field` 之间仍 0。

## 0.1.17

检索规则从常驻提示词搬进了按需加载的虚拟 skill；工具结果带上可判的错误码与调用态卡片；三个工具各声明自己的墙钟。工具面与 grep/rg 门禁的行为一字未变。

### Added

- **工具错误码**：新增 `lib/zg-tool-error.ts` 的 `ZgToolError extends HarnessError` 与八枚码（`ZG_VERSION_TOO_OLD` / `ZG_REBUILD_LOCK_BUSY` / `ZG_LOCK_BUSY` / `ZG_PERMISSION_DENIED` / `ZG_DAEMON_UNAVAILABLE` / `ZG_ROOT_REJECTED` / `ZG_BAD_ARGUMENTS` / `ZG_COMMAND_FAILED`），`host.ts` 的抛错点逐处换成它（`RebuildLockBusyError` 保留自己的类与名字——下游 `instanceof` 读的就是它；唯一保留 `new Error` 的是装配期守卫，那不是工具失败）。理由：宿主 `errorInfo()` 判的是 `error instanceof HarnessError`，判不中时 `ToolFailure.info` 整块消失且静默；类身份按模块实例算，所以 `@deepseek-ai/dsh-error` 必须走 `peerDependencies`——写进 `devDependencies` 会被 rolldown 内联成第二个类，`instanceof` 恒 false。
- **调用态卡片**：三个工具都声明 `presentCall`（`zg_search` → `search`、`zg_index` → `other`、`zg_status` → `read`），标题依次取 `query` / `queries[0]` / `fts[0]` / `root`，取不到回落工具名。此前三者在时间线上是同一种默认卡片、分不出哪一步在做什么。三个工具的类别分别对齐各自的语义：建索引是动作不是检索，状态查询是读。
- **虚拟 skill `zvec-grep`**：路由规则**全文**经 `ctx.skills.register()` 注册，按需加载；常驻 system prompt 只留摘要。`routingText` 中文 2411 B / 英文 2731 B，常驻的 `routingSummary` 1411 B / 1591 B ⇒ 常驻提示词少 1000 B / 1140 B。`ctx.skills` 是可选服务且**不进 `inject`**：精简 profile 没装 `dsh-skill` 时照常装配，只是全文按需加载不了；为此常驻段与 skill 之间有一处口头指路，skill 没注册上时那半句不会出现（指向一个不存在的 skill 比不说更糟）。
- **工具级墙钟**：三个注册项各自声明 `timeoutMs`，由 `budgetOf(driven, waitsRebuild, rebuildWaitMs)` 加 60 秒余量算出：`zg_search` = 2×`searchTimeoutMs` + `rebuildWaitMs`（780 000 ms）、`zg_index` = `indexTimeoutMs`（660 000 ms）、`zg_status` = 2×`statusTimeoutMs` + `rebuildWaitMs`（300 000 ms）。翻倍覆盖的是「等一轮重建再执行一次」那条最坏路径，不是常规耗时。三个入参都取非 volatile 的部署值：宿主在 `tools.register` 时读一次 `timeoutMs`，取值若挂在只经 `updateVolatile` 更新的字段上，上限会永远停在装配那一刻的值。

### Changed

- **宿主开发基线抬到 `0.2.2-rc.2`**：`devDependencies` 整组 `@deepseek-ai/dsh-*` 抬到 `0.2.2-rc.2` 并补 `@deepseek-ai/dsh-skill`；`peerDependencies` 与 `engines.dsh` 的支持窗口由 `^0.2.2-rc.1` 收到 `^0.2.2-rc.2`，同时新增 `@deepseek-ai/dsh-error` 为 optional peer（配 `peerDependenciesMeta`，与既有的 optional `@deepseek-ai/dsh` 同一档）。`@jayyuen66/dsh-plugin-shared` 仍是 `^0.2.8`；`pnpm-lock.yaml` 随两条新依赖重解（+18 行）。
- **两份 README 的宿主窗口叙述同步**：徽章、支持窗口句与 peer 范围说明里的 `rc.1` 一律改到 `rc.2`；「新线预发布不满足旧 caret」这一层的措辞不变——窗口是怎样就写怎样。

### Not changed, deliberately

- **不用 `finalizeContent`**：它的价值落点已被宿主 spill 策略覆盖（除 `read` 外的每个工具结果都封顶在 `maxInlineTokens: 12500`，错误结果同样封），而本包的失败详情本来就按「首 400 + 中间标记 + 尾 400」字节截断。宿主唯一没封顶的是 `run_code` 里发起的工具调用，但 `finalizeContent` 在那条路径上同样不生效（它挂在 `ToolDefinition` 上，只在模型直调路径跑），所以这个钩子救不了那条缝。
- **grep/rg 门禁与配额算法一字未动**：`routingSummary` 只复述「不照做就会被门禁拒绝」的那几条规范，配额公式、重建流程、embedding 选择与结果判读仍留在 `routingText` 里由 skill 加载。

### Verification

- `pnpm run check dsh-zvec-grep` 全绿：`tsc --noEmit`（两个 project）、`oxlint` 0 warning / 0 error、`oxfmt --check`、产物重建、`vitest run --coverage` 四项 100（`lib/skill.ts` 与 `lib/zg-tool-error.ts` 逐文件 100）。
- 变异测试逐条命中：`budgetOf` 改成常量 → 墙钟期望红；`host.js` 里的 `@deepseek-ai/dsh-error` 说明符改成不存在的包名 → 外部化断言红；`presentCall` 的标题改成工具名 → 卡片标题断言红。

## 0.1.16

设置卡的下拉候选与说明浮层不再漂到浏览器最左边；shared 抬到 `^0.2.8`（含运行时几何自检）。zg 检索工具与路由行为不变。

### Fixed

- **下拉候选与说明浮层被钉在视口左边缘**：`.dsu-menu` 与 `.dsu-tip` 的 `position-area: block-end span-inline-start` 选中的是「行内起始列 + 中间列」，而 `position: fixed` 下该区域的起始边是**视口左边缘**、不是触发器左边缘，再叠一条 `justify-self: start`，浮层就落在 `x=0`。改为 `block-end span-inline-end`——真实 Chromium（patchright headless，156.0.8078.4）实测：1440px 视口、触发器左边缘 860px，改前浮层左边缘 0，改后 860；触发器贴到右侧时 `flip-inline` 会改成右边缘对齐，贴到视口底部时 `flip-block` 翻到上方。
- **锚定没兑现时改回 JS 矩形定位**：`select.ts` 与 `field.ts` 的 `place()` 此前只要 `CSS.supports("position-area: block-end")` 为真就直接 `return`，方向性错误没有任何兜底。现在锚定后先量一次浮层矩形，用 shared 0.2.8 的 `anchorPlacementOff` 判它是否真贴在触发器上（行内起始边或结束边任一在 2px 容差内贴住，且块向落在触发器下方或上方），不通过才把 `position-area` 显式置 `none` 再写 `left` / `top`。顺序是承重的：实测同时留着 `position-area` 只写坐标时块向仍由锚定决定（浮层 `y` 落在 314 而不是 160），必须先关。回退是单向的——同一个浮层一旦走过 JS 路径，后续 `resize` 不再尝试锚定，避免两个定位源来回抢。
- **回归测试**：`test/card-ui.test.ts` 新增 `anchorPlacementOff` 的四种对齐形态（左边缘对齐、`flip-inline` 右对齐、`flip-block` 翻上方、两轴都不沾）与容差边界，以及三条锚定用例（浮层真贴住时不写 JS 坐标、被钉到视口左侧时改写坐标并关掉 `position-area`、回退过的浮层不再重试锚定）。

### Changed

- **运行时依赖 shared 抬到 `^0.2.8`**：`pnpm-workspace.yaml` 的 catalog 由根 `sync` 投影，`pnpm-lock.yaml` 随 `sync:lock` 重解；`client.js` 按新 shared 重建，内联的 `CARD_UI_CSS` 逐字节等于已装 shared 导出的那一份。0.2.8 新增的 `anchorPlacementOff` / `ANCHOR_PLACEMENT_TOLERANCE` 只被卡片内部使用，本包对外工具与 Remote 方法名单不变。

## 0.1.15

宿主开发基线抬到 `0.2.2-rc.2`，支持窗口收到 `^0.2.2-rc.1`。zg 检索工具与路由行为不变。

### Changed

- **宿主开发基线抬到 `0.2.2-rc.2`**：`devDependencies` 整组 `@deepseek-ai/dsh-*` 抬到 `0.2.2-rc.2`，并补上 rc.2 新增的 `@deepseek-ai/dsh-error`（`dsh-llm` 的精确 peer，`autoInstallPeers: false` 下须显式声明）。
- **支持窗口收到 `^0.2.2-rc.1`**：`engines.dsh` 与 `@deepseek-ai/dsh*` peer 由 `^0.2.1-rc.5 || ^0.2.2-alpha.3` 改为 `^0.2.2-rc.1`（单条 0.2.2 线）；`@deepseek-ai/schemastery` peer 由 `^3.18.5 || ^3.18.6-alpha.1` 收到 `^3.19.0`。devDependencies 仍精确钉版。

## 0.1.14

修复 0.1.13 引入的 web 启动隐患：卡片组件收回 `client.js` 内联，移除对 `@jayyuen66/dsh-plugin-shared/client` 的模块表外置与 `cordis.patch.yml` 里的 shared 供应行。zg 命令面与 MCP 传输层不变。

### Fixed

- **卡片组件内联进 `client.js`，产物自足**：0.1.13 把 `@jayyuen66/dsh-plugin-shared/client` 外置给宿主模块表，靠 `cordis.patch.yml` 插入的一条**不写 id** 的 shared 组件行把 shared 装载成供应方。这份供应链在 shared 只作为传递依赖装进 profile 时（`dsh plugin add` 的正常结果）没有保证——宿主侧可以既不报错也不把 shared 的 client 产物排进启动图，页面启动时 `require("@jayyuen66/dsh-plugin-shared/client")` 落进 `missed the module table`，整窗「应用无法启动或已意外停止」（dsh-ocr-review 仓 issue #2，宿主 0.2.2-rc.1 dsh desktop 实报）。`build-client.mjs` 的外置清单收回 react / zod 两族（宿主 `PLATFORM_MODULES` 供给，内联反而会产生第二份身份），卡片组件全部内联；`package.json` 的 `dsh.bundle.client.external` 与 patch 里的 shared 供应行随之移除，`cordis.patch.yml` 回到只声明本包一行。`test/build-client.test.ts` 的工厂替身对未知请求的抛出把外置回流挡在装配层。

## 0.1.13

适配 zg 0.3.0（上游 Rust 重写，CLI 形态破坏性变更），新增守护进程 MCP 传输层与传输三档设置卡开关，并把 0.3.0 的功能面对齐进三件工具。**不兼容旧 zg**：`MINIMUM_ZG_VERSION` 抬到 `0.3.0`，0.2.x 的 Node 版 zg 会在版本门槛处被拦下并给出升级指引。

### Changed

- **zg 0.3.0 命令形态**：`zg index/status/query/server` 子命令全部改为 `--index/--status/裸词/--server`（0.3.0 里裸词是搜索文本，`zg query …` 会被当成一次查询词被污染的搜索——那是本包版本门槛注释里预言的「看起来正常实则查错」形态，实测确认）。drop 分支移除 `--yes`（0.3.0 删除立即执行，实测带 `--yes` 退 2）。穷举通道 `zg query --rg` → 顶层 `zg --rg`。状态命令的未配置报告从 0.2.2 的 `? Workspace index is not configured … Next: …` 变为四字段布局（`Coverage Unavailable (index not configured)`）。
- **MINIMUM_ZG_VERSION 抬到 0.3.0**：本包下发的每条命令都按 0.3.0 形态书写，装了 0.2.x 的 Node 版 zg 会在发命令前被拦下。`zg --version` 的输出形状不变（单行三段数字），版本门解析器未动。
- **输出解析层按 0.3.0 重写**：命中条目头行不再有 `matchedBy=`（现量 `#1 路径:行号`），`hits: N` 组计数行消失——`hitSummary` 只剩「去重后位置数」一个维度，容忍 `freshness:` 头行（MCP 传输）与 `--preview detail` 的缩进头行（尾部 `score=` 装饰在代码里剥，正则保持线性）；错误格式从 `Error: …/Code: …/Details:` 变为 `Error[码]: 成因`，`lib/zg-errors.ts` 按新格式重写（锁竞争等价物是 `ZG.ENGINE.RESOURCE_BUSY`，成因串里的 `operation=` 决定是否排队等重建；`ZG.ENGINE.DAEMON_LEASE_ACTIVE` 独立码不复存在；新增 `ZG.ENGINE.PERMISSION_DENIED` 归类，远程授权被拒时补部署开关与 `zg --auth grant` 指引）；stderr 进度行白名单改为前缀匹配，覆盖 0.3.0 的九种非 TTY 进度行（`Model warning:` 刻意不收——它是告警不是进度，交给降级注回显）。
- **workspace manifest 探测按 0.3.0 形状重写**：manifest 的 `manifestVersion/rootPaths` 换成 `indexVersion: 2` + `sourceRoot.recordedPath`，`manifestCoversRoot` 同步；0.2.x 旧形状判「无索引」。
- **0.2.2 的两条实测事实在 0.3.0 失效，判定与文档随之改写**：① `--ignore-file` 指向读不成的文件不再弄坏索引树（0.3.0 静默容忍、坏路径记进回执 `roots` 行），`assertIgnoreFilesExist` 预检保留但理由改为「排除规则悄悄不生效 = 静默错误答案」；② 密钥文件默认就不进索引（0.3.0 text-only：`.pem` 记 binary、`id_rsa` 记 unsupported），`excludeSecrets` 的 `--iglob` 规则降为双保险。
- **CI 门禁防假绿**：gate 的 pnpm 步（install 与 check）统一声明 `shell: bash`——Windows runner 的默认 shell 是 pwsh，会把 pnpm 解析成 `.ps1` 垫片，实测那一步零输出、秒退 0 而结论 success；pnpm 步之前加「pnpm 可用性」自检（打印解析到的路径与版本），门禁输出经 `tee` 落 `$RUNNER_TEMP/gate.log`，其后新增「断言门禁真跑出测试」一步——日志里没有 vitest 的 `Test Files` 汇总行即判红。两格拆分的注释同步改写：root 判据的 win32 档收盘符/UNC 之后真盘用例在 windows 格照跑，拆分只剩「覆盖率归 ubuntu 一格」的格子分工；host-stack.ts 里解释旧平台跳过的注释随之删除。actionlint / dependabot / publish / scorecard 四份配置只作措辞统一，判据不变。

### Added

- **并发自启与多会话 MCP**：同一宿主内的冷启动合并成一发 `zg --server on`；token 用 O_EXCL 原子认领，多宿主共享同一枚；每个并发工具调用各用一条 MCP 会话（实测同会话并发会被上游串行化到超时），空闲会话复用；显式 `mcp` 档在共享 daemon 被另一宿主停掉后于同一次调用内重新 ensure 并重试一次。
- **Windows 支持**：root 判据收盘符/UNC，命令转义切到 pwsh（内嵌 `'` 写成 `''`），grep/rg 门禁按 win32 切词并认 `rg.exe`/`grep.exe`，manifest 与白名单比较按 NTFS 大小写不敏感；命令规模上限在 win32 收到 24000 字节。POSIX 行为不变。
- **MCP 传输层**（`lib/daemon-client.ts` + `lib/daemon-args.ts`）：检索（索引通道）可走守护进程的 MCP HTTP 端点（纯 fetch、无 SDK，实测 initialize → mcp-session-id → tools/call 全流程与 token 鉴权 401/200）。与 CLI 通道共享守卫层、取值器与输出解析（应答文本与 CLI stdout 同构）；锁忙/重建等待在两条 lane 通用（`attemptWithRebuildWait` 收拢）。MCP 面的参数差异按实测处理：preview 就近降级（none→short、detail→full）、`fileTypes` 映射 `includedFormats`（引擎格式位）、`device` 点名拒绝（daemon 检索面没有这一位）。
- **传输三档**（volatile `transport: auto|cli|mcp`，设置卡可选）：自动 = daemon 就绪走 MCP、缺席落回 CLI；仅 CLI = 恒 spawn（不碰 daemon 端口）；仅 MCP = 恒 MCP，daemon 缺席时插件拉起（`zg --server on` + 自生成 `ZVEC_GREP_SERVER_TOKEN`，仅存本插件内存；起不来明确报错，不静默回退）。token 同时经 env 喂给 CLI lane 子进程与探测（自启 daemon 带鉴权，四路同源）。已知限制：插件重启后旧 token 失忆，`zg --server off` 后重拉即可（文案已写明）。
- **0.3.0 新参数进工具**：`zg_search` 新增 `fts`/`vector`（词法/语义补充组）、`fuse`（多组融合）、`preview: detail`（元数据+outline+文件分组档）、`category`/`categoryNot`（引擎分类过滤）、`files`（文件发现模式 `zg --rg --files`：gitignore 三件套默认感知、排序、无上限；与 query/limit/preview 等互斥）；`zg_index` 新增 `nestedGit`（嵌套 Git 仓库扫描）。
- **远程 embedding 打通**：候选清单新增远程组（qwen 三枚，`zg --help models` 现量），设置卡模型下拉分本地/远程两组；部署开放 `allowRemoteEmbedding` 后远程引用放行且命令自动补 `--allow-remote`（0.3.0 非交互远程索引的门槛），`allowRemote` 放行的是远程**闭集**——未知前缀引用在任何开关下都不放行（0.2.2 时代「开放即放行一切非空串」的旧语义收紧）；首次索引需用户 `zg --auth grant` 授权，错误文案带可照抄命令。

### Fixed

- **符号类型闭集对齐 0.3.0**：新增 `enum` 档（七值 `alias/class/enum/function/interface/module/value`，与上游 MCP 声明同源）。
- **indexProbe 的 macOS 路径比对**：0.3.0 manifest 的 `recordedPath` 是解析过的 `/private/…` 形式，比对两侧都剥前缀后进行。

## 0.1.12

宿主开发基线抬到 `0.2.2-rc.1`（支持窗口 `^0.2.1-rc.5 || ^0.2.2-alpha.3` 未变），`engines.node` 下限抬到 `>=24.9.0`；卡片组件改由 shared 的 `./client` 供。检索门禁、索引与重建的判定逻辑不变，需要留意的是 `engines.node` 抬高后 node 22 装不上本包。

### Changed

- **shared 抬到 0.2.4**：catalog、生成物与 lockfile 随之同步；发布态依赖门禁不再要求消费者重复提供 shared 自己声明并随包安装的普通依赖（当前是纯解析器 `@deepseek-ai/dsh-fs-patch`）。这条豁免按包名整片生效，今后 shared 新增任何宿主依赖都会静默通过，不再逐条变红——它换到的是「消费者不为库包的内部依赖重复负责」这一规则。
- **宿主开发基线**：`devDependencies` 的 dsh 家族抬到 `0.2.2-rc.1`，`@deepseek-ai/cordis` 抬到 `4.1.0`，`@deepseek-ai/cordis-plugin-group` 抬到 `1.1.0`、`@deepseek-ai/cordis-plugin-timer` 抬到 `1.2.0`，`@deepseek-ai/schemastery` 抬到 `3.19.0`；`@deepseek-ai/dsh-ptc-runtime` 从 devDependencies 移除（源码与测试都不再引用它）。`engines.dsh` 与三枚 `@deepseek-ai/dsh*` peer 保持 `^0.2.1-rc.5 || ^0.2.2-alpha.3` 未动；`@deepseek-ai/schemastery` 的 peer 由 `^3.18.6-alpha.1` 放宽为 `^3.18.5 || ^3.18.6-alpha.1`，与两条宿主线各自的实装版本对齐。`engines.node` 由 `>=22.12.0` 抬到 `>=24.9.0`，取值取自宿主自己的下限。
- **卡片组件改由 shared 的 `./client` 供**：`src/client-entry.ts` 的四路运行期值导入（`lib/card-ui`、`lib/card-diff`、`lib/errors`、`lib/record`）统一改走 `./client`，只换模块说明符，没有逻辑改动，`package.json` 新增 `dsh.bundle.client.external`，`build-client.mjs` 的外置清单同步；`cordis.patch.yml` 因此插入一条**不写 id** 的 `@jayyuen66/dsh-plugin-shared` 组件行（写 id 会在插件页多出一个可关闭的组件，关掉后设置卡失去组件供应）。
- **CI 的 node 矩阵收敛**：`ci.yml` 的 `node: [22, 24]` 加 macOS 排除改为单格 `node: [24.9]`，两份 workflow 的 `node-version` 由 `24` 改为 `24.9`，与 `engines.node` 同值。
- **文档**：dsh 徽章与两份 README 的窗口句保持 `^0.2.1-rc.5` 系（`engines.dsh` 本轮未动，`test/readme-parity.test.ts` 把徽章与全文 caret 版本集合对齐到窗口首条，改值会当场红）；两份 README 的 `insert:` 块由「唯一一行」改为「两条条目」并写明 shared 那行为何不写 id。

### Fixed

- **两份 DETAIL 的不对称**：英文版漏了 `rebuildWaitMs` 的默认值（120000，取自 `host.ts` 的 `REBUILD_WAIT_MS = 2 * 60_000`）与「十项部署值只能走注册行 `config:`，优先级是行 `config:` > 代码 `.default()`」这句，中文版已有；英文补平。两侧「随包那份 `cordis.patch.yml` 只带 `id` / `name`」的说法按本轮改动改成两条条目——这一句要紧，因为按原文读者会以为多出来的 shared 行是多余物可以删，而删掉后设置卡会失去组件供应。

## 0.1.11

这一版补上 search-first 门禁对命令替换与壳层包装的识别，给索引探测加显式失效通道，把状态读取路径按部署形态统一处理，并让发布链与产物门禁各自多一道判据；宿主开发基线抬到 `0.2.2-alpha.3`，支持窗口改为 `^0.2.1-rc.5 || ^0.2.2-alpha.3`。

### Changed

- **宿主与元数据**：devDependencies / catalog / overrides 全量抬到 `0.2.2-alpha.3`（cordis `4.0.6-alpha.2`、schemastery `3.18.6-alpha.2`）；peer 与 engines 的支持窗口改为 `^0.2.1-rc.5 || ^0.2.2-alpha.3`；shared 抬到 `0.2.3`。
- **search-first 门禁**（`lib/search-predicates.ts`）：`$(...)` 命令替换与 `bash -c '…'` / `sh -c` / `zsh -lc` 等壳层包装里的 grep/rg 也纳入词法判据，嵌套最多两层。
- **索引探测失效**（`host.ts`）：`zg_index` 前台落定后当场清掉该根的探测缓存，drop/重建不再等 60 秒 TTL；门禁与 `findIndexRoot` 同一拍看到新状态。
- **状态读取接口**（`host.ts`、`lib/card-logic.ts`、`src/ui-messages.ts`）：`zg_status` 的守护进程注文按 `clientMode`统一处理（direct 部署不再发空头承诺）；卡片就绪位只认 `true`/`false`，畸形 `status` 或缺退出码统一落到「没有可判定的结果」。
- **构建与发布链**：`build-client` / `build-host` 直接复用 shared 的 `singleEntryChunk` 与包名同源校验；CI 与 publish 的 pnpm 补丁版本单点声明，发布 job 按 build 登记的 tarball 名/版本核对，registry 自检 URL 从 package.json 现取；产物体积门补下限，防止截断产物混过上限。action 钉版抬到 `pnpm/action-setup` v6.1.1 与 `github/codeql-action` v4.39.2。
- **文档**：中英 README 重写搜索门禁、root 判据、卡片就绪位、随包文件与覆盖率分母；`docs/DETAIL.zh.md` 同步 `rebuildWaitMs` 默认值与冲突旗标。

### Fixed

- **argv 守卫**（`lib/argv-guard.ts`）：单值/数组入口对非字符串坏值单独报「字符串或字符串数组」，不再误报成「必须是字符串数组」。
- **卡片读取接口**（`lib/card-logic.ts`、`src/client-entry.ts`）：`roots()` 的探测失败折成 `false`；重建输入占位与镜像地址走 locale 常量。
- **契约门禁**：`test/schema-coverage.ts` 认正则字面量与 `as const`/`satisfies` 尾巴，避免把类型标注当成设置字段；两份 README 的 dsh 窗口与 badge 新增与 `engines.dsh` 同源的用例，`bump-manifests` 只改 package.json 时本仓会当场红。

### Added

- **夹具**：`test/cjk-residue.test.ts`（中文残留字符类的独立判据）、`test/host-freshness.test.ts`（产物一致性夹具的形状判据）、`test/schema-coverage-parsing.test.ts`（正则/字面量解析边界）、`test/embedding-cache.ts`（按模型定位真实缓存位置）、`test/sync-write-support.ts`（写锁用例共用支撑）。

## 0.1.10

一轮跨模块审查修复：search-first 检查的词法判据重建、重建注册表代次化，状态读取接口与发布链统一处理。

### Changed

- **发布链加固**（`.github/workflows/publish.yml`）：分支守卫改比完整 `refs/heads/` ref；npm token 形态校验（`ghp_`/非 `npm_` 前缀拒用）；发布对象改为 check 验过的那枚 tarball 本体、不再解包重打；发布前查 registry 版本占用，发布后轮询可见性（上限 5 分钟）。ci.yml 的 attest 限默认分支 dispatch；actionlint 的 SC2016 豁免从全局 `-ignore` 收窄为按文件 `-config-file`。
- **依赖与元数据**：author 改对象形（带 URL）；`@deepseek-ai/schemastery` peer 放宽为 `^3.18.6-alpha.1`；devDependencies 新增 fast-check 4.10.2；catalog 的 shared 抬到 0.2.2；LICENSE 署名同步。

### Fixed

- **门禁词法**（`lib/search-predicates.ts`）：包装命令取值旗标按包装名分表（sudo/time/git/xargs 各自的 `-n/-p/-E/-r/-t` 不再误吞真命令）；新增检索侧取值旗标表与重定向标记（`grep foo src > /tmp/out` 的写入目标不算操作数）；组字符只在独立成词时分隔（`${DIR}/src` 不再被切碎放行）；命令位绝对路径不再当根外目标。
- **重建注册表代次化**（`lib/rebuild-state.ts`）：`release`/`attach` 增加可选 claim 凭据校验，迟到收尾不再删改同根新条目；`wait` 改递归 `waitCovering`，祖先+后代同时覆盖时逐轮都等；全部键经 `normalizeRoot`。
- **状态读取接口**（`host.ts`、`lib/rebuild-remote.ts`）：zg_status 的锁忙 stderr 不再被吸收成「未就绪」；`comparablePath` 的 `/private` 剥除加 darwin 门控；超时 `jobs.kill` 包 try、失效退回 `killProc`；历史裁剪按 `startedAt` 排序；`roots()` 探测失败不再连带白名单不可用；超时分钟数 `Math.max(1, ceil)`。
- **卡片与草稿**（`lib/card-logic.ts`、`lib/card-draft.ts`、`src/client-entry.ts`）：端点草稿逐字回显，键入中不被 URL 校验吞；草稿/已提交两层都只判自有属性；useRebuild 加 jobRef 代次与重挂置真。
- **散修**：`lib/cli.ts` 查询串改 `--hybrid=` 等号拼值（`-` 开头的查询不再被当旗标）、embedding 引用 trim；`lib/messages.ts` `fill()` 只取自有属性；`lib/argv-guard.ts` 计数改过滤后长度；`lib/index-preflight.ts` 增 ENAMETOOLONG；`lib/sandbox-note.ts` trim 加「unknown」兜底；`lib/zg-errors.ts` 明细只认第一个错误块；`lib/zg-config.ts` 远程端点走与 HF 镜像同一套规范化校验；`lib/embedding-catalog.ts` 目录深冻结。

### Added

- **测试三层**：`test/platform/platform.test.ts`（平台门控/win32 根拒绝/CRLF/shq 往返）、`test/property/` 三件（paths、rebuild-state、zg-errors，fast-check）、`test/sandbox-note.test.ts`、`test/zg-config.test.ts`。

## 0.1.9

这一版让 search-first 检查认识宿主的步骤准入，并把设置卡与读取接口校验统一到 shared 组件和 zod；
宿主开发线抬到 0.2.2-alpha.2。

### Changed

- **设置卡迁到 shared 组件与 zod**：字段版式、保存条与状态条改用 `@jayyuen66/dsh-plugin-shared/lib/card-ui`；
  `defaultLimit` / `grepBudgetPerSearch` / `unlockWindowMin` 的输入与显示共用 zod 区间 schema，
  `hfEndpoint` 只接受 http(s) URL。
- **重建轮询回执改按 schema 容错投影**：未知状态、非数字退出码、非字符串输出都折成缺位，坏类型不再带到
  渲染期；`src/rebuild-reader.ts` 的两个 strict codec 改由 zod 生成。
- **client 产物按宿主 `PLATFORM_MODULES` 外置 zod**；`zod` 进入 `dependencies`。
- **宿主开发线抬到 `0.2.2-alpha.2`**：devDependencies 与 catalog/overrides 同值；`@deepseek-ai/dsh*` 的 peer
  改为同一条支持窗口范围（`^0.2.1-rc.3`，schemastery 仍钉宿主自带版本），精确钉版只留在 devDependencies。
- **插件页展示进包**：新增 `locale/en.json`、`locale/zh.json` 与 `docs/DETAIL.md`、`docs/DETAIL.zh.md`；
  `exports` 增加 `./locale/*.json`，`files` 收进 locale 与 docs。
- **正则常量提取**：错误明细解析、命中计数行等内联正则改为命名常量，行为不变。

### Fixed

- **单仓安装态下 lint 把 `ToolBatchInput["agent"]` 读成 error 类型**：`@deepseek-ai/dsh-agent`
  只是 `@deepseek-ai/dsh-tools` 的 peer，单仓安装不会自动装它；补进 `devDependencies` 后
  `typescript(no-unsafe-assignment)` 与 `no-unnecessary-type-assertion` 两族告警消失。
- **受限子代理与条件工具步骤被 search-first 门禁拦死**：门禁原先只看 `zg_search` 在注册表里是否存在，
  不看本步骤的准入视图；模型因此被迫调用一个本步骤调不动的工具。现在执行体带 `toolSet` 时按
  `view(scope)` 判，`zg_search` 不在视图里就让路；没有步骤准入的宿主沿用原判据。为此新增
  `@deepseek-ai/dsh-scope` 值导入（`scopeOf`），并列入 peer 与 devDependencies。

## 0.1.8

### Changed

- **`limit` 越界改成点名拒绝，不再静默钳制**（`lib/cli.ts` 的 `clampLimit` 随之更名 `resolveLimit`）：`0`、`51`、`999` 一律抛错并报出允许区间（新文案 `limitOutOfRange`，中英双语）。静默钳过的值交回的是一个模型读不出的失真——它请求 999 条、实际拿到 50 条，会把「只有 50 处」当成这次检索的事实；拒绝并点名区间，下一轮它自己把数改对。省略与 `null` 照旧回默认值（那是合法用法），非整数、负数、非数字仍按「必须是非负整数」抛。工具参数说明 `limitDescription`（双语）同步写明越出区间直接报错，模型在第一轮就看到拒绝语义、不必先撞一次错误。命中摘要的 `summaryLimit` 与命令构造引同一个函数，摘要规则仍与实际请求一致。
- **宿主 `configSchema` 的数值区间改引 `lib/limits.ts` 常量**：`defaultLimit` / `grepBudgetPerSearch` / `unlockWindowMin` 三条的 `.min()/.max()` 此前写的是字面量，本轮换成 `LIMIT_MIN` / `LIMIT_MAX` / `BUDGET_MAX` / `WINDOW_MAX`。取值一个都没动，两份 README 里的区间数字照旧。**顺带纠正 0.1.7 那条声明**——它写着「宿主 schema、命令钳制、卡片显示与输入提示引同一份常量」，实际只落到后三者，schema 侧那三份副本是本轮才收的；写超实现的这句没有门能拦，靠读代码发现。

### Added

- **索引锁被非重建操作占用时点名占锁方**（新文案 `lockBusyOtherOperation`，中英双语）：`ZVEC_GREP.ENGINE.LOCK.BUSY` 且 `ownerOperation` 不是 `index.rebuild` 时（增量刷新是常见的那一个），原先交回的只有 zg 的原始失败文本，读者分不清「本命令没等这类操作」和「等过之后仍然失败」。现在把点名占锁方、说明为何不排队（这类操作可能跑很久，排队等于无界挂起）那句话放在前面，zg 的原始失败原文随行——证据不吞。回执里缺 `ownerOperation` 时按 `unknown` 点名，不退成一句只说失败、不说原因的话。重建占锁照旧走等待重试，两类占锁方不再共用同一条出口。

### Not changed, deliberately

- **设置卡的数值框仍然钳到边界并在保存条上提示**（`lib/card-logic.ts`），与本条工具侧的拒绝规则不同。人打错一个越界数，钳到边界比让整次保存失败更合人意；模型给的 `limit` 需要的是「这一轮错了」的反馈。两侧读同一组常量，区间不会各说各话。

## 0.1.7

### Added

- **`lib/limits.ts`**：设置卡六个字段里三个数值字段的区间与默认值收成单一来源，宿主 schema、命令钳制、卡片显示与输入提示引同一份常量；新增 `dropWithIndexArgs` 与 `rebuildExitUnknown` 两条文案。
- `tsconfig.build-scripts.json` 加进 typecheck 链条：`// @ts-check` 只在编辑器和显式跑 `tsc` 时生效，构建脚本没进任何 tsc program 时 CI 上没有门。变异实测过——往 `build-client.mjs` 里加一行类型错误，这条会红。
- `build-utils.mjs`：两个构建脚本原先各自持有 `isRecord` / `asRecord` / `isEntryChunk` / `singleEntryChunk` / `writeArtifact` / `invokedDirectly` 六份逐字副本。这些恰好都是「只在一侧修就会静默保留旧缺陷」的语义，现在只有一份，且进了 tsc 与 lint 的扫描范围。
- 回归测试覆盖未登记的 `react` 家族说明符：构建期直接失败，而不是等到加载期。

### Fixed

- **命令规模改按 UTF-8 字节计**：多字节内容按 `String.length` 比会在中文/emoji 面上放过内核单参数上限；超长命令在构造期拒绝。密钥排除补上 `.jks` / `.ppk`。
- **`drop=true` 携带任何索引侧参数时点名拒绝**：过滤、rebuild、embedding、深度等不再被静默忽略，避免用户以为清除/过滤生效而实际只删了索引。`resetPaths` 仍单独点名互斥。
- **`ignoreFiles` 预检改用 `path.resolve`**：相对条目按 root 解析、绝对条目原样；`ENOENT` / `EACCES` / `EISDIR` / `ENOTDIR` 判「文件不合适」，其余环境故障（fd 耗尽、链接环等）原样上抛。上游遇到读不成的忽略文件会让整次索引失败并把坏路径写进索引状态，因此必须在命令构造前拦下。
- **非字符串 `root` 立即报错**：`{root: 123}` 不再静默落回会话工作区，类型错不会再执行到别的目录。
- **卡片数值字段的钳制与清空语义统一处理**：越界整数钳到区间并在保存条提示；用户清空的配额/时效显示空串而不是默认值；非法原文留在控件里，不会被下一次渲染换成宿主值。
- **重建与轮询的收尾**：`done` reject 也释放占位与定时器；卸载时逐条统一处理；活跃表超限只告警不淘汰；未知 status 且没有可读退出码时报通用失败，不再拼「退出码 undefined」。
- **search-first 改按索引根判界**：`||` 与包装命令的选项取值不再漏判；空 enforcement 不再拼出残缺的沙箱后缀。
- **zg 版本与配置校验**：版本号接受 `v` 前缀、分量最多 9 位；HF 端点与凭据变量名做形状校验。
- **轮询加在途与卸载守卫**：慢响应不会覆写终态；remote 现取、挂载失败可重试；保存中禁用正文输入。
- **`external` 的 `react/` 前缀放行会把未登记的子路径静默内联**：宿主模块表里 react 家族只有四条，前缀放行意味着 `react-dom/server` 这类说明符会走 `return false` 被 rolldown 就地打进 `client.js`，产物里于是同时存在外部的 `react` 与内联的一份副本，hooks 静默失效。现在外置按精确集合查表，命中之外若是 react 家族的说明符则构建期报错，要求显式登记。
- **同源守卫判据从「产物里出现包名」换成「产物里的 `BUNDLE_PKG` 声明值」**：包名在产物里不止一处，子串匹配只拦得住两个常量一起漂移的情形；只有 `BUNDLE_PKG` 漂移时断言照样通过，卡片静默不渲染。
- `writeArtifact` 的临时文件名只用 pid：同一进程内并行构建两次会撞名。改成带 `randomUUID()`；清理临时文件的 `rm` 失败也不再把原始错误盖掉。
- `invokedDirectly()` 改用异步 `realpath`：全仓唯一的同步 fs 调用，而共享 lint 基线的同步调用豁免表是手工清单，收录与否没有门保证。
- 构建脚本里 `package.json` 的 `name` 从「缺失时退化成字符串 `unknown`」改成 fail loud：`client.js` 的 id 就是宿主模块表的键，退化后备会让构建与新鲜度门禁一起绿、缺陷直达运行时。

### Changed

- **宿主线抬到 `0.2.1-rc.3`**：`engines.dsh`、peer/dev 依赖、overrides 与 README 徽标/正文同值。
- **构建编排统一进 shared 的 `lib/build-*`**：host/client 构建脚本只剩薄配置层，产物仍落 `dist/`；CI/CodeQL/Scorecard/Dependabot 与 Windows 分工同步。
- `normalizeRoot` 的注释写清为什么只认 `/`：根判据、命令 tokenizer 与 `rootPaths` 覆盖判据都按 POSIX 形切分，单独在归一化这一层多认一种分隔符会让上游认得出、下游判不回。README 的支持面一节写明 Windows 主机不在支持面内、失败形态是 fail-fast。

### Not changed, deliberately

- 探测侧不上溯 Windows 盘符。曾短暂引入过双分隔符上溯，它会让门禁在 Windows 上先拦住 grep/rg，而 `zg_search` 的根判据（只收 `/` 开头）必然拒绝同一路径——两条路一起堵死。要么整体支持 Windows，要么一处都别开；现在选后者。

## 0.1.6

### Fixed

- **`install-probe` 那一格从加进来那天起就不可能绿**：它用 `npm pack` 打的包去 `npm install`，而 `npm pack` 不解析 `catalog:`——tarball 的 `package.json` 里 12 处协议原样留着，安装当场 `EUNSUPPORTEDPROTOCOL Unsupported URL Type "catalog:"`。真实发布走的是 `pnpm publish`（`publish.yml`），所以**用户拿到的包从来不是 npm 打的那个**；这条步骤一直在验一件不存在的东西。现在只留 `pnpm pack`，`npm install` 那一步照旧不带任何 flag（peer 面能不能被默认语义吃下去，仍是它要判的东西），只是改装 pnpm 打的同一个包。本地复跑：pnpm 产物经 `npm install` 退 0，随后 `import` 入口拿到 `apply`/`Config`/`inject` 三件齐备。
- 重建等待的 `abort` 监听与超时定时器改成 `finally` 里成对撤销。旧写法不成对撤销：一次普通等待就会在 caller 的 signal 上留一个永不触发的监听、在事件循环里留一枚到点才响的定时器，宿主常驻进程里两者都随调用次数累积。

## 0.1.5-rc

把 **Windows 的支持范围说清楚，并让 CI 按这个范围分工**。直接起因是 `b121e91`（0.1.4）推上去之后 `gate (windows-latest, 22)` 交了 184 条失败：唯一成因是 root 判据只认以 `/` 开头的绝对路径，而 win32 上 `os.tmpdir()` 交回盘符形态（`C:\Users\RUNNER~1\AppData\Local\Temp\…`），凡是要在盘上造真实工作区的用例都在 `rootOf` 先被拒、根本走不到被测行为。**这不是 0.1.4 改出来的**（184 条里 173 条的用例在 0.1.3 就存在，两版对 win32 也只保护了「造不出属主不可读文件」那一档），而是这一格的结果第一次被端上来。

### Changed

- **CI 两格分工**：ubuntu 格跑 `pnpm run check`（全部门禁，含四项 100% 覆盖率）；其余平台跑新增的 `pnpm run check:platform`——同一套 typecheck / lint / 两个 bundle / 全量用例 / `oxfmt`，只是不判覆盖率。理由写在 `ci.yml` 的注释里：需要盘上真根的用例在 win32 整块跳过之后，`host.ts` 的覆盖率本就到不了 100%，把阈值调低等于把 ubuntu 格的真约束改成装饰。
- **`test/host.test.ts` 按平台跳过 24 个 suite**（谓词收成一处 `realRootUnavailable = process.platform === "win32"`，各 suite 写 `describe.skipIf(realRootUnavailable)(…)`）。写成字面上的 `describe.skipIf` 而不是包一层别名：oxlint 的 vitest 规则按 `describe` 识别 suite，别名会让整文件被当成一个作用域，实测冒出 221 条 `consistent-test-it` 噪声。**没有**跳过在 win32 上原样通过的那 6 个 suite（信任检查、白名单有效期、hitSummary、探测缓存、render 全性、隐式注册验收）——跳掉一条本来会绿的用例就是抹掉真实信号。
- 两份 README 新增「支持面 / Support surface」一节：本包是 POSIX-only，Windows 宿主下三个 zg 工具在 `rootOf` 当场拒并说明原因（fail-fast，不会拿错位路径去拼命令、也不会把错路结果当正常检索交回模型）；真要支持 Windows 得动 root 归一、第二套命令形态（pwsh/cmd 的引号与 `bash -c` 不同义）、门禁的 `/` 切词与 `manifest.json` 的 `rootPaths` 比对，属设计变更。

### Fixed

- 新增 `test:platform` / `check:platform` 两个脚本，让「不判覆盖率的那套门禁」在 package.json 里唯一来源，CI 只挑命令——避免 workflow 里内联一串命令、日后与本地脚本各走各的。

## 0.1.4

把 **zg 守护进程（server 模式）这一档能力差从「使用限制」变成显式判据**：`--mode auto` 在 daemon 缺席时由上游静默落回 direct（模型逐次冷加载、增量刷新与 `refresh=background` 都不存在），而本包过去既没有一处说明，也没有拦住那个不可能兑现的参数。顺带修掉两处评审确认的缺陷：`requireApprovalForExplicitRoot` 会为**注定被拒**的 root 弹一次换不来放行的确认；两份 README 与 `host.ts` 头注释的配置项数字早已和 schema 脱节（14 vs 16、四个 vs 十枚）。

### Added

- **守护进程就绪门槛（`createZgServerGate`）**：按 TTL（60 秒）缓存 `zg server status --check-ready` 的**退出码**（上游契约：就绪 0、未就绪以「zvec-grep server is not ready」非零退出；读 stdout 那份状态表不行，它给人看、不在本包的依赖契约里）。探测失败一律折成「未就绪」，**绝不外抛**基础设施故障，也绝不影响 `wait` / `off` / 穷举检索这些照常能用的通道。本包**不代为 `zg server on`**：那会在用户机器上落下 detached 长驻进程与 token 文件，属该由用户点头的动作。
- **`refresh=background` 归一（`BackgroundSupport` 三档）**：不可用时在**命令构造期**就拒，并区分两种成因各给一句诚实文案——守护进程缺席（出路是 `zg server on`）与部署把 `clientMode` 钉死 `direct`（此时叫用户起 daemon 是指错方向，出路是回行 config 改模式）。旧行为是让命令照发、由 zg 把刷新整个关掉、只留一行 stderr warning：退出码照旧 0、命中照旧出，唯独「后台在刷新」这件事是假的。判据只有 `backgroundSupportFor` 一处，模式与探测两步都由宿主算（纯构造器只按它折成拒绝）；没人要这一档时不起探测，穷举通道也不起（它本就不接受 `refresh`）。
- **就绪态回显两处**：`zg_status` 的输出尾部各说一句（就绪讲能拿到什么，未就绪讲后果与出路），设置卡新增一行；重建期那条「合成投影」不补——它的契约本就是不启任何子进程。引导端点 `rebuild-roots` 的应答新增 `serverReady`，卡片判据收在可单测的 `daemonNoteKey`：应答里**没有这一位**（旧版 host）时不渲染，而不是把「不知道」显示成「未就绪」。
- **无 `Code:` 行的失败补一句 `--debug` 指引**：上游不带 `--debug` 时会把 `MODEL2VEC_DOWNLOAD_FAILED` 与 `INDEXING.FILES_FAILED` 塌成一句无码文案（首次下载 embedding 权重正落在这一档），而本包所有按码归因都读那一行 `Code:`。现在只有「非零退出、有输出、却没有 `Code:` 行」那一支补指引；空输出不补（谈不上「塌成一句」），带码的不补（归因本就够）。本包**不默认带** `--debug`：它明显拉长输出，而这三个工具的回显预算是给模型读的。
- **文档数字的门禁**：`test/readme-parity.test.ts` 新增一条，把中英两份声明的「字段总数 / 卡上 volatile 数 / 非 volatile 部署值数」与导出 `Config` 的实际形状逐一对齐（第三枚是可推导的：总数 - volatile）。原有的结构对等门只能抓到「一侧多了一节」，抓不到两侧一起写错——这次正是两侧一起错。

### Fixed

- **`requireApprovalForExplicitRoot` 不再为注定被拒的调用发问**。旧判据是「显式 root 既不是会话工作区、也不在 ledger」，于是对 `/etc`、相对路径、盘上不存在、没有会话工作区可作参照这些 `rootOf` **一律拒**的调用也弹一次确认；用户点「允许一次」之后照样被拒（那道闸刻意只加不减），确认成了让人为一个无法兑现的承诺点按钮。现在发问判据与 `rootOf` **同源**：两者共用同一个 `judgeRoot`，只有「靠与会话工作区互为祖先/后代这一条才放行」的调用才发问。同时删掉 `sameAsSessionRoot` 那第二条判据（它比 `judgeRoot` 宽，正是漏问/误问两侧漂移的来源）。
- **search-first 检查不再误拦「管道下游、只过滤上游输出」的 grep**。`isGrepRgCommand` 原先把命令位上的 grep/rg 一律判成检索，于是 `ps aux | grep node`、`env | grep KEY`、`dscacheutil -q host | grep ip_address`（实测被拦）这类**根本不读文件系统**的调用也被要求「先 zg_search」——检查要建立的「已用语义检索定向」那条证据链对它无从谈起。现在 token 多带一档「是否由 `|` 喂入」（只有管道算，`;` 与 `&&` 之后的命令不算），管道下游那一支还要**后随实参里出现路径形状的操作数**（`/x`、`a/b`、`.`、`..`；旗标不算）才判为检索，带路径的管道调用照旧算。副作用方向是漏拦：`cat a.txt | grep foo` 因上游确实读了工作区文件而被放行，与 `hasExternalTarget` 的既有取舍同侧，代价由 systemPrompt 路由文本兜底。
- **`startBackgroundIndex` 不再构造哑值依赖**。它不是 HTTP 请求，过去要凑出 `RebuildRoutes` 就得给 `csrf` 塞空串、给 `servingNonLoopback` 塞 `false`——两个「没被用到」只靠下游恰好不读它们来保证的占位值。现在把起一条 `zg index` 写操作所需的依赖收窄成 `IndexWriteRoutes`（`RebuildRoutes extends` 它），哑值在类型上不再可能被构造出来。
- **删掉 `startBackgroundIndex` 那份重复的 JSDoc**：同一段 17 行文档在文件里出现两次，第二份悬在 `registerIndexTool` 头上，指向的却不是它下面那个函数。

### Changed

- 引导端点 `/_dsh/zvec-grep/rebuild-roots` 的 handler 转为 async（就绪态要在**信任检查与方法判定之后**才取，被拒的请求不起子进程）。官方 `WebRoute.handler` 本就允许 `void | Promise<void>`，另两条路由一直是 async 形态。
- `buildSearchCommand` 新增第五位 `backgroundSupport`（缺省 `daemon-down`：拿不到判据时保守拒绝，而不是把一句假话发给模型）；`lib/cli.ts` 导出 `requestsBackgroundRefresh` 供宿主判「要不要探」。
- 两份 README：`--mode direct` 的过时说法改成按实现的 `auto` 规则并新增「守护进程（server 模式）」一节；配置项数字改成 16 / 6 / 10；`refresh` 与 `requireApprovalForExplicitRoot` 两节跟着上面的行为重写；`host.ts` 头注释同样对齐。
- 集成层新增一条按环境自适应的用例：`clientMode=auto` 时断言跟着**这台机器上守护进程的真实就绪态**给期望值（无条件式断言，不分支），另有一条钉死 `clientMode=direct` 时「命令根本没发出去」。

## 0.1.3

修复一处**跟着真实宿主语义失效的作业身份判据**（它让重建轮询恒 404、卸载只杀进程不摘作业 ⇒ 官方环缓冲留在宿主内存），并给 `ignoreFiles` 补上起进程之前的**存在性 + 可读性**预检（一条读不成的忽略文件会永久弄坏整棵工作区索引）。测试面从「单测 + mock 宿主」扩到三层：新增真宿主半栈的集成层与直怼真 zg CLI 的点对点层。

### Fixed

- **作业身份改用投影值，不再比注册表实例引用**。旧 `sameJob` 的一半判据是 `state.owner === ctx.get("jobs")`，而真实 cordis 每读一次服务都新建一枚 traceable 代理 ⇒ 同一枚注册表的两次读也不 `===`，该判据在真实宿主上**恒为假**（mock 上下文里永远成立，故单测全绿、线上全崩）。后果有三：轮询端点对每条活着的重建恒回 404；卸载 / 超时臂只 `killProc` 而从不 `jobs.remove` ⇒ 官方环缓冲留在宿主内存里（内存泄露）；「同根第二条启动复用在跑那条」的 follow 恒不生效。现改用官方 `JobView` 上三段**值稳定**的投影（`kind` / `label` / `startedAt`）做身份——`JobView` 虽每次新建对象，这三个原始值却跨读恒定。`startedAt` 未盖章时用占位 `0`（官方签的是 `Date.now()`，永不为 0），保证 `start` 同步跑第一拍时不会把同 id 的另一条作业误认成自己的。
- **`ignoreFiles` 预检补上「可读性」这半段，并与「是否存在」合成一次判定**。原判据只查 `statSync().isFile()`，而它对 mode 000 / 他人属主的文件照样返回 `true`（stat 只要父目录可搜索、不要文件本身可读）；真 zg 去 open 它会 `EACCES` ⇒ 整次索引失败并把这条坏路径**写进工作区索引状态**，此后这棵树上的 `zg index` / `zg status` 都报同一个错，`--reset-paths` 清不掉，只有 `zg_index drop` 能救——与「文件不存在」是同一种永久损坏，却漏过了预检。现以 `accessSync(R_OK)` 在前、`isFile()` 在后合成一次 try：`accessSync` 与 zg 的读权限同 uid 同源（root 下两者都放行、非 root 下两者都拒），只查权限位、不读内容，没有 `readFileSync` 那种把大文件整段读进内存的代价。**刻意不拆成「不存在」与「读不了」两条独立分支 / 两句文案**：可读性那一档在 windows（chmod 只翻只读位、属主仍读得了）与 root（绕过 DAC）下造不出文件来触发，拆成独立分支会让 CI 的 windows 那格在 100% 覆盖率检查下无从而钉（本仓不用 coverage-ignore 逃生口）；合成一条 catch 后由跨平台的「不存在」这一档钉住，三种成因（ENOENT / EISDIR / EACCES）共用一句「不是一份存在且当前进程可读的文件」文案。
- **`drop` 那一条分支不再被 `ignoreFiles` 预检误拒**。`--drop` 的命令只有 `zg index <root> --drop --yes`，`ignoreFiles` 被 `buildIndexCommand` 静默丢掉、根本不进 zg（也就无从损坏索引）；而预检原先无条件先跑，于是 `drop:true` + 一条坏 `ignoreFiles` 会被「请给一个真实存在的忽略文件」这句误导文案拦下一次合法的删索引。现 `drop` 为真时整段跳过预检，判 `drop` 用与构造器**同一个** `boolOf`，两处规则不漂。

### Added

- **`ignoreFiles` 可用性预检（`assertIgnoreFilesExist`）**：模型够得着 `ignoreFiles` 这个参数，而一条读不成的忽略文件会永久弄坏工作区索引，属于必须在起进程之前拦下的那一类。前台索引、模型侧后台索引、设置卡重建这三条起 `zg index` 的路径共用同一道预检（卡片那条不带 `ignoreFiles`，天然没有校验作用）；`drop` 为真时整段跳过（见上）。三种不可用成因合成一句「不是存在且可读的文件」文案，双语，并写明代价与出路。
- **测试分三层**。原来只有 `test/*.test.ts`（单测 + 一枚 mock 宿主上下文）。新增：
  - `test/integration/*`：真宿主半栈——官方 cordis `Context` + `dsh-tools` 的 `ToolRuntime`（含 pre-execute 瀑布与官方 JSON Schema 子集校验）+ `dsh-subprocess-local` / `dsh-bash-local` 的本地 bash 执行器（真 spawn / 真 deadline / 真 stdout 上限与 spill / 真凭据擦除）+ `dsh-jobs-local` 的 `LocalJobRegistry`（真环 / 真泵 / 真容量）+ 真 `node:http` 监听的 `dsh-host-webserver` + timer + approval，把插件挂进官方调用流水线（`ctx.tools.execute()` / 真 `fetch`）驱动。宿主约定的缺陷都出在这一层：mock 上下文只会同意本包已经相信的事（`ctx.get("jobs") === ctx.get("jobs")` 在替身里永远成立、真实 cordis 永远不成立，正是上面那条 Fixed 的成因）。
  - `test/e2e/zg-cli.test.ts`：既无插件也无替身，只把 `lib/cli.ts` 造出的命令行喂给**真 zg CLI**，钉它的命令行旗标、输出形状、错误码，以及「坏 `ignoreFiles` 会弄坏整棵树」这类上游事实（含 ENOENT 与 EACCES 两档）。
  - **两层按环境 gate，而非无条件跑**：真-zg 的 integration + e2e 整体 `describe.skipIf(!zgAvailable())`——CI 的干净 runner 没装真 zg，硬跑会以「command not found」变红而不是跳过；本机装了 zg 才跑。本包自己的判据另由 `test/host.test.ts` 的 mock 宿主独立对齐到 100%（`assertIgnoreFilesExist`：drop 跳过 / 不存在 / 读不了 / 放行，绝对与相对两种写法都覆盖），所以这两层在 CI 跳过后覆盖率不塌；「读不了」那档再按 `canMakeUnreadableFile()`（root 或 windows 造不出属主读不了的文件）单独跳过，也不依赖它保覆盖率。
- 两份 README 各补一段「测试分三层」的说明。

### Changed

- `devDependencies` 补 `@deepseek-ai/dsh-bash-local` / `dsh-http-proxy` / `dsh-subprocess-local` / `dsh-timeout`（真宿主台架的传递依赖，均**不进** `dependencies`）。
- `pnpm-workspace.yaml` 的 `allowBuilds` 把 `@deepseek-ai/dsh-subprocess-local` / `koffi` / `node-pty` 显式记为 `false`。这三枚是集测台架经 `dsh-subprocess-local` 传递引入的原生模块（各带安装脚本），而 pnpm 12 默认拦截未声明的构建脚本 ⇒ CI 那步 `pnpm install --frozen-lockfile` 以 `ERR_PNPM_IGNORED_BUILDS` 退出 1（本机因 `.modules.yaml` 早记下 ignoredBuilds 决定反而不报）。但本包根本用不到它们的构建产物：`dsh-subprocess-local` 经 `dsh-lazy-require` 惰性加载 `node-pty` / `koffi`，集成用例走的是 bash 执行路径、从不 require（本机 `.modules.yaml` 记的正是 ignoredBuilds，600 用例照绿）。显式 `false` 让 pnpm 跳过构建且不计入 ignoredBuilds（源码实测：唯有 `allowBuild()` 返回 `undefined` 的未声明档才报错），CI 也因此不必为用不到的原生模块在 windows 那一格背上 node-gyp 编译。`esbuild: true` 那条不动（vite 传递引入，确实要它落平台二进制）。
- `oxlint.config.ts` 的 `syncWrites` 声明 `chmodSync`（用例造 mode 000 的不可读忽略文件）与 `accessSync`（只读权限探测；共享基线的只读豁免表恰好没收录它，故经本包这唯一的 sync 例外口子声明）。

## 0.1.2

宿主生态跟到 `0.2.1-alpha.2`，并把一处**跟着宿主变更而失效的安全判据**改回可用。这一版还补上了发布面与装载面的门禁，以及中英两份 README。

### Fixed

- **`servingNonLoopback` 不再比字面量**。`@deepseek-ai/dsh-host-webserver` 的 `Config.host` 从两值联合（`'127.0.0.1' | '0.0.0.0'`）变成「本机任一网卡的具体地址」，而通配绑定（`0.0.0.0`、`::` 及其映射形）现在**在加载期就被拒**。于是每条路由的第一道信任检查里那句 `webServer.host === "0.0.0.0"` 恒为 `false`：非回环宿主服务换了形态，判据还在找那枚绑不上的字面量，结果把服务绑在真实网卡地址上的情形当成回环服务——同一网段一方拿着网卡权威，`Host` 那条腿就不再收紧。现在改取 shared 导出的 `isNonLoopbackBindHost(webServer.host)`（它是 0.1.4 为这件事专门加的出口，JSDoc 明写「不要再自己比字面量」），判据同时覆盖 IPv6 回环的多种拼法。用例按四档钉：未声明绑定、`127.0.0.1`、`0.0.0.0`、本机网卡具体 IPv4。
- **装载期缺包**。`@jayyuen66/dsh-plugin-shared@0.1.4` 的 `dist/text.js` 值导入 `@deepseek-ai/dsh-output-retention`，而本包只用它的 `truncateEnd` / `truncateStart`，从不直接引那枚宿主包——升级后 `test/host.test.ts` 立刻以 `Cannot find package` 倒下，而类型检查、构建与其余 282 条用例全部照绿。按本包对宿主包的一贯规则补上：非 optional `peerDependencies` + `devDependencies` 同枚精确版本，**不进 `dependencies`**。

### Changed

- `@deepseek-ai/dsh-*` 家族与 peer 的 `@deepseek-ai/dsh` 从 `0.2.1-alpha.1` 升到 `0.2.1-alpha.2`；`@deepseek-ai/cordis` `4.0.5-alpha.1`、`@deepseek-ai/schemastery` `3.18.5-alpha.1`、`@deepseek-ai/cordis-plugin-timer` `1.1.7-alpha.1` **不动**——那是 alpha.2 自己钉的那几枚，registry 上没有更新的 alpha。
- `pnpm-workspace.yaml` 整体换成与 `dsh-danger-guard` / `dsh-plugin-shared` 逐字节相同的那一份：`dsh-*` 86 枚 override 跟到 alpha.2，工具链跟到 registry 现行头（`@types/node` 26.6.3→26.6.5、`vitest` 与 `@vitest/coverage-v8` 5.0.2→5.0.3、`vite` 8.3.1→8.3.4、`rolldown` 1.2.11→1.2.13、`oxlint` 1.86.0→1.87.0、`oxfmt` 0.71.0→0.72.0、`oxlint-tsgolint` 7.0.2003→7.0.2004、`happy-dom` 20.14.5→20.14.6、`jsdom` 30.1.1→30.1.2）。`@jayyuen66/dsh-plugin-shared` `^0.1.3`→`^0.1.4`（实装的 0.1.2 比声明还旧，锁文件已过期）。
- `engines` 取严格规则：`dsh: >=0.2.1-alpha.2`（shared 0.1.4 自己的 `engines.dsh` 就是这个下限，声明得更宽等于撒谎）、`node: ^22.19.0 || >=24.0.0`（同取自 shared）。宿主按 **peer 声明**判兼容、不读 `engines.dsh`，且逐条比对每一枚 `@deepseek-ai/dsh*`——本包的精确钉因此意味着**高于 0.2.1-alpha.2 的宿主也需要 `dsh plugin allow-version … --accept-risk`**，两份 README 已按实测写明。
  （更正：宿主判据与上面这句相反——`engine.dsh` 在场时它**先判这一条且单独决定**，`peerDependencies` 根本不参与比较，比较时还带 `includePrerelease`（见 deepseek-harness `packages/boot/app-boot/src/plugin-compatibility.ts` 的 `satisfies` 与 `unmetRequirements`）。本包现行的 `engines.dsh` 是 `^0.2.1-rc.3`、`node` 是 `>=22.12.0`，两份 README 已按现行规则写。）
- README 拆成中英两份：`README.md` 为英文、`README.zh-CN.md` 为中文，两份顶部互链。原来是一份文件里的 `## 中文` / `## English` 两段，正文一字未改地按语言切开。
- 注释里「钉进依赖 `.d.ts` 的行号」全量换成文件 + 符号/原文锚点。抽查即见腐坏：`dsh-tools` 那组（`ToolDefinition` / `ToolGuard` / `ToolRuntime`）随 alpha.2 整体漂了 7–17 行，`tool.execute` 的调用点也是。夹具里的 `src/beta.ts:1-3` 那类是 **数据**（zg 的输出形态），不在射程内。
- `.github/workflows/publish.yml` 跟 `dsh-danger-guard` 同款加固：`concurrency` 防两次 dispatch 并行、action 钉 commit SHA、预检加「读本包」这一档（只查依赖就发现不了「版本号没进 main 就触发」）、发布用的 `NODE_AUTH_TOKEN` 走与预检同款清洗、加 `--provenance` 与 `--publish-wait-timeout 600000`，并且不再把凭据长度打进日志。

### Added

- 新增 `.github/workflows/ci.yml`：`push` / `pull_request` 门禁跑 ubuntu×windows × node 22/24 的 `pnpm run check` 四格；另有一道**装载探针**——两个发布器各打一次包，进干净目录用 `npm install`（不带任何 flag）与 `npm pack` 的产物、`pnpm add` 与 `pnpm pack` 的产物各装一次，然后真 `import` 入口并断言它交出 cordis 插件形状（`apply` / `Config` / `inject`）、`cordis.patch.yml` 随包且在。上一轮那两起「全绿但装出去炸」的故障，判据只能落在这里。
- `test/publish-manifest.test.ts` 的门禁集合补齐：
  - `ALWAYS_SHIPPED` 改成实测清单。旧集合把 `CHANGELOG.md` 也算成「npm 无条件附带」，于是门禁比 npm 的真实语义更宽松、自己先失效。实测办法：包根临时放一份 `CHANGELOG.md` 与一份 `THIRD_PARTY_NOTICES.md` 且不写进 `files`，`npm pack --dry-run` 只回 `package.json`、`README*`、`LICENSE`。
  - 注释禁止名单加**本机绝对路径**（`/Users/…`、`/home/…`）：注释里的举例路径会被打包器原样搬进随包发布的产物，那是把本机用户名发到公共 tarball 的路。
  - 「包根的每一份 `.md` 都必须在发布名单里」——一次性封住「新增文档忘了写进 `files` ⇒ 静默不随包分发」这一类，而不是每加一份补一条断言。
  - 产物内部指涉扫描（本机绝对路径、`node_modules/.pnpm/` 内容寻址布局）。注释门读不到产物，因为 rolldown 剥注释；而 `//#region` 标记里的路径恰恰会进产物。
  - `shapeOf` 精确文件名条目的回归防线：把 `host.js` 误读成「收所有 `.js`」会让 `files` 覆盖那道断言的集合虚高，而它对失效毫无反应。
  - 「shared 出货产物值导入的宿主包，本包一律在 peer ∪ dev 里提供」——判断时取**产物**而非 shared 声明的 peer 全集（纯类型上的成员本包不引就不该钉）。
- `test/dist-size.test.ts`：产物体积预算闸（host 半 240,000 B、client 半 54,000 B，取实测值上加约 25%）。体积不是行为，不会让任何现有用例变红，所以得单独有把尺子。刻意不开 minify：压缩后产物里的跨包说明符字符串会消失，而「依赖必须外部化」那几条断言正是靠检索这些字符串来判的。
- `test/readme-parity.test.ts`：中英两份 README 的骨架对等门（标题层级序列、首行包名、顶部互链三处）。一侧加了节而另一侧没跟，不会有任何用例变红。
- `build-client.mjs` 产出前把 `//#region` 标记里的 pnpm 内容寻址段折成普通的 `node_modules/` 一层。client 半必须把 shared 的 `record.js` / `errors.js` **内联**（浏览器解析不了裸说明符），于是标记里烙着依赖版本与本机 store 哈希：既外泄安装布局，又让同一份源码在不同机器上产出不同字节。
- `.gitattributes`（`* text=auto eol=lf`）：Windows runner 上 Git for Windows 的机器级 `core.autocrlf=true` 会把工作树换成 CRLF，而 oxfmt 的 `endOfLine` 默认 lf —— 没有这份文件，新加的 windows 那一格会把每个文件都判成未格式化。
- `scripts.fmt`（`oxfmt .`），与既有的 `fmt:check` 配对。
- npm 发布元数据补齐 `keywords` / `bugs` / `homepage`（对照 plugin-shared 实测缺这三项）。`sideEffects: false` **不**照抄：client.js 是往 `window.__ModuleLoader__` 注册，属于真实副作用，标 false 等于授权打包器把它摇掉。新增两道发布元数据检查：description/keywords/license/author 齐备，以及 repository / bugs / homepage 三处按 `<账号>/<仓库>` 归一后必须同源——抄兄弟包的这一段再只改一处是必然会犯的错，那样 npm 页面上的「报告问题」会跳到别人的仓库。
- 上游归属信息（本包是在第三方 `@zvec/zvec-grep` 之上做二次开发）：两份 README 的「外部依赖」一节写清上游包名、仓库、**Apache-2.0** 许可、`0.2.2` 版本契约，以及「本包不含上游代码、不替上游分发」这条边界；新增 `THIRD_PARTY_NOTICES.md` 并写进 `files`（实测 npm 不自动附带 NOTICE 类文件，漏写等于没随包分发）；新增「开发」与「许可」两节，与 dsh-ocr-review 的双语 README 骨架对齐。

## 0.1.1

评审统一处理：索引重建、宿主版本门与远程 embedding 的边界。

### Added

- 后台重建作业走官方注册表（`ctx.jobs`）：环、留存、容量与生命周期都在宿主侧，本包不再自带并发上限；模型侧 `job_list` / `job_output` / `job_kill` 因此看得见这次重建。
- 索引版本门（`lib/zg-version.ts`）与 zg 错误分类（`lib/zg-errors.ts`）、重建状态盒（`lib/rebuild-state.ts`）。
- 远程 embedding 的开关与端点/凭据来源边界，缺席即明确报错而不是静默降级。

## 0.1.0

`@jayyuen66` 作用域下的第一个发布版本。

### Changed

- 索引根判据改认 `manifest.json`，修掉「全局 home 被当成索引根」导致的门禁误判。
- 发布凭据改走 `NODE_AUTH_TOKEN`（`setup-node` 配了 `registry-url` 之后 npm 只读它自己生成的那份 `.npmrc`，`$HOME/.npmrc` 会被完全忽略）。

### Earlier

`0.1.0` 之前那段（`@jayyuen666` 作用域、`0.3.1`、作用域迁移那次误发的 `1.0.0`）压进了本仓的第一条提交记录，要旨逐条写在那条 message 里——早期那几枚提交号已随这次历史重写失效，别再按 SHA 去找。npm 上那几个已发布的版本号则永久留存，不随仓库历史回收。
