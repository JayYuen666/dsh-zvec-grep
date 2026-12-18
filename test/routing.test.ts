// lib/routing.ts 单元测试：systemPrompt 规则段常量 + zgGuard 安全兜底谓词 +
// search-first 门禁的编排（索引根发现/额度扣减/拦截文案）。
// 门禁的三条判据（命令文本 / 目标路径 / 解锁额度）住在 lib/search-predicates.ts，本文件
// 从那里直接取用——用例逐条照旧，只是 import 跟着拆分走（断言一字未改）。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import type { Context } from "@deepseek-ai/cordis";
import {
  ROUTING_NAME,
  ROUTING_ORDER,
  zgGuard,
  findIndexRoot,
  searchFirstGuard,
  searchFirstProbesIndex,
  MAX_PARENT_WALK,
  rootSessionKeyOf,
  sessionKeyOf,
  sessionWorkingDirectory,
  DEFAULT_GREP_BUDGET,
  DEFAULT_UNLOCK_WINDOW_MIN,
  INDEX_DIR_NAME,
  WORKSPACE_MANIFEST_FILE,
} from "../lib/routing.ts";
import type { GuardExecution, SearchFirstDeps } from "../lib/routing.ts";
import {
  DEFAULT_GREP_BUDGET as BUDGET_FROM_LIMITS,
  DEFAULT_UNLOCK_WINDOW_MIN as WINDOW_FROM_LIMITS,
} from "../lib/limits.ts";
import {
  isGrepRgCommand,
  normalizeRoot,
  pathInsideRoot,
  hasExternalTarget,
  unlockActive,
} from "../lib/search-predicates.ts";
import type { SearchUnlock } from "../lib/search-predicates.ts";
import { MESSAGES } from "../lib/messages.ts";
import { CJK_RESIDUE } from "./cjk-residue.ts";

/**
 * 中文消息表：guard 拒绝理由与规则段的文本按语言由调用点注入（纯函数不读设置），
 * 本测试直接喂字典；宿主在生产调用点传 messagesFor(MESSAGES, locale 偏好)。
 */
const zhMessages = MESSAGES.zh;

/** step 准入替身：生产只读 `declarations` 的名字面，这里按同一形状造。 */
const toolStepWith = (...names: readonly string[]): NonNullable<GuardExecution["toolStep"]> =>
  // type-escape: 声明式工具步骤的最小形状，按 GuardExecution 的 toolStep 断言
  ({ declarations: names.map((name) => ({ name })) }) as unknown as NonNullable<
    GuardExecution["toolStep"]
  >;

/**
 * 期望的索引库目录名：本文件把它与 `INDEX_DIR_NAME` 对撞的那条断言，以及「规则文本里
 * 提到了这个目录」的两条 includes，都按这一串查。**故意不引** lib/routing.ts 的常量——
 * 引过来就等于让常量自己给自己作证，改名再也不会红。
 */
const EXPECTED_INDEX_DIR = ".zvec-grep";
/** workspace manifest 文件名：同上，故意不引生产常量。 */
const EXPECTED_MANIFEST_FILE = "manifest.json";

/**
 * 索引根（`"/repo"`）之下的子目录：会话工作区开在子包、索引建在仓库根的形态，
 * 门禁必须向上走才拦得到。
 */
const INDEXED_SUBDIR = "/repo/packages/app";

describe("ROUTING 常量", () => {
  it("order 落在 grep(1500) 与 jobs(1600) 之间", () => {
    assert.equal(ROUTING_ORDER, 1550);
  });

  it("name 唯一且非空", () => {
    assert.equal(ROUTING_NAME, "zvec-grep-routing");
  });

  it("规则文本包含关键路由指令（中文一份）", () => {
    assert.ok(zhMessages.routingText.includes("zg_search"));
    assert.ok(zhMessages.routingText.includes("grep"));
    assert.ok(zhMessages.routingText.includes("zg_index"));
    assert.ok(zhMessages.routingText.includes("zg_callers"));
    assert.ok(zhMessages.routingText.includes("zg_callees"));
    assert.ok(zhMessages.routingText.includes("图索引"));
    assert.ok(zhMessages.routingText.includes("confirm"));
    // search-first 规则：已建索引工作区先 zg_search 再 grep/rg（硬门禁提示）
    assert.ok(zhMessages.routingText.includes(EXPECTED_INDEX_DIR));
    assert.ok(zhMessages.routingText.includes("先调用 zg_search"));
  });

  it("英文偏好下规则文本仍是同一套指令（两语同源、只剩措辞不同）", () => {
    const en = MESSAGES.en.routingText;
    for (const token of [
      "zg_search",
      "zg_index",
      "zg_status",
      "zg_callers",
      "zg_callees",
      "graph support is disabled",
      "grep",
      "confirm",
      EXPECTED_INDEX_DIR,
    ]) {
      assert.ok(en.includes(token), `en 规则文本缺 ${token}`);
    }
    assert.ok(en.includes("must call zg_search first"), "en 版给出同一条硬规则");
    assert.doesNotMatch(en, CJK_RESIDUE, "en 版不得残留中文（含中文标点与全角形式字符）");
  });

  // 「恰好五工具」这一钉原来在本文件（直接摊开 lib 的 ZG_TOOLS 常量比一遍）。常量已不外露
  // ——guard 侧的名单自己给自己作证，改名只会让两边一起红。注册名由 test/host.test.ts 的
  // 「注册 5 个工具」用例从 ctx 的注册轨迹上钉，那才是模型真正拿得到的东西。
});

describe("zgGuard", () => {
  it("非 zg_* 工具一律放行", () => {
    assert.equal(zgGuard({ name: "grep", arguments: {} }, zhMessages), undefined);
    assert.equal(zgGuard({ name: "read", arguments: { root: "x" } }, zhMessages), undefined);
    assert.equal(zgGuard({ name: undefined, arguments: {} }, zhMessages), undefined);
  });

  it("zg_index 缺 confirm=true 拒绝", () => {
    const reason = zgGuard({ name: "zg_index", arguments: { root: "/ws" } }, zhMessages);
    assert.equal(reason?.includes("confirm"), true);
  });

  it("zg_index confirm=false 拒绝", () => {
    const reason = zgGuard(
      { name: "zg_index", arguments: { root: "/ws", confirm: false } },
      zhMessages,
    );
    assert.equal(reason?.includes("confirm"), true);
  });

  it("zg_index confirm=true + 绝对 root 放行", () => {
    assert.equal(
      zgGuard({ name: "zg_index", arguments: { root: "/ws", confirm: true } }, zhMessages),
      undefined,
    );
  });

  it("zg_search 缺 root 且无会话工作区 → 拒绝", () => {
    const reason = zgGuard({ name: "zg_search", arguments: {} }, zhMessages);
    assert.equal(reason?.includes("root"), true);
  });

  it("zg_search 缺 root 但有会话工作区 → 放行（0.1.5 agent 面兜底）", () => {
    const agent = { session: { header: { cwd: "/sess" } } };
    assert.equal(zgGuard({ name: "zg_search", arguments: {}, agent }, zhMessages), undefined);
    const agentNoCwd = { session: { header: {} } };
    const reason = zgGuard({ name: "zg_status", arguments: {}, agent: agentNoCwd }, zhMessages);
    assert.equal(reason?.includes("root"), true);
  });

  it("zg_search 相对 root 拒绝", () => {
    const reason = zgGuard({ name: "zg_search", arguments: { root: "ws" } }, zhMessages);
    assert.equal(reason?.includes("绝对路径"), true);
  });

  it("zg_search 绝对 root 放行", () => {
    assert.equal(zgGuard({ name: "zg_search", arguments: { root: "/ws" } }, zhMessages), undefined);
  });

  it("zg_status 绝对 root 放行、NUL 拒绝", () => {
    assert.equal(zgGuard({ name: "zg_status", arguments: { root: "/ws" } }, zhMessages), undefined);
    const reason = zgGuard({ name: "zg_status", arguments: { root: "/a\u0000b" } }, zhMessages);
    assert.equal(reason?.includes("NUL"), true);
  });

  it("zg_callers / zg_callees 走同一套 root 判据（缺 root/相对路径拒绝，会话工作区兜底）", () => {
    for (const name of ["zg_callers", "zg_callees"]) {
      assert.equal(
        zgGuard({ name, arguments: { symbol: "foo" } }, zhMessages)?.includes("root"),
        true,
      );
      assert.equal(
        zgGuard({ name, arguments: { root: "ws", symbol: "foo" } }, zhMessages)?.includes(
          "绝对路径",
        ),
        true,
      );
      assert.equal(
        zgGuard({ name, arguments: { root: "/ws", symbol: "foo" } }, zhMessages),
        undefined,
      );
      assert.equal(
        zgGuard(
          {
            name,
            arguments: { symbol: "foo" },
            agent: { session: { header: { cwd: "/sess" } } },
          },
          zhMessages,
        ),
        undefined,
      );
    }
  });
});

describe("isGrepRgCommand", () => {
  it("grep/rg/egrep/fgrep 检索命中", () => {
    assert.equal(isGrepRgCommand("grep foo src"), true);
    assert.equal(isGrepRgCommand("rg pattern"), true);
    assert.equal(isGrepRgCommand("egrep -n foo ."), true);
    assert.equal(isGrepRgCommand("fgrep bar file.txt"), true);
    assert.equal(isGrepRgCommand("GREP foo"), true);
  });

  it("绝对路径 / git / xargs 命中；管道下游且无路径操作数不算", () => {
    // 管道下游的 grep 只在过滤上游输出（ps/env/dscacheutil…），不检索文件系统 ⇒
    // 不算检索。实测回归：`dscacheutil -q host | grep ip_address` 曾被误拦。
    assert.equal(isGrepRgCommand("cat a.txt | grep foo"), false);
    assert.equal(isGrepRgCommand("ps aux | grep node"), false);
    assert.equal(isGrepRgCommand("dscacheutil -q host | grep ip_address"), false);
    assert.equal(isGrepRgCommand("env | grep -i KEY"), false);
    // 操作数扫描遇到下一段命令即停：仍然没有路径操作数 ⇒ 还是流过滤。
    assert.equal(isGrepRgCommand("cat a | grep foo | wc -l"), false);
    // 管道下游但带路径操作数 ⇒ 仍算检索。
    assert.equal(isGrepRgCommand("cat a.txt | grep foo src/"), true);
    assert.equal(isGrepRgCommand("/opt/homebrew/bin/rg foo src"), true);
    assert.equal(isGrepRgCommand("git grep foo"), true);
    assert.equal(isGrepRgCommand('find . -name "*.ts" | xargs grep TODO'), true);
    assert.equal(isGrepRgCommand('rg "foo|bar" && done'), true);
  });

  it("管道下游带重定向：I/O 位置不是路径操作数，仍按流过滤判（hasPathOperand 的 redirect 分支）", () => {
    // 回归用例：`grep foo > /tmp/out` 里那个绝对路径是输出重定向的写入位置，不是被检索的目录。
    // 它若被当成路径操作数，纯流过滤就会被误判成「检索」而拦下。
    assert.equal(isGrepRgCommand("cat a | grep foo > /tmp/out"), false);
    assert.equal(isGrepRgCommand("cat a | grep foo src/ > /tmp/out"), true);
  });

  it("包装命令自己的选项、取值、纯数字参数与壳层赋值都不断开命令位链", () => {
    // 这一组是漏判方向的历史缺口：只认「包装命令紧邻的下一个 token」时，
    // 下面每一条里的 grep/rg 都不在命令位上，整条命令被读成「不是检索」而放行。
    assert.equal(isGrepRgCommand("git --no-pager grep foo"), true);
    assert.equal(isGrepRgCommand("xargs -0 grep TODO"), true);
    assert.equal(isGrepRgCommand("nice -n 10 rg foo"), true);
    assert.equal(isGrepRgCommand("timeout 5 rg foo"), true);
    assert.equal(isGrepRgCommand("sudo -u root grep foo"), true);
    assert.equal(isGrepRgCommand("VAR=1 grep foo"), true);
    // 反向：这些形态之后没有检索调用，仍旧不命中（不能因为放宽而误拦）
    assert.equal(isGrepRgCommand("git log"), false);
    assert.equal(isGrepRgCommand("nice -n 10 echo hi"), false);
  });

  it("包装选项与检索侧同名但语义相反：不吃取值（漏判回归）", () => {
    // 共用一张跨包装的取值表时，下面每条里 grep 前面那枚旗标会把 grep 当取值吞掉
    // （sudo -n 是 non-interactive、time -p 是 POSIX 输出、git -p 是 --paginate、
    // xargs -r 是 no-run-if-empty），命令位链断在旗标处 ⇒ 整条被判「不是检索」而放行。
    assert.equal(isGrepRgCommand("sudo -n grep foo"), true);
    assert.equal(isGrepRgCommand("sudo -E grep foo"), true);
    assert.equal(isGrepRgCommand("git -p grep foo"), true);
    assert.equal(isGrepRgCommand("time -p grep x"), true);
    assert.equal(isGrepRgCommand("find . -type f | xargs -r grep TODO"), true);
    assert.equal(isGrepRgCommand("env -i grep x"), true);
    // 吃取值的一侧不能因此放宽：这些值之后仍是命令位
    assert.equal(isGrepRgCommand("sudo -u root grep foo"), true);
    assert.equal(isGrepRgCommand("xargs -n 5 grep TODO"), true);
    assert.equal(isGrepRgCommand("xargs -I {} grep foo {}"), true);
    assert.equal(isGrepRgCommand("git -c core.pager=cat grep foo"), true);
    // 包装名不出这一段：`;` 之后是全新命令，前一行的旗标不再是包装旗标
    assert.equal(isGrepRgCommand("sudo -n; grep foo"), true);
    assert.equal(isGrepRgCommand("sudo -n; echo hi"), false);
  });

  it("非检索命令不命中", () => {
    assert.equal(isGrepRgCommand("ls -la"), false);
    assert.equal(isGrepRgCommand("git log --grep=foo"), false);
    assert.equal(isGrepRgCommand("cat grepbar.ts"), false);
    assert.equal(isGrepRgCommand("echo GREP_OPTIONS=1"), false);
    assert.equal(isGrepRgCommand("./scripts/grep-helper run"), false);
    assert.equal(isGrepRgCommand("npm run build"), false);
  });

  it("引号/注释里的 grep 不是命令（旧实现过度拦截的三种形态）", () => {
    assert.equal(isGrepRgCommand('echo "grep something"'), false);
    assert.equal(isGrepRgCommand("printf 'grep'"), false);
    assert.equal(isGrepRgCommand('git commit -m "use rg"'), false);
    assert.equal(isGrepRgCommand("echo done # grep foo"), false);
    // 异种引号在字符串内是字面量，不会误开/误闭引号状态
    assert.equal(isGrepRgCommand('echo "it\'s a grep-ish file"'), false);
    assert.equal(isGrepRgCommand("cat 'say \"grep\" out.txt'"), false);
    // 注释只到行尾：下一行真检索照拦
    assert.equal(isGrepRgCommand("true # grep foo\ngrep bar src"), true);
  });

  it("转义/选项形态按命令位判定", () => {
    // \grep 是绕 alias 的常见写法，仍是命令位上的 grep
    // 不带管道才走这一条：管道形态见上一组用例（下游过滤不算检索）
    assert.equal(isGrepRgCommand(String.raw`\grep foo src`), true);
    assert.equal(isGrepRgCommand(String.raw`gr\ep foo`), true);
    // 选项形状（-*/--*）不是命令名
    assert.equal(isGrepRgCommand("--grep foo"), false);
    assert.equal(isGrepRgCommand("echo x; --rg foo"), false);
  });

  it("探测形态豁免（不产生检索）", () => {
    assert.equal(isGrepRgCommand("which rg"), false);
    assert.equal(isGrepRgCommand("command -v rg"), false);
    assert.equal(isGrepRgCommand("type grep"), false);
    assert.equal(isGrepRgCommand("man grep"), false);
    assert.equal(isGrepRgCommand("rg --version"), false);
    assert.equal(isGrepRgCommand("grep -V"), false);
    assert.equal(isGrepRgCommand("rg --help"), false);
  });

  it("命令替换里的检索照样执行：一层括号不是豁免", () => {
    // 旧实现把词中的 `(` 一律并进当前 token（那是 `${DIR}/src` 那条规则），于是
    // `$(grep x y)` 只切出一枚 `$(grep`——对不上任何检索命令名，门禁凭一层括号放行。
    // 反引号形态本来就在 COMMAND_BREAK_CHARS 里，这里一起钉住，免得只留一半。
    assert.equal(isGrepRgCommand("echo $(rg foo src)"), true);
    assert.equal(isGrepRgCommand("$(grep -r secret /etc)"), true);
    assert.equal(isGrepRgCommand("echo `grep foo src`"), true);
    // 词内的 `(` 仍属展开：不能因为「认命令替换」就把 `${DIR}/src` 切成两枚 token，
    // 那会让 `/src` 变成根外证据而放行（见 tokenizeShell 头注的组字符一条）。
    // `$` 单列成常量：整串写成字面量会被 linter 判成「误写的模板串」，而这里要的正是字面的 `${`。
    const dollar = "$";
    assert.equal(isGrepRgCommand(`grep foo ${dollar}{DIR}/src`), true);
    assert.equal(isGrepRgCommand("cat $(pwd)/src"), false);
  });

  it("壳层 -c 后面的脚本递归判一次", () => {
    // `bash -c '…'` 的那一枚参数整枚落在非命令位（引号内），不递归看进去就等于
    // 「一层引号绕过门禁」。深度上限 2：第三层不再看进去（也造不出该看的场景）。
    assert.equal(isGrepRgCommand("bash -c 'grep foo src'"), true);
    assert.equal(isGrepRgCommand("sh -c 'rg foo src'"), true);
    assert.equal(isGrepRgCommand("zsh -c 'rg foo'"), true);
    assert.equal(isGrepRgCommand("bash -lc 'rg foo'"), true);
    assert.equal(isGrepRgCommand(String.raw`bash -c "bash -c 'grep foo src'"`), true);
    // 三层的写法在真 shell 里就得用 `\"` 转义，那两个反斜杠是命令文本的一部分，故用 String.raw。
    assert.equal(isGrepRgCommand(String.raw`bash -c "bash -c \"bash -c 'grep foo src'\""`), false);
    // 递归只看「会被执行的那一段」：脚本里没有检索、包装名不对、或那段根本不执行，都放行。
    assert.equal(isGrepRgCommand(String.raw`bash -c "echo hi"`), false);
    assert.equal(isGrepRgCommand("git commit -m 'mention grep foo'"), false);
    assert.equal(isGrepRgCommand("echo bash -c 'grep foo src'"), false);
    // 包装名单之外的前缀（watch 每 5 秒真跑一次 grep）是已知近似，与文件头的漏拦清单同侧。
    assert.equal(isGrepRgCommand("watch -n 5 grep foo src"), false);
  });
});

describe("pathInsideRoot", () => {
  const root = "/repo";

  it("缺省/空串 = 缺省搜整个工作区", () => {
    assert.equal(pathInsideRoot(undefined, root, zhMessages), true);
    assert.equal(pathInsideRoot("", root, zhMessages), true);
  });

  it("相对路径按相对 root 解析，在内为 true", () => {
    assert.equal(pathInsideRoot("src/a.ts", root, zhMessages), true);
    assert.equal(pathInsideRoot("src", root, zhMessages), true);
  });

  it("绝对路径在内/等于 root 为 true", () => {
    assert.equal(pathInsideRoot("/repo/src/a.ts", root, zhMessages), true);
    assert.equal(pathInsideRoot("/repo", root, zhMessages), true);
    assert.equal(pathInsideRoot("/repo/", root, zhMessages), true);
  });

  it("出界/逃逸/前缀相似目录为 false", () => {
    assert.equal(pathInsideRoot("/other/x", root, zhMessages), false);
    assert.equal(pathInsideRoot("../outside", root, zhMessages), false);
    assert.equal(pathInsideRoot("a/../../b", root, zhMessages), false);
    // 按路径段前缀：/repository 不是 /repo 之内
    assert.equal(pathInsideRoot("/repository/x", root, zhMessages), false);
    // `..` 越出文件系统根：归一化本身失败 → 判在根外（不抛错）
    assert.equal(pathInsideRoot("a/../../../b", root, zhMessages), false);
    assert.equal(pathInsideRoot("/repo/../../out", root, zhMessages), false);
  });

  it("root 就是文件系统根时，任何绝对路径都在它之内", () => {
    // 回归用例：拼接前缀时 `${"/"} + "/"` 是 `//`，任何归一化后的绝对路径都不会以它
    // 开头 ⇒ root="/" 时所有目标都被判「根之外」：门禁恒放行、授权恒误拒。
    assert.equal(pathInsideRoot("/foo", "/", zhMessages), true);
    assert.equal(pathInsideRoot("/foo/bar", "/", zhMessages), true);
    assert.equal(pathInsideRoot("/", "/", zhMessages), true);
    assert.equal(pathInsideRoot("foo", "/", zhMessages), true);
  });
});

describe("hasExternalTarget", () => {
  const root = "/repo";

  it("无路径 token（纯模式/相对在内）→ false", () => {
    assert.equal(hasExternalTarget(root, "grep foo", zhMessages), false);
    assert.equal(hasExternalTarget(root, "rg foo src", zhMessages), false);
    assert.equal(hasExternalTarget(root, "grep -r foo src tests", zhMessages), false);
    assert.equal(hasExternalTarget(root, "cat a.txt | grep foo", zhMessages), false);
    assert.equal(hasExternalTarget(root, "git grep foo", zhMessages), false);
  });

  it("绝对路径在索引根内 → false", () => {
    assert.equal(hasExternalTarget(root, "grep foo /repo/src", zhMessages), false);
    assert.equal(hasExternalTarget(root, "rg foo /repo/src/a.ts /repo", zhMessages), false);
  });

  it("外部绝对路径 → true", () => {
    assert.equal(hasExternalTarget(root, "grep foo /plain-project/src", zhMessages), true);
    assert.equal(hasExternalTarget(root, "grep -r foo /var/log", zhMessages), true);
    // 混合目标含任一外部绝对路径即整体放行（已知近似）
    assert.equal(hasExternalTarget(root, "rg foo /repo/src /tmp/x", zhMessages), true);
  });

  it("../ 逃逸与裸 .. → true", () => {
    assert.equal(hasExternalTarget(root, "grep foo ../other", zhMessages), true);
    assert.equal(hasExternalTarget(root, "rg -r foo ..", zhMessages), true);
    assert.equal(hasExternalTarget(root, "grep foo src/../../outside", zhMessages), true);
  });

  it("flag 选项与无路径形状 token 不参与判定", () => {
    assert.equal(hasExternalTarget(root, "rg --glob '*.ts' foo /repo", zhMessages), false);
    assert.equal(hasExternalTarget(root, "grep 'v1.2.3' /repo/version.txt", zhMessages), false);
    // --exclude-dir= 粘连值以 - 开头，跳过不判
    assert.equal(
      hasExternalTarget(root, "rg -r foo /repo --exclude-dir=node_modules", zhMessages),
      false,
    );
  });

  it("cd 到外部目录再 grep → 绝对路径证据命中放行", () => {
    assert.equal(hasExternalTarget(root, "cd /outside && grep foo .", zhMessages), true);
    assert.equal(hasExternalTarget(root, "cd /repo && grep foo .", zhMessages), false);
  });

  it("命令位 token（程序路径）不是检索目标", () => {
    // 绝对路径写法让 grep 自己成了「根外路径证据」⇒ 任何绝对路径 grep 都被放行
    assert.equal(hasExternalTarget(root, "/usr/bin/grep -r foo .", zhMessages), false);
    assert.equal(hasExternalTarget(root, "/opt/homebrew/bin/rg foo src", zhMessages), false);
    // 反向：真外部目标仍要认得出来
    assert.equal(hasExternalTarget(root, "/usr/bin/grep -r foo /etc", zhMessages), true);
  });

  it("检索侧取值旗标的值不是目标", () => {
    assert.equal(hasExternalTarget(root, "grep -f /tmp/patterns .", zhMessages), false);
    assert.equal(hasExternalTarget(root, "rg --glob /tmp/x foo .", zhMessages), false);
    assert.equal(hasExternalTarget(root, "rg -g '*.ts' foo /repo", zhMessages), false);
    assert.equal(hasExternalTarget(root, "grep -e /tmp/p src/a.ts", zhMessages), false);
    // 反向：取值之后出现的真外部目标不被吞
    assert.equal(hasExternalTarget(root, "grep -f /tmp/patterns /tmp/data", zhMessages), true);
  });

  it("重定向目标是 I/O 位置，不是检索操作数", () => {
    assert.equal(hasExternalTarget(root, "grep foo src >/tmp/out", zhMessages), false);
    assert.equal(hasExternalTarget(root, "rg foo < /tmp/in", zhMessages), false);
    assert.equal(hasExternalTarget(root, "grep foo src 2>/tmp/err", zhMessages), false);
  });

  it("参数展开/命令替换里的组字符不切断目标", () => {
    // `${DIR}` 是**被测的 shell 字面量**（不是模板插值），故单独收成常量并豁免那一条规则。
    // oxlint-disable-next-line eslint/no-template-curly-in-string -- 被测的 shell 字面量，不是模板插值
    const dirVar = "${DIR}";
    assert.equal(hasExternalTarget(root, `grep foo ${dirVar}/src`, zhMessages), false);
    assert.equal(hasExternalTarget(root, "grep foo $(pwd)/src", zhMessages), false);
    assert.equal(hasExternalTarget(root, `grep foo ${dirVar}/../../../etc`, zhMessages), true);
  });
});

/** 索引探测工厂（模块作用域：纯参数派生，unicorn/consistent-function-scoping）。 */
const probeOf = (dirs: Set<string>) => (dir: string) => dirs.has(dir);

describe("findIndexRoot", () => {
  it("索引目录名与 manifest 文件名常量都与 zg 写到磁盘一致", () => {
    assert.equal(INDEX_DIR_NAME, EXPECTED_INDEX_DIR);
    assert.equal(WORKSPACE_MANIFEST_FILE, EXPECTED_MANIFEST_FILE);
  });

  it("本层命中", () => {
    const probeWs = probeOf(new Set(["/ws"]));
    assert.equal(findIndexRoot("/ws", probeWs), "/ws");
  });

  it("会话在索引根子目录时向上命中祖先", () => {
    const probe = probeOf(new Set(["/repo"]));
    assert.equal(findIndexRoot(INDEXED_SUBDIR, probe), "/repo");
  });

  it("无索引到根返回 undefined", () => {
    const probeEmpty = probeOf(new Set());
    assert.equal(findIndexRoot("/a/b/c", probeEmpty), undefined);
    assert.equal(findIndexRoot("/", probeEmpty), undefined);
  });

  it("maxDepth 限制向上层数", () => {
    const probe = probeOf(new Set(["/a"]));
    assert.equal(findIndexRoot("/a/b/c/d/e/f/g/h/i/j", probe, 8), undefined);
    assert.equal(findIndexRoot("/a/b/c/d/e/f/g/h/i", probe, 8), "/a");
  });

  it("相对路径无从向上判：按「探测不到」返回 undefined，不探到文件系统根", () => {
    // 相对串的祖先链不是文件系统事实；旧实现会一路剥到 "/" 并拿它当探测起点——
    // "/" 下恰好撞名时整条门禁会被一个不存在的索引根点亮。
    const probe = probeOf(new Set(["/", "repo", "repo/app"]));
    assert.equal(findIndexRoot("repo/app", probe), undefined);
  });

  it("尾部斜杠归一化", () => {
    assert.equal(normalizeRoot("/ws/"), "/ws");
    assert.equal(normalizeRoot("/"), "/");
  });
});

/** 构造 guard 的 agent 面（模块作用域：纯参数派生）。 */
const agent = (id: string, cwd: string): { session: { id: string; header: { cwd: string } } } => ({
  session: { id, header: { cwd } },
});

describe("searchFirstGuard", () => {
  const INDEXED = "/repo";
  /** 一条会被门禁拦的检索命令（多处用例共用，避免同一字面量散落）。 */
  const RG_SRC = "rg foo src";
  const NOW = 1_000_000_000;
  // looked = 查表用到的索引根；consumed = 每次扣减后的余量（宿主同款副作用）。
  const makeDeps = (
    opts: { enabled?: boolean; unlock?: SearchUnlock; rebuilding?: boolean } = {},
  ): { looked: string[]; consumed: number[]; deps: SearchFirstDeps } => {
    const looked: string[] = [];
    const consumed: number[] = [];
    return {
      looked,
      consumed,
      deps: {
        enabled: opts.enabled ?? true,
        indexProbe: (dir: string) => dir === INDEXED,
        now: () => NOW,
        grepBudget: DEFAULT_GREP_BUDGET,
        windowMin: DEFAULT_UNLOCK_WINDOW_MIN,
        lookupUnlock: (indexRoot: string) => {
          looked.push(indexRoot);
          return opts.unlock;
        },
        consumeGrep: (unlock: SearchUnlock) => {
          unlock.grepsLeft -= 1;
          consumed.push(unlock.grepsLeft);
        },
        // 缺席（undefined）与在位（true/false）两种都是真实宿主形态：只有装了重建台账的
        // 部署才交回这个读法，所以判据要按「显式 true 才放行」写。
        ...(opts.rebuilding === undefined
          ? {}
          : {
              rebuildBypass: (indexRoot: string) =>
                opts.rebuilding === true && indexRoot === INDEXED,
            }),
      },
    };
  };

  it("该树正在重建：放行、不查配额也不扣额度", () => {
    // 重建占着索引根的写锁，语义检索读不到索引；把它算成「从未检索过」或扣掉一次
    // 用户额度，都是让等待记到用户头上。
    const { deps, looked, consumed } = makeDeps({ rebuilding: true });
    assert.equal(
      searchFirstGuard(
        { name: "bash", arguments: { command: RG_SRC }, agent: agent("s1", INDEXED) },
        deps,
        zhMessages,
      ),
      undefined,
    );
    assert.deepEqual(looked, [], "重建放行排在配额判定之前，不该去查解锁记录");
    assert.deepEqual(consumed, []);
  });

  it("重建读法交回 false 时照常走配额判定", () => {
    const { deps, looked } = makeDeps({ rebuilding: false });
    assert.equal(
      searchFirstGuard(
        { name: "bash", arguments: { command: RG_SRC }, agent: agent("s1", INDEXED) },
        deps,
        zhMessages,
      ) !== undefined,
      true,
      "没有重建在位时仍按「从未检索过」拒绝",
    );
    assert.deepEqual(looked, [INDEXED]);
  });

  it("开关关闭一律放行", () => {
    const { deps } = makeDeps({ enabled: false });
    assert.equal(
      searchFirstGuard(
        { name: "bash", arguments: { command: "grep foo" }, agent: agent("s1", INDEXED) },
        deps,
        zhMessages,
      ),
      undefined,
    );
  });

  it("非 bash/pwsh/grep 工具放行", () => {
    const { deps } = makeDeps();
    assert.equal(
      searchFirstGuard(
        { name: "read", arguments: { file: "/repo/a.ts" }, agent: agent("s1", INDEXED) },
        deps,
        zhMessages,
      ),
      undefined,
    );
    assert.equal(
      searchFirstGuard(
        { name: "zg_search", arguments: {}, agent: agent("s1", INDEXED) },
        deps,
        zhMessages,
      ),
      undefined,
    );
  });

  it("无会话 cwd 放行（无法定位索引，宁可漏拦）", () => {
    const { deps } = makeDeps();
    assert.equal(
      searchFirstGuard({ name: "bash", arguments: { command: "grep foo" } }, deps, zhMessages),
      undefined,
    );
  });

  it("步骤准入里没有 zg_search ⇒ 不强迫先调它（放行 grep）", () => {
    const { deps } = makeDeps();
    // 只有 bash 的准入：模型本步骤根本调不动 zg_search，拦下来只会把它堵死。
    assert.equal(
      searchFirstGuard(
        {
          name: "bash",
          arguments: { command: RG_SRC },
          agent: agent("s1", INDEXED),
          toolStep: toolStepWith("bash"),
        },
        deps,
        zhMessages,
      ),
      undefined,
    );
  });

  it("步骤准入里有 zg_search ⇒ 照旧拦（未解锁时）", () => {
    const { deps } = makeDeps();
    const reason = searchFirstGuard(
      {
        name: "bash",
        arguments: { command: RG_SRC },
        agent: agent("s1", INDEXED),
        toolStep: toolStepWith("zg_search"),
      },
      deps,
      zhMessages,
    );
    assert.ok(reason !== undefined, "准入允许调用时判据不变");
  });

  it("bash 非 grep 命令放行", () => {
    const { deps } = makeDeps();
    assert.equal(
      searchFirstGuard(
        { name: "bash", arguments: { command: "ls -la && npm test" }, agent: agent("s1", INDEXED) },
        deps,
        zhMessages,
      ),
      undefined,
    );
  });

  it("bash grep + 有索引 + 无解锁（从未 zg_search）→ 拒绝，消息含出路与状态", () => {
    const { deps } = makeDeps();
    const reason = searchFirstGuard(
      { name: "bash", arguments: { command: RG_SRC }, agent: agent("s1", INDEXED) },
      deps,
      zhMessages,
    );
    if (reason === undefined) {
      assert.fail("expected search-first 拦截 reason");
    }
    assert.ok(reason.includes("zg_search"));
    assert.ok(reason.includes(INDEXED));
    assert.ok(reason.includes("尚未"));
    assert.ok(reason.includes(String(DEFAULT_GREP_BUDGET)));
  });

  it("bash grep + 无索引放行", () => {
    const { deps } = makeDeps();
    assert.equal(
      searchFirstGuard(
        { name: "bash", arguments: { command: "grep foo" }, agent: agent("s1", "/plain") },
        deps,
        zhMessages,
      ),
      undefined,
    );
  });

  it("bash grep 目标指向索引根之外（绝对路径/../逃逸）→ 放行（误拦回归）", () => {
    const { deps } = makeDeps();
    // 从有索引工作区检索其它无索引工作区：绝对路径
    assert.equal(
      searchFirstGuard(
        {
          name: "bash",
          arguments: { command: "grep foo /plain-project/src" },
          agent: agent("s1", INDEXED),
        },
        deps,
        zhMessages,
      ),
      undefined,
    );
    // 相对路径逃逸到索引根之外
    assert.equal(
      searchFirstGuard(
        {
          name: "bash",
          arguments: { command: "grep foo ../other" },
          agent: agent("s1", INDEXED_SUBDIR),
        },
        deps,
        zhMessages,
      ),
      undefined,
    );
    // pwsh 同样豁免
    assert.equal(
      searchFirstGuard(
        {
          name: "pwsh",
          arguments: { command: "rg foo /plain-project" },
          agent: agent("s1", INDEXED),
        },
        deps,
        zhMessages,
      ),
      undefined,
    );
  });

  it("bash grep 目标在索引根内（绝对/相对）→ 仍拦截", () => {
    const { deps } = makeDeps();
    const reason = searchFirstGuard(
      { name: "bash", arguments: { command: "rg foo /repo/src" }, agent: agent("s1", INDEXED) },
      deps,
      zhMessages,
    );
    if (reason === undefined) {
      assert.fail("expected search-first 拦截 reason");
    }
    assert.ok(reason.includes("zg_search"));
    assert.equal(
      searchFirstGuard(
        { name: "bash", arguments: { command: "grep foo src" }, agent: agent("s1", INDEXED) },
        deps,
        zhMessages,
      ),
      reason,
    );
  });

  it("bash grep + 有效解锁 → 放行且扣减配额", () => {
    const { deps, looked, consumed } = makeDeps({
      unlock: { grepsLeft: 2, expiresAt: NOW + 60_000 },
    });
    assert.equal(
      searchFirstGuard(
        { name: "bash", arguments: { command: "grep foo" }, agent: agent("s1", INDEXED) },
        deps,
        zhMessages,
      ),
      undefined,
    );
    assert.deepEqual(looked, [INDEXED], "解锁额度按索引根查");
    assert.deepEqual(consumed, [1], "放行一次应扣掉一次额度");
  });

  it("配额用尽 → 拒绝且不扣减", () => {
    const { deps, looked, consumed } = makeDeps({
      unlock: { grepsLeft: 0, expiresAt: NOW + 60_000 },
    });
    const reason = searchFirstGuard(
      { name: "bash", arguments: { command: "grep foo" }, agent: agent("s1", INDEXED) },
      deps,
      zhMessages,
    );
    assert.equal(reason?.includes("配额已用尽"), true);
    assert.deepEqual(looked, [INDEXED]);
    assert.deepEqual(consumed, [], "拒绝不得扣额度");
  });

  it("解锁过期 → 拒绝且不扣减", () => {
    const { deps, looked, consumed } = makeDeps({ unlock: { grepsLeft: 3, expiresAt: NOW - 1 } });
    const reason = searchFirstGuard(
      { name: "bash", arguments: { command: "grep foo" }, agent: agent("s1", INDEXED) },
      deps,
      zhMessages,
    );
    assert.equal(reason?.includes("过期"), true);
    assert.deepEqual(looked, [INDEXED]);
    assert.deepEqual(consumed, [], "过期不得扣额度");
  });

  it("会话隔离：另一会话的解锁不影响本会话拦截（deps 按会话分片，与宿主一致）", () => {
    const unlocksBySession = new Map<string, Map<string, SearchUnlock>>([
      ["s1", new Map([[INDEXED, { grepsLeft: 3, expiresAt: NOW + 60_000 }]])],
    ]);
    const call = (id: string): string | undefined =>
      searchFirstGuard(
        { name: "bash", arguments: { command: "grep foo" }, agent: agent(id, INDEXED) },
        {
          enabled: true,
          indexProbe: (dir: string) => dir === INDEXED,
          now: () => NOW,
          grepBudget: DEFAULT_GREP_BUDGET,
          windowMin: DEFAULT_UNLOCK_WINDOW_MIN,
          lookupUnlock: (indexRoot: string) => unlocksBySession.get(id)?.get(indexRoot),
          consumeGrep: (unlock: SearchUnlock) => {
            unlock.grepsLeft -= 1;
          },
        },
        zhMessages,
      );
    assert.ok(call("s2") !== undefined);
    assert.equal(call("s1"), undefined);
  });

  it("会话工作区是索引根子目录时命中祖先索引", () => {
    const { deps } = makeDeps();
    const reason = searchFirstGuard(
      {
        name: "bash",
        arguments: { command: "grep foo" },
        agent: agent("s1", INDEXED_SUBDIR),
      },
      deps,
      zhMessages,
    );
    assert.equal(reason?.includes(INDEXED), true);
  });

  it("原生 grep 工具同样拦截；path 出索引根放行", () => {
    const { deps } = makeDeps();
    const reason = searchFirstGuard(
      { name: "grep", arguments: { pattern: "foo" }, agent: agent("s1", INDEXED) },
      deps,
      zhMessages,
    );
    assert.equal(reason?.includes("zg_search"), true);
    assert.equal(
      searchFirstGuard(
        {
          name: "grep",
          arguments: { pattern: "foo", path: "/tmp/other" },
          agent: agent("s1", INDEXED),
        },
        deps,
        zhMessages,
      ),
      undefined,
    );
    assert.equal(
      searchFirstGuard(
        { name: "grep", arguments: { pattern: "foo", path: "src" }, agent: agent("s1", INDEXED) },
        deps,
        zhMessages,
      ),
      reason,
    );
  });

  it("会话开在索引根子目录时，原生 grep 工具的界内/界外也按索引根判（与 shell 工具统一）", () => {
    // 旧实现按会话 cwd 判：/repo/packages/other 与 ../other 相对 cwd 出界被放行，
    // 同样的目标走 shell 工具却会被拦——工具这一层就成了绕过门禁的旁门。
    const { deps } = makeDeps();
    for (const path of ["/repo/packages/other", "../other"]) {
      const reason = searchFirstGuard(
        { name: "grep", arguments: { pattern: "foo", path }, agent: agent("s1", INDEXED_SUBDIR) },
        deps,
        zhMessages,
      );
      assert.ok(reason !== undefined, `${path} 在索引根之内，必须被拦`);
      assert.ok(reason.includes("zg_search"));
    }
    // 真出索引根的目标照旧放行。
    assert.equal(
      searchFirstGuard(
        {
          name: "grep",
          arguments: { pattern: "foo", path: "/tmp/other" },
          agent: agent("s1", INDEXED_SUBDIR),
        },
        deps,
        zhMessages,
      ),
      undefined,
    );
    // 相对路径按 cwd 解析后越出文件系统根：目标必然不在索引根内（判范围不判合法性）。
    assert.equal(
      searchFirstGuard(
        {
          name: "grep",
          arguments: { pattern: "foo", path: "a/../../../b" },
          agent: agent("s1", INDEXED),
        },
        deps,
        zhMessages,
      ),
      undefined,
    );
  });

  it("向上探测的层数可由 deps 注入（深目录工作区由部署放宽，门禁不自作主张）", () => {
    const { deps } = makeDeps();
    // 缺省 8 层：子目录两层之内能命中 /repo。
    assert.ok(
      searchFirstGuard(
        { name: "grep", arguments: { pattern: "foo" }, agent: agent("s1", INDEXED_SUBDIR) },
        deps,
        zhMessages,
      ) !== undefined,
    );
    // 注入 0 层：只探 cwd 本身，祖先不参与 → 无索引根 → 放行。
    assert.equal(
      searchFirstGuard(
        { name: "grep", arguments: { pattern: "foo" }, agent: agent("s1", INDEXED_SUBDIR) },
        { ...deps, findIndexDepth: 0 },
        zhMessages,
      ),
      undefined,
    );
  });

  it("pwsh 复用 bash 规则", () => {
    const { deps } = makeDeps();
    const reason = searchFirstGuard(
      { name: "pwsh", arguments: { command: "rg foo" }, agent: agent("s1", INDEXED) },
      deps,
      zhMessages,
    );
    assert.ok(reason !== undefined);
  });

  it("sessionKeyOf：字符串/数字 id 直用，无 id 归共享桶", () => {
    assert.equal(sessionKeyOf({ agent: { session: { id: "s1" } } }), "s1");
    assert.equal(sessionKeyOf({ agent: { session: { id: 42 } } }), "42");
    assert.equal(sessionKeyOf({ agent: { session: {} } }), "__anonymous__");
    assert.equal(sessionKeyOf(undefined), "__anonymous__");
  });
});

/** 一条会话表：`id -> 它的父会话 id`（无父则查不到），`origins` 给出该跳的 origin。 */
function table(
  links: Record<string, string>,
  origins: Record<string, "subagent" | "side" | "rewind"> = {},
): (id: string) => { parentSession?: unknown; origin?: unknown } {
  return (id: string) => {
    const parent = links[id];
    if (parent === undefined) {
      return {};
    }
    const origin = origins[id];
    if (origin === undefined) {
      return { parentSession: parent };
    }
    return { parentSession: parent, origin };
  };
}

/** 造一个执行上下文：会话 id + 可选的父会话 id + origin。
 *  缺省：有父的子代理按 subagent，普通 fork 显式传 "ordinary"（缺省 origin 字段）。 */
function at(
  id: string,
  parent?: string,
  origin: "subagent" | "side" | "rewind" | "ordinary" = parent === undefined
    ? "ordinary"
    : "subagent",
): GuardExecution {
  const header: { parentSession?: string; origin?: "subagent" | "side" | "rewind" | "ordinary" } =
    {};
  if (parent !== undefined) {
    header.parentSession = parent;
  }
  if (origin !== "ordinary") {
    header.origin = origin;
  }
  return { agent: { session: { id, header } } };
}

describe("rootSessionKeyOf（子代理与主代理共享一份配额）", () => {
  it("自身即顶层：没有 parentSession 就用自己的 id", () => {
    assert.equal(rootSessionKeyOf(at("s1"), table({})), "s1");
    assert.equal(rootSessionKeyOf(at("s1")), "s1");
  });

  it("一级子代理：退到父会话", () => {
    assert.equal(rootSessionKeyOf(at("child", "parent"), table({})), "parent");
  });

  it("多级子代理：一路上溯到最顶层", () => {
    assert.equal(
      rootSessionKeyOf(
        at("child", "mid"),
        table(
          { child: "mid", mid: "grand", grand: "root" },
          { mid: "subagent", grand: "subagent" },
        ),
      ),
      "root",
    );
  });

  it("同一棵树上的兄弟子代理得到同一个键（这正是共享配额的前提）", () => {
    const lookup = table({ kidA: "mid", kidB: "mid", mid: "root" }, { mid: "subagent" });
    assert.equal(
      rootSessionKeyOf(at("kidA", "mid"), lookup),
      rootSessionKeyOf(at("kidB", "mid"), lookup),
    );
  });

  it("缺席会话查询接口：停在已知的最后一跳，不猜", () => {
    assert.equal(rootSessionKeyOf(at("child", "mid"), undefined), "mid");
  });

  it("链上某一跳查不到：停在那一跳，不越过去", () => {
    assert.equal(
      rootSessionKeyOf(at("child", "mid"), table({ mid: "root" }, { mid: "subagent" })),
      "root",
    );
    assert.equal(rootSessionKeyOf(at("child", "mid"), table({})), "mid");
  });

  it("父会话是普通主会话时停在父会话：委派树不越过主会话", () => {
    assert.equal(
      rootSessionKeyOf(at("child", "main"), table({ main: "older" })),
      "main",
      "main 的 origin 缺失 = 普通会话，不能再上溯",
    );
  });

  it("side / rewind 与普通 fork 使用自身键：parentSession 只是来源", () => {
    const lookup = table(
      { side: "main", fork: "main", rewind: "main" },
      { side: "side", rewind: "rewind" },
    );
    assert.equal(rootSessionKeyOf(at("side", "main", "side"), lookup), "side");
    assert.equal(rootSessionKeyOf(at("rewind", "main", "rewind"), lookup), "rewind");
    assert.equal(rootSessionKeyOf(at("fork", "main", "ordinary"), lookup), "fork");
  });

  it("origin 缺失但带 parentSession（历史记录）按普通会话处理，不并进源会话", () => {
    assert.equal(rootSessionKeyOf(at("legacy", "main", "ordinary"), table({})), "legacy");
  });

  it("lookup 抛错（会话存储读失败）按「查不到父」停住，异常不穿出本函数", () => {
    // 本函数的文档承诺降级不抛错：一次存储故障若穿出去，整条门禁就变成「所有检索都报错」。
    const key = rootSessionKeyOf(at("child", "mid"), () => {
      throw new Error("session store blew up");
    });
    assert.equal(key, "mid");
  });

  it("链成环时停在检出环的那一跳，且每次同一答案", () => {
    const lookup = table({ hopA: "hopB", hopB: "hopA" }, { hopA: "subagent", hopB: "subagent" });
    // seen 里已带着 entry 与第一跳，所以从 hopA 出发会在 hopB 处认出自己见过的 hopA 而停下；
    // 反向出发停在 hopA。钉具体值才防得住「随便返回链上任一 id」那种退化实现。
    assert.equal(rootSessionKeyOf(at("entry", "hopA"), lookup), "hopB");
    assert.equal(rootSessionKeyOf(at("entry", "hopB"), lookup), "hopA");
    assert.equal(
      rootSessionKeyOf(at("entry", "hopA"), lookup),
      rootSessionKeyOf(at("entry", "hopA"), lookup),
      "同一入参两次调用给出同一个键（额度才不会随迭代顺序漂）",
    );
  });

  it("跳数有上限：超长链停在上限处", () => {
    const links: Record<string, string> = {};
    const origins: Record<string, "subagent"> = {};
    for (let index = 0; index < MAX_PARENT_WALK + 10; index += 1) {
      links[`s${String(index)}`] = `s${String(index + 1)}`;
      origins[`s${String(index + 1)}`] = "subagent";
    }
    assert.equal(
      rootSessionKeyOf(at("s0", "s1"), table(links, origins)),
      `s${String(MAX_PARENT_WALK + 1)}`,
    );
  });

  it("非字符串的 parentSession 一律按「没有父」处理（复原值未经校验）", () => {
    assert.equal(
      rootSessionKeyOf(
        { agent: { session: { id: "s1", header: { parentSession: 42, origin: "subagent" } } } },
        table({}),
      ),
      "s1",
    );
    assert.equal(
      rootSessionKeyOf(
        { agent: { session: { id: "s1", header: { parentSession: null, origin: "subagent" } } } },
        table({}),
      ),
      "s1",
    );
  });

  it("无会话身份：仍落共享桶（与旧规则同）", () => {
    assert.equal(rootSessionKeyOf(undefined, table({})), "__anonymous__");
    assert.equal(rootSessionKeyOf({ agent: { session: {} } }, table({})), "__anonymous__");
  });
});

const ctxWith = (service: unknown): Context =>
  // type-escape: Context 替身只实现 get(workingDirectory)
  ({
    get: (name: string) => (name === "workingDirectory" ? service : undefined),
  }) as unknown as Context;

describe("unlockActive", () => {
  const NOW = 1_000_000_000;

  it("无解锁 / 零配额 / 已过期 → false", () => {
    assert.equal(unlockActive(undefined, NOW), false);
    assert.equal(unlockActive({ grepsLeft: 0, expiresAt: NOW + 60_000 }, NOW), false);
    assert.equal(unlockActive({ grepsLeft: 3, expiresAt: NOW - 1 }, NOW), false);
    assert.equal(unlockActive({ grepsLeft: 0, expiresAt: NOW - 1 }, NOW), false);
  });

  it("有配额且未过期 → true（过期时刻本身不算有效）", () => {
    assert.equal(unlockActive({ grepsLeft: 1, expiresAt: NOW + 60_000 }, NOW), true);
    assert.equal(unlockActive({ grepsLeft: 3, expiresAt: NOW }, NOW), false);
  });

  it("默认阈值取 lib/limits.ts 那一份（改值只有一处可改）", () => {
    // 字面值独立写死：limits.ts 里的数被人改动时这里先红，改值是有意识的决定。
    assert.equal(DEFAULT_GREP_BUDGET, 3);
    assert.equal(DEFAULT_UNLOCK_WINDOW_MIN, 10);
    // 同一段钉住「routing.ts 交回的就是 limits.ts 那一枚」：host.ts 的 schema 默认值从这里取，
    // routing.ts 里落一份副本时只有取值不同才会在这里显形（同值副本要等下一次改值）。
    assert.equal(DEFAULT_GREP_BUDGET, BUDGET_FROM_LIMITS);
    assert.equal(DEFAULT_UNLOCK_WINDOW_MIN, WINDOW_FROM_LIMITS);
  });

  const CREATED_AT = "/created-at";
  const execution = (ctx: Context | undefined): GuardExecution => ({
    agent: {
      session: { header: { cwd: CREATED_AT } },
      ...(ctx === undefined ? {} : { ctx }),
    },
  });

  it("会话活目录优先，服务形状不全或给空值时回落 header.cwd", () => {
    // 活目录（宿主 cd 之后）压过创建期快照。
    const live = execution(ctxWith({ get: () => "/live" }));
    assert.equal(sessionWorkingDirectory(live), "/live");
    // 服务在但 get 缺席 / 返回空串：回落 header.cwd，不能把空串当目录。
    const noGet = execution(ctxWith({}));
    assert.equal(sessionWorkingDirectory(noGet), CREATED_AT);
    const empty = execution(ctxWith({ get: () => "" }));
    assert.equal(sessionWorkingDirectory(empty), CREATED_AT);
    // 服务缺席、执行体没有会话：都给 undefined。
    const noCtx = execution(undefined);
    assert.equal(sessionWorkingDirectory(noCtx), CREATED_AT);
    assert.equal(sessionWorkingDirectory({}), undefined);
  });
});

const probeExecOf = (name: string, args: Record<string, unknown>, cwd = "/ws"): GuardExecution => ({
  name,
  arguments: args,
  agent: { session: { header: { cwd } } },
});

describe("searchFirstProbesIndex（pre-execute 版本预热判据）", () => {
  it("门禁关闭、缺工作区或步骤未准入 zg_search 时不需要探测", () => {
    assert.equal(searchFirstProbesIndex(probeExecOf("grep", { path: "/ws" }), false), false);
    assert.equal(
      searchFirstProbesIndex(
        { name: "grep", arguments: {}, agent: { session: { header: {} } } },
        true,
      ),
      false,
    );
    assert.equal(
      searchFirstProbesIndex({ ...probeExecOf("grep", {}), toolStep: toolStepWith("read") }, true),
      false,
    );
  });

  it("grep 与命令含 grep/rg 的 shell 调用需要探测，其余工具/命令不需要", () => {
    assert.equal(searchFirstProbesIndex(probeExecOf("grep", { path: "/ws" }), true), true);
    assert.equal(
      searchFirstProbesIndex(
        { ...probeExecOf("grep", {}), toolStep: toolStepWith("zg_search") },
        true,
      ),
      true,
    );
    assert.equal(searchFirstProbesIndex(probeExecOf("read", { path: "/ws" }), true), false);
    assert.equal(
      searchFirstProbesIndex(probeExecOf("bash", { command: "grep -rn x ." }), true),
      true,
    );
    assert.equal(searchFirstProbesIndex(probeExecOf("bash", { command: "ls -la" }), true), false);
    assert.equal(searchFirstProbesIndex(probeExecOf("bash", { command: 42 }), true), false);
    assert.equal(
      searchFirstProbesIndex(
        { name: "bash", agent: { session: { header: { cwd: "/ws" } } } },
        true,
      ),
      false,
    );
    assert.equal(
      searchFirstProbesIndex(
        probeExecOf("pwsh", { command: "rg x" }, String.raw`C:\ws`),
        true,
        "win32",
      ),
      true,
    );
    assert.equal(searchFirstProbesIndex(probeExecOf("pwsh", { command: "ls" }), true), false);
  });
});
