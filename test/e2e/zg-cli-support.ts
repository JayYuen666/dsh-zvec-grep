// 点对点（P2P）契约测试的公共件：跑真 `zg` 命令与造工作区。
//
// 为什么单列成模块：这一层按前置分成两份文件——只要真 zg 的那份（zg-cli.test.ts）与
// 还要本地 embedding 权重的那份（zg-cli-index.test.ts）。`run()` 的收尾语义（超时即 SIGKILL、
// 被信号打死不折成退出码）与工作区字形是两半共用的判据本体，复制一份就等着两边各自漂移。
//
// 前置**不在用例体内自报**：两份文件各由 vitest.config.ts 在配置求值期按探针收/不收，
// 见那里的 excludedTestFiles 与它当场打的那行说明。

import type { ChildProcess } from "node:child_process";
import { execFile } from "node:child_process";
import { once } from "node:events";
import type { Readable } from "node:stream";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os, { tmpdir } from "node:os";
import path from "node:path";
import { buildIndexCommand, buildSearchCommand, clientModeOf } from "../../lib/cli.ts";
import type { BuiltCommand, ClientMode, IndexArgs } from "../../lib/cli.ts";
import { MESSAGES } from "../../lib/messages.ts";
import type { ZvecGrepMessages } from "../../lib/messages.ts";
/**
 * 子进程退出码（close 事件的第一个参数）。
 *
 * 被信号打死与「没有数字退出码」都抛出去并带上命令行：把信号终止折成 `-1`，
 * 下游那些「非零退出」的断言会在进程根本没跑成的前提下照样通过——那与折成 0 只是
 * 换一种藏法，两种都不该藏。
 */
export async function exitCode(child: ChildProcess, command: string): Promise<number> {
  const [code, signal] = (await once(child, "close")) as [unknown, unknown];
  if (typeof signal === "string") {
    throw new TypeError(`子进程被信号 ${signal} 终止，没有退出码可判：${command}`);
  }
  if (typeof code !== "number") {
    throw new TypeError(`子进程交回的退出码不是数字（实际 ${String(code)}）：${command}`);
  }
  return code;
}

/** 读完一路流（空流端视为空串）。 */
export async function drain(stream: Readable | null): Promise<string> {
  if (stream === null) {
    return "";
  }
  let text = "";
  for await (const chunk of stream) {
    text += String(chunk);
  }
  return text;
}

/**
 * 一条命令的上限。本套用例递出去的都是单棵小树，真跑用不了这么久；超了就是它挂住
 * （等锁、联网下载权重），由这里先把进程收掉，而不是留给 vitest 的用例超时——
 * 用例超时只让这条用例红，不杀子进程，被挂住的 zg 会带着工作区锁留给后面的用例。
 */
const RUN_TIMEOUT_MS = 20_000;

/**
 * 异步跑一条命令（不用同步 API：本包审查只开 node/no-sync 的写盘一组）。
 * 非零退出也不抛：失败输出正是这套用例要对照的资料（上游拒绝原文）。
 *
 * `shell: true` 把命令串交给 sh 解析，因此引号完全由 lib/cli.ts 的 shq 负责：
 * 这里不接受未加引号的拼接。超时的 SIGKILL 打到的就是 zg 本身——`sh -c` 对单条命令
 * 直接 exec，不再多留一层 shell（本机实测：超时后按命令名找不到遗留进程）。
 */
export async function run(
  command: string,
  cwd: string,
  env?: Record<string, string>,
): Promise<{ stdout: string; stderr: string; status: number }> {
  const child = execFile(command, {
    cwd,
    shell: true,
    encoding: "utf8",
    timeout: RUN_TIMEOUT_MS,
    killSignal: "SIGKILL",
    ...(env === undefined ? {} : { env: { ...process.env, ...env } }),
  });
  // spawn 失败走 'error'，必须接住并点名命令。maxBuffer 超限本机实测**不**走 'error'：
  // 而是把子进程打死、以 close(code=null, signal=SIGKILL) 收（`seq 1 400000` 实测），
  // 于是超限与挂住都由 exitCode 抛出去，而不是留下一段被截断的输出配一句 status=0。
  let spawnError: Error | undefined;
  child.on("error", (error: Error) => {
    spawnError = error;
  });
  let stdout: string;
  let stderr: string;
  let status: number;
  try {
    [stdout, stderr, status] = await Promise.all([
      drain(child.stdout),
      drain(child.stderr),
      exitCode(child, command),
    ]);
  } catch (error) {
    // 打死进程后一路流会提前结束（实测 `Error: Premature close`）：把它折回带命令行的失败，
    // 否则栈上只有那句流内部的措辞，看不出是哪条命令没跑成。
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`读这条子进程的输出时失败：${command}\n${reason}`, { cause: error });
  }
  if (spawnError !== undefined) {
    throw new Error(`子进程没能正常跑完：${command}\n${spawnError.message}`);
  }
  return { stdout, stderr, status };
}

/** 文案表：本包双语资源里的中文那份（下游校验均用它）。 */
export const messages: ZvecGrepMessages = MESSAGES.zh;

/** 在同一棵树上按字面量搜一次（索引通道，refresh=off 免得被别的进程刷新干扰）。 */
export async function searchLiteral(dir: string, marker: string): Promise<string> {
  const built = buildSearchCommand(
    { root: dir, query: marker, refresh: "off", preview: "none" },
    messages,
    clientModeOf(undefined, messages),
  );
  const result = await run(built.command, dir);
  assert.equal(result.status, 0, `${built.command}\n${result.stderr}`);
  return result.stdout;
}

/** 本包给 zg 索引命令的 embedding（本地模型，本机已缓存）。 */
export const LOCAL_EMBEDDING = "local/potion-code-16m-v2";

/** 索引命令的本包规则：embedding / 文案表 / clientMode 缺省那一路都收在这里，调用点只递 args。 */
export function indexCommand(args: IndexArgs, mode?: ClientMode): BuiltCommand {
  return buildIndexCommand(args, LOCAL_EMBEDDING, messages, {
    mode: clientModeOf(mode, messages),
  });
}

/** 样本文件名与统一检索字面量（断言里多次引用）。 */
export const AUTH_TS_NAME = "auth.ts";
export const NOTES_NAME = "notes.md";
/** 这套用例统一检索的字面量（真索引与真 rg 两条通道都命中它）。 */
export const AUTH_QUERY = "authService";
/** 重建这一位：这组用例重复发它。 */
export const REBUILD_ARGS = { rebuild: true };
/** 单行版样本（磁盘上只需要一行，命中表达就够）。 */
export const SINGLE_LINE_AUTH_BODY = "export function authService() { return 1; }\n";
/** 三条固定样本内容（断言里反复引用，抽出来免得每处抄一份）。 */
export const AUTH_TS_BODY = 'export function authService() {\n  return "token";\n}\n';
export const NOTES_BODY = `# workspace notes\n\n${AUTH_QUERY} is exported from ${AUTH_TS_NAME}\n`;
export const GITIGNORE_NAME = ".gitignore";
export const GITIGNORE_BODY = "dist/\n*.log\n";

/**
 * 默认 home 里 model2vec 权重的缓存目录（model2vec 后端的模型按仓库分目录落在这里）。
 * 供隔离 home 的用例复制到同位路径：下载通道在本机网络下不可用（HF 超时 +
 * ModelScope 403，实测），复用已缓存权重是唯一离线路径。
 */
export function modelCacheSource(): string {
  return path.join(os.homedir(), ".zvec-grep", "models", "model2vec");
}

/** 一个带源文件（与一份真实 .gitignore）的工作区。 */
export function workspace(cleanups: (() => void)[], files: Record<string, string> = {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), "zg-p2p-"));
  writeFileSync(path.join(dir, GITIGNORE_NAME), GITIGNORE_BODY);
  for (const [name, body] of Object.entries({
    [AUTH_TS_NAME]: AUTH_TS_BODY,
    [NOTES_NAME]: NOTES_BODY,
    ...files,
  })) {
    writeFileSync(path.join(dir, name), body);
  }
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
