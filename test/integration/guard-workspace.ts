// guard 集成测试共用的工作区夹具（两个文件都要：approval 组与 search-first 组）。
//
// 抽出来的理由：search-first 那组要真建索引、要本地 embedding 权重，前置与 approval 组不同，
// 因此两组分住两份文件；工作区构造是一样的，复制一份就会两边各自漂移。

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { makeTempDir } from "./host-stack.ts";
import type { Cleanups } from "./host-stack.ts";

/** 建一个带源文件的临时工作区，登记进调用方那条 describe 名下。 */
export function guardWorkspace(cleanups: Cleanups): string {
  const dir = makeTempDir(cleanups, "zg-guard-");
  writeFileSync(path.join(dir, "auth.ts"), "export function authService() { return 1; }\n");
  return dir;
}

/** 一棵树：root 与其子目录 pkg（会话开在子目录、模型要检索上层）。 */
export function guardTree(cleanups: Cleanups): { root: string; pkg: string } {
  const root = guardWorkspace(cleanups);
  const pkg = path.join(root, "pkg");
  mkdirSync(pkg, { recursive: true });
  // pkg 不单独登记：root 那条清理是递归的，同一次删除里已经带上它。
  return { root, pkg };
}
