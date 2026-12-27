// lib/daemon-token.ts 的单元测试：路径解析、写入/读回、坏形状、权限与失败分支。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  claimPersistedToken,
  clearPersistedToken,
  configuredTokenFile,
  createPersistedTokenLoader,
  createTokenLoader,
  directServerToken,
  isValidToken,
  persistToken,
  readPersistedToken,
  resolveTokenFilePath,
  resolveTokenSource,
  SERVER_TOKEN_ENV,
  SERVER_TOKEN_FILE_ENV,
  tokenFilePath,
} from "../lib/daemon-token.ts";

describe("daemon token 持久化", () => {
  it("路径跟随 ZVEC_GREP_HOME，否则落 ~/.zvec-grep", () => {
    assert.equal(
      tokenFilePath({ ZVEC_GREP_HOME: "/tmp/zg-home" }),
      path.join("/tmp/zg-home", "dsh-zvec-grep.token"),
    );
    assert.ok(tokenFilePath({}).endsWith(path.join(".zvec-grep", "dsh-zvec-grep.token")));
  });

  it("写入→读回；短/坏形状不读；clear 删除", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-token-"));
    const file = path.join(dir, "token");
    try {
      assert.equal(await readPersistedToken(file), undefined, "文件不存在");
      assert.equal(await persistToken(file, "a".repeat(48)), true);
      assert.equal(await readPersistedToken(file), "a".repeat(48));
      writeFileSync(file, "short");
      assert.equal(await readPersistedToken(file), undefined, "形状不合不读");
      await clearPersistedToken(file);
      assert.equal(await readPersistedToken(file), undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("长度和控制字符对齐 zg 0.3.1：文件读取 trim，内部空格合法，控制字符非法", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-token-validation-"));
    const file = path.join(dir, "token");
    const internalSpace = `${"a".repeat(16)} ${"b".repeat(15)}`;
    try {
      assert.equal(internalSpace.length, 32);
      assert.equal(isValidToken(internalSpace), true);
      writeFileSync(file, `\n${internalSpace}\n`);
      assert.equal(await readPersistedToken(file), internalSpace);

      assert.equal(isValidToken("a".repeat(31)), false);
      writeFileSync(file, `${"a".repeat(31)}\n`);
      assert.equal(await readPersistedToken(file), undefined, "trim 后长度不足");

      writeFileSync(file, `${"a".repeat(31)}\t`);
      assert.equal(await readPersistedToken(file), undefined, "控制字符非法");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("并发认领只产生一枚 token：恰好一位创建者，其余读回同一枚", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-token-claim-"));
    const file = path.join(dir, "token");
    try {
      const tokens = ["a".repeat(48), "b".repeat(48), "c".repeat(48)];
      const claims = await Promise.all(tokens.map((token) => claimPersistedToken(file, token)));
      const distinct = new Set(claims.map((claim) => claim.token));
      assert.equal(distinct.size, 1, "所有并发认领必须收敛到同一枚 token");
      assert.equal(
        claims.filter((claim) => claim.owned).length,
        1,
        "只有 O_EXCL 的成功者拥有创建权",
      );
      assert.equal(await readPersistedToken(file), claims[0]?.token, "文件里就是这一枚");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("坏形状的旧文件被删除后重新认领；父路径不可写时退回候选值", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-token-claim-bad-"));
    const file = path.join(dir, "token");
    try {
      writeFileSync(file, "broken");
      const claimed = await claimPersistedToken(file, "d".repeat(48));
      assert.equal(claimed.token, "d".repeat(48));
      assert.equal(claimed.owned, true);
      assert.equal(await readPersistedToken(file), "d".repeat(48));
      // 父路径是普通文件：mkdir 失败，调用方拿候选值继续（恢复退化为下一次重试）。
      const blocker = path.join(dir, "blocked");
      writeFileSync(blocker, "x");
      const fallback = await claimPersistedToken(path.join(blocker, "token"), "e".repeat(48));
      assert.deepEqual(fallback, { token: "e".repeat(48), owned: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("首个 write 的非 EEXIST 失败（非法路径）按候选值返回", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-token-invalid-"));
    try {
      const candidate = "f".repeat(48);
      assert.deepEqual(await claimPersistedToken(path.join(dir, "bad\u0000name"), candidate), {
        token: candidate,
        owned: false,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("坏形状且删不掉时交回候选值（非空目录占住 token 路径）", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-token-claim-blocked-"));
    try {
      // 让 token 路径本身是一个非空目录：`wx` 撞 EEXIST（已是存在物），读回撞 EISDIR
      //（读不出形状），最后由 rm 撞 ENOTEMPTY —— 三条判据在 win32 与 POSIX 上同形，
      // 所以这一档不依赖权限位也能跑到。POSIX 侧「父目录只读导致 rm 失败」是等价的
      // 另一条路径，住在 test/platform/posix/permission/daemon-token-mode.test.ts。
      const blocked = path.join(dir, "token-as-directory");
      mkdirSync(blocked);
      writeFileSync(path.join(blocked, "occupied"), "x");

      const candidate = "g".repeat(48);
      assert.deepEqual(await claimPersistedToken(blocked, candidate), {
        token: candidate,
        owned: false,
      });
      assert.equal(readdirSync(blocked).length, 1, "删不掉的那个目录仍原样留着");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // 目录只读时删不掉、以及写完的权限位是 0600 这两条只在 POSIX 语义下成立
  // （Windows 的 chmod 只翻只读位、没有 0600），它们住在
  // test/platform/posix/permission/daemon-token-mode.test.ts：收集面由 vitest.config.ts 的平台谓词
  // 与权限谓词共同决定，用例正文不自报跳过。
  it("写不进去返回 false；清理失败不外抛", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-token-fail-"));
    try {
      // 父路径是普通文件 ⇒ mkdir 失败
      const blocker = path.join(dir, "blocked");
      writeFileSync(blocker, "x");
      assert.equal(await persistToken(path.join(blocker, "token"), "c".repeat(48)), false);
      // 非空目录 ⇒ rm 失败（被吞掉）
      const nonEmpty = path.join(dir, "non-empty");
      mkdirSync(nonEmpty);
      writeFileSync(path.join(nonEmpty, "f"), "x");
      await assert.doesNotReject(async () => {
        await clearPersistedToken(nonEmpty);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("token 来源优先级", () => {
  const defaultFile = "/home/user/.zvec-grep/dsh-zvec-grep.token";
  const externalTokenFile = "/tmp/external.token";
  const spacedTokenFile = "/tmp/external token.token";
  const relativeTokenFile = "token file.txt";
  // 跨平台绝对路径：POSIX 字面量 "/workspace/root" 在 Windows 上是当前盘符根，path.resolve 与 path.join 会分叉。
  const cwd = path.join(path.parse(process.cwd()).root, "workspace", "root");
  const directKind = "direct" as const;
  const externalFileKind = "external-file" as const;
  const managedDefaultKind = "managed-default" as const;

  it("直接变量存在（含空串）时优先于文件，且不 trim", () => {
    const direct = "z".repeat(32);
    const env = {
      [SERVER_TOKEN_ENV]: direct,
      [SERVER_TOKEN_FILE_ENV]: externalTokenFile,
    };
    assert.equal(directServerToken(env), direct);
    assert.equal(configuredTokenFile(env), externalTokenFile);
    assert.deepEqual(resolveTokenSource(defaultFile, env), {
      kind: directKind,
      token: direct,
      rawFile: externalTokenFile,
      externalFile: true,
    });

    const emptyDirect = {
      [SERVER_TOKEN_ENV]: "",
      [SERVER_TOKEN_FILE_ENV]: externalTokenFile,
    };
    assert.equal(directServerToken(emptyDirect), "");
    assert.equal(
      resolveTokenSource(defaultFile, emptyDirect).kind,
      directKind,
      "Rust 端按 env 变量是否存在判断；空串不回退到 TOKEN_FILE",
    );
  });

  it("没有直接变量时，显式 TOKEN_FILE 优先于插件默认文件", () => {
    const env = { [SERVER_TOKEN_FILE_ENV]: spacedTokenFile };
    assert.equal(configuredTokenFile(env), spacedTokenFile);
    assert.deepEqual(resolveTokenSource(defaultFile, env), {
      kind: externalFileKind,
      file: spacedTokenFile,
      rawFile: spacedTokenFile,
      externalFile: true,
    });
  });

  it("空 TOKEN_FILE 保持显式配置；相对路径按给定 cwd 解析", () => {
    const source = resolveTokenSource(
      defaultFile,
      {
        [SERVER_TOKEN_FILE_ENV]: relativeTokenFile,
      },
      cwd,
    );
    assert.equal(source.kind, externalFileKind);
    assert.equal(source.rawFile, relativeTokenFile);
    assert.equal(source.file, path.join(cwd, relativeTokenFile));
    assert.equal(resolveTokenFilePath("relative/token", cwd), path.join(cwd, "relative", "token"));
    assert.equal(resolveTokenFilePath("/absolute/token", cwd), "/absolute/token");

    const emptyFile = resolveTokenSource(
      defaultFile,
      {
        [SERVER_TOKEN_FILE_ENV]: "",
      },
      cwd,
    );
    assert.equal(emptyFile.kind, externalFileKind);
    assert.equal(emptyFile.rawFile, "");
    assert.equal(emptyFile.file, cwd);
  });

  it("没有任何外部变量时使用插件自管默认文件", () => {
    assert.deepEqual(resolveTokenSource(defaultFile, {}), {
      kind: managedDefaultKind,
      file: defaultFile,
      externalFile: false,
    });
  });

  it("并发首次读取合并；直接 token 不读文件", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-token-loader-"));
    const file = path.join(dir, "external.token");
    const token = "x".repeat(48);
    writeFileSync(file, token);
    let reads = 0;
    let releaseRead: (() => void) | undefined;
    let currentToken: string | undefined;
    const readToken = async (target: string): Promise<string> => {
      assert.equal(target, file);
      reads += 1;
      const gate = Promise.withResolvers<undefined>();
      releaseRead = () => {
        gate.resolve(undefined);
      };
      await gate.promise;
      return token;
    };
    const loader = createTokenLoader({
      resolveSource: () => ({
        kind: externalFileKind,
        file,
        rawFile: file,
        externalFile: true,
      }),
      getCurrent: () => currentToken,
      setCurrent: (next) => {
        currentToken = next;
      },
      readToken,
    });

    const first = loader.load();
    const second = loader.load();
    await Promise.resolve();
    assert.equal(reads, 1);
    releaseRead?.();
    const [firstToken, secondToken] = await Promise.all([first, second]);
    assert.equal(firstToken, token);
    assert.equal(secondToken, token);
    assert.equal(reads, 1);
  });

  it("显式文件是目录或不可读时读取失败，且加载器不把路径当默认认领文件", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-token-unreadable-"));
    const directoryAsFile = path.join(dir, "token-dir");
    mkdirSync(directoryAsFile);
    let currentToken: string | undefined;
    try {
      const loader = createTokenLoader({
        resolveSource: () => ({
          kind: externalFileKind,
          file: directoryAsFile,
          rawFile: directoryAsFile,
          externalFile: true,
        }),
        getCurrent: () => currentToken,
        setCurrent: (next) => {
          currentToken = next;
        },
      });
      assert.equal(await loader.load(), undefined);
      assert.ok(
        existsSync(directoryAsFile),
        "只读加载失败不得删除外部 TOKEN_FILE 指向的目录或文件",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("兼容旧加载器：只读取插件自管默认文件并写入当前状态", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "zg-persisted-loader-"));
    const file = path.join(dir, "token");
    const token = "z".repeat(48);
    let currentToken: string | undefined;
    try {
      writeFileSync(file, token);
      const loader = createPersistedTokenLoader(
        file,
        () => currentToken,
        (next) => {
          currentToken = next;
        },
      );
      assert.equal(await loader.load(), token);
      assert.equal(currentToken, token);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
