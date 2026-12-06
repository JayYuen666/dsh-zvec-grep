// 点对点（P2P）契约测试的**索引通道**：本包构造的索引/检索命令 vs 真 zg + 真本地 embedding 权重。
//
// 与 zg-cli.test.ts 分家的理由：那一份只要真 zg（旗标还认不认、报错原文、--check-ready 语义），
// 这一份每条都要**真建索引**，因此还要 `local/potion-code-16m-v2` 的 model2vec 权重已缓存在
// `~/.zvec-grep/models/` 下（zg index 走本地模型，离线可建）。缺权重时 zg 会转去联网下载——
// 那不是本包契约该背的条件。
//
// 前置**不在用例体内自报**：整份文件由 vitest.config.ts 在配置求值期按探针收/不收
// （见 excludedTestFiles 与它当场打的那行说明），要真 zg 与真权重两样都在才进入收集面。

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import assert from "node:assert/strict";
import { cp } from "node:fs/promises";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildSearchCommand, buildStatusCommand, clientModeOf } from "../../lib/cli.ts";
import { classifyConcurrentFailure } from "../../lib/zg-errors.ts";
import { hitSummary, signalStderr } from "../../host.ts";
import { createDaemonClient } from "../../lib/daemon-client.ts";
import { MESSAGES } from "../../lib/messages.ts";
import {
  AUTH_QUERY,
  AUTH_TS_NAME,
  GITIGNORE_BODY,
  GITIGNORE_NAME,
  REBUILD_ARGS,
  SINGLE_LINE_AUTH_BODY,
  indexCommand,
  messages,
  modelCacheSource,
  run,
  searchLiteral,
  workspace,
} from "./zg-cli-support.ts";

const cleanups: (() => void)[] = [];

describe("点对点：真 zg + 本地 embedding 权重的索引通道用例", () => {
  afterAll(() => {
    for (const cleanup of cleanups.splice(0).toReversed()) {
      cleanup();
    }
  });

  describe("点对点：索引通道的命令旗标与分支（真 zg + 本地权重）", () => {
    /** 本组共用的一棵树（内部建索引的那几条各用各的）。 */
    let ws: string;

    beforeAll(() => {
      ws = workspace(cleanups);
    });

    it("索引命令的每一个旗标都被真 zg 的 --index 接受", async () => {
      // 独立的一棵树：这几条判的是「这棵树建过 / 还没建索引」，共享的 ws 会被别条用例改掉状态。
      const own = workspace(cleanups);
      const { command } = indexCommand({
        root: own,
        rebuild: true,
        globs: ["**/*.ts"],
        insensitiveGlobs: ["!*.map"],
        fileTypes: ["ts"],
        excludedFileTypes: ["md"],
        hidden: true,
        noIgnore: false,
        excludeSecrets: true,
        maxDepth: 3,
        maxFileSizeBytes: 1_000_000,
        follow: false,
        embeddingConcurrency: 2,
        device: "auto",
        resetPaths: true,
      });
      const result = await run(command, own);
      assert.equal(result.status, 0, `${command}\n${result.stderr}`);

      expect(result.stdout).toContain("Workspace index");
    }, 60_000);

    it("0.3.0 新旗标在真 zg 上实跑：fuse + preview detail + category；--rg --files；--nested-git", async () => {
      // 索引通道：显式 --hybrid 路由 + --fuse + detail 档 + --category 组合（计划验收清单四项一次跑）。
      // 索引通道需要真索引：独立建一棵（共享 ws 未建索引，别条用例会改它的状态）。
      const fusedWs = workspace(cleanups);
      const seeded = await run(indexCommand({ root: fusedWs }).command, fusedWs);
      assert.equal(seeded.status, 0, seeded.stderr);
      const fused = buildSearchCommand(
        {
          root: fusedWs,
          query: AUTH_QUERY,
          fuse: true,
          preview: "detail",
          category: ["code"],
          limit: 3,
        },
        messages,
        clientModeOf(undefined, messages),
      );
      const fusedResult = await run(fused.command, fusedWs);
      assert.equal(fusedResult.status, 0, `${fused.command}\n${fusedResult.stderr}`);

      // detail 档的结构化字段（实测原文：Signature/Range/Status）
      expect(fusedResult.stdout).toContain("Signature:");
      expect(fusedResult.stdout).toContain("Range: 1");

      // hitSummary 对 detail 头行（剥尾部 score=）仍能去重
      const summary = hitSummary(fusedResult.stdout, 3, false, messages);
      assert.ok(summary !== null, fusedResult.stdout);

      // 文件发现通道：--rg --files + -g 过滤（gitignore 感知、排序、无 --limit）
      const filesBuilt = buildSearchCommand(
        { root: ws, files: true, globs: ["*.ts"] },
        messages,
        clientModeOf(undefined, messages),
        "files",
      );
      const filesResult = await run(filesBuilt.command, ws);
      assert.equal(filesResult.status, 0, `${filesBuilt.command}\n${filesResult.stderr}`);

      expect(filesResult.stdout).toContain("auth.ts");
      expect(filesResult.stdout, "-g '*.ts' 过滤生效").not.toContain("notes.md");

      assert.ok(!filesBuilt.command.includes("--limit"), "文件清单不发 --limit");

      // 索引命令带 --nested-git 被真 zg 接受（0.3.0 新扫描规则）
      const own = workspace(cleanups);
      const nested = indexCommand({ root: own, nestedGit: true });
      const nestedResult = await run(nested.command, own);
      assert.equal(nestedResult.status, 0, `${nested.command}\n${nestedResult.stderr}`);

      expect(nestedResult.stdout).toContain("Workspace index");
    }, 90_000);

    it("密钥排除旗标被真 zg 接受，且排在本函数最后（用户 iglob 之后）", async () => {
      // 独立的一棵树：这几条判的是「这棵树建过 / 还没建索引」，共享的 ws 会被别条用例改掉状态。
      const own = workspace(cleanups);
      const built = indexCommand({
        root: own,
        globs: ["**/*.ts"],
        insensitiveGlobs: ["**"],
        excludeSecrets: true,
      });
      // `**` 这条宽泛正向规则若排在密钥规则之后会把密钥文件救回索引：真 zg 的求值顺序是全
      // --glob 先于全 --iglob，而密钥规则是本包最后追加的 --iglob。
      const iglobs = built.command.match(/--iglob '[^']*'/gu) ?? [];

      expect(iglobs.length).toBeGreaterThan(3);
      expect(iglobs.at(-1)).toContain("id_ed25519");

      const result = await run(built.command, own);
      assert.equal(result.status, 0, `${built.command}\n${result.stderr}`);
    }, 60_000);

    it("drop 分支在真 zg 上非交互删索引（0.3.0 无 --yes，删除立即执行）", async () => {
      // 独立的一棵树：这几条判的是「这棵树建过 / 还没建索引」，共享的 ws 会被别条用例改掉状态。
      const own = workspace(cleanups);
      const seed = indexCommand({ root: own });
      const seeded = await run(seed.command, own);
      assert.equal(seeded.status, 0, `${seed.command}\n${seeded.stderr}`);
      const built = indexCommand({ root: own, drop: true });
      assert.ok(!built.command.includes("--yes"), "0.3.0 的 drop 没有 --yes（实测 exit 2）");
      const result = await run(built.command, own);
      assert.equal(result.status, 0, `${built.command}\n${result.stderr}`);
      const status = await run(buildStatusCommand({ root: own }, messages).command, own);

      expect(status.stdout).toContain("index not configured");
    }, 60_000);

    it("0.3.0 对读不成的 ignore 文件静默容忍：索引照建、坏路径记进 roots 行（预检拦在构造前的理由）", async () => {
      // 0.2.2 实测：ENOENT ⇒ 整次索引失败，坏路径写进工作区索引状态，只有 drop 能救。
      // 0.3.0 实测：exit 0，索引照常建（`1 scanned, … 1 unchanged`），坏路径只记在回执的
      // `roots` 行（`ignore-file=does-not-exist.ignore`）——排除规则**悄悄不生效**。
      // lib/index-preflight.ts 拦它不再是因为「上游会弄坏树」，而是因为「静默错误答案」：
      // 模型以为排除规则在挡东西，实际什么都没排除。这条钉住 0.3.0 的事实本身。
      const dir = workspace(cleanups);
      const bad = indexCommand({ root: dir, ignoreFiles: ["does-not-exist.ignore"] });
      const badResult = await run(bad.command, dir);
      assert.equal(badResult.status, 0, `${bad.command}\n${badResult.stderr}`);

      expect(badResult.stdout).toContain("ignore-file=does-not-exist.ignore");

      // 对照半边：真实存在的忽略文件照常工作（roots 行不带坏路径）。
      const fresh = workspace(cleanups);
      const good = indexCommand({ root: fresh, ignoreFiles: [GITIGNORE_NAME] });
      const goodResult = await run(good.command, fresh);
      assert.equal(goodResult.status, 0, `${good.command}\n${goodResult.stderr}`);
      assert.ok(!goodResult.stdout.includes("does-not-exist"), goodResult.stdout);
    }, 120_000);
  });

  describe("点对点：索引检索的输出形状与摘要解析", () => {
    const cleanupsIndexed: (() => void)[] = [];

    afterAll(() => {
      for (const cleanup of cleanupsIndexed.splice(0).toReversed()) {
        cleanup();
      }
    });

    /** 建一个真索引的工作区（本地 embedding，离线可建）。 */
    async function indexedWorkspace(): Promise<string> {
      const dir = mkdtempSync(path.join(tmpdir(), "zg-p2p-idx-"));
      writeFileSync(path.join(dir, AUTH_TS_NAME), SINGLE_LINE_AUTH_BODY);
      cleanupsIndexed.push(() => {
        rmSync(dir, { recursive: true, force: true });
      });
      const built = indexCommand({ root: dir });
      const result = await run(built.command, dir);
      assert.equal(result.status, 0, `${built.command}\n${result.stderr}`);
      return dir;
    }

    it("hitSummary 按真输出解析去重位置数（0.3.0：#N 路径:行号 头行）", async () => {
      const dir = await indexedWorkspace();
      const built = buildSearchCommand(
        { root: dir, query: AUTH_QUERY, limit: 5 },
        messages,
        clientModeOf(undefined, messages),
      );
      const result = await run(built.command, dir);
      assert.equal(result.status, 0, `${built.command}\n${result.stderr}`);
      // 0.3.0 形状：头行 `#N <路径>:<行号范围>`；0.2.2 的 `query groups` 头与 `hits: N`
      // 计数行都不复存在（实测）。单行命中只有 `:行号`，多行命中是 `:起-止`。
      assert.match(result.stdout, /^#\d+ .+:\d+(?:-\d+)?$/mu);
      assert.ok(!result.stdout.includes("matchedBy="), "0.3.0 头行没有 matchedBy=");
      assert.ok(!/^hits: /mu.test(result.stdout), "0.3.0 没有每组计数行");

      const summary = hitSummary(result.stdout, 5, false, messages);
      assert.ok(summary !== null, result.stdout);

      expect(summary).toContain("去重后 1 个不同位置");
      expect(summary).toContain("命中摘要");
    }, 120_000);

    it("--trace 的输出（score:/trace: 独立行）不被误判成命中条目", async () => {
      const dir = await indexedWorkspace();
      const built = buildSearchCommand(
        { root: dir, query: "auth", trace: true, limit: 3 },
        messages,
        clientModeOf(undefined, messages),
      );
      const result = await run(built.command, dir);
      assert.equal(result.status, 0, `${built.command}\n${result.stderr}`);
      // 0.3.0 的分值/轨迹在命中体之后的独立行，头行仍是干净的 `#N 路径:行号`。
      assert.match(result.stdout, /^score: -?\d+(?:\.\d+)?$/mu);
      assert.match(result.stdout, /^trace: \{/mu);
      const summary = hitSummary(result.stdout, 3, false, messages);
      assert.ok(summary !== null, result.stdout);

      expect(summary).toContain("去重后");
    }, 120_000);

    it("多组查询（--hybrid + --fts）的分组分隔行与重复命中被正确去重", async () => {
      const dir = await indexedWorkspace();
      const built = buildSearchCommand(
        { root: dir, query: AUTH_QUERY, fts: ["authService"], limit: 3 },
        messages,
        clientModeOf(undefined, messages),
      );
      const result = await run(built.command, dir);
      assert.equal(result.status, 0, `${built.command}\n${result.stderr}`);
      // 0.3.0 的组间分隔行（实测原文）。
      assert.match(result.stdout, /^-- query 1\/2: /mu);
      assert.match(result.stdout, /^-- query 2\/2: /mu);
      // 同一处位置在两组各出现一次，摘要只算一处。
      const summary = hitSummary(result.stdout, 3, false, messages);
      assert.ok(summary !== null, result.stdout);

      expect(summary).toContain("去重后 1 个不同位置");
    }, 120_000);

    it("stderr 进度噪声词表覆盖真索引进度行，且不漏掉告警", async () => {
      const dir = await indexedWorkspace();
      const built = indexCommand({ root: dir, rebuild: true });
      const result = await run(built.command, dir);
      assert.equal(result.status, 0, `${built.command}\n${result.stderr}`);

      // 0.3.0 真进度行（Scanning — … / Indexing: N/M files / Saving index …）进噪声表：
      // signalStderr 之后一句都不剩。
      expect(signalStderr(result.stderr)).toBe("");
      // 认不出的行一律保留（这条是判据的另外一半：只丢认得的）。
      expect(signalStderr("warning: embedding model fell back to lexical\n")).toBe(
        "warning: embedding model fell back to lexical",
      );
    }, 120_000);

    it("0.3.1 默认只跳过 .pem（binary），未知扩展名的 .P12 已收进索引——插件的排除规则回到唯一防线", async () => {
      // 0.2.2 实测：`.pem`/`.P12` 照样 `3 scanned, 3 added` 进索引，插件的 --iglob 排除是
      // **唯一**防线。0.3.0 实测（--debug 的 Index diagnostics 原文）：`secret.pem`/`cert.pem`
      // 记 `reason:"binary"`（格式目录把 Pem 归 Binary，text-only 索引直接跳过），
      // `id_rsa`/`secret.P12` 记 `reason:"unsupported"`（无/未知扩展名不识别格式，同样跳过）
      // ——那一版上游默认替本包挡了一道。0.3.1 实测（同法取 diagnostics 原文）：
      // `secret.pem` 仍记 `reason:"binary"` 跳过，但 `secret.P12` 不再有 unsupported 那一档，
      // `files 2 scanned, 2 added` 把它和正常源码一起收进索引——上游默认防线对未知扩展名
      // 这一类失效，插件的排除规则（README 的密钥清单，含大小写不敏感的 `*.p12`）是
      // **唯一**防线。两种开关都真建索引、真检索对质；密钥排除只挂在索引命令
      // （lib/cli.ts 的 pushIndexGlobs），检索通道不带它，所以 bare 模式下索引进了
      // 什么就检索得到什么。
      const secretName = "secret.pem";
      const secretMarker = "ZZSECRETP EMLINE";
      const mixedName = "secret.P12";
      const mixedMarker = "ZZSECRETP12LINE";

      /** 一棵只有「密钥文件 + 一份正常源码」的工作区（正常源码保证索引不是空的）。 */
      function secretWorkspace(): string {
        const dir = mkdtempSync(path.join(tmpdir(), "zg-p2p-secret-"));
        writeFileSync(path.join(dir, GITIGNORE_NAME), GITIGNORE_BODY);
        writeFileSync(path.join(dir, AUTH_TS_NAME), SINGLE_LINE_AUTH_BODY);
        writeFileSync(path.join(dir, secretName), `${secretMarker} body\n`);
        writeFileSync(path.join(dir, mixedName), `${mixedMarker} body\n`);
        cleanupsIndexed.push(() => {
          rmSync(dir, { recursive: true, force: true });
        });
        return dir;
      }

      /** 按给定排除开关建一次索引。 */
      async function indexSecrets(
        excludeSecrets: boolean,
      ): Promise<{ dir: string; receipt: string }> {
        const dir = secretWorkspace();
        const built = indexCommand({ root: dir, excludeSecrets });
        const result = await run(built.command, dir);
        assert.equal(result.status, 0, `${built.command}\n${result.stderr}`);
        return { dir, receipt: result.stdout };
      }

      const bare = await indexSecrets(false);

      // 上游默认（排除关着）：正常源码 + secret.P12 两枚进索引（0.3.1 起；0.3.0 是 1 枚）。
      expect(bare.receipt).toContain("2 scanned, 2 added");
      // 进了索引就真检索得到：.P12 的正文在 bare 模式下可取回（上游不再替本包挡）。
      await expect(searchLiteral(bare.dir, mixedMarker)).resolves.toContain(mixedName);
      // .pem 仍被上游按 binary 跳过：bare 模式也取不回。
      await expect(searchLiteral(bare.dir, secretMarker)).resolves.not.toContain(secretName);

      const guarded = await indexSecrets(true);

      // 排除开着（本包默认）：两枚密钥都进不了索引，只剩正常源码一枚——规则是唯一防线，不是死规则。
      expect(guarded.receipt).toContain("1 scanned, 1 added");
      await expect(searchLiteral(guarded.dir, secretMarker)).resolves.not.toContain(secretName);
      await expect(searchLiteral(guarded.dir, mixedMarker)).resolves.not.toContain(mixedName);
      await expect(searchLiteral(guarded.dir, AUTH_QUERY)).resolves.toContain(AUTH_TS_NAME);
    }, 180_000);

    it("守护进程就绪探测的旗标在真 zg 上存在（非零码就是未就绪）", async () => {
      // host.ts 的 SERVER_READY_COMMAND 是 BackgroundSupport 的唯一证据源：上游改名或取消
      // `--check-ready` 时，本机所有 mock 用例照绿（它们比的是字符串），症状却是
      // refresh=background 这一档永久被拒。这里问一次**真** zg（0.3.0 旗标形态）。
      const dir = mkdtempSync(path.join(tmpdir(), "zg-p2p-ready-"));
      cleanupsIndexed.push(() => {
        rmSync(dir, { recursive: true, force: true });
      });
      const result = await run("zg --server status --check-ready", dir);
      // 就绪与否由这台机器的事实决定，两种都合法；不合法的是「旗标不认识」。
      const rejected = /unknown|unexpected|invalid|unrecognized/iu;
      assert.ok(
        !rejected.test(result.stderr + result.stdout),
        `${result.stderr}\n${result.stdout}`,
      );
      if (result.status !== 0) {
        // 未就绪那一条分支必须用退出码 + 那句原文表达（判据读的是退出码，文本只是给人的）。
        assert.match(result.stderr, /server is not ready/u);
      }
    }, 60_000);

    it("并发重建的真实报错被 classifyConcurrentFailure 认出（0.3.0：RESOURCE_BUSY）", async () => {
      // 真 zg 在另一条写路径持锁时会给出结构化失败；这里连起两条真索引来撞它。
      // 传输模式显式取 direct：auto 那一支在该 root 的索引写权被守护进程持住时会双双改道，
      // 于是「至少一分支真把索引建出来」这条见证与守护进程状态耦合。direct 让两条命令
      // 自己抢锁，撞出来的仍是 RESOURCE_BUSY 那一族。
      const root = await indexedWorkspace();
      const { rebuild } = REBUILD_ARGS;
      const args = { root, rebuild };
      const built = indexCommand(args, "direct");
      const { command } = built;
      // 两条**同时**起：await 完第一条再起第二条等于串行，锁早已释放，本组会永远通过。
      const first = run(command, root);
      const concurrent = run(command, root);
      const [built0, second] = await Promise.all([first, concurrent]);
      // 并发之后**两条都可能**撞锁，不许再假定「第一条必然成功」；但至少要有一条真把索引建出来，
      // 否则两分支都失败就什么都没证到。
      const both = [built0, second];
      assert.ok(
        both.some((outcome) => outcome.status === 0),
        `${command}\n${both.map((outcome) => outcome.stderr).join("\n")}`,
      );
      for (const failed of both.filter((outcome) => outcome.status !== 0)) {
        const classified = classifyConcurrentFailure(failed.stderr);
        assert.ok(classified !== null, failed.stderr);

        // 0.3.0 没有 DAEMON_LEASE 独立码：锁竞争落在 RESOURCE_BUSY（lock-busy），
        // 远程授权被拒是 PERMISSION_DENIED。本组只可能撞出前者。
        expect(["lock-busy", "permission-denied"]).toContain(classified.kind);

        if (classified.kind === "lock-busy") {
          // 占锁方自报的操作名决定「要不要排队等」：不是重建就一等不到头。
          assert.equal(typeof classified.ownerOperation, "string");
        }
      }
    }, 180_000);
  });

  describe("点对点：MCP lane（daemon HTTP 端点 + lib/daemon-client.ts）", () => {
    const cleanupsDaemon: (() => void)[] = [];
    /** 隔离的 daemon 状态目录（绝不碰用户真实的 ~/.zvec-grep）。 */
    let home: string;
    /** 该目录里的一棵小工作区（本组建索引用）。 */
    let wsDir: string;
    /** daemon 令牌夹具：上游要求 ≥32 字符且无控制字符（实测报错原文），插件自启的
     *  randomBytes(24).toString("hex") 是 48 个 hex 字符，满足同一条约束。 */
    const DAEMON_URL = "http://127.0.0.1:7999/mcp";
    const TOKEN = "e2e-token-0123456789abcdef0123456789abcdef";

    beforeAll(async () => {
      home = mkdtempSync(path.join(tmpdir(), "zg-p2p-mcp-home-"));
      wsDir = mkdtempSync(path.join(tmpdir(), "zg-p2p-mcp-ws-"));
      writeFileSync(path.join(wsDir, AUTH_TS_NAME), SINGLE_LINE_AUTH_BODY);
      cleanupsDaemon.push(() => {
        rmSync(home, { recursive: true, force: true });
        rmSync(wsDir, { recursive: true, force: true });
      });
      // 先用 CLI 通道建索引（离线本地模型），再起 daemon——search 走 MCP 时索引已在。
      // 隔离 home 没有模型缓存，而本机网络下载已被上游双源拒（HF 超时 + ModelScope 403，
      // 实测）——把默认 home 里已缓存的 model2vec 权重**复制**进沙箱 home 的同位路径，
      // 隔离与离线两头都保住；复制不依赖任何缓存路径变量的解析规则。
      await cp(modelCacheSource(), path.join(home, "models", "model2vec"), {
        recursive: true,
      });
      const built = indexCommand({ root: wsDir });
      const result = await run(built.command, wsDir, { ZVEC_GREP_HOME: home });
      assert.equal(result.status, 0, `${built.command}\n${result.stderr}`);
      // 带 token 起 daemon（本插件自启 daemon 的同一形态：env ZVEC_GREP_SERVER_TOKEN）。
      // --mcp-toolset full：daemon 缺省是 agent 工具集（只有 zvec_grep_search），本组还要
      // 实调 server_status（full 才有，实测缺它报 tool not found）。
      await run("zg --server off", home, { ZVEC_GREP_HOME: home }).catch(() => "");
      const started = await run("zg --server on --mcp-toolset full", home, {
        ZVEC_GREP_HOME: home,
        ZVEC_GREP_SERVER_TOKEN: TOKEN,
      });
      assert.equal(started.status, 0, `${started.stdout}\n${started.stderr}`);
    }, 120_000);

    afterAll(async () => {
      // 收尾把 daemon 停掉。off 与 on 一样是管理操作：daemon 带 token 时必须带同一枚
      // （实测不带会被 401 拒、daemon 泄漏到下一次运行）。
      await run("zg --server off", home, {
        ZVEC_GREP_HOME: home,
        ZVEC_GREP_SERVER_TOKEN: TOKEN,
      }).catch(() => "");
      for (const cleanup of cleanupsDaemon.splice(0).toReversed()) {
        cleanup();
      }
    });

    it("initialize → tools/call 全流程（带 Bearer token；server_status 应答为 daemon JSON）", async () => {
      const client = createDaemonClient({
        url: DAEMON_URL,
        tokenOf: () => TOKEN,
      });
      const result = await client.call({
        tool: "zvec_grep_server_status",
        args: {},
        timeoutMs: 15_000,
      });
      assert.equal(result.isError, false, result.text);

      // server_status 的应答是 daemon 自述 JSON（version/uptime/队列计数），无检索语义。
      expect(result.text).toContain('"version"');
      expect(result.text).toContain('"queued_jobs"');
    }, 30_000);

    it("无 token 调用被 401 拒（鉴权真实生效，回环端口不是裸的）", async () => {
      const client = createDaemonClient({ url: DAEMON_URL, tokenOf: () => "" });
      await assert.rejects(
        () =>
          client.call({
            tool: "zvec_grep_server_status",
            args: {},
            timeoutMs: 15_000,
          }),
        /401|Unauthorized/iu,
      );
    }, 30_000);

    it("管理命令与守护进程同源 token：带 token 的 zg --status 退 0，不带退 401", async () => {
      // 这条钉的是上游契约本身：token 保护的 daemon 在场时，--mode auto 的管理命令也走
      // 守护进程、也必须带同一枚 Bearer。插件侧「三条前台通道都带 token」由
      // test/host.test.ts 的 mock 断言钉住；两半合起来才是完整的同源证据。
      const built = buildStatusCommand({ root: wsDir }, MESSAGES.zh, "auto");
      const withToken = await run(built.command, wsDir, {
        ZVEC_GREP_HOME: home,
        ZVEC_GREP_SERVER_TOKEN: TOKEN,
      });
      assert.equal(withToken.status, 0, `${built.command}\n${withToken.stderr}`);
      const withoutToken = await run(built.command, wsDir, { ZVEC_GREP_HOME: home });
      assert.notEqual(withoutToken.status, 0, "没有 token 的管理命令必须失败，不能静默降级");
      assert.match(withoutToken.stderr, /401|Unauthorized/iu);
    }, 60_000);

    it("zvec_grep_search 实调：参数映射（root+query）被真 daemon 接受，应答是 #N 头行文本", async () => {
      const client = createDaemonClient({
        url: DAEMON_URL,
        tokenOf: () => TOKEN,
      });
      const result = await client.call({
        tool: "zvec_grep_search",
        args: { root: wsDir, query: AUTH_QUERY, limit: 3 },
        timeoutMs: 30_000,
      });
      assert.equal(result.isError, false, result.text);
      assert.match(result.text, /^#\d+ /mu, "应答文本与 CLI stdout 同构（#N 头行）");
      const summary = hitSummary(result.text, 3, false, messages);
      assert.ok(summary !== null, result.text);
    }, 60_000);

    it("zvec_grep_search 对无索引 root 报错：isError=true 且错误文本带 ZG.ENGINE.NOT_FOUND 码", async () => {
      const client = createDaemonClient({ url: DAEMON_URL, tokenOf: () => TOKEN });
      const missing = mkdtempSync(path.join(tmpdir(), "zg-p2p-mcp-empty-"));
      cleanupsDaemon.push(() => {
        rmSync(missing, { recursive: true, force: true });
      });
      const result = await client.call({
        tool: "zvec_grep_search",
        args: { root: missing, query: AUTH_QUERY, limit: 3 },
        timeoutMs: 30_000,
      });
      assert.equal(result.isError, true, result.text);
      assert.match(result.text, /ZG\.ENGINE\.NOT_FOUND/u);
      // classifyConcurrentFailure 对 MCP 错误文本（小写 error[）同样认路。
      assert.equal(classifyConcurrentFailure(result.text), null, "NOT_FOUND 不归并发类");
    }, 60_000);
  });
});
