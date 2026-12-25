// 外置工作区存储与索引版本门槛：host.ts 导出的解析/探测辅助函数的单元测试。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  indexProbeOf,
  parseWorkspaceStorageConfig,
  readWorkspaceStorageConfig,
  workspaceStorageDirOf,
} from "../host.ts";
import { runtimePlatform } from "../lib/platform.ts";
import { createVersionedIndexProbe } from "../lib/cache-eviction.ts";

const POSIX = "posix";
const WIN32 = "win32";
const HOST_PLATFORM = runtimePlatform();
const WS_ROOT = "/ws";
const STORE_WS = "/store/ws";
const STORE_APP = "/store/app";
const APP_ROOT = "/ws/app";
const WG_DIR = ".zvec-grep";
const MANIFEST = "manifest.json";
const CONFIG_FILE = "config.json";

function withTempDir<Result>(prefix: string, run: (dir: string) => Result): Result {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeManifest(storageDir: string, indexVersion: number, recordedPath: string): void {
  mkdirSync(storageDir, { recursive: true });
  writeFileSync(
    path.join(storageDir, MANIFEST),
    JSON.stringify({
      indexVersion,
      sourceRoot: { recordedPath, recordedUsername: "tester" },
    }),
  );
}

function writeStorageConfig(home: string, workspaceStorage: Record<string, unknown>): void {
  mkdirSync(path.join(home, WG_DIR), { recursive: true });
  writeFileSync(
    path.join(home, WG_DIR, CONFIG_FILE),
    JSON.stringify({ version: 1, workspaceStorage }),
  );
}

describe("parseWorkspaceStorageConfig", () => {
  it("只接受 version=1 且全部键值为绝对路径的 workspaceStorage 段", () => {
    const valid = parseWorkspaceStorageConfig(
      { version: 1, workspaceStorage: { [WS_ROOT]: STORE_WS } },
      POSIX,
    );
    assert.deepEqual(valid, { [WS_ROOT]: STORE_WS });
    const win = parseWorkspaceStorageConfig(
      { version: 1, workspaceStorage: { [String.raw`C:\ws`]: String.raw`D:\store\ws` } },
      WIN32,
    );
    assert.deepEqual(win, { [String.raw`C:\ws`]: String.raw`D:\store\ws` });
    const unc = parseWorkspaceStorageConfig(
      {
        version: 1,
        workspaceStorage: { [String.raw`\\srv\share`]: String.raw`\\srv\store` },
      },
      WIN32,
    );
    assert.deepEqual(unc, {
      [String.raw`\\srv\share`]: String.raw`\\srv\store`,
    });
  });

  it("版本不符、缺失、相对路径或非字符串值整段作废", () => {
    for (const config of [
      { version: 2, workspaceStorage: { [WS_ROOT]: STORE_WS } },
      { workspaceStorage: { [WS_ROOT]: STORE_WS } },
      { version: 1 },
      { version: 1, workspaceStorage: [] },
      { version: 1, workspaceStorage: { relative: STORE_WS } },
      { version: 1, workspaceStorage: { [WS_ROOT]: "relative" } },
      { version: 1, workspaceStorage: { [WS_ROOT]: 5 } },
      { version: 1, workspaceStorage: { [WS_ROOT]: "/ok", "/bad": "relative" } },
    ]) {
      assert.deepEqual(parseWorkspaceStorageConfig(config, POSIX), {}, JSON.stringify(config));
    }
    assert.deepEqual(parseWorkspaceStorageConfig(null, POSIX), {});
  });
});

describe("workspaceStorageDirOf 与 readWorkspaceStorageConfig", () => {
  it("按可比路径匹配 root（尾斜杠归一）", () => {
    const map = { [APP_ROOT]: STORE_APP };
    assert.equal(workspaceStorageDirOf(APP_ROOT, map, POSIX, "linux"), STORE_APP);
    assert.equal(workspaceStorageDirOf(`${APP_ROOT}/`, map, POSIX, "linux"), STORE_APP);
    assert.equal(workspaceStorageDirOf("/ws/other", map, POSIX, "linux"), undefined);
  });

  it("从 $HOME/.zvec-grep/config.json 读取；坏 JSON/缺文件回落空表", () => {
    withTempDir("zg-home-", (home) => {
      assert.deepEqual(readWorkspaceStorageConfig(home, POSIX), {});
      mkdirSync(path.join(home, WG_DIR), { recursive: true });
      writeFileSync(path.join(home, WG_DIR, CONFIG_FILE), "{not json");
      assert.deepEqual(readWorkspaceStorageConfig(home, POSIX), {});
      writeStorageConfig(home, { [WS_ROOT]: STORE_WS });
      assert.deepEqual(readWorkspaceStorageConfig(home, POSIX), { [WS_ROOT]: STORE_WS });
      // 解析口径随 platform 分流：win32 会整段拒收 POSIX 形状。
      assert.deepEqual(readWorkspaceStorageConfig(home, WIN32), {});
      const winStorage = { [String.raw`C:\ws`]: String.raw`D:\store\ws` };
      writeStorageConfig(home, winStorage);
      assert.deepEqual(readWorkspaceStorageConfig(home, WIN32), winStorage);
    });
  });
});

describe("indexProbeOf：外置存储与清单格式下限", () => {
  it("默认位置 <root>/.zvec-grep/manifest.json；v2 与更高整数都按根路径覆盖放行，是否重建交给 zg status", () => {
    withTempDir("zg-root-", (root) => {
      withTempDir("zg-home-", (home) => {
        writeManifest(path.join(root, WG_DIR), 2, root);
        assert.equal(indexProbeOf(root, HOST_PLATFORM, home), true);
        // 更高的清单版本（上游 HEAD 已为 3）不做上界拒绝：是否被当前 zg 接受由
        // `zg --status` 的 rebuild required / 版本不匹配错误决定（见 zg-status.test.ts）。
        writeManifest(path.join(root, WG_DIR), 3, root);
        assert.equal(indexProbeOf(root, HOST_PLATFORM, home), true);
      });
    });
  });

  it("workspaceStorage 映射命中时改查外置存储目录的 manifest；未映射时回落默认目录", () => {
    withTempDir("zg-ext-root-", (root) => {
      withTempDir("zg-ext-store-", (store) => {
        withTempDir("zg-ext-home-", (home) => {
          writeManifest(store, 2, root);
          writeStorageConfig(home, { [root]: store });
          assert.equal(indexProbeOf(root, HOST_PLATFORM, home), true);
          // 映射里是别的根：不命中，默认目录没有 manifest ⇒ false。
          writeStorageConfig(home, { [path.join(tmpdir(), "zg-unrelated-root")]: store });
          assert.equal(indexProbeOf(root, HOST_PLATFORM, home), false);
        });
      });
    });
  });

  it("manifest 的 recordedPath 必须覆盖 root（外置存储下同样校验）", () => {
    withTempDir("zg-ext-mismatch-", (root) => {
      withTempDir("zg-ext-store2-", (store) => {
        withTempDir("zg-ext-home2-", (home) => {
          writeManifest(store, 2, path.join(tmpdir(), "zg-other-root"));
          writeStorageConfig(home, { [root]: store });
          assert.equal(indexProbeOf(root, HOST_PLATFORM, home), false);
        });
      });
    });
  });
});

describe("createVersionedIndexProbe", () => {
  it("版本键变化时清空旧目录探测缓存", () => {
    let version = 1;
    const calls: string[] = [];
    const probe = createVersionedIndexProbe(
      (dir) => {
        calls.push(dir);
        return true;
      },
      () => version,
      () => 0,
    );

    assert.equal(probe("/repo"), true);
    assert.equal(probe("/repo"), true);
    assert.deepEqual(calls, ["/repo"]);

    version = 2;
    assert.equal(probe("/repo"), true);
    assert.deepEqual(calls, ["/repo", "/repo"]);
  });
});
