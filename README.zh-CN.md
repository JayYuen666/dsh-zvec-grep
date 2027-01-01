<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/JayYuen666/dsh-zvec-grep@main/icon.svg" width="96" height="96" alt="dsh-zvec-grep logo" />
</p>

<h1 align="center">dsh-zvec-grep</h1>

<p align="center"><em>给 dsh 会话接上工作区语义检索：本地 zg 索引上的 BM25 + 向量 + RRF 混合检索，并给 grep/rg 加一道 search-first 门禁。</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@jayyuen66/dsh-zvec-grep"><img src="https://img.shields.io/npm/v/@jayyuen66/dsh-zvec-grep?style=flat-square&logo=npm&logoColor=white" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@jayyuen66/dsh-zvec-grep"><img src="https://img.shields.io/npm/d18m/@jayyuen66/dsh-zvec-grep?style=flat-square" alt="npm downloads (total)" /></a>
  <a href="https://github.com/JayYuen666/dsh-zvec-grep/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JayYuen666/dsh-zvec-grep/ci.yml?branch=main&style=flat-square&label=ci" alt="ci" /></a>
  <img src="https://img.shields.io/badge/license-MIT-4c1?style=flat-square" alt="MIT" />
  <img src="https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-4c1?style=flat-square&logo=nodedotjs&logoColor=white" alt="node" />
  <img src="https://img.shields.io/badge/dsh-%5E0.4.1--alpha.2-658EFF?style=flat-square" alt="dsh" />
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/powered_by_dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white" alt="powered by dsh" /></a>
</p>

<p align="center">
  <img src="https://skillicons.dev/icons?i=typescript,nodejs,react,vitest,githubactions" alt="tech stack" />
</p>

<p align="center">
  <a href="https://github.com/JayYuen666"><img src="https://img.shields.io/badge/GitHub-JayYuen666-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub" /></a>
  <a href="mailto:cqwkkj@gmail.com"><img src="https://img.shields.io/badge/Email-cqwkkj@gmail.com-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email" /></a>
  <a href="https://twitter.com/JayYuen666"><img src="https://img.shields.io/badge/Twitter-X%2FJayYuen666-000000?style=flat-square&logo=x&logoColor=white" alt="Twitter/X" /></a>
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-658EFF?style=flat-square" alt="English" /></a>
</p>

---

**一条用于 [dsh](https://github.com/deepseek-ai/deepseek-harness) 的插件：给模型接上工作区语义检索与调用关系查询——zg_search / zg_index / zg_status / zg_callers / zg_callees 五枚工具驱动本地 zg CLI（BM25 + 向量 + RRF，0.3.1 起含符号调用方/被调用方关系查询），search-first 门禁让 grep/rg 跟在一次真正的检索之后，附带带守护进程就绪行与「工作区重建」按钮的设置卡。zg 二进制与索引都留在你的机器上。**

## <img src="https://api.iconify.design/lucide/shield.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 它做什么

- **五枚模型工具，底下是一条 CLI。** zg_search / zg_index / zg_status / zg_callers / zg_callees 经宿主 shell 调 zg CLI。前三条与检索/状态相关的调用按 `--mode auto` 走 CLI（守护进程就绪走 server，缺席时静默落回 direct——没有任何一方替你拉起 daemon）；设置 `transport=mcp` 时 zg_search 可直连 MCP。关系查询恒走 CLI 通道，`--mode` 同样由部署值 `clientMode` 决定是否经 daemon。
- **一道 search-first 检查。** 已建索引的工作区里，grep/rg（shell 命令或原生工具）必须先有一次成功的 zg_search；每次检索重新武装一份有时效的配额。关系查询不发放配额。
- **一段 systemPrompt 硬规则**（`zvec-grep-routing`，order 1550）加一道 `tools.guard` 后备：zg_index 强制显式 confirm，所有 root 在 guard 与 execute 两条路上过同一套判据。
- **图索引与关系查询。** zg_index 的 `graph` 开关（省略保留已保存值、新索引默认关、既有索引改这一位需 `rebuild=true`）开启后可用 zg_callers / zg_callees 查已知符号的调用方/被调用方；空结果不证明关系不存在（未解析引用会被上游排除）。
- **一张 web 设置卡**（"zvec-grep（zg）"）：默认 embedding、limit、门禁参数、守护进程就绪行，以及「工作区重建」按钮——作业登记进官方宿主作业注册表。
- **没有索引也能起步。** zg_search 可改走 zg 的穷举词法通道（`rg` 开关）；从未建索引的 root 明确报错，而不是被静默索引。

## <img src="https://api.iconify.design/lucide/package.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 安装

```sh
dsh plugin --profile web add @jayyuen66/dsh-zvec-grep
```

卸载用 `dsh plugin --profile web remove @jayyuen66/dsh-zvec-grep`。包在公共 npm registry 上，不需要凭据，也不需要 scoped-registry 配置行。

- **Node.js `^24.22.3 || >=26.13.1`**（24.x 线为 24.22.3 及以上，或 26.13.1 及以上；纯 ESM；`engines.node` 与宿主 Node 支持范围一致；宿主能否启动仍由宿主自己的 `engines.node` 决定）。
- **宿主 `dsh` 在 `^0.4.1-alpha.2` 这条线上（含更晚的 `0.4.x`）。** 宿主读 `engines.dsh`（`^0.4.1-alpha.2`）且**单独决定**——该字段在场时兼容性先于 `peerDependencies` 判定，prerelease 参与比较。`0.4.x` 里不低于 `0.4.1-alpha.2` 的都通过宿主装载门；npm 的严格 peer 解析从 `^0.4.1-alpha.2` 起算。窗口外的宿主需要风险授权 `dsh plugin --profile <p> allow-version <pkg>@<ver> --dsh-version <确切版本> --accept-risk`。支持窗口是滚动的：本包在发布时把窗口内的每个已发布宿主版本逐版取证（判据是宿主 `--dump-config` 里本包的层行；设置卡与它的命名空间调用另在发布基线上全量取证一次），窗口滚动后重新取证，不把这一句里的版本号当长期承诺。
- **`dependencies` 里是 `@jayyuen66/dsh-plugin-shared`、`zod`，以及无状态 dsh 工具 `@deepseek-ai/schemastery`、`@deepseek-ai/dsh-atomic-write` 与 `@deepseek-ai/dsh-typert-protocol`**（`zod` 走伞根 catalog，供设置卡的 strict codec 校验）。共享实例契约留在 `peerDependencies`（同一条 `^0.4.1-alpha.2` 窗口）：`@deepseek-ai/dsh-error` 承担 HarnessError 的 `instanceof` 身份，裸 `@deepseek-ai/dsh` 声明宿主版本线。仅作类型使用的 `@deepseek-ai/*` 会在构建期擦除、运行期服务由宿主注入，只在 `devDependencies` 钉版。依赖分组与 dev 精确版本由 `test/publish-manifest.test.ts` 钉着。按值导入的宿主包（schemastery、typert-protocol、dsh-error、atomic-write）缺一枚就是装载期 `ERR_MODULE_NOT_FOUND`。`@deepseek-ai/dsh-output-retention` 与 `@deepseek-ai/dsh-fs-patch` 是 `dsh-plugin-shared` 的普通依赖，不在本包依赖/peer/dev 中重复声明；`fast-xml-parser` 仍保留在 `devDependencies`，shared 的 SVG 校验脚本会使用它。
- **随包发什么**：`host.js`、`client.js`、`cordis.patch.yml`、`icon.svg`、两份 README、`CHANGELOG.md`、`THIRD_PARTY_NOTICES.md`、`locale/` 与 `docs/`；产物由 `prepack` 现产，不入库。

### <img src="https://api.iconify.design/lucide/arrow-down-to-line.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> shared 的版本下限

如果你的 profile 用 pnpm `overrides` 把 `@jayyuen66/dsh-plugin-shared` 钉在某个版本，那个值必须不低于本包声明的版本。钉得更低就会装到一份缺少运行期所导入名字的产物，宿主起来时报 `N entries did not activate` 加 `does not provide an export named ...`——包装得上、永远不加载，单仓 CI 看不见。

bundle 顺序也会影响这件事：alpha.3 起，多个 bundle 插入同名 `dsh-plugin-shared` 行时，由 `dsh.profile.bundles` 里最靠前且声明该依赖的 bundle 决定加载哪份，但不要依赖哪一次插入最终生效——请让每一份被插入的副本都不低于本包声明的版本，混装新旧插件时先统一升级。本包声明 `^0.3.12`：客户端样式表（`meta.stylesheets`）与 `ProgressBar` 不在 `0.3.1` 里，保存回路的 `useInvalidFields.clear({ guard })` 不在 `0.3.2` 里，本包 `scripts/gates.mjs` 用的 `./tool/gates` 不在 `0.3.3` 里，那条入口承载的基线只读导出不在 `0.3.4` 里，`./client` 的 `remoteServiceKey` 不在 `0.3.7` 里，宿主 `0.4.1-alpha.2` 线从 `0.3.12` 起对齐，不要把范围往下调——那会静默丢掉设置卡样式、在途保存的守卫、门禁基线面或远程服务键。发布与单仓 CI 请以 `0.3.12` 作为实际下限。shared `0.3.12` 对齐宿主 `0.4.1-alpha.2` 线，伞根 catalog 现为 `^0.3.12`，`verify:published` 也能解析到所需副本。

## <img src="https://api.iconify.design/lucide/circle-check.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 确认它真的在工作

1. **层已经进栈。** `dsh --profile web --dump-config` 末尾出现 `# == @jayyuen66/dsh-zvec-grep` 加 `- id: zvec-grep`。这条命令是唯一被接受的判据，而且**不是只读命令**——层行从 stdout 读，**并且**单独检查 stderr；`# == <layer>` 与 `# == <layer>, patched by <path>` 两种形态都要认。
2. **工具答得上来。** 让模型对当前工作区跑一次 zg_status：工具会执行并把 zg 自己的输出透传回来。回「未知工具」说明 bundle 层没进栈。
3. **门禁会拦——前提是已建索引。** `enforceSearchFirst` 开着且 `<root>/.zvec-grep/` 下有清单时，一次成功的 zg_search 之前 grep/rg 被「尚未执行过 zg_search」那句拒绝。没有索引的工作区里门禁无事可拦。
4. **卡片渲染。** 设置页列出 "zvec-grep（zg）"：七个可编辑值（含「检索传输方式」）、就绪行（探测答不出时保持空白）与重建按钮；改一个值点**保存**以 200 落地。
5. **profile 里没有宿主副本。** 临时 profile 的 `node_modules/` 里只有 `@jayyuen66/`，没有 `@deepseek-ai/` 目录。

## <img src="https://api.iconify.design/lucide/circle-slash.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 它不提供什么

- **没有自有 HTTP 路由。** 卡片的数据那一栏是官方 Typert Remote 命名空间 `zvecGrepRebuild`，经宿主 `/api` 网关；认证、Host / DNS 重绑定 / Origin判据与请求体上限都归网关。
- **没有 CLI 子命令。** `dsh zvec-grep …` 不存在。
- **守护进程生命周期按传输档区分。** `transport=auto` / `cli` 不主动拉起 daemon（`auto` 只在探测到就绪时走 MCP）；`transport=mcp` 会自启一个带随机 token 的 daemon（`zg --server on`，回环 7999），同一枚 token 既作 MCP Bearer、也经 env 喂给需要鉴权的业务 CLI 子进程；插件卸载时用它停掉自己拉起的那一个。插件加载时会异步只读当前凭据来源，首次探活、需要鉴权的业务 CLI 子进程、后台索引和 MCP 调用会等待该读取，或在构造环境时同步兜底读盘；因此外部已启动的鉴权 daemon 不需要等插件自启或第一次 `zg_search` 才能认证。只读的 `zg --version` 与 `zg --help` 探测只使用已载入内存的 token，内存无 token 时不额外读文件或附加凭据。用户自启的 daemon（默认无鉴权）本包只读就绪态，绝不停。
- **凭据优先级与 zg 0.3.1 的 Rust 命令路径一致。** 环境中存在 `ZVEC_GREP_SERVER_TOKEN` 时，即使值为空字符串，也优先使用该直接 token；否则读取 `ZVEC_GREP_SERVER_TOKEN_FILE`；两者都未设置时，才读取插件自管的 `<ZVEC_GREP_HOME 或 ~/.zvec-grep>/dsh-zvec-grep.token`。直接 token 存在时，插件不会用文件内容覆盖它；配置了显式 token 文件时，原始文件路径会随 CLI、后台索引和 `zg --server on` 子进程显式转发，因为官方子进程环境会剔除名称含 `TOKEN` 的继承变量。
- **外部 token 文件只读且不归插件清理。** `ZVEC_GREP_SERVER_TOKEN_FILE` 可以放在含空格的路径；插件只读取其内容用于 HTTP/MCP 鉴权，不写入、不删除、不重建，也不会停止使用该文件启动的外部 daemon。文件缺失、不可读或 token 长度/字符不合法时，插件的 HTTP/MCP 探测按无凭据处理并继续既有 fail-open 路径；转发给 zg 的原路径仍保留，zg 自身对显式 token 文件的读取或校验错误由原生命令报错。转发给 zg 的原始相对路径由对应子进程按该次业务命令的工作目录解析；插件首次成功读取的 token 会按来源缓存，切换业务工作目录且相对文件指向不同内容时，跨工作区配置应使用绝对路径。卡片全局探活没有具体检索根，相对路径按插件进程当前工作目录解析。
- **插件自管 token 文件的损坏重建只发生在认领时。** `transport=mcp` 且插件需要自行启动 daemon 时，若默认文件存在但内容不符合 zg 的 token 规则，`claimPersistedToken` 会删除损坏文件并原子写入新 token；加载期只读、业务 CLI 同步兜底和卸载清理都不会删除这个文件。停 daemon 成功后，插件只清理自己认领并创建的默认 token 文件。合法外部 token 与插件自启 token 共用同一路径时，外部启动的 daemon 可直接被认证。写到磁盘的其余内容都是 zg 的事：检索根下的 `.zvec-grep/` 索引与清单、zg 的全局 home `~/.zvec-grep`（config / 锁 / 模型）、以及按 `hfEndpoint` 下载的 embedding 权重缓存。
- **不依赖 ripgrep。** rg 只出现在检查判据里。
- 必需的宿主服务：settings / shell / tools / systemPrompt / std:timer（全在 `inject` 里）。宿主 `jobs` 服务可选——没有它时重建路径拒绝且不 spawn，五枚工具照常工作。

## <img src="https://api.iconify.design/lucide/plug.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 在 dsh 里启用

- `dsh.bundle.patch` 指向 `cordis.patch.yml`，其 `insert:` 块含一条 `- id: dsh-plugin-shared` 供应行（必须保持开启；停用后卡片会失去 shared 组件供应），再加一条 `- id: zvec-grep`、`name: "@jayyuen66/dsh-zvec-grep"`——让宿主扫描 client 半的是**不带子路径的包名**。卡片组件来自 shared 的客户端行，以 `@jayyuen66/dsh-plugin-shared/client` 外置；宿主模块表提供 `react`、`zod` 与这条 shared 供应。bundle 安装走 pnpm（>= 12.3.0）。
- 缺任一注入宿主服务，cordis 就不激活本条目（启动诊断点名 `pending (waiting for service: …)`）；ctx 形状不对时 apply 抛 `required services … missing`。
- 两条装载路径——dshmarket 热挂的 `mkt-*` 子树与 bundle 层——可能解析到同一份模块而在同一作用域里跑两遍 `apply`。第二份会抢一把私有实例服务锁并安静让路（只 `console.warn` 一行）；五个工具、提示词段与 `zvecGrepRebuild` 命名空间仍由在册那一份提供，那一份 fiber 卸载时锁自动释放。
- 卡片注册在 `plugins.bundle.config` 槽的 **bundle 包名**键下；设置命名空间与 `configForms` 的读仍走裸条目 id `zvec-grep`（按条目 id 隐式注册）。
- 重建读取接口注册在 apply fiber 上——不声明 `webServer`、没有子 fiber。TUI 宿主上服务照常注册，只是卡片没有地方渲染。
- 状态轮询是客户端自己的定时器（2000 ms），不是服务端推送；每次读都以结果对象回答，不抛错。
- 部署默认值写在注册行的 `config:` 上；优先级：卡运行时值 > 行 config > schema 的 `.default()`。

## <img src="https://api.iconify.design/lucide/search.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 提供给模型的工具

输出为纯文本；超时 5 分钟（search / callers / callees）/ 10 分钟（index）/ 60 秒（status）；stdout 上限 400000 字节，超限截尾并提示。沙箱 runner 失败、策略拒绝与 zg 自身失败分开归因；结果可能不完整时显式打标。`root` 必须是字符串，构造出的命令按 UTF-8 字节（不是码元）封顶：非字符串的 root 与超长命令直接拒绝，不会回落到会话的工作目录，也不会撞上内核参数上限。`zg_search`、`zg_callers`、`zg_callees` 的参数说明都写明 `1-50` 区间。当前 dsh 工具 JSON Schema 子集不支持数值 `minimum`/`maximum` 关键字，因此强制边界是执行前校验，越界会直接拒绝并点名区间，不会静默钳制——钳过的少结果会被模型当成这次检索的事实；省略则用默认值。

### zg_search

- query / queries / fts / vector 至少其一（合计 <= 32 组、单条 <= 4000 字符）；四个过滤项（`globs` / `insensitiveGlobs` / `fileTypes` / `excludedFileTypes`）收单字符串或数组（128 项、单项 <= 1024 字符）。守护进程（MCP）通道把 `globs` 与 `insensitiveGlobs` 合并为一条有序规则数组发给 `globs`（上游 HEAD 已删除 `insensitiveGlobs`，两者合计上限 128 条）；CLI 通道仍分别发 `--glob` / `--iglob`。
- `symbolTypes` 绑定 zg 的闭集，**只认小写**（`alias` / `class` / `enum` / `function` / `interface` / `module` / `value`，最多 7 项）；非法取值在构造命令前就拦，不做大小写折叠。
- `preview`：`none` / `short`（默认）/ `full` / `detail`（0.3.0 新增：附符号、签名与 Range，并按文件分组）。`refresh`：`wait`（默认）/ `off` / `background`——`background` 要有**就绪的守护进程**，没有就在构造命令前拒并给出路（`zg --server on`，或把 `clientMode` 从 `direct` 改回来）。
- 输出尾部一行**命中摘要**：去重后的不同位置数（身份键取条目头行 `#N` 之后的原样文本，`score=` 装饰不计入）——同一处被多组命中时不重复计。某组正好等于 `--limit` 只作观察陈述；zg 不提供截断信号。
- `trace` 透传 `--trace`（每条命中的召回路径、名次、分值）；摘要去重键剥掉逐组不同的分值。

### zg_callers / zg_callees

- 0.3.1 新增的符号关系查询：`zg_callers` 返回已知符号的入向调用点（调用方定义与调用文件位置），`zg_callees` 返回出向调用点（被调用方定义与调用文件位置）。模型应先从 `zg_search` 等渠道拿到确切符号名再查关系；空结果不证明关系不存在。
- `symbol` 必填，trim 后 1–1024 个 Unicode 字符（`MAX_SYMBOL_CHARS=1024`，按码位计数，同 zg 的 `chars().count()`）；`root` 可省略，规则同其他工具。命令形状固定为 `zg --callers|--callees --limit N [--glob x]... [--iglob y]... --mode <mode> -- '<symbol>' '<root>'`：所有旗标在 `--` 之前，符号与根路径在其后，避免 `-` 开头的符号被 clap 当成选项。打开 `experimentalHeadCli` 后，`zg_definitions` 对应 HEAD 的 `zg --find-definition`，并接受 `preview=none|short|full`（`none` 仅返回签名）；缺省为 `short`。
- `limit` 省略默认 20（`DEFAULT_RELATIONSHIP_LIMIT`），参数说明写明合法区间 1–50，运行时同样拒绝越界值；`globs` / `insensitiveGlobs` 过滤规则同 zg_search 的 path filter。恒走 CLI 通道，不发放 grep/rg 配额，`indexFiles` / `globs` 等路径不适用。
- 这些查询需要图索引：未建图索引时 zg 报 `ZG.ENGINE.UNSUPPORTED`（graph support is disabled）。只有用户授权时才用 `zg_index` 的 `graph=true` 开启，已有索引需同时 `rebuild=true`。

### zg_index

- confirm 必填且必须为 true（required 校验 + guard 双层拒绝）。建索引绝不隐式发生。
- `graph` 三态布尔：省略保留已保存值（新索引默认关），显式 `true` 开启图索引，显式 `false` 关闭；对已存在的索引改变该位需要同时 `rebuild=true`，首次建索引可直接带 `graph=true`。建图索引只在用户授权时进行。
- 扫描规则旗标 `hidden` / `noIgnore` / `nestedGit` / `follow` 为保存型三态：`true` 发无值旗标，`false` 显式发 `--hidden=false` / `--no-ignore=false` / `--nested-git=false` / `--follow=false` 清除已保存值，省略则保留已保存值（0.3.1 起 zg 的这些 CLI 旗标支持 `=true|false`）。
- `background=true` 起 zg 进程、登记进官方作业注册表、挂超时回收后**立即交回作业号**。它与设置卡复用**同一个** spawn/登记/占位函数，同根占位跨两条入口互斥；没有作业注册表时**根本不起进程**。落定前该根的检索等待自动重试，期间门禁暂停。
- 显式 embedding 走**按实际 zg 能力解析的构造期 allowlist**：zg 0.3.1 及更新版本会探测 `zg --help models`，版本未知或更旧时仅在实验开关打开时探测；帮助输出和失败结果都缓存 10 分钟。帮助可解析时以实际输出为准，否则使用已知版本能力表；没有更新版本或 `experimentalHeadCli` 时，回落目录是已发布 0.3.1 的 12 个本地模型与 3 个远程 `qwen/*` 模型。`local/embeddinggemma-2`、`qwen/qwen3.7-text-embedding-flash` 等 HEAD-only 条目不会作为 0.3.1 的新候选暴露，除非实际帮助、更新版本表或 `experimentalHeadCli` 证实其能力。`http/<名称>` 自定义模型（需先在 zg 全局 `~/.zvec-grep/config.json` 的 `models` 表中定义）还要求版本能力或 `experimentalHeadCli`，且 `allowRemoteEmbedding` 与 zg 侧授权仍然生效。低层命令构造器的默认目录同样是这 12+3 基线，而不是记录过的 HEAD 模型与 HTTP 引用静态超集；直接调用方必须传入运行时解析目录或显式实验目录。设置卡通过重建引导接口取得同一份目录；探测失败时回落 0.3.1 基线。已保存的 `http/...` 当前值仍会显示以避免下拉丢值，但不会成为新用户的可选条目；没有实际能力证据或实验授权时也不能执行。其余引用直接拒。切换 embedding 必须 `rebuild=true` 才生效。
- 对齐未发布 zg HEAD 的新索引选项：`indexDir`（绝对路径，`--index-dir`，写入 zg 全局配置的 `workspaceStorage` 映射）、`ftsLang`（`--fts-lang`）、`ftsTokenizer`（`--fts-tokenizer`）、`ftsFilters`（字符串或数组，逗号拼接 `--fts-filter`；空数组发空串以清除基础过滤器）、`autoCodeFilter=false`（`--no-auto-code-filter`；`true` 省略旗标）、`ftsExtraParams`（纯 JSON 对象，`--fts-extra-params`；空对象清除）。插件探测 `zg --help index`（缓存 10 分钟）；请求了当前 zg 未声明的选项时在构造期点名缺失旗标拒绝；`drop=true` 把这些参数都按索引侧参数拒绝。search-first 门禁读取 zg 全局 `workspaceStorage` 映射定位外置索引清单。磁盘清单只要求达到本包识别的格式下限 `indexVersion >= 2`；某个索引是否过期、是否需要重建，以实际 `zg status` 输出为准（`indexVersion`/`index_version`、`rebuild required` 或上游版本不匹配错误），不按预发布 zg 版本号猜测。zg 0.3.1 对旧 `manifestVersion: 1` 索引可能只在普通状态中标记 `rebuild required` 而不输出版本号；`--debug`、索引检索或关系查询会暴露 `1 → 2` 的不兼容信息和重建命令。状态显示需要重建时，`zg_status` 结果会附带可执行的重建说明。
- `resetPaths=true` 清掉继承来的文件选择设置、再叠加本次过滤项；与 `drop` 互斥（构造期直接拒）。
- `drop=true` 与所有索引侧参数（过滤、rebuild、embedding、深度等）互斥：出现就点名拒绝，不会静默忽略；这时命令里只剩删除一件事。
- `ignoreFiles` 的每一项都必须指向存在且当前进程可读的文件。不存在或读不了会在 zg 启动前拒绝；上游遇到这种路径会让整次索引失败，并把这棵树的索引状态弄坏。

### zg_status

- root + checkReady，用于索引缺失/失败/取消后的诊断或显式看进度。报告覆盖 Coverage / Embedding / FTS / Storage 与 graph 支持状态；结果原样透传，不自行解析。
- `checkReady=true`：报告照常打在 stdout、只用退出码表达就绪——未就绪是结论不是失败。报告原样交回并附一行说明；报告为空的非零退出仍按失败抛。
- 对 0.2.x 旧清单（`manifestVersion: 1`），zg 0.3.1 的普通状态输出是 `Coverage Unavailable (rebuild required)` 且退出码为 0，不打印版本；加 `--debug` 后才给出 `unsupported index version 1; expected 2`。索引检索会输出固定的不兼容报告与 `zg --index --rebuild <root>`，关系查询则输出 `ZG.ENGINE.INDEX_INCOMPATIBLE` 和同样的重建帮助。插件保留 zg 原文，并追加等价的 `zg_index(..., rebuild=true)` 操作。
- 同根正在重建时直接给重建投影，不启子进程。

### rg 开关

- `rg` 留空：工作区**及其向上各级**都没有索引时自动改走穷举匹配，并在结果前声明「这是逐行字面匹配，不是语义排序」。`rg=true` 强制；`rg=false` 拒绝改道（zg 报 `WORKSPACE_INDEX_NOT_FOUND`）。
- 穷举检索**不发放** grep/rg 配额：它不读索引。冲突旗标（`preview` / `refresh` / `symbol-type` / `prefer-symbol` / `fuse` / `fts` / `vector`、`trace`、`limit`、`device`，以及非空 `queries`——穷举通道只认单条 `query`）在构造期拒绝并列出。上游 `--rg` 把参数直接交给内嵌 ripgrep，没有总条数 `--limit` 或 `--device` 旗标；没有 `hits:` 计数行，命中摘要自动不出。

### root 判据

- 五者的 root 都可省略（缺省=会话的活动工作目录：宿主服务在场且给出活值时用它，否则回落 `header.cwd`；`cd` 之后相对 root 仍按当前目录解析）。校验：以 `/` 开头的绝对路径、词典归一；空串/非字符串/NUL/相对路径/越界的 `..`、归一后为 `/` 都拒；目录不存在单报「root 目录不存在」，不冒成 spawn ENOENT。
- 不是当前会话工作目录、也不是 daemon 已观测会话目录的 root，只有走共享判据（`judgeRoot`）的「祖先/后代」分支才放行。卡片重建所用的观测白名单只记录 `trackObservedRoot` 观测到的会话工作目录；对单次显式 root 调用的用户批准不写入白名单，下一次调用仍按同一判据判断，审批开关打开且满足询问条件时会再次询问。guard 与 execute 同一套判据——不会同一件事拒两遍、说法还不同。

## <img src="https://api.iconify.design/lucide/ban.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> search-first 门禁

- **什么算检索**：bash/pwsh 命令串经引号/注释感知切词后，命令位上的 grep/egrep/fgrep/rg 与原生 grep 工具。`--help` / `--version`、`echo "grep x"`、commit message 不算。
- **配额按「会话 × 索引根」**：每次成功 zg_search 重新武装 grepBudgetPerSearch 次、unlockWindowMin 分钟有效；索引根是 root 自身或含索引的最近祖先（最多上溯 8 层）。
- **分片用根会话**（沿 `header.parentSession` 上溯到顶）：主代理与子代理**共享一份额度**。上溯降级不抛错——查不到父就停在已知的最后一跳，成环就停在首次重复前。
- **步骤准入让路**：宿主提供 `toolStep` 且本步骤的视图不含 `zg_search` 时（受限子代理或条件工具步骤），grep/rg 不被拦——强迫模型去调一个本步骤调不动的工具是死路。不提供步骤准入的宿主沿用原判据。
- **「含索引」= `<root>/.zvec-grep/manifest.json` 在盘上，*并且*解析得开**：`indexVersion` 为不小于 2 的整数（0.3.0 起实测为 2，旧 `manifestVersion: 1` 不算）、`sourceRoot.recordedPath` 与目标根归一后相等（macOS 两侧剥 `/private` 前缀）。只判目录名不够——它同时是 zg 的全局 home（`~/.zvec-grep`）；只判存在会把半截或外来的清单误判成有索引，把检索与门禁双向堵死。这里的“不算”是插件的可用索引路由判据，不表示 zg 已删除旧索引：zg 0.3.1 会把它标成需要重建；显式 `rg=false` 或关系查询会返回不兼容错误和重建命令。
- 观测根白名单/解锁表在内存里有界（64 根 / 256 分片），命中即触摸、先过期后 LRU 淘汰；白名单条目带一天有效期。白名单只含本 daemon 观测到的会话工作目录，可来自同一进程内的其他会话；单次显式 root 调用的批准不产生白名单条目。
- enforceSearchFirst=false 只关检查；confirm 与 root 兜底照旧。

## <img src="https://api.iconify.design/lucide/sliders-horizontal.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 设置项

命名空间 `zvec-grep` 即设置条目 id；schema 共 19 个字段、逐字段带内置默认，其中卡上那 7 枚标 `.volatile()`。每个可见字段都自带一行随宿主语言显示的提示。默认值、范围与作用以卡片为准，本文不再重复字段表。`defaultLimit` 只补一条简短说明：卡片校验 1–50，该值决定 `zg_search` 省略 `limit` 时每组结果默认返回多少条命中（默认 10）。

越界数字草稿不会进 `onChange`，所以只要有数字字段越界，**保存**就被禁用（**撤销**保持可点），保存条同时点名原因。

**配额语义。** 每次成功读取索引的 `zg_search` 重新发放 `grepBudgetPerSearch` 次、`unlockWindowMin` 分钟有效的 grep/rg 配额，按「根会话 × 索引根」分片。穷举词法检索与文件清单不发放配额。同根重建期间，界内 grep/rg 临时放行且不消耗配额；本步骤准入不含 `zg_search` 时，门禁不强迫模型调用它。

**传输与守护进程安全。** `transport=auto` 在 daemon 就绪时走 MCP，否则走 CLI；`cli` 永不主动启动 daemon；`mcp` 缺席时自启并持有 daemon，失败时不静默回退 CLI。默认端点是回环地址 `http://127.0.0.1:7999/mcp`；`clientMode` 另控 CLI 的 `--mode`。凭据解析顺序为直接 `ZVEC_GREP_SERVER_TOKEN`、显式 `ZVEC_GREP_SERVER_TOKEN_FILE`、插件默认 token 文件。自启 daemon 的随机 token 以 0600 权限持久化，同时经 CLI 环境变量与 MCP Bearer 使用；外部启动且复用默认 token 文件、或通过 `ZVEC_GREP_SERVER_TOKEN_FILE` 指定凭据文件的 daemon，会在插件加载时被异步读回，首次 `zg_index`、`zg_search`、关系查询、状态查询和后台索引都会携带该 token，显式文件路径也会转发给 zg 子进程。只读版本与帮助探测不需要鉴权；token 尚未进入内存时，它们不会重新读文件。外部 token 文件缺失、不可读或形状不合法时，HTTP/MCP 探测按无 token 继续且不阻塞插件装载，文件本身不被删除或重建；只有插件自管默认文件在自行认领启动时遇到损坏内容，才会重建。用户自启的 daemon 只被探测，插件不会停掉它。

**Rebuild 不是设置项。** 卡片经宿主网关调用 `zvecGrepRebuild.roots()`、`rebuild({ root })` 与 `status({ jobId })`。`rebuild` 交回 `jobId`（同根已有作业时交回 `reused: true`），`status` 轮询该作业。这条 Remote 路径不走工具准入，因此显式 root 审批不会触发；观测根白名单与同根锁负责约束。对某次工具调用的 root 批准不会把该目录加入观测白名单，`roots()` 的候选只来自被观测的会话工作目录。宿主没有作业注册表时明确拒绝且不启动进程。

另有**非 volatile 部署值**，共 12 枚不进卡片，`cordis.yml` 行 `config:` 是唯一改值入口：`searchTimeoutMs=300000`、`statusTimeoutMs=60000`、`indexTimeoutMs=600000`、`stdoutMaxBytes=400000`、`rebuildWaitMs=120000`、`clientMode=auto`、`daemonUrl=http://127.0.0.1:7999/mcp`、远程 embedding 三件套、`requireApprovalForExplicitRoot` 与 `experimentalHeadCli=false`。最后一枚开关暴露未发布 HEAD 命令面（`--rg --rev`、`--find-definition`、`--image`/`image=<模型>` 以及按版本放行的 HTTP 模型）；这些行为只按上游源码与提交核对，**未在随附的 zg 0.3.1 上完成运行时验证**，默认不进入工具 schema 与设置卡。卡片字段的优先级是卡片运行时值 > 行 config > `.default()`；仅部署值没有卡片层，优先级是行 config > `.default()`。

### 远程 embedding

默认全关：`allowRemoteEmbedding=false`、`remoteEmbeddingEndpoint=""`、`remoteEmbeddingApiKeyFrom=""`。关着时，显式 embedding 必须落在解析后的本地候选清单里。打开后接受目录中的远程 qwen 模型，以及满足版本/实验条件的自定义 `http/<名称>` 引用；已发布 0.3.1 表有 3 枚 qwen，HEAD-only 模型在帮助、版本或实验门未通过时不暴露。低层默认目录不包含 HTTP 引用或 HEAD-only 模型；已保存的 HTTP 值只用于兼容展示，除非运行时目录或显式实验路径放行。工作区内容会离开本机，zg 仍要求 `--allow-remote` 或一次工作区授权，例如 `zg --auth grant <root> --capability embedding --scope workspace`。

- 端点与凭据只经 `ZVEC_GREP_ENDPOINT` / `ZVEC_GREP_API_KEY` 交给 zg，绝不进入 argv。
- 凭据那项填的是**宿主进程里装凭据的环境变量名**，不是密钥本身；宿主会剔掉名字含 KEY/SECRET/TOKEN 的继承变量，必须由本插件显式转发才到得了 zg。

### 显式 root 前的确认

`requireApprovalForExplicitRoot` 默认 `false`。打开后，显式给了 root、且要靠「祖先/后代」分支放行的调用会经 `tools/pre-execute` 与 `ctx.approval` 弹一次用户确认。会话工作区本身与 daemon 已观测的会话目录不问；非法或越界 root 照旧拒绝。批准只对当前这一次工具调用有效，不登记为白名单条目或可复用授权；下一次调用重新判断，满足询问条件时会再次确认。`never` 预设会确定性拒绝，委派子代理被钉死 `never`，缺少审批服务时 fail-closed。这道确认**只加不减**：它不扩大 root 可操作范围，越界 root 照旧被拒。

## <img src="https://api.iconify.design/lucide/cpu.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 外部依赖

- 二进制依赖是 **zg**（`npm install -g @zvec/zvec-grep`）。不在 PATH 时 shell 回 exit 127，工具回「zg 未安装或不在 PATH」，与「沙箱 runner 没起来」分开归因。
- 上游即 `@zvec/zvec-grep`（提供 `zg` 这枚 bin），仓库 https://github.com/zvec-ai/zvec-grep，许可 **Apache-2.0**。本包只经宿主 shell 调那枚 CLI，不含也不分发上游源码。
- 版本下限 `0.3.1`（`lib/zg-version.ts` 的 `MINIMUM_ZG_VERSION`）：0.3.0 是 Rust 重写后 CLI 形态破坏性变更的第一版（`--index` / `--status` / 裸词 / `--server`），0.3.1 新增 `--callers` / `--callees` 关系查询、`--graph` 图索引与保存型扫描规则旗标的 `=true|false` 取值。低于它就在下发命令前停住并点名实际版本——更老的 zg 会把同一串 argv 解成别的东西或不认 `--graph`/关系旗标。
- 本地 embedding 由 zg 侧后端加载（qwen3/embeddinggemma 走 llama-cpp，potion-* 走 model2vec，bekko 走 int8 ONNX，其余走 transformers-js）；权重按 hfEndpoint 注入 HF_ENDPOINT 后下载。已发布 0.3.1 的本地候选目录含 12 枚模型（含 `local/bekko-256-int8`，256 维），远程候选含 3 枚 qwen 模型。`local/embeddinggemma-2`（768 维）与 `qwen/qwen3.7-text-embedding-flash`（1024 维）属于 HEAD-only 数据；只有实际 CLI 帮助、更新版本表或 `experimentalHeadCli` 能证实能力时才进入目录。

## <img src="https://api.iconify.design/lucide/server.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 守护进程

- direct 与 server 是**两种能力**，不是快慢之分：direct 每次查询都冷加载 embedding 模型；增量刷新（watcher）、`refresh=background` 与常驻模型池只在 server 模式下存在。上游对 `auto` 只做就绪探测、不拉起 daemon。
- 本包的拉起策略跟 `transport` 走：`auto` / `cli` 不拉；`mcp` 档会自启一个带随机 token 的 daemon（`zg --server on`，监听 `daemonUrl` 的 host:port，默认回环 7999），同一枚 token 经 env 喂给需要鉴权的业务 CLI 子进程、经 Bearer 喂给 MCP 调用；卸载时只使用当前仍持有的 token 执行 `zg --server off`，停掉**自己拉起**的那一个。用户自启的 daemon（默认无鉴权）本包只读就绪态，不会停它。直接 `ZVEC_GREP_SERVER_TOKEN` 优先于 `ZVEC_GREP_SERVER_TOKEN_FILE`，后者优先于插件默认文件；显式外部文件只读且不进入 O_EXCL 认领、损坏重建或卸载清理。插件自管文件位于 `<ZVEC_GREP_HOME 或 ~/.zvec-grep>/dsh-zvec-grep.token`（0600）：apply 时异步只读预热，首次探活和子进程 spawn 前共享同一个在途读取；崩溃/重启或另一宿主能读回同一枚，并发冷启动经 O_EXCL 认领收敛到一枚，合法文件不会被覆盖；仅认领路径会删除并重建损坏的默认文件。
- **多个 agent 可以同时检索。** 同一宿主内的冷启动合并成一发 `zg --server on`；共用 `ZVEC_GREP_HOME` 的多个宿主共用同一个 daemon（上游 `instance.lock`，重复启动退 0 并回同一个 PID）。每个并发工具调用各用一条 MCP 会话——同一条 zg 会话一次只处理一个 `tools/call`——空闲会话复用，agent 之间不排队。只有索引重建会占工作区写锁；检索最多等它 `rebuildWaitMs`（这是唯一的有界等待，不是启动等待）。不同 `ZVEC_GREP_HOME` 是不同 daemon，需各自配 `daemonUrl` 端口。
- 就绪态按 60 秒 TTL 缓存一次对 `daemonUrl` 的 MCP initialize 握手（裸 HTTP POST，探测前已等待 token 加载并带 Bearer；HTTP 200 + `mcp-session-id` = 就绪）的结果。网络错、超时或非 200（含 401——token 不匹配或 token 文件路径不一致不算就绪）一律按未就绪统一处理，绝不外抛基础设施故障；据此统一处理 `refresh=background`，并在 `zg_status` 输出尾与卡片各回显一行。探测由 `roots()` 读取接口、`zg_status` 与 `backgroundSupportFor` 发出，且不经 shell 沙箱——PID-namespace 隔离下宿主 daemon 仍照常探到。
- 卡片的 `serverReady` 在卡片层只可能是 `true` / `false`——探测失败按未就绪统一处理，就绪行恒渲染。`undefined` 只会出现在旧快照的 `roots()` 原始载荷里（那一次探测压根没跑），实时卡片把它折成 `false`。想手动起一个共享 daemon 就在终端里跑 `zg --server on`。

## <img src="https://api.iconify.design/lucide/boxes.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 后台作业

一次「工作区重建」是宿主 `ctx.jobs` 里的一枚**未拥有**作业（`kind: "zvec-grep-rebuild"`，id 形如 `zvec-grep-rebuild-<hex>`）。三个后果：

- **模型侧能看见。** 官方 `job_list` / `job_output` / `job_kill` 列得出这次重建（退出码与信号走 `detail`，与宿主 bash 工具同形）；输出走官方 pull source；面板关着时，环形缓冲也照常前进。
- **未拥有 ⇒ 对全部会话可见**——采用官方注册表的已知且被接受的暴露面，要收回只有回滚换装一条路。`status` 读取接口仍只认本包侧表。
- **多了两个状态词**：`stopping`（取消已发出、未落定——按仍在跑显示）与 `failed`（注册表侧判定，带专门文案）。
- 输出环形缓冲按 **UTF-8 字节**留存（实测宿主默认 262144），卡片的尾窗按 **UTF-16 码元**计——中文输出的窗比换装前小约 1/3。「已截断」环形缓冲裁掉了头部；「缓冲区溢出」指字节真丢了。超时说明与沙箱事实在投影时合成、不进环形缓冲；注册表被重载时轮询把 unknown job 折成拒绝结果，不抛穿。

## <img src="https://api.iconify.design/lucide/lock.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 数据与隐私

| 规则 | 内容 |
| --- | --- |
| 写盘 | 仅在插件自启认领时写一个 token 文件：`<ZVEC_GREP_HOME 或 ~/.zvec-grep>/dsh-zvec-grep.token`（0600），停掉由本插件拉起的 daemon 且成功后删除。凭据加载只读既有文件，不创建或覆盖外部 token。写到磁盘的其余形状归 zg：检索根下的 `.zvec-grep/` 索引目录、全局 home `~/.zvec-grep`（config/锁/模型）与 embedding 权重缓存；宿主数据目录里什么都不落 |
| 本包读什么 | 索引探测：一次存在性检查加读一次清单 |
| 网络 | 只有 zg 按 hfEndpoint 下载 embedding 权重。远程 embedding 默认关闭、属部署决定 |
| 密钥排除 | 默认排除、大小写不敏感、且排在你的路径规则之后：`*.pem` / `*.key` / `*.p12` / `*.pfx` / `*.keystore` / `*.jks` / `*.ppk` / `id_rsa*` / `id_ed25519*`（excludeSecrets=false 可关）。**无扩展名**的密钥文件不覆盖——走 ignoreFiles 声明 |
| 隐藏文件 | 默认不收；ignore 文件默认生效（noIgnore 可关） |
| 回显 | 有界：stdout 超限截尾；stderr 尾部 400 字符一并回显。stderr 只丢弃认得的索引进度——退化提示、锁冲突与任何没认出来的警告一律保留；`Indexing complete` 按整行相等匹配，部分失败的那句变体不会被吞 |
| 重建路径 | 模型侧 `zg_index`（rebuild=true、confirm=true）或卡片按钮；删除是 `zg_index` drop=true。卸载时侧表回收、在跑的作业经注册表 kill |

## <img src="https://api.iconify.design/lucide/triangle-alert.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 已知边界

- **Windows 宿主已支持**：盘符/UNC root 与 `pwsh` 命令转义；确切边界见「支持面」一节。
- **无扩展名的密钥文件**不在排除规则覆盖内；`id_rsa*` / `id_ed25519*` 只覆盖 OpenSSH 默认命名。
- **未拥有的重建作业对全部会话可见**——官方作业注册表的被接受暴露面。
- **中文输出窗缩小约三分之一**——官方的环形缓冲按 UTF-8 字节、卡片按 UTF-16 码元的代价。
- **没有 `Code:` 行的 zg 失败无法按码归因**；这种回显带「可加 `--debug` 复跑」的指引（不默认带 `--debug`，它会撑爆给模型读的有界回显）。
- **穷举检索不发放配额、也不产出语义结论**；每次自动改道都带前置声明。
- **确认开关有三处死路**（never 审批预设、委派子代理、无 approval 服务）——写在设置项一节，不藏着。

## <img src="https://api.iconify.design/lucide/circle-help.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 常见问题

| 问题 | 回答 |
| --- | --- |
| grep/rg 被拒且提示「尚未执行过 zg_search」 | 这是 search-first 检查，先 zg_search；配额用尽或过期同理，换个更准的 query 重搜续上，不必关插件。 |
| 检索超时 | 默认 `--refresh wait` 同步刷新索引；用 globs/fileTypes 缩小范围、调小 limit，或起守护进程——直连模式每次冷加载 embedding 模型，那才是预算给到 5 分钟的原因。 |
| 报错「zg 索引锁正被其他操作占用（operation: …）」 | 占锁方不是重建（常见是增量刷新），这一条命令不为它等待——那类操作可能跑很久，排队等于无界挂起。稍后重试，或等它落定后再查；只有重建占锁走自动等待重试。zg 的原始失败文本随行，可核对是哪一把锁。 |
| 重建被拒「root 不在观测白名单内」 | 该目录不是本 daemon 观测到的会话工作目录。先在那里起会话；对某次 `zg_*` 调用的显式 root 批准不会把它加入重建白名单。 |
| 卡片显示重建失败而 zg 看着像跑完了 | 成功判据是 completed 且 exit 0——exit 127（zg 没装）也落在 completed，看输出尾部。 |
| 从未建索引的 root | zg_search 明确报错；建索引只在明确请求时由 zg_index 做。 |
| 换了 embedding 却搜不到语义结果 | 切换 embedding 必须 rebuild=true 重建后才生效。 |

## <img src="https://api.iconify.design/lucide/wrench.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 开发

```sh
pnpm install
pnpm run check   # check:pre（门禁，只要源码）→ 两个 bundle 构建 → 带覆盖率的测试 → check:post（覆盖率、装配）
pnpm run check:ci  # 同一条链去掉末尾 check:post —— CI 跑的就是这条；本地装配证据由 record --live 现取现写
```

- CI 在 ubuntu / Windows 两格跑 `check:ci`（恰等于 `check` 去掉 `check:post`）；覆盖率门与装配冒烟只在本地 `check`。root 判据与命令行转义分别覆盖 POSIX 与 Windows，win32 夹具在任意宿主上跑。
- 测试分三层：`test/*.test.ts`（单测 + mock 宿主上下文）、`test/integration/*`（真宿主服务，经 `ctx.tools.execute()` / 真 `fetch` 驱动）、`test/e2e/zg-cli.test.ts`（无插件无替身——构造出的命令行直喂**真 zg CLI**）。宿主契约的缺陷出在中间层：mock 上下文只会同意本包已经相信的事。
- `test/integration/*` 与 `test/e2e/zg-cli.test.ts` 要 PATH 上有真 `zg`。`test/zg-available.ts` 会真跑一次 `zg --version` 并要求不低于 0.3.1——只判 `existsSync` 不够：垫片在、目标二进制缺时它照样「存在」，实际退 126。探针不通过时由 vitest 配置层在求值期把那两层整片移出收集面并当场说明，单元层照跑。CI 装了钉版的 `zg`（`ZG_VERSION`，见 `.github/workflows/ci.yml`），所以那两层在 CI 里是真跑。
- 覆盖率四项 **100%**，分母是选进来的文件（`host.ts` + `lib/**`，以及卡片侧两个可单测源文件 `src/ui-messages.ts` / `src/rebuild-reader.ts`）；只有纯浏览器入口 `src/client-entry.ts` 在分母外，经 bundle 覆盖。
- `host.js` / `client.js` 不入库；`prepare` / `prepack` 现产，两条测试拿磁盘产物与内存构建逐字节比。发布物不手改。
- manifest 门（`test/publish-manifest.test.ts`）守发布清单：入口目标被 `files` 覆盖、无状态 dsh 工具放 `dependencies`、共享实例宿主包放 `peerDependencies`、`dsh-*` 精确钉、产物无本机路径。`test/dist-size.test.ts` 设体积预算，`test/readme-parity.test.ts` 钉两份 README 的结构对等。

## 反馈

欢迎提 issue 和 PR：[https://github.com/JayYuen666/dsh-zvec-grep/issues](https://github.com/JayYuen666/dsh-zvec-grep/issues)。

插件启动失败时，请附上 dsh 宿主版本、profile 安装形态和浏览器控制台原文。`missed the module table` 这一行尤其有用：它能直接说明 shared 客户端供应行有没有被物化。

## <img src="https://api.iconify.design/lucide/scale.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> 许可

MIT，见 [LICENSE](LICENSE)。源码在 [github.com/JayYuen666/dsh-zvec-grep](https://github.com/JayYuen666/dsh-zvec-grep)。问题请提到那个仓库的 issue tracker。

本插件驱动的 `zg` CLI 属上游 `@zvec/zvec-grep`，许可 **Apache-2.0**。本包不含上游源码、不随包附其许可文本；若把两者放在一起再分发，请按各自许可分别保留完整声明。这条边界记录在 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。
