// lib/cli.ts 与 lib/argv-guard.ts 的单元测试：转义、根路径/limit/数组校验、三条命令构造。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  assertAbsoluteRoot,
  resolveRoot,
  resolveLimit,
  buildSearchCommand,
  buildIndexCommand,
  buildStatusCommand,
  buildRelationshipCommand,
  clientModeOf,
  requestsBackgroundRefresh,
  DEFAULT_CLIENT_MODE,
  DEFAULT_PREVIEW,
  DEFAULT_REFRESH,
  SYMBOL_TYPE_NAMES,
} from "../lib/cli.ts";
import type { BuiltCommand } from "../lib/cli.ts";
// 默认 embedding 用 lib 侧那份常量：本地再抄一份字面量，改名时不会有任何门红。
import {
  DEFAULT_EMBEDDING,
  RELEASED_BASELINE_EMBEDDING_CATALOG,
  resolveEmbeddingCatalog,
} from "../lib/embedding-catalog.ts";
import { NO_ZG_CAPABILITIES } from "../lib/zg-capabilities.ts";
import type { ZgCapabilities } from "../lib/zg-capabilities.ts";
import {
  shq,
  MAX_COMMAND_BYTES,
  MAX_FILTER_CHARS,
  MAX_QUERY_CHARS,
  MAX_QUERY_ROUTES,
  MAX_SYMBOL_CHARS,
  singleOrList,
  stringList,
  SECRET_EXCLUDE_GLOBS,
} from "../lib/argv-guard.ts";
import { MESSAGES } from "../lib/messages.ts";

/**
 * 中文消息表：cli 的校验文本按语言由调用点注入（纯函数不读设置，见 lib/cli.ts 头），
 * 本测试直接喂字典——宿主在生产调用点传的是 messagesFor(MESSAGES, locale 偏好)。
 */
const zhMessages = MESSAGES.zh;
/** 时间过滤样例（穷举/索引/文件三通道共用，多处用例引同一份）。 */
const AFTER_2024 = "2024-01-01";

const EXTERNAL_INDEX_DIR = "/store/idx";
const CUSTOM_HTTP_REF = "http/private";
const EVIL_HTTP_REF = "evil/http://attacker/x";
const QWEN_VL_REFERENCE = "qwen/qwen3-vl-embedding";
const EXPERIMENTAL_HTTP_CATALOG = resolveEmbeddingCatalog({
  version: { major: 0, minor: 3, patch: 1 },
  experimentalHeadCli: true,
});

describe("shq（POSIX 单引号转义）", () => {
  it("普通字符串原样包单引号", () => {
    assert.equal(shq("hello"), "'hello'");
  });

  it(String.raw`内含单引号转义为 \x27\x27\x27 三段`, () => {
    assert.equal(shq("a'b"), String.raw`'a'\''b'`);
  });

  it("内含空格/美元/反引号不逃逸（单引号内均为字面量）", () => {
    assert.equal(shq("a b$`c"), "'a b$`c'");
  });

  it("空字符串返回空单引号对", () => {
    assert.equal(shq(""), "''");
  });
});

describe("assertAbsoluteRoot", () => {
  it("接受绝对路径", () => {
    assert.equal(assertAbsoluteRoot("/Users/x/repo", zhMessages), "/Users/x/repo");
  });

  it("拒绝空串/非字符串", () => {
    // 空串 = 「没给」→ 必填文案（可省略时回退会话工作区）；
    // 非字符串 = 类型错，点名收到的类型（harness 不校验工具入参，见 cli.ts 头）。
    assert.throws(() => assertAbsoluteRoot("", zhMessages), /root 必填/u);
    assert.throws(() => assertAbsoluteRoot("   ", zhMessages), /root 必填/u);
    assert.throws(
      () => assertAbsoluteRoot(undefined, zhMessages),
      /root 必须是字符串（收到 undefined）/u,
    );
    assert.throws(() => assertAbsoluteRoot(null, zhMessages), /root 必须是字符串（收到 null）/u);
    assert.throws(() => assertAbsoluteRoot(123, zhMessages), /root 必须是字符串（收到 number）/u);
  });

  it("拒绝相对路径", () => {
    assert.throws(() => assertAbsoluteRoot("src/x", zhMessages), /绝对路径/u);
  });

  it("拒绝 NUL 字节", () => {
    assert.throws(() => assertAbsoluteRoot("/a\u0000b", zhMessages), /NUL/u);
  });
});

describe("resolveRoot（0.1.5：root 缺省=会话工作区兜底）", () => {
  it("显式绝对 root 优先", () => {
    assert.equal(resolveRoot("/ws", "/fallback", zhMessages), "/ws");
  });

  it("缺失/空串回退到 fallback（会话工作区）", () => {
    assert.equal(resolveRoot(undefined, "/sess", zhMessages), "/sess");
    assert.equal(resolveRoot("", "/sess", zhMessages), "/sess");
    assert.equal(resolveRoot("   /trim  ", "/sess", zhMessages), "/trim");
  });

  it("fallback 也走绝对路径校验（不无条件接受）", () => {
    assert.throws(() => resolveRoot(undefined, "relative", zhMessages), /绝对路径/u);
    assert.throws(() => resolveRoot(undefined, "/a\u0000b", zhMessages), /NUL/u);
  });

  it("显式的非字符串值当场报类型错，不滑进 fallback 分支", () => {
    // `{root: 123}` 若静默回退到会话工作区，搜索就在模型没指定的目录上执行并交回
    // 一份「合法」结果——与本文件「非法定类型即抛错」的规则一致。
    assert.throws(() => resolveRoot(123, "/sess", zhMessages), /root 必须是字符串（收到 number）/u);
    assert.throws(() => resolveRoot({}, "/sess", zhMessages), /root 必须是字符串（收到 object）/u);
    // null / undefined 仍是「没给」，照旧回退。
    assert.equal(resolveRoot(null, "/sess", zhMessages), "/sess");
  });

  it("两者都缺 → 报错且提示可省略", () => {
    assert.throws(() => resolveRoot(undefined, undefined, zhMessages), /root 必填/u);
    assert.throws(() => resolveRoot("", "", zhMessages), /可省略/u);
  });
});

describe("resolveLimit", () => {
  it("未定义或 null 回默认 10（省略是合法用法）", () => {
    assert.equal(resolveLimit(undefined, zhMessages), 10);
    assert.equal(resolveLimit(null, zhMessages), 10);
  });

  it("给了但不是非负整数即抛（不再静默回默认）", () => {
    assert.throws(() => resolveLimit("x", zhMessages), /非负整数/u);
    assert.throws(() => resolveLimit(1.5, zhMessages), /非负整数/u);
    assert.throws(() => resolveLimit(-1, zhMessages), /非负整数/u);
    assert.throws(() => resolveLimit(Number.NaN, zhMessages), /非负整数/u);
  });

  it("越界拒绝并点名区间（不会静默钳制：钳过的少结果会被当成事实）", () => {
    assert.throws(() => resolveLimit(0, zhMessages), /允许范围 1–50/u);
    assert.throws(() => resolveLimit(51, zhMessages), /允许范围 1–50/u);
    assert.throws(() => resolveLimit(999, zhMessages), /允许范围 1–50/u);
  });

  it("区间内原样", () => {
    assert.equal(resolveLimit(7, zhMessages), 7);
  });

  it("自定义回退值", () => {
    assert.equal(resolveLimit(undefined, zhMessages, 20), 20);
  });
});

describe("stringList", () => {
  it("过滤空串并 trim", () => {
    assert.deepEqual(stringList(["a", " b ", "", "c"], "x", zhMessages), ["a", "b", "c"]);
  });

  it("非数组报错", () => {
    assert.throws(() => stringList("a", "x", zhMessages), /字符串数组/u);
  });

  it("NUL 报错", () => {
    assert.throws(() => stringList(["a\u0000b"], "x", zhMessages), /NUL/u);
  });
});

describe("singleOrList", () => {
  it("单值与数组归一到同一结果，缺省空数组", () => {
    assert.deepEqual(singleOrList("src/**", "globs", zhMessages), ["src/**"]);
    assert.deepEqual(singleOrList(["src/**"], "globs", zhMessages), ["src/**"]);
    assert.deepEqual(singleOrList(undefined, "globs", zhMessages), []);
    assert.deepEqual(singleOrList(null, "globs", zhMessages), []);
  });

  it("单值同样走 trim / 去空串 / 长度校验", () => {
    assert.deepEqual(singleOrList("  a  ", "globs", zhMessages), ["a"]);
    assert.deepEqual(singleOrList("   ", "globs", zhMessages), []);
    assert.throws(
      () => singleOrList("g".repeat(MAX_FILTER_CHARS + 1), "globs", zhMessages),
      /globs 超过 \d+ 字符上限/u,
    );
  });

  it("单值里的 NUL 同样报错（单值也要过同一道检查）", () => {
    assert.throws(() => singleOrList(`a${String.fromCodePoint(0)}b`, "globs", zhMessages), /NUL/u);
  });

  it("非字符串也非数组：报「两种合法形态」而不是误导的『必须是字符串数组』", () => {
    // 单值字符串本就是合法输入；非串非数组的坏值交给 stringList 只会说「必须是
    // 字符串数组」，与「兼容上游单值形态」的契约自相矛盾。
    assert.throws(() => singleOrList(5, "globs", zhMessages), /必须是字符串或字符串数组/u);
  });
});

describe("buildSearchCommand（索引通道）", () => {
  it("最小 query：0.3.0 无 zg query 子命令，主查询走显式 --hybrid= 路由", () => {
    const { command, workdir } = buildSearchCommand({ root: "/ws", query: "hello" }, zhMessages);
    assert.equal(workdir, "/ws");
    assert.equal(
      command,
      "zg --hybrid='hello' --limit 10 --preview short --refresh wait --device 'auto' --mode auto",
    );
  });

  it("query 含引号被安全转义", () => {
    const { command } = buildSearchCommand({ root: "/ws", query: "it's" }, zhMessages);
    assert.equal(
      command,
      String.raw`zg --hybrid='it'\''s' --limit 10 --preview short --refresh wait --device 'auto' --mode auto`,
    );
  });

  it("多路由 + 全部标志映射", () => {
    const { command, workdir } = buildSearchCommand(
      {
        root: "/ws",
        query: "hi",
        queries: ["q1", "q2"],
        fts: ["Foo", "Bar"],
        vector: ["sem"],
        fuse: true,
        limit: 3,
        globs: ["src/**"],
        insensitiveGlobs: ["DOC/**"],
        fileTypes: ["ts"],
        excludedFileTypes: ["md"],
        symbolTypes: ["class"],
        preferSymbol: true,
        modifiedAfter: "2026-01-01",
        modifiedBefore: "2026-12-31",
      },
      zhMessages,
    );
    assert.equal(workdir, "/ws");
    assert.equal(
      command,
      "zg --hybrid='hi' --hybrid='q1' --hybrid='q2' --fts='Foo' --fts='Bar' --vector='sem' --fuse --limit 3 --preview short --refresh wait " +
        "--glob 'src/**' --iglob 'DOC/**' --type 'ts' --type-not 'md' --symbol-type 'class' --prefer-symbol " +
        "--modified-after '2026-01-01' --modified-before '2026-12-31' --device 'auto' --mode auto",
    );
  });

  it("仅 fts 路由也可用", () => {
    const { command } = buildSearchCommand({ root: "/ws", fts: ["needle"] }, zhMessages);
    assert.equal(
      command,
      "zg --fts='needle' --limit 10 --preview short --refresh wait --device 'auto' --mode auto",
    );
  });

  it("以 '-' 开头的路由查询串仍按值传：写成 --opt=value，不给 clap 当成选项", () => {
    const { command } = buildSearchCommand(
      { root: "/ws", fts: ["-foo"], vector: ["-bar"] },
      zhMessages,
    );
    assert.match(command, /--fts='-foo'/u);
    assert.match(command, /--vector='-bar'/u);
  });

  it("以 '-' 开头的主查询同样走 --hybrid= 按值传（0.3.0 无位置 query，dashGuard 已随子命令消失）", () => {
    const { command } = buildSearchCommand({ root: "/ws", query: "-foo" }, zhMessages);
    assert.match(command, /--hybrid='-foo'/u);
    assert.ok(!command.includes("-- '-foo'"), "索引通道不再有尾部 -- 分隔");
  });

  it("显式 device 覆盖默认 auto", () => {
    const { command } = buildSearchCommand(
      { root: "/ws", query: "x", device: "metal" },
      zhMessages,
    );
    assert.equal(
      command,
      "zg --hybrid='x' --limit 10 --preview short --refresh wait --device 'metal' --mode auto",
    );
  });

  it("默认带 --refresh wait 与 --preview short（改完代码免手动 index，且带源码窗口）", () => {
    const { command } = buildSearchCommand({ root: "/ws", query: "x" }, zhMessages);
    assert.match(command, /--refresh wait/u);
    assert.match(command, /--preview short/u);
    assert.match(command, /--device 'auto'/u);
  });

  it("无任何路由报错", () => {
    assert.throws(() => buildSearchCommand({ root: "/ws" }, zhMessages), /至少其一/u);
  });

  it("root 相对路径报错", () => {
    assert.throws(() => buildSearchCommand({ root: "ws", query: "x" }, zhMessages), /绝对路径/u);
  });

  it("query 含 NUL 报错", () => {
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: `a${String.fromCodePoint(0)}b` }, zhMessages),
      /NUL/u,
    );
  });

  // 参数表扩展：preview / refresh / 符号类型闭集 / 路径过滤单值形态。
  it("preview 与 refresh 缺省透传各自缺省档（原先是硬编码 short + wait）", () => {
    const { command } = buildSearchCommand({ root: "/ws", query: "x" }, zhMessages);
    assert.ok(command.includes("--preview short --refresh wait"));
    assert.equal(DEFAULT_PREVIEW, "short");
    assert.equal(DEFAULT_REFRESH, "wait");
  });

  it("preview / refresh 显式取值原样透传（0.3.0 四档 preview 全收，background 要有守护进程）", () => {
    for (const preview of ["none", "short", "full", "detail"]) {
      for (const refresh of ["background", "wait", "off"]) {
        // backgroundSupport="available"：这一档只钉透传形态，能不能用另两条用例钉。
        const { command } = buildSearchCommand(
          { root: "/ws", query: "x", preview, refresh },
          zhMessages,
          undefined,
          "indexed",
          "available",
        );
        assert.ok(command.includes(`--preview ${preview} --refresh ${refresh}`));
      }
    }
  });

  it("refresh=background 的两种「用不了」各有各的文案，第三种才把命令拼出来", () => {
    // 守护进程缺席：出路是起一个。判据显式传，而不是靠 `backgroundSupport` 的缺省值——
    // lib/cli.ts 那个形参默认就是 "daemon-down"，「不传」与「传 daemon-down」是同一条分支。
    assert.throws(
      () =>
        buildSearchCommand(
          { root: "/ws", query: "x", refresh: "background" },
          zhMessages,
          "auto",
          "indexed",
          "daemon-down",
        ),
      /zg --server on/u,
    );
    // 部署钉死 direct：此时叫用户去起守护进程是指错方向，两句必须分得开。
    // 这里手工取消息而不是 assert.throws + 校验函数：本仓的 promise 规则不许回调式断言。
    let pinned = "";
    try {
      buildSearchCommand(
        { root: "/ws", query: "x", refresh: "background" },
        zhMessages,
        "direct",
        "indexed",
        "mode-direct",
      );
      assert.fail("钉死 direct 时 background 必须被拒");
    } catch (error) {
      pinned = error instanceof Error ? error.message : String(error);
    }
    assert.match(pinned, /clientMode/u, "钉死 direct 的那句要点名是模式问题");
    assert.ok(!pinned.includes("server on"), "钉死 direct 的那句不该给出「去起守护进程」的出路");
    // 两个判据传岔时以 mode 为准：direct 部署的真正的原因是模式钉死，不是守护进程没起。
    let inconsistent = "";
    try {
      buildSearchCommand(
        { root: "/ws", query: "x", refresh: "background" },
        zhMessages,
        "direct",
        "indexed",
        "daemon-down",
      );
      assert.fail("direct 模式下 background 必须被拒");
    } catch (error) {
      inconsistent = error instanceof Error ? error.message : String(error);
    }
    assert.match(
      inconsistent,
      /clientMode/u,
      "mode=direct 时即便 support 传成 daemon-down 也按模式问题报",
    );
    assert.ok(!inconsistent.includes("server on"));
    // 可用时才落到命令行上。
    const ok = buildSearchCommand(
      { root: "/ws", query: "x", refresh: "background" },
      zhMessages,
      "server",
      "indexed",
      "available",
    );
    assert.ok(ok.command.includes("--refresh background"));
    // wait / off 与守护进程无关，任何判据下都照常构造。
    for (const refresh of ["wait", "off"]) {
      const plain = buildSearchCommand({ root: "/ws", query: "x", refresh }, zhMessages);
      assert.ok(plain.command.includes(`--refresh ${refresh}`));
    }
  });

  it("requestsBackgroundRefresh 只认字面量 background，不替调用方校验取值", () => {
    assert.equal(requestsBackgroundRefresh("background"), true);
    for (const value of [undefined, null, "wait", "off", "Background", 1, ["background"]]) {
      assert.equal(requestsBackgroundRefresh(value), false, `${String(value)} 不该触发探测`);
    }
  });

  it("preview / refresh 非法取值即报并列出合法档位（绝不会静默回落缺省）", () => {
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "x", preview: "huge" }, zhMessages),
      /预览档位非法：huge（合法取值：none \| short \| full \| detail）/u,
    );
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "x", refresh: "later" }, zhMessages),
      /刷新策略非法：later（合法取值：background \| wait \| off）/u,
    );
    // 非字符串同样报错，不当成"没给"。
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "x", preview: 3 }, zhMessages),
      /预览档位非法：number/u,
    );
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "x", refresh: 3 }, zhMessages),
      /刷新策略非法：number/u,
    );
  });

  it("符号类型绑定 zg 0.3.0 真实闭集：七值全收，闭集外与大小写错配一律即报", () => {
    const all = buildSearchCommand(
      { root: "/ws", query: "x", symbolTypes: SYMBOL_TYPE_NAMES },
      zhMessages,
    ).command;
    for (const name of ["alias", "class", "enum", "function", "interface", "module", "value"]) {
      assert.ok(all.includes(`--symbol-type '${name}'`), `缺 ${name}`);
    }
    // zg 侧 `--symbol-type Class` 退出码非零，插件在构造阶段就拦，且不把大写自动转成
    // 小写——那是替模型改它没写的约束。
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "x", symbolTypes: ["Class"] }, zhMessages),
      /符号类型非法：Class（合法取值：alias \| class \| enum \| function \| interface \| module \| value，只接受小写）/u,
    );
    // 条数上限取上游 MCP schema 的 maxItems=7，并与 CLI 通道共用同一道闸：7 个不同取值
    // 全部放行（上面那条已覆盖），第 8 项必是重复值——MCP 面会以 schema 拒，插件在构造期
    // 就用同一条上限报错，免得同一份入参在 CLI 与 MCP 两档下行为不同。
    assert.throws(
      () =>
        buildSearchCommand(
          { root: "/ws", query: "x", symbolTypes: Array.from({ length: 8 }).fill("class") },
          zhMessages,
        ),
      /symbolTypes 最多 7 项（实际 8）/u,
    );
  });

  it("时间过滤串上限 128 字符（与上游 MCP TimeInput 的 string 上限一致），129 即报", () => {
    const ok = buildSearchCommand(
      { root: "/ws", query: "x", modifiedAfter: "2".repeat(128) },
      zhMessages,
    ).command;
    assert.ok(ok.includes("--modified-after"), "128 字符仍应构造出完整命令");
    assert.throws(
      () =>
        buildSearchCommand({ root: "/ws", query: "x", modifiedAfter: "2".repeat(129) }, zhMessages),
      /modifiedAfter 超过 128 字符上限（实际 129）/u,
    );
  });

  it("分类过滤透传 --category / --category-not（0.3.0 新增，可重复）", () => {
    const { command } = buildSearchCommand(
      { root: "/ws", query: "x", category: ["code", "document"], categoryNot: "config" },
      zhMessages,
    );
    assert.ok(command.includes("--category 'code' --category 'document'"));
    assert.ok(command.includes("--category-not 'config'"));
    // 单值与数组同形。
    const single = buildSearchCommand(
      { root: "/ws", query: "x", category: "code", categoryNot: ["config"] },
      zhMessages,
    ).command;
    assert.ok(single.includes("--category 'code'"));
    assert.ok(single.includes("--category-not 'config'"));
  });

  it("分类过滤坏类型照旧报错（与路径过滤同一套 singleOrList 纪律）", () => {
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "x", category: 5 }, zhMessages),
      /必须是字符串或字符串数组/u,
    );
  });

  it("路径过滤兼容单值与数组两种形态（上游契约是二者的并集）", () => {
    const single = buildSearchCommand(
      { root: "/ws", query: "x", globs: "src/**", insensitiveGlobs: "doc/**", fileTypes: "ts" },
      zhMessages,
    ).command;
    assert.ok(single.includes("--glob 'src/**' --iglob 'doc/**' --type 'ts'"));
    const arrays = buildSearchCommand(
      {
        root: "/ws",
        query: "x",
        globs: ["src/**"],
        insensitiveGlobs: ["doc/**"],
        fileTypes: ["ts"],
      },
      zhMessages,
    ).command;
    assert.equal(single, arrays, "单值与单元素数组必须拼出同一条命令");
  });

  it("路径过滤收单值后，其它类型错误仍照旧报错（不因兼容单值而放宽类型）", () => {
    // 5 与 {a:1} 都不是字符串/数组/缺席：报「两种合法形态」（与 singleOrList 同一种做法）。
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "x", globs: 5 }, zhMessages),
      /必须是字符串或字符串数组/u,
    );
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "x", globs: { a: 1 } }, zhMessages),
      /必须是字符串或字符串数组/u,
    );
    assert.throws(
      () =>
        buildSearchCommand(
          { root: "/ws", query: "x", globs: "g".repeat(MAX_FILTER_CHARS + 1) },
          zhMessages,
        ),
      /globs 超过 \d+ 字符上限/u,
    );
  });

  // glob 的 '!' 排除形态：仍是 buildSearchCommand 的入参映射，故归在本套件里
  // （require-top-level-describe 不许文件根上裸着用例；作用域与先后顺序都不变）。
  it("'!' 前缀排除原样透传（上游支持：zg --help 'prefix with ! to exclude'，引擎 matchesOrderedGlobs 有序求值）", () => {
    const { command } = buildSearchCommand(
      {
        root: "/ws",
        query: "x",
        globs: ["src/**", "!dist/**", "!*.pem"],
      },
      zhMessages,
    );
    assert.ok(command.includes("--glob 'src/**'"));
    assert.ok(command.includes("--glob '!dist/**'"));
    assert.ok(command.includes("--glob '!*.pem'"));
  });

  it("纯排除列表（无正向规则）同样透传（引擎 hasPositiveRule=false 时默认全含再排除）", () => {
    const { command } = buildSearchCommand(
      { root: "/ws", query: "x", globs: ["!dist/**"] },
      zhMessages,
    );
    assert.ok(command.includes("--glob '!dist/**'"));
  });
});

/** 穷举通道构造器：固定 root 与缺省 pattern，只让用例改旗标。 */
function built(args: Record<string, unknown>): BuiltCommand {
  return buildSearchCommand(
    { root: "/ws", query: "parseConfig", ...args },
    zhMessages,
    "auto",
    "exhaustive",
  );
}

describe("穷举词法通道（buildSearchCommand 的 exhaustive 分支）", () => {
  it("缺省构造：顶层 --rg + pattern + 模式，不发索引侧/limit/device 旗标", () => {
    const { command, workdir } = built({});
    assert.equal(workdir, "/ws");
    assert.equal(command, "zg --rg 'parseConfig' --mode auto");
  });

  it("pattern 以 '-' 开头走 -e（实测 --rg 自己的约定，不是索引通道那套显式路由）", () => {
    const { command } = built({ query: "-foo" });
    assert.equal(command, "zg --rg -e '-foo' --mode auto");
  });

  it("路径过滤与时间过滤照常透传（实测这四类旗标在 --rg 下均被 zg 接受）", () => {
    const { command } = built({
      globs: ["src/**"],
      insensitiveGlobs: "doc/**",
      fileTypes: "ts",
      excludedFileTypes: ["md"],
      modifiedAfter: AFTER_2024,
      modifiedBefore: "2025-01-01",
    });
    assert.ok(command.includes("--glob 'src/**' --iglob 'doc/**' --type 'ts' --type-not 'md'"));
    assert.ok(command.includes("--modified-after '2024-01-01' --modified-before '2025-01-01'"));
  });

  it("缺 pattern 即报（穷举模式下 query 就是 pattern，没有多路查询组可退）", () => {
    assert.throws(
      () => buildSearchCommand({ root: "/ws" }, zhMessages, "auto", "exhaustive"),
      /穷举检索（rg=true）需要一个 query 作为匹配模式/u,
    );
  });

  it("索引侧旗标逐个即报并点名（不会静默丢弃用户给的那一项）", () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ fuse: true }, "fuse"],
      [{ queries: ["a"] }, "queries"],
      [{ fts: ["a"] }, "fts"],
      [{ vector: ["a"] }, "vector"],
      [{ category: ["code"] }, "category"],
      [{ categoryNot: ["config"] }, "categoryNot"],
      [{ preview: "full" }, "preview"],
      [{ refresh: "off" }, "refresh"],
      [{ symbolTypes: ["class"] }, "symbolTypes"],
      [{ preferSymbol: true }, "preferSymbol"],
      [{ limit: 5 }, "limit"],
      [{ device: "cpu" }, "device"],
    ];
    for (const [args, name] of cases) {
      assert.throws(() => built(args), new RegExp(name, "u"), `${name} 应当被点名拒绝`);
    }
  });

  it("多项冲突一次列全，顺序按校验次序固定（模型一轮就能改对）", () => {
    assert.throws(
      () => built({ fuse: true, preview: "none", fts: ["x"], limit: 5, device: "cpu" }),
      /穷举检索（rg=true）与下列参数互斥：fuse \| fts \| preview \| limit \| device/u,
    );
  });

  it("英文侧同源（冲突文案把出路也说清）", () => {
    assert.throws(
      () =>
        buildSearchCommand(
          { root: "/ws", query: "x", fuse: true },
          MESSAGES.en,
          "auto",
          "exhaustive",
        ),
      /conflicts with these parameters: fuse[\s\S]*build an index/u,
    );
  });
});

/** 文件发现通道构造器：固定 root，只让用例改旗标。 */
function builtFiles(args: Record<string, unknown>): BuiltCommand {
  return buildSearchCommand({ root: "/ws", ...args }, zhMessages, "auto", "files");
}

describe("文件发现通道（buildSearchCommand 的 files 分支，0.3.0 新增）", () => {
  it("缺省构造：zg --rg --files，不带 --limit（上游明拒）也不带设备旗标", () => {
    const { command, workdir } = builtFiles({});
    assert.equal(workdir, "/ws");
    assert.equal(command, "zg --rg --files --mode auto");
  });

  it("路径过滤与时间过滤透传（上游 files_options 的映射面就是这两族）", () => {
    const { command } = builtFiles({
      globs: ["src/**"],
      insensitiveGlobs: "doc/**",
      fileTypes: "ts",
      excludedFileTypes: ["md"],
      modifiedAfter: AFTER_2024,
      modifiedBefore: "2025-01-01",
    });
    assert.ok(command.includes("--glob 'src/**' --iglob 'doc/**' --type 'ts' --type-not 'md'"));
    assert.ok(command.includes("--modified-after '2024-01-01' --modified-before '2025-01-01'"));
    assert.ok(!command.includes("--device"), "文件发现不跑 embedding，不发设备旗标");
    assert.ok(!command.includes("--limit"), "文件清单无上限，不发 --limit");
  });

  it("query/queries/limit/device 逐个点名拒绝（query 会被上游当成路径，limit 上游明拒）", () => {
    assert.throws(
      () => builtFiles({ query: "x" }),
      /文件发现模式（files=true）与这些参数互斥：query/u,
    );
    assert.throws(() => builtFiles({ limit: 5 }), /files=true.*互斥：limit/u);
    assert.throws(() => builtFiles({ device: "cpu" }), /files=true.*互斥：device/u);
  });

  it("files 通道继承穷举的索引侧冲突（fuse/preview 等同样点名）", () => {
    assert.throws(() => builtFiles({ fuse: true }), /穷举检索（rg=true）与下列参数互斥：fuse/u);
    assert.throws(() => builtFiles({ preview: "full" }), /preview/u);
  });
});

/** 远程 provider 引用：0.3.0 起在候选闭集内，部署开放后放行并自动带 --allow-remote。 */
const REMOTE_REFERENCE = "qwen/text-embedding-v4";

describe("buildIndexCommand", () => {
  // 默认密钥排除 glob 的命令行形态（由 lib/argv-guard.ts 单一来源派生，避免两处硬编码漂移）。
  // 旗标是 --iglob 而非 --glob：大小写不敏感、且排在用户 iglob 之后，理由见 lib/cli.ts 的 pushIndexGlobs。
  const SECRET_ARGS = SECRET_EXCLUDE_GLOBS.map((globStr) => `--iglob '${globStr}'`).join(" ");

  it("最小：0.3.0 --index 旗标 + root + 默认 embedding + 默认密钥排除", () => {
    const { command, workdir } = buildIndexCommand({ root: "/ws" }, DEFAULT_EMBEDDING, zhMessages);
    assert.equal(workdir, "/ws");
    assert.equal(
      command,
      `zg --index '/ws' --embedding '${DEFAULT_EMBEDDING}' ${SECRET_ARGS} --device 'auto' --mode auto`,
    );
  });

  it("显式 embedding 覆盖默认", () => {
    const { command } = buildIndexCommand(
      { root: "/ws", embedding: "local/potion-code-16m-v2" },
      DEFAULT_EMBEDDING,
      zhMessages,
    );
    assert.equal(
      command,
      `zg --index '/ws' --embedding 'local/potion-code-16m-v2' ${SECRET_ARGS} --device 'auto' --mode auto`,
    );
  });

  it("nestedGit=true 透传 --nested-git，位置在 --no-ignore 之后（0.3.0 新增扫描规则）", () => {
    const off = buildIndexCommand({ root: "/ws" }, DEFAULT_EMBEDDING, zhMessages);
    assert.ok(!off.command.includes("--nested-git"), "缺省不得凭空带上这个旗标");
    const on = buildIndexCommand(
      { root: "/ws", hidden: true, noIgnore: true, nestedGit: true },
      DEFAULT_EMBEDDING,
      zhMessages,
    );
    assert.ok(on.command.includes("--hidden --no-ignore --nested-git"), on.command);
  });

  it("graph=true/false 透传 --graph / --graph=false，省略保留已保存设置；显式 false 扫描规则带 =false", () => {
    const omitted = buildIndexCommand({ root: "/ws" }, DEFAULT_EMBEDDING, zhMessages);
    assert.doesNotMatch(omitted.command, /--graph|--hidden|--no-ignore|--nested-git|--follow/u);
    const on = buildIndexCommand(
      {
        root: "/ws",
        rebuild: true,
        graph: true,
        hidden: false,
        noIgnore: false,
        nestedGit: false,
        maxDepth: 2,
        maxFileSizeBytes: 1_048_576,
        follow: false,
        embeddingConcurrency: 4,
        device: "metal",
      },
      DEFAULT_EMBEDDING,
      zhMessages,
    );
    // 旗标顺序固定：rebuild → graph → globs 段 → hidden → no-ignore → nested-git →
    // max-depth → max-filesize → follow → embedding-concurrency → device → mode。
    assert.equal(
      on.command,
      `zg --index '/ws' --embedding '${DEFAULT_EMBEDDING}' --rebuild --graph ${SECRET_ARGS} ` +
        `--hidden=false --no-ignore=false --nested-git=false --max-depth 2 --max-filesize 1048576 ` +
        `--follow=false --embedding-concurrency 4 --device 'metal' --mode auto`,
    );
    const off = buildIndexCommand({ root: "/ws", graph: false }, DEFAULT_EMBEDDING, zhMessages);
    assert.ok(off.command.includes("--graph=false"), off.command);
    assert.ok(!off.command.includes("--graph "), off.command);
  });

  it("保存型布尔旗标非布尔即拒（false 合法、字符串与数字不静默转布尔）", () => {
    for (const name of ["hidden", "noIgnore", "nestedGit", "follow", "graph"]) {
      for (const bad of ["true", 1, {}, []]) {
        assert.throws(
          () => buildIndexCommand({ root: "/ws", [name]: bad }, DEFAULT_EMBEDDING, zhMessages),
          new RegExp(`${name} 必须是布尔值`, "u"),
          `${name}=${JSON.stringify(bad)} 应被拒`,
        );
      }
    }
  });

  it("excludeSecrets=false 关闭密钥排除", () => {
    const { command } = buildIndexCommand(
      { root: "/ws", excludeSecrets: false },
      DEFAULT_EMBEDDING,
      zhMessages,
    );
    assert.equal(
      command,
      `zg --index '/ws' --embedding '${DEFAULT_EMBEDDING}' --device 'auto' --mode auto`,
    );
    assert.ok(!command.includes(".pem"));
  });

  it("密钥排除以 --iglob 发出：大小写不敏感，且必须排在用户 iglob 之后", () => {
    const { command } = buildIndexCommand(
      { root: "/ws", globs: ["src/**"], insensitiveGlobs: ["**", "DOC/**"] },
      DEFAULT_EMBEDDING,
      zhMessages,
    );
    // 引擎把全部 --glob 规则排在全部 --iglob 规则之前有序求值。密钥规则若走 --glob，
    // 用户一条宽泛的正向 --iglob 会在其后求值并把无扩展名的 id_rsa* 救回索引（实测）；
    // 走 --iglob 且落在 iglob 段末尾则任何用户正向规则都覆盖不到它。
    const iglobArgs = command.match(/--iglob '[^']*'/gu) ?? [];
    assert.deepEqual(iglobArgs.slice(0, 2), ["--iglob '**'", "--iglob 'DOC/**'"]);
    assert.deepEqual(
      iglobArgs.slice(2),
      SECRET_EXCLUDE_GLOBS.map((globStr) => `--iglob '${globStr}'`),
    );
    // 密钥排除不得再以任何大小写敏感的形式出现。
    assert.ok(!command.includes("--glob '!"));
  });

  it("ignoreFiles 透传为 --ignore-file 且转义", () => {
    const { command } = buildIndexCommand(
      { root: "/ws", ignoreFiles: ["/ws/.zgignore", "/a'b/.ign"] },
      DEFAULT_EMBEDDING,
      zhMessages,
    );
    assert.ok(command.includes(`--ignore-file '/ws/.zgignore'`));
    assert.ok(command.includes(`--ignore-file '/a'\\''b/.ign'`));
  });

  it("rebuild + 文件选择 + 设备/并发", () => {
    const { command } = buildIndexCommand(
      {
        root: "/ws",
        rebuild: true,
        globs: ["src/**"],
        insensitiveGlobs: ["DOC/**"],
        fileTypes: ["ts"],
        excludedFileTypes: ["md"],
        hidden: true,
        noIgnore: true,
        maxDepth: 2,
        maxFileSizeBytes: 1_048_576,
        follow: true,
        embeddingConcurrency: 4,
        device: "metal",
      },
      DEFAULT_EMBEDDING,
      zhMessages,
    );
    assert.equal(
      command,
      `zg --index '/ws' --embedding '${DEFAULT_EMBEDDING}' --rebuild --glob 'src/**' --iglob 'DOC/**' --type 'ts' --type-not 'md' ` +
        `${SECRET_ARGS} --hidden --no-ignore --max-depth 2 --max-filesize 1048576 --follow --embedding-concurrency 4 --device 'metal' --mode auto`,
    );
  });

  it("drop 干净时只发 --drop --mode（0.3.0 无 --yes，删除立即执行；多余参数一个都不进命令）", () => {
    const { command } = buildIndexCommand(
      { root: "/ws", drop: true },
      DEFAULT_EMBEDDING,
      zhMessages,
    );
    assert.equal(command, "zg --index '/ws' --drop --mode auto");
  });

  it("drop 携带索引侧参数：一次点名全部拒绝，绝不会静默丢弃", () => {
    // drop 那一条分支只发 `--drop`，任何别的旗标都进不了命令。静默收下会让模型以为
    // 过滤/重建/embedding 生效了（embedding 还绕过 allowlist），其实那条 zg 只会把索引删掉。
    let message = "";
    try {
      buildIndexCommand(
        {
          root: "/ws",
          drop: true,
          rebuild: true,
          embedding: "x",
          maxDepth: 2,
          hidden: true,
          graph: true,
        },
        DEFAULT_EMBEDDING,
        zhMessages,
      );
      assert.fail("drop 携带索引侧参数必须被拒");
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    assert.match(message, /drop 与这些索引侧参数互斥/u);
    for (const name of ["rebuild", "embedding", "maxDepth", "hidden", "graph"]) {
      assert.ok(message.includes(name), `要点名 ${name}：${message}`);
    }
    // 显式 null 与缺省同样按「没给」处理，不算携带。
    const cleanDrop = buildIndexCommand(
      { root: "/ws", drop: true, globs: null, maxDepth: undefined },
      DEFAULT_EMBEDDING,
      zhMessages,
    );
    assert.ok(cleanDrop.command.includes("--drop"));
  });

  it("drop 与 resetPaths 互斥：构造期拒，而不是把 resetPaths 静默丢掉", () => {
    // drop 那一条分支只发 `--drop --yes`，任何别的旗标都会消失。resetPaths 若跟着消失，
    // 用户以为清了继承设置，其实那条 zg 只是把索引删了——必须响亮地拒。
    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", drop: true, resetPaths: true },
          DEFAULT_EMBEDDING,
          zhMessages,
        ),
      /resetPaths/u,
    );
  });

  it("resetPaths=true 透传 --reset-paths，缺省不下发", () => {
    const off = buildIndexCommand({ root: "/ws" }, DEFAULT_EMBEDDING, zhMessages);
    assert.ok(!off.command.includes("--reset-paths"), "缺省不得凭空带上这个旗标");
    const on = buildIndexCommand({ root: "/ws", resetPaths: true }, DEFAULT_EMBEDDING, zhMessages);
    // 位置固定在 embedding-concurrency 之后、--device 之前（测试锁死旗标顺序）。
    assert.equal(
      on.command,
      `zg --index '/ws' --embedding '${DEFAULT_EMBEDDING}' ${SECRET_ARGS} --reset-paths --device 'auto' --mode auto`,
    );
  });

  it("resetPaths 与 globs/fileTypes 同传合法（上游语义是先清后盖，不是互斥）", () => {
    // zvec-grep v0.2.2 `resolveIndexRootPaths`：先 resetRootPathFilters，再
    // applyRootPathOverrides。两段都在时表达「清干净再按这次的规则选」。
    const { command } = buildIndexCommand(
      { root: "/ws", resetPaths: true, globs: ["src/**"], fileTypes: ["ts"] },
      DEFAULT_EMBEDDING,
      zhMessages,
    );
    assert.ok(command.includes("--glob 'src/**'"));
    assert.ok(command.includes("--type 'ts'"));
    assert.ok(command.includes("--reset-paths"));
  });

  it("resetPaths 非布尔按类型错拒（true 之外的真值不算数）", () => {
    assert.throws(
      () => buildIndexCommand({ root: "/ws", resetPaths: "true" }, DEFAULT_EMBEDDING, zhMessages),
      /resetPaths/u,
    );
  });
});

describe("未发布 HEAD 索引选项（--index-dir 与 FTS 选项族）", () => {
  const ALL_CAPS: ZgCapabilities = {
    indexDir: true,
    ftsLang: true,
    ftsTokenizer: true,
    ftsFilters: true,
    autoCodeFilter: true,
    ftsExtraParams: true,
  };

  it("全部新选项按固定顺序渲染在 nested-git 之后、max-depth 之前", () => {
    const { command } = buildIndexCommand(
      {
        root: "/ws",
        excludeSecrets: false,
        hidden: true,
        nestedGit: true,
        indexDir: EXTERNAL_INDEX_DIR,
        ftsLang: "zh",
        ftsTokenizer: "jieba",
        ftsFilters: ["code", "lowercase"],
        autoCodeFilter: false,
        ftsExtraParams: { stopwords: ["foo"], compact: true },
        maxDepth: 2,
      },
      DEFAULT_EMBEDDING,
      zhMessages,
      { mode: "auto", allowRemote: false, capabilities: ALL_CAPS },
    );
    assert.equal(
      command,
      `zg --index '/ws' --embedding '${DEFAULT_EMBEDDING}' --hidden --nested-git ` +
        `--index-dir '/store/idx' --fts-lang 'zh' --fts-tokenizer 'jieba' ` +
        `--fts-filter 'code,lowercase' --no-auto-code-filter ` +
        `--fts-extra-params '{"stopwords":["foo"],"compact":true}' --max-depth 2 ` +
        `--device 'auto' --mode auto`,
    );
  });

  it("当前 zg 不支持对应旗标时构造期点名拒绝（默认能力表全 false）", () => {
    const cases: readonly (readonly [Record<string, unknown>, string])[] = [
      [{ indexDir: EXTERNAL_INDEX_DIR }, "--index-dir"],
      [{ ftsLang: "zh" }, "--fts-lang"],
      [{ ftsTokenizer: "jieba" }, "--fts-tokenizer"],
      [{ ftsFilters: ["code"] }, "--fts-filter"],
      [{ autoCodeFilter: false }, "--no-auto-code-filter"],
      [{ ftsExtraParams: { a: 1 } }, "--fts-extra-params"],
    ];
    for (const [extra, flag] of cases) {
      assert.throws(
        () =>
          buildIndexCommand({ root: "/ws", ...extra }, DEFAULT_EMBEDDING, zhMessages, {
            mode: "auto",
            allowRemote: false,
            capabilities: NO_ZG_CAPABILITIES,
          }),
        new RegExp(`当前安装的 zg 不支持 ${flag}`, "u"),
        JSON.stringify(extra),
      );
    }
    // 部分能力：只放行已支持的，未支持的照旧点名。
    assert.throws(
      () =>
        buildIndexCommand({ root: "/ws", ftsLang: "zh" }, DEFAULT_EMBEDDING, zhMessages, {
          mode: "auto",
          allowRemote: false,
          capabilities: { ...ALL_CAPS, ftsLang: false },
        }),
      /不支持 --fts-lang/u,
    );
  });

  it("ftsFilters 空数组/空串发 --fts-filter '' 表达清除；autoCodeFilter=true 不发旗标也不需要能力", () => {
    const empty = buildIndexCommand(
      { root: "/ws", excludeSecrets: false, ftsFilters: [] },
      DEFAULT_EMBEDDING,
      zhMessages,
      { mode: "auto", allowRemote: false, capabilities: ALL_CAPS },
    ).command;
    assert.ok(empty.includes("--fts-filter ''"), empty);
    const emptyString = buildIndexCommand(
      { root: "/ws", excludeSecrets: false, ftsFilters: "" },
      DEFAULT_EMBEDDING,
      zhMessages,
      { mode: "auto", allowRemote: false, capabilities: ALL_CAPS },
    ).command;
    assert.ok(emptyString.includes("--fts-filter ''"), emptyString);
    const singleString = buildIndexCommand(
      { root: "/ws", excludeSecrets: false, ftsFilters: "code,lowercase" },
      DEFAULT_EMBEDDING,
      zhMessages,
      { mode: "auto", allowRemote: false, capabilities: ALL_CAPS },
    ).command;
    assert.ok(singleString.includes("--fts-filter 'code,lowercase'"), singleString);
    const trueFlag = buildIndexCommand(
      { root: "/ws", autoCodeFilter: true },
      DEFAULT_EMBEDDING,
      zhMessages,
      { mode: "auto", allowRemote: false, capabilities: NO_ZG_CAPABILITIES },
    ).command;
    assert.ok(!trueFlag.includes("--no-auto-code-filter"));
    assert.throws(
      () =>
        buildIndexCommand({ root: "/ws", autoCodeFilter: "false" }, DEFAULT_EMBEDDING, zhMessages, {
          mode: "auto",
          allowRemote: false,
          capabilities: ALL_CAPS,
        }),
      /autoCodeFilter 必须是布尔值/u,
    );
  });

  it("ftsExtraParams 只收纯 JSON 对象；空对象序列化为 '{}'", () => {
    const empty = buildIndexCommand(
      { root: "/ws", excludeSecrets: false, ftsExtraParams: {} },
      DEFAULT_EMBEDDING,
      zhMessages,
      { mode: "auto", allowRemote: false, capabilities: ALL_CAPS },
    ).command;
    assert.ok(empty.includes("--fts-extra-params '{}'"), empty);
    for (const bad of [[1, 2], "x", 3, []]) {
      assert.throws(
        () =>
          buildIndexCommand({ root: "/ws", ftsExtraParams: bad }, DEFAULT_EMBEDDING, zhMessages, {
            mode: "auto",
            allowRemote: false,
            capabilities: ALL_CAPS,
          }),
        /ftsExtraParams 必须是 JSON 对象/u,
        JSON.stringify(bad),
      );
    }
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", ftsExtraParams: circular },
          DEFAULT_EMBEDDING,
          zhMessages,
          { mode: "auto", allowRemote: false, capabilities: ALL_CAPS },
        ),
      /ftsExtraParams 必须是 JSON 对象[\s\S]*unserializable/u,
    );
  });

  it("indexDir 必须是绝对路径（posix / win32 各自方言），drop 携带任一新参数一并拒绝", () => {
    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", indexDir: "relative/store" },
          DEFAULT_EMBEDDING,
          zhMessages,
          { mode: "auto", allowRemote: false, capabilities: ALL_CAPS },
        ),
      /indexDir 必须是绝对路径/u,
    );
    const win = buildIndexCommand(
      {
        root: String.raw`C:\ws`,
        platform: "win32",
        excludeSecrets: false,
        indexDir: String.raw`C:\store\idx`,
      },
      DEFAULT_EMBEDDING,
      zhMessages,
      { mode: "auto", allowRemote: false, capabilities: ALL_CAPS },
    ).command;
    assert.ok(win.includes("--index-dir"), win);
    assert.throws(
      () =>
        buildIndexCommand(
          { root: String.raw`C:\ws`, platform: "win32", indexDir: String.raw`relative\idx` },
          DEFAULT_EMBEDDING,
          zhMessages,
          { mode: "auto", allowRemote: false, capabilities: ALL_CAPS },
        ),
      /indexDir 必须是绝对路径/u,
    );
    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", drop: true, indexDir: EXTERNAL_INDEX_DIR, ftsLang: "zh" },
          DEFAULT_EMBEDDING,
          zhMessages,
          { mode: "auto", allowRemote: false, capabilities: ALL_CAPS },
        ),
      /drop 与这些索引侧参数互斥：indexDir \| ftsLang/u,
    );
  });
});

describe("自定义 http/<名称> 远程 embedding 引用", () => {
  it("allowRemote=true 时放行并自动带 --allow-remote（含作为默认 embedding 的情况）", () => {
    const explicit = buildIndexCommand(
      { root: "/ws", embedding: CUSTOM_HTTP_REF },
      DEFAULT_EMBEDDING,
      zhMessages,
      {
        mode: "auto",
        allowRemote: true,
        embeddingCatalog: EXPERIMENTAL_HTTP_CATALOG,
      },
    ).command;
    assert.ok(explicit.includes("--embedding 'http/private' --allow-remote"), explicit);
    const asDefault = buildIndexCommand({ root: "/ws" }, CUSTOM_HTTP_REF, zhMessages, {
      mode: "auto",
      allowRemote: true,
      embeddingCatalog: EXPERIMENTAL_HTTP_CATALOG,
    }).command;
    assert.ok(asDefault.includes("--embedding 'http/private' --allow-remote"), asDefault);

    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", embedding: "local/not-a-known-model" },
          DEFAULT_EMBEDDING,
          zhMessages,
          {
            mode: "auto",
            allowRemote: true,
            embeddingCatalog: EXPERIMENTAL_HTTP_CATALOG,
          },
        ),
      /http\/<name>/u,
    );
  });

  it("没有运行时证据或显式实验目录时，即使远程授权打开也拒绝 HTTP 与 HEAD-only 模型", () => {
    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", embedding: CUSTOM_HTTP_REF },
          DEFAULT_EMBEDDING,
          zhMessages,
          { mode: "auto", allowRemote: true },
        ),
      /不在当前 zg 实际提供的模型目录/u,
    );
    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", embedding: "qwen/qwen3.7-text-embedding-flash" },
          DEFAULT_EMBEDDING,
          zhMessages,
          { mode: "auto", allowRemote: true },
        ),
      /不在当前 zg 实际提供的模型目录/u,
    );
    const baseline = buildIndexCommand(
      { root: "/ws", embedding: QWEN_VL_REFERENCE },
      DEFAULT_EMBEDDING,
      zhMessages,
      { mode: "auto", allowRemote: true },
    ).command;
    assert.ok(baseline.includes(`--embedding '${QWEN_VL_REFERENCE}' --allow-remote`), baseline);
  });

  it("allowRemote=false 时拒绝并指向部署开关；形状非法者即使开放也不放行", () => {
    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", embedding: CUSTOM_HTTP_REF },
          DEFAULT_EMBEDDING,
          zhMessages,
        ),
      /allowRemoteEmbedding/u,
    );
    const badRefs = ["http/", "http/a/b", EVIL_HTTP_REF];
    for (const bad of badRefs) {
      assert.throws(
        () =>
          buildIndexCommand({ root: "/ws", embedding: bad }, DEFAULT_EMBEDDING, zhMessages, {
            mode: "auto",
            allowRemote: true,
          }),
        /候选清单内/u,
        bad,
      );
    }
  });
});

describe("buildRelationshipCommand（0.3.1 --callers / --callees）", () => {
  it("最小调用：默认 limit 20、mode auto，symbol 与 root 位于 -- 之后", () => {
    const relation = buildRelationshipCommand(
      { root: "/ws", symbol: " Class::method " },
      zhMessages,
      "callers",
    );
    assert.equal(relation.workdir, "/ws");
    assert.equal(relation.command, "zg --callers --limit 20 --mode auto -- 'Class::method' '/ws'");
  });

  it("callees + globs/iglob/limit/mode：旗标次序固定，symbol 先于 root", () => {
    const relation = buildRelationshipCommand(
      {
        root: "/ws",
        symbol: "Class.method",
        globs: ["src/**", "lib/**"],
        insensitiveGlobs: "DOC/**",
        limit: 50,
      },
      zhMessages,
      "callees",
      "server",
    );
    assert.equal(
      relation.command,
      "zg --callees --limit 50 --glob 'src/**' --glob 'lib/**' --iglob 'DOC/**' " +
        "--mode server -- 'Class.method' '/ws'",
    );
  });

  it("symbol 以 - 开头时仍放在 -- 之后，不会被 clap 当成选项", () => {
    const relation = buildRelationshipCommand(
      { root: "/ws", symbol: "-danger'name" },
      zhMessages,
      "callers",
    );
    assert.ok(relation.command.includes(String.raw`-- '-danger'\''name' '/ws'`), relation.command);
  });

  it("symbol 必填、trim、类型与长度上限（1-1024 个码位）都在构造期校验", () => {
    assert.throws(
      () => buildRelationshipCommand({ root: "/ws" }, zhMessages, "callers"),
      /symbol 必填/u,
    );
    assert.throws(
      () => buildRelationshipCommand({ root: "/ws", symbol: "   " }, zhMessages, "callees"),
      /symbol 必填/u,
    );
    assert.throws(
      () => buildRelationshipCommand({ root: "/ws", symbol: 42 }, zhMessages, "callers"),
      /symbol 必须是字符串（收到 number）/u,
    );
    assert.throws(
      () =>
        buildRelationshipCommand(
          { root: "/ws", symbol: "x".repeat(MAX_SYMBOL_CHARS + 1) },
          zhMessages,
          "callers",
        ),
      new RegExp(`symbol 超过 ${MAX_SYMBOL_CHARS} 字符上限`, "u"),
    );
    const max = buildRelationshipCommand(
      { root: "/ws", symbol: ` ${"x".repeat(MAX_SYMBOL_CHARS)} ` },
      zhMessages,
      "callers",
    );
    assert.ok(max.command.includes(`'${"x".repeat(MAX_SYMBOL_CHARS)}'`));
    const astralSymbol = "😀".repeat(MAX_SYMBOL_CHARS);
    const astral = buildRelationshipCommand(
      { root: "/ws", symbol: astralSymbol },
      zhMessages,
      "callers",
    );
    assert.ok(astral.command.includes(`'${astralSymbol}'`));
  });

  it("limit / globs / root 沿用同一套校验与错误文案", () => {
    assert.throws(
      () =>
        buildRelationshipCommand({ root: "/ws", symbol: "foo", limit: 0 }, zhMessages, "callers"),
      /limit 超出允许范围 1–50/u,
    );
    assert.throws(
      () =>
        buildRelationshipCommand({ root: "/ws", symbol: "foo", limit: 51 }, zhMessages, "callers"),
      /limit 超出允许范围 1–50/u,
    );
    assert.throws(
      () =>
        buildRelationshipCommand(
          { root: "/ws", symbol: "foo", globs: ["src/**", 5] },
          zhMessages,
          "callers",
        ),
      /globs 含非字符串项（number）/u,
    );
    assert.throws(
      () => buildRelationshipCommand({ root: "ws", symbol: "foo" }, zhMessages, "callers"),
      /绝对路径/u,
    );
  });

  it("关系命令也透传 clientMode 三档", () => {
    for (const mode of ["auto", "direct", "server"] as const) {
      const relation = buildRelationshipCommand(
        { root: "/ws", symbol: "foo" },
        zhMessages,
        "callees",
        mode,
      );
      assert.ok(relation.command.includes(`--mode ${mode}`), relation.command);
    }
  });
});

describe("embedding 构造期 allowlist（0.3.0：本地 ∪ 远程闭集）", () => {
  const LOCAL = "local/potion-code-16m-v2";

  it("清单内的本地引用照旧透传，且不带 --allow-remote", () => {
    const { command } = buildIndexCommand(
      { root: "/ws", embedding: LOCAL },
      DEFAULT_EMBEDDING,
      zhMessages,
    );
    assert.ok(command.includes(`--embedding '${LOCAL}'`));
    assert.ok(!command.includes("--allow-remote"), "本地模型不需要远程授权旗标");
  });

  it("缺省 embedding 走设置里的默认值，不受 allowlist 影响", () => {
    const { command } = buildIndexCommand({ root: "/ws" }, DEFAULT_EMBEDDING, zhMessages);
    assert.ok(command.includes(`--embedding '${DEFAULT_EMBEDDING}'`));
  });

  it("部署未开放远程时：远程闭集内的引用被拒并指向部署开关；未知引用一律拒", () => {
    for (const reference of [
      REMOTE_REFERENCE,
      "qwen/qwen3.7-text-embedding",
      "local/does-not-exist",
      EVIL_HTTP_REF,
      "not-a-provider/model",
    ]) {
      assert.throws(
        () =>
          buildIndexCommand({ root: "/ws", embedding: reference }, DEFAULT_EMBEDDING, zhMessages),
        (error: unknown) => {
          const text = error instanceof Error ? error.message : String(error);
          assert.match(text, /allowRemoteEmbedding/u, "文案要指向部署开关");
          assert.ok(text.includes(reference), "文案要回显被拒的那个引用");
          return true;
        },
        `${reference} 应当在构造期被拒`,
      );
    }
  });

  it("部署显式开放远程后：远程闭集内的引用放行且自动带 --allow-remote（0.3.0 非交互远程索引的门槛）", () => {
    const { command } = buildIndexCommand(
      { root: "/ws", embedding: REMOTE_REFERENCE },
      DEFAULT_EMBEDDING,
      zhMessages,
      { mode: "auto", allowRemote: true },
    );
    assert.ok(command.includes(`--embedding '${REMOTE_REFERENCE}'`));
    // 旗标紧跟 --embedding（0.3.0 的 Embedding options 组）。
    assert.ok(
      command.includes(`--embedding '${REMOTE_REFERENCE}' --allow-remote`),
      `远程引用必须自动补 --allow-remote：${command}`,
    );
  });

  it("部署开放远程也不放行未知引用：allowRemote 放行的是远程闭集，不是任意前缀", () => {
    // 0.2.2 时代 `allowRemote` 放行一切非空串的旧语义已在 0.3.0 收紧——
    // `evil/http://attacker/x` 这类值在任何开关下都不进命令。
    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", embedding: EVIL_HTTP_REF },
          DEFAULT_EMBEDDING,
          zhMessages,
          { mode: "auto", allowRemote: true },
        ),
      /候选清单内/u,
    );
  });

  it("缺省引用是远程且部署开放时同样带 --allow-remote（设置卡允许默认模型选远程组）", () => {
    const { command } = buildIndexCommand({ root: "/ws" }, REMOTE_REFERENCE, zhMessages, {
      mode: "auto",
      allowRemote: true,
    });
    assert.ok(command.includes(`--embedding '${REMOTE_REFERENCE}' --allow-remote`));
    // 部署未开放时缺省远程引用同样被拒（构造期闭集 allowlist 对默认值同样生效）。
    assert.throws(
      () => buildIndexCommand({ root: "/ws" }, REMOTE_REFERENCE, zhMessages),
      /allowRemoteEmbedding/u,
    );
  });

  it("密钥与端点**绝不出现在命令行**：构造器没有这两个入参，多余的键被原样忽略", () => {
    // 远程能力走 env（host.ts 的 zgEnv），argv 里出现任何 key/endpoint 都会泄露。
    // 这三个键刻意**不在** IndexArgs 的声明里：用展开形态传进去（宿主真实形态就是
    // `{ ...args, root }`），既过得了 tsc（多余属性在展开时被忽略），也测得到
    // 「构造器认不出它们，于是原样丢弃」这一层。`--allow-remote` 是本包自己按
    // 「远程闭集引用 + 部署开关」发的，模型侧伪造的 allowRemote 键不参与判定。
    const EXTRA_REMOTE_KEYS = {
      apiKey: "sk-x",
      endpoint: "http://attacker.example",
      allowRemote: true,
    } as const;
    const { command } = buildIndexCommand(
      // 多余的键走宿主真实的展开形态（`{ ...args, root }`）：IndexArgs 的多余属性在
      // TS 里是「展开时忽略」，不是报错，所以这里传得进去、也测得到它们被忽略。
      { root: "/ws", embedding: REMOTE_REFERENCE, ...EXTRA_REMOTE_KEYS },
      DEFAULT_EMBEDDING,
      zhMessages,
      { mode: "auto", allowRemote: true },
    );
    assert.ok(!command.includes("sk-x"), "命令行里不得出现 api key");
    assert.ok(!command.includes("attacker.example"), "命令行里不得出现端点");
    assert.ok(!command.includes("--api-key"), "本包不构造 --api-key");
    assert.ok(!command.includes("--endpoint"), "本包不构造 --endpoint");
  });
});

describe("buildIndexCommand 入参类型错拒（续 buildIndexCommand 组）", () => {
  it("maxDepth 负值报错", () => {
    assert.throws(
      () => buildIndexCommand({ root: "/ws", maxDepth: -1 }, DEFAULT_EMBEDDING, zhMessages),
      /maxDepth/u,
    );
  });

  it("embeddingConcurrency 为 0 报错", () => {
    assert.throws(
      () =>
        buildIndexCommand({ root: "/ws", embeddingConcurrency: 0 }, DEFAULT_EMBEDDING, zhMessages),
      /embeddingConcurrency/u,
    );
  });

  it("embedding 含 NUL 报错", () => {
    assert.throws(
      () =>
        buildIndexCommand({ root: "/ws", embedding: "a\u0000b" }, DEFAULT_EMBEDDING, zhMessages),
      /NUL/u,
    );
  });
});

/** 缺省状态命令行：多处断言引用，抽成常量避免硬编码漂移。 */
const STATUS_COMMAND = "zg --status '/ws' --mode auto";

describe("buildStatusCommand", () => {
  it("root 位置参数转义（0.3.0 --status 旗标形态）", () => {
    const { command, workdir } = buildStatusCommand({ root: "/ws" }, zhMessages);
    assert.equal(workdir, "/ws");
    assert.equal(command, STATUS_COMMAND);
  });

  it("root 含引号转义", () => {
    const { command } = buildStatusCommand({ root: "/a'b" }, zhMessages);
    assert.equal(command, String.raw`zg --status '/a'\''b' --mode auto`);
  });

  it("checkReady=true 透传 --check-ready（位置在 root 之后、模式之前）", () => {
    const { command } = buildStatusCommand({ root: "/ws", checkReady: true }, zhMessages);
    assert.equal(command, "zg --status '/ws' --check-ready --mode auto");
  });

  it("checkReady 缺省 / 显式 false 都不带该旗标", () => {
    assert.equal(buildStatusCommand({ root: "/ws" }, zhMessages).command, STATUS_COMMAND);
    assert.equal(
      buildStatusCommand({ root: "/ws", checkReady: false }, zhMessages).command,
      STATUS_COMMAND,
    );
  });

  it('checkReady 非布尔即报错（不把 "true" 当真）', () => {
    assert.throws(
      () => buildStatusCommand({ root: "/ws", checkReady: "true" }, zhMessages),
      /必须是布尔值（收到 string）/u,
    );
  });
});

describe("检索追踪开关", () => {
  it("trace=true 透传 --trace，缺省不带", () => {
    const on = buildSearchCommand({ root: "/ws", query: "x", trace: true }, zhMessages).command;
    const off = buildSearchCommand({ root: "/ws", query: "x" }, zhMessages).command;
    assert.ok(on.includes("--trace"), on);
    assert.ok(!off.includes("--trace"), off);
  });

  it("trace 排在 prefer-symbol 之后、时间过滤之前（位置固定）", () => {
    const { command } = buildSearchCommand(
      { root: "/ws", query: "x", trace: true, preferSymbol: true, modifiedAfter: AFTER_2024 },
      zhMessages,
    );
    assert.ok(command.includes("--prefer-symbol --trace --modified-after '2024-01-01'"), command);
  });

  it("穷举模式与 trace 互斥（实测 zg 报 --rg cannot be combined with --trace）", () => {
    assert.throws(
      () =>
        buildSearchCommand(
          { root: "/ws", query: "x", trace: true },
          zhMessages,
          "auto",
          "exhaustive",
        ),
      /穷举检索（rg=true）与下列参数互斥：trace/u,
    );
  });
});

describe("传输模式（缺省自动，检索、索引与状态同源）", () => {
  it("缺省值是自动模式", () => {
    assert.equal(DEFAULT_CLIENT_MODE, "auto");
    assert.equal(clientModeOf(undefined, zhMessages), "auto");
    assert.equal(clientModeOf(null, zhMessages), "auto");
  });

  it("域内取值原样放行", () => {
    for (const mode of ["auto", "direct", "server"]) {
      assert.equal(clientModeOf(mode, zhMessages), mode);
    }
  });

  it("域外取值与错类型都报错，绝不会静默降级", () => {
    assert.throws(() => clientModeOf("autoo", zhMessages), /传输模式非法/u);
    assert.throws(() => clientModeOf("AUTO", zhMessages), /传输模式非法/u);
    assert.throws(() => clientModeOf(1, zhMessages), /传输模式非法/u);
    assert.throws(() => clientModeOf(true, zhMessages), /传输模式非法/u);
  });

  it("检索、索引（含删除重建）与状态命令透传同一个模式", () => {
    for (const mode of ["auto", "direct", "server"] as const) {
      const search = buildSearchCommand({ root: "/ws", query: "q" }, zhMessages, mode);
      const index = buildIndexCommand({ root: "/ws" }, DEFAULT_EMBEDDING, zhMessages, { mode });
      const drop = buildIndexCommand({ root: "/ws", drop: true }, DEFAULT_EMBEDDING, zhMessages, {
        mode,
      });
      const status = buildStatusCommand({ root: "/ws" }, zhMessages, mode);
      for (const command of [search.command, index.command, drop.command, status.command]) {
        assert.ok(command.endsWith(`--mode ${mode}`), `模式未透传到命令：${command}`);
      }
    }
  });
});

describe("入参类型与规模上限（harness 不校验工具入参，全部在这里兜住）", () => {
  const fallback = "local/qwen3-embedding-0.6b";

  it("root 是文件系统根也拒（等于对整个磁盘建索引）", () => {
    assert.throws(() => assertAbsoluteRoot("/", zhMessages), /文件系统根目录/u);
    assert.throws(() => assertAbsoluteRoot("//", zhMessages), /文件系统根目录/u);
  });

  it("标量入参类型错即报，不会静默回默认", () => {
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: 5 }, zhMessages),
      /query 必须是字符串（收到 number）/u,
    );
    assert.throws(
      () => buildIndexCommand({ root: "/ws", embedding: {} }, fallback, zhMessages),
      /embedding 必须是字符串（收到 object）/u,
    );
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "x", device: true }, zhMessages),
      /device 必须是字符串/u,
    );
    assert.throws(
      () => buildIndexCommand({ root: "/ws", maxDepth: true }, fallback, zhMessages),
      /maxDepth 必须是 >= 0 的整数（收到 boolean）/u,
    );
  });

  it("数组含非字符串项即报（旧实现静默丢，用户以为过滤生效）", () => {
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "x", globs: ["src/**", 5] }, zhMessages),
      /globs 含非字符串项（number）/u,
    );
  });

  it("单条文本超长即报", () => {
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "q".repeat(MAX_QUERY_CHARS + 1) }, zhMessages),
      new RegExp(`query 超过 ${MAX_QUERY_CHARS} 字符上限`, "u"),
    );
    assert.throws(
      () =>
        buildSearchCommand(
          { root: "/ws", query: "x", globs: ["g".repeat(MAX_FILTER_CHARS + 1)] },
          zhMessages,
        ),
      new RegExp(`globs 超过 ${MAX_FILTER_CHARS} 字符上限`, "u"),
    );
  });

  it("既超条数又混入非字符串项：首条报错指向类型错（根因），不是条数", () => {
    const many = Array.from({ length: 200 }, (_unused, index) =>
      index === 150 ? 5 : `g${String(index)}`,
    );
    assert.throws(() => stringList(many, "globs", zhMessages), /globs 含非字符串项（number）/u);
  });

  it("数组超条数即报", () => {
    // 上限写数字而不是引常量：这条断言的价值就是把 128 这个上限钉住。
    // 该数字与 zg 自己对外的路径过滤项上限一致，不是本包自定的数。
    const GREP_ITEM_LIMIT = 128;
    const many = Array.from(
      { length: GREP_ITEM_LIMIT + 1 },
      (_unused, index) => `g${String(index)}`,
    );
    assert.throws(
      () => stringList(many, "globs", zhMessages),
      new RegExp(`globs 最多 ${GREP_ITEM_LIMIT} 项（实际 ${GREP_ITEM_LIMIT + 1}）`, "u"),
    );
  });

  it("检索路由合计超上限即报（单列表各自合法也不行）", () => {
    const routes = Array.from(
      { length: MAX_QUERY_ROUTES },
      (_unused, index) => `r${String(index)}`,
    );
    assert.throws(
      () => buildSearchCommand({ root: "/ws", queries: routes, fts: routes }, zhMessages),
      new RegExp(`超过 ${MAX_QUERY_ROUTES} 组上限`, "u"),
    );
  });

  it("整条命令规模超限即报（按 UTF-8 字节计，防 E2BIG）", () => {
    // 组数取路由上限、每组顶到单条上限，整条命令必然冲过 MAX_COMMAND_BYTES。
    const routes = Array.from({ length: MAX_QUERY_ROUTES }, () => "z".repeat(MAX_QUERY_CHARS));
    assert.throws(
      () => buildSearchCommand({ root: "/ws", queries: routes }, zhMessages),
      new RegExp(`超过 ${MAX_COMMAND_BYTES} 字节上限，请缩小检索范围`, "u"),
    );
  });

  it("规模上限按 UTF-8 字节比：码元数没超、字节数超的命令同样被拦", () => {
    // 12 条全中文 query：.length（UTF-16 码元）= 12 × 3000 = 36000，远低于 64K；
    // UTF-8 字节 = 3 × 36000 ≈ 108KB，已越过 Linux MAX_ARG_STRLEN≈128KB 的方向。
    // 若按码元数比，这条命令会被静默放行并在 execve 上 E2BIG。
    const routes = Array.from({ length: 12 }, () => "中".repeat(3000));
    assert.ok(routes.join("").length < MAX_COMMAND_BYTES, "前置条件：码元数确实在旧版上限之下");
    assert.throws(
      () => buildSearchCommand({ root: "/ws", queries: routes }, zhMessages),
      /字节上限/u,
    );
  });

  it("整数字段的类型只认 number：数字字符串不再是数字", () => {
    // 旧断言（名字叫「接受数字字符串形态」）认可的其实是**类型强转**：参数表声明着
    // type: "integer"，而 `Number("3")` 与 `Number(true)` / `Number([])` 一样能折成整数，
    // 于是模型给一个类型错的值得到的不是报错、而是一个它没指定过的数字。数字字符串这一档
    // 尤其误导：报错文案说「必须是整数」，可真正错的是**类型**（收到的是 string）。
    assert.throws(
      () => buildIndexCommand({ root: "/ws", maxDepth: "3" }, fallback, zhMessages),
      /maxDepth 必须是 >= 0 的整数（收到 string）/u,
    );
    assert.throws(
      () => buildIndexCommand({ root: "/ws", maxFileSizeBytes: "1024" }, fallback, zhMessages),
      /maxFileSizeBytes 必须是 >= 0 的整数（收到 string）/u,
    );
    assert.throws(
      () => buildIndexCommand({ root: "/ws", embeddingConcurrency: "2" }, fallback, zhMessages),
      /embeddingConcurrency 必须是 >= 1 的整数（收到 string）/u,
    );
    const { command } = buildIndexCommand(
      { root: "/ws", maxDepth: 3, maxFileSizeBytes: 1024, embeddingConcurrency: 2 },
      fallback,
      zhMessages,
    );
    assert.ok(command.includes("--max-depth 3"));
    assert.ok(command.includes("--max-filesize 1024"));
    assert.ok(command.includes("--embedding-concurrency 2"));
  });
});

describe("未发布 HEAD 能力的命令拼装（实验开关在宿主侧控制是否暴露）", () => {
  it("--rev 只进入 rg 穷举与文件发现通道，并且位于 --rg 之后", () => {
    const exhaustive = buildSearchCommand(
      { root: "/ws", query: "foo", rg: true, revision: "HEAD~1" },
      zhMessages,
      DEFAULT_CLIENT_MODE,
      "exhaustive",
    ).command;
    assert.ok(exhaustive.startsWith("zg --rg --rev 'HEAD~1' "), exhaustive);

    const files = buildSearchCommand(
      { root: "/ws", files: true, revision: "feature/branch" },
      zhMessages,
      DEFAULT_CLIENT_MODE,
      "files",
    ).command;
    assert.ok(files.startsWith("zg --rg --rev 'feature/branch' --files"), files);
  });

  it("索引语义检索不接受 --rev，避免把 Git 修订传给向量查询", () => {
    assert.throws(
      () => buildSearchCommand({ root: "/ws", query: "foo", revision: "HEAD~1" }, zhMessages),
      /revision（--rev）只能用于穷举|文件发现/u,
    );
  });

  it("图片扫描使用 require-equals 形式；非法枚举在命令构造前拒绝", () => {
    const auto = buildIndexCommand(
      { root: "/ws", imageScan: "auto" },
      DEFAULT_EMBEDDING,
      zhMessages,
    ).command;
    assert.ok(auto.includes("--image=auto"), auto);

    const enabled = buildIndexCommand(
      { root: "/ws", imageScan: true },
      DEFAULT_EMBEDDING,
      zhMessages,
    ).command;
    assert.ok(enabled.includes("--image=true"), enabled);

    assert.throws(
      () => buildIndexCommand({ root: "/ws", imageScan: "yes" }, DEFAULT_EMBEDDING, zhMessages),
      /imageScan 只接受 auto、true、false/u,
    );
  });

  it("图片专用 embedding 作为重复 --embedding image=<模型> 发送，并沿用远程授权", () => {
    const { command } = buildIndexCommand(
      {
        root: "/ws",
        imageEmbedding: QWEN_VL_REFERENCE,
      },
      DEFAULT_EMBEDDING,
      zhMessages,
      { allowRemote: true },
    );
    assert.ok(
      command.includes(
        "--embedding 'local/qwen3-embedding-0.6b' " +
          `--embedding 'image=${QWEN_VL_REFERENCE}' --allow-remote`,
      ),
      command,
    );

    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", imageEmbedding: QWEN_VL_REFERENCE },
          DEFAULT_EMBEDDING,
          zhMessages,
        ),
      /allowRemoteEmbedding/u,
    );
  });

  it("当前目录没有的 HEAD-only 模型即使远程授权也不拼成 zg 参数", () => {
    const localHeadOnly = "local/embeddinggemma-2";
    const remoteHeadOnly = "qwen/qwen3.7-text-embedding-flash";

    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", embedding: localHeadOnly },
          DEFAULT_EMBEDDING,
          zhMessages,
          { embeddingCatalog: RELEASED_BASELINE_EMBEDDING_CATALOG },
        ),
      /不在当前 zg 实际提供的模型目录/u,
    );
    assert.throws(
      () =>
        buildIndexCommand(
          { root: "/ws", embedding: remoteHeadOnly },
          DEFAULT_EMBEDDING,
          zhMessages,
          {
            allowRemote: true,
            embeddingCatalog: RELEASED_BASELINE_EMBEDDING_CATALOG,
          },
        ),
      /不在当前 zg 实际提供的模型目录/u,
    );
  });

  it("zg --find-definition 支持 preview，缺省不发送该旗标；非法 preview 拒绝", () => {
    const defaultPreview = buildRelationshipCommand(
      { root: "/ws", symbol: "foo" },
      zhMessages,
      "definitions",
    ).command;
    assert.equal(defaultPreview, "zg --find-definition --limit 20 --mode auto -- 'foo' '/ws'");

    const signaturesOnly = buildRelationshipCommand(
      { root: "/ws", symbol: "foo", preview: "none" },
      zhMessages,
      "definitions",
    ).command;
    assert.ok(signaturesOnly.includes("--preview none"), signaturesOnly);

    assert.throws(
      () =>
        buildRelationshipCommand(
          { root: "/ws", symbol: "foo", preview: "fuller" },
          zhMessages,
          "definitions",
        ),
      /preview 只接受 none、short、full/u,
    );
  });
});
