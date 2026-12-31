// 点对点（P2P）契约测试：**本包构造的命令 vs 真 zg CLI**。
//
// 这一层没有任何 mock，也没有插件参与——只有 lib/cli.ts 造出来的命令行与真 zg 的
// argv 解析器/输出格式化/错误码面对话。它盯的是「上游事实有没有变」（0.3.0 现量）：
//
//   - 每一条旗标真 zg 还认不认（`--preview` / `--symbol-type` / `--reset-paths` …）；
//   - 穷举通道的冲突集合还是不是注释里写的那几条（含报错原文）；
//   - `--check-ready` 的非零退出码语义（报告在 stdout、结论在退出码）。
//
// 这一份只要**真 zg**；要本地 embedding 权重的那几组（索引旗标、索引检索的输出形状、
// MCP lane 的实调）在 zg-cli-index.test.ts。前置**不在用例体内自报**：两份文件各由
// vitest.config.ts 在配置求值期按探针收/不收（见 excludedTestFiles 与它当场打的那行说明）。

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import assert from "node:assert/strict";
import { buildSearchCommand, buildStatusCommand, clientModeOf } from "../../lib/cli.ts";
import { MESSAGES } from "../../lib/messages.ts";
import {
  MINIMUM_ZG_VERSION,
  parseZgVersion,
  tooOldZgVersion,
  versionAtLeast,
} from "../../lib/zg-version.ts";
import { inOrder } from "../integration/host-stack.ts";
import { AUTH_QUERY, messages, run, workspace } from "./zg-cli-support.ts";

const cleanups: (() => void)[] = [];

describe("点对点：本包构造的命令行 vs 真 zg CLI", () => {
  /** 全套用的工作区（beforeAll 里建，同一套里全部共用）。 */
  let ws: string;

  beforeAll(() => {
    ws = workspace(cleanups);
  });

  afterAll(() => {
    for (const cleanup of cleanups.splice(0).toReversed()) {
      cleanup();
    }
  });

  it("真 zg --version 的原文被解析，且不低于本包阈值", async () => {
    const { stdout: raw } = await run("zg --version", ws);
    // 门口径：真输出必须被解析成版本号（读不懂 ⇒ 门槛失效），且不低于本包门槛。
    // **不钉具体版本号**：上游发 0.3.1 时命令行旗标可能一字未改，钉死补丁号只会让它误红。
    // 比较必须走逐段数值（versionAtLeast），不能用字符串字典序——"0.10.0" < "0.2.2"。
    const parsed = parseZgVersion(raw);
    assert.ok(parsed !== undefined, `读不懂 zg --version 原文：${raw}`);

    expect(tooOldZgVersion(raw)).toBeUndefined();

    const minimum = parseZgVersion(MINIMUM_ZG_VERSION);
    assert.ok(minimum !== undefined, MINIMUM_ZG_VERSION);
    assert.ok(versionAtLeast(parsed, minimum), `装了 ${raw.trim()}，阈值 ${MINIMUM_ZG_VERSION}`);
  }, 30_000);

  it("老版本字面量被判为太老（形状就是真 zg 的 <版本号> 行）", () => {
    // tooOldZgVersion 的「太老」是**交回实际版本**，「够新或读不懂」是 undefined：
    // 它从不返回 null，所以 not.toBeNull() 永远成立、一条回归都拦不住。断言具体版本号。
    expect(tooOldZgVersion("0.0.1\n")).toStrictEqual({ major: 0, minor: 0, patch: 1 });
    expect(tooOldZgVersion("0.2.2\n")).toStrictEqual({ major: 0, minor: 2, patch: 2 });
    // 反向两臂：恰好等于门槛时放行；读不懂时也放行（门槛只拦「确知太老」）。
    expect(tooOldZgVersion(`${MINIMUM_ZG_VERSION}\n`)).toBeUndefined();
    expect(tooOldZgVersion("0.3.0-rc.1\n")).toBeUndefined();
  });

  it("穷举检索命令在真 zg 上跑通（0.3.0 顶层 --rg + 路径/时间过滤 + --mode）", async () => {
    const { command } = buildSearchCommand(
      {
        root: ws,
        query: AUTH_QUERY,
        globs: ["*.ts"],
        fileTypes: ["ts"],
        excludedFileTypes: ["md"],
        modifiedAfter: "2020-01-01",
      },
      messages,
      clientModeOf(undefined, messages),
      "exhaustive",
    );
    const result = await run(command, ws);
    assert.ok(
      !/unknown|unexpected|invalid/iu.test(result.stderr + result.stdout),
      `${command}\n${result.stderr}`,
    );
    assert.equal(result.status, 0, `${command}\n${result.stderr}`);

    expect(result.stdout).toContain("auth.ts");
  }, 30_000);

  it("状态命令在真 zg 上跑通（0.3.0 --status + --check-ready + --mode）", async () => {
    // 独立的一棵树：这几条判的是「这棵树建过 / 还没建索引」，共享的 ws 会被别条用例改掉状态。
    const own = workspace(cleanups);
    const { command } = buildStatusCommand({ root: own, checkReady: true }, messages);
    const result = await run(command, own);
    // 未建索引 ⇒ --check-ready 以非零退出码表达「未就绪」，报告仍在 stdout。
    assert.notEqual(result.status, 0, `${command}\n${result.stderr}`);

    expect(result.stdout).toContain("Unavailable (index not configured)");
  }, 30_000);

  it("穷举通道的冲突集合在真 zg 上仍被拒绝（兼容 0.3.0 合并文案与 HEAD 的 rg 透传报错）", async () => {
    // lib/cli.ts 的 assertExhaustiveArgs 把这一整组拦在构造期，理由是这些实测原文；
    // 上游一旦改口，本包给出的中文指引会与真报错对不上——这里逐条对。0.3.0 把
    // preview/refresh/trace/symbol 合并成一句、hybrid/fts/vector/fuse 合并成另一句；
    // HEAD 的 --rg 把参数直接交给内嵌 ripgrep，报 unrecognized flag / unexpected argument。
    const cases: [string, RegExp][] = [
      [
        "--preview short",
        /--rg cannot be combined with indexed preview, trace, refresh, or symbol options|unrecognized flag.*--preview|unexpected argument.*--preview/iu,
      ],
      [
        "--refresh wait",
        /--rg cannot be combined with indexed preview, trace, refresh, or symbol options|unrecognized flag.*--refresh|unexpected argument.*--refresh/iu,
      ],
      [
        "--trace",
        /--rg cannot be combined with indexed preview, trace, refresh, or symbol options|unrecognized flag.*--trace|unexpected argument.*--trace/iu,
      ],
      [
        "--fuse",
        /--rg cannot be combined with --hybrid, --fts, --vector, or --fuse|unrecognized flag.*--fuse|unexpected argument.*--fuse/iu,
      ],
      [
        "--fts authService",
        /--rg cannot be combined with --hybrid, --fts, --vector, or --fuse|unrecognized flag.*--fts|unexpected argument.*--fts/iu,
      ],
    ];
    const outcomes = await inOrder(
      cases.map(
        ([flag]) =>
          () =>
            run(`zg --rg ${flag} ${AUTH_QUERY}`, ws),
      ),
    );
    for (const [index, entry] of cases.entries()) {
      const [flag, expected] = entry;
      const result = outcomes[index]!;
      assert.notEqual(result.status, 0, flag);
      assert.match(result.stderr, expected, flag);
    }
  }, 60_000);

  it("符号类型只认小写闭集（大写由真 zg 拒，正是本包绑定闭集的原因）", async () => {
    const result = await run(`zg --symbol-type Class ${AUTH_QUERY} --refresh off`, ws);
    assert.notEqual(result.status, 0, result.stderr);
    // 0.3.0 把取值域收到 clap 层：报错带七个合法值（enum 是 0.3.0 新增档）。
    assert.match(result.stderr, /invalid value 'Class' for '--symbol-type/u);
    assert.match(
      result.stderr,
      /possible values: alias, class, enum, function, interface, module, value/u,
    );
  }, 30_000);

  it("消息表的占位符与真 zg 的词汇对齐（statusNotReady 的 detail 有去处）", () => {
    const text = MESSAGES.zh.statusNotReady.replace("{root}", ws).replace("{detail}", "detail");

    expect(text).toContain("detail");
    expect(text).toContain(ws);
  });
});
