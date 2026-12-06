import path from "node:path";
import { createRequire } from "node:module";
import { defineConfig } from "vitest/config";
import { parseAst } from "rolldown/parseAst";
import { definePackageConfig } from "@jayyuen66/dsh-plugin-shared/config/vitest.base";
import { viteDecorators } from "@jayyuen66/dsh-plugin-shared/lib/decorator-lowering";
import { embeddingCached } from "./test/embedding-cache.ts";
import { canMakeUnreadableFile } from "./test/permission-probe.ts";
import { zgOnPath, zgProbeReason } from "./test/zg-available.ts";

// 装饰器降级要一枚 tsc（见 build-host.mjs 同一段）。`definePackageConfig` 只读
// `coverageInclude` 与 `test`，顶层多传的 `plugins` 会被它静默丢掉——必须自己
// `defineConfig` 展开合并。
const tscEntry = path.join(
  path.dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);

/** 装饰器门槛用的解析器：注入本仓的 rolldown parseAst（shared 不声明 rolldown 依赖）。 */
const parseSource = (code: string, id: string): ReturnType<typeof parseAst> =>
  parseAst(code, { lang: "ts" }, id);

// ---------------------------------------------------------------------------------------
// 平台与外部能力的门控只留在**配置层**：用例体内不再自报跳过，前置不满足时整批文件
// 直接不进入收集面（vitest 的 test.exclude）。「没跑」与「跑了并跳过」是两种读数，混同
// 之后覆盖率与门禁都失去意义——枚举里的每一格都得真跑，不跑的那格根本不在台面上。
//
// 每条排除都在求值期打一行说明，不许静默少跑。说明走 stderr（console.warn）：stdout 被
// 共享门禁的配置读取器当 JSON 解析（dsh-plugin-shared/lib/gates/test-registration.ts 的
// CONFIG_READER 那一段），多打一行会把「这一份配置声明了什么收集面」读坏。
// ---------------------------------------------------------------------------------------

/** 一条排除：为什么排、排掉哪些路径（说明与判据同源，免得后来人只看到 glob）。 */
interface Exclusion {
  readonly reason: string;
  readonly patterns: readonly string[];
}

const exclusions: Exclusion[] = [];

// POSIX 的权限位、符号链接与真 shell（bash -c 的单引号语义）只在 POSIX 上成立。
if (process.platform === "win32") {
  exclusions.push({
    reason: "win32 的 mode 位只翻只读位、符号链接与 bash 语义都不是 POSIX 那一套",
    patterns: ["test/platform/posix/**"],
  });
} else if (!canMakeUnreadableFile()) {
  // POSIX 上的子集：还要真能造出「属主也读不了」的文件（root 绕过 DAC，mode 000 对 root
  // 照样可读，且真 zg 也读得了 ⇒ 那几条用例要判的 EACCES 在 root 下根本不存在）。
  exclusions.push({
    reason: `${process.platform} 上当前用户是 root：chmod 000 造不出「属主也读不了」的文件`,
    patterns: ["test/platform/posix/permission/**"],
  });
}

// macOS 的 tmpdir() 解析后带 /private 前缀（/var/folders/… → /private/var/folders/…），
// 清单里记 realpath 而调用方给未解析形式的那条判据只在 darwin 上成立。
if (process.platform !== "darwin") {
  exclusions.push({
    reason: `${process.platform} 没有 macOS 的 /private 前缀解析`,
    patterns: ["test/platform/darwin/**"],
  });
}

// 真 zg CLI：本包的**运行期**依赖（用户自己 npm install -g @zvec/zvec-grep），探针不错就不收。
// 判据是 test/zg-available.ts 的 probeZg()：真跑 `zg --version`、读得懂、不低于下限。
if (!zgOnPath()) {
  exclusions.push({
    reason: `真 zg 不可用（${zgProbeReason()}）`,
    patterns: ["test/integration/**", "test/e2e/zg-cli*.test.ts"],
  });
}

// 本地 embedding 权重：索引通道那几组要 potion 的 safetensors 就在本机，缺了 zg 会改成联网
// 下载几百 MB —— 那不是本包契约该背的条件，属于可选能力，按配置层整片排除。
// 取值与 test/integration/host-stack.ts 的 TEST_EMBEDDING 同一个字面量；这里不能 import 它
// （它会拖进真 Cordis / ToolRuntime，配置求值期不该付那份代价）。
const TEST_EMBEDDING = "local/potion-code-16m-v2";
if (!embeddingCached(TEST_EMBEDDING)) {
  exclusions.push({
    reason: `本地没有 ${TEST_EMBEDDING} 的模型权重（建索引会改成联网下载）`,
    // 重建接口与真实工具那两层也会起 `zg --index`：不缺权重时它们只是慢，缺权重时
    // 会先下载 31 MiB 再建索引，60s 的用例预算不够，红出来的是「作业没落定」。
    // 这三份文件与 index/** 一样依赖同一份权重，前置不满足就整片移出收集面。
    patterns: [
      "test/integration/index/**",
      "test/integration/rebuild-endpoints.test.ts",
      "test/integration/tools-real.test.ts",
      "test/e2e/zg-cli-index.test.ts",
    ],
  });
}

const excludedTestFiles = [...new Set(exclusions.flatMap((entry) => entry.patterns))];

for (const entry of exclusions) {
  console.warn(`[vitest.config] 前置不满足，整片移出收集面：${entry.patterns.join("、")}
    —— ${entry.reason}`);
}

// 公共配置（test.include / environment / testTimeout / provider / reporter / reportsDirectory /
// 覆盖率目标集与运行标记）在 shared/config/vitest.base.ts 唯一来源；这里只留本包差异。
const base = definePackageConfig({
  coverageInclude: [
    "host.ts",
    "lib/**/*.ts",
    // 以下只是强调项；全源码会由 shared 统一追加，src/client-entry.ts 同样进目标集，
    // 必须由 DOM 渲染测试覆盖（不再靠 coverageInclude 排除浏览器入口）。
    "src/ui-messages.ts",
    "src/rebuild-reader.ts",
  ],
  test: {
    ...(excludedTestFiles.length === 0 ? {} : { exclude: excludedTestFiles }),
    // 真 zg 在场时串行跑文件：integration / e2e 会各起真宿主与真 zg 子进程，
    // 共享同一份 ~/.zvec-grep daemon 与 CPU；54 个文件并发时 macOS runner 上
    // 一次重建会超过用例的 60s 落定预算，红出来的是「作业没落定」而不是代码错。
    ...(zgOnPath() ? { fileParallelism: false } : {}),
  },
});

// 装饰器预转换插件在场时，Vite 会把 `@deepseek-ai/dsh-error` 的两条导入拆成两个模块实例：
// 源码 `lib/zg-tool-error.ts` 的 `extends HarnessError` 与测试里 dynamic import 的父类
// 不再是同一个类，`instanceof` 判据随宿主模块图一起失真。把它并入 shared 的内联名单后，
// 两条导入都走 Vite 的同一份模块表；测试要判的仍是「源码把父类接对了」这一位，宿主侧
// 的类身份另由 host.js 的包名外部引用断言守住。
const baseInline = base.test?.server?.deps?.inline;
if (Array.isArray(baseInline)) {
  baseInline.push(/@deepseek-ai\/dsh-error/u);
}

export default defineConfig({
  ...base,
  plugins: [...(base.plugins ?? []), viteDecorators({ tscEntry, parseAst: parseSource })],
});
