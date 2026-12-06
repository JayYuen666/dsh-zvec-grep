// tools-real 两条腿（真宿主 · 真 zg）的共用夹具：建工作区、读「真递出去的命令行」、
// 起/停沙箱里的 zg daemon。
//
// 为什么单列：同一条真实宿主契约分成两份文件 —— 只要 zg CLI 的那份（test/integration/
// tools-real.test.ts）与要本地 embedding 权重的那份（test/integration/index/tools-real-index.test.ts）。
// 前置在配置层决定收集面（缺 zg 或缺权重时整文件不收集），所以夹具不能只活在其中一份里，
// 也不该复制两遍。
//
// 本文件不含用例（没有 it/test 调用）⇒ 不属于 scripts/gates.mjs 的 testHelpers 名单，
// 但仍在 tsconfig include 的 test/**/*.ts 里。
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Cleanups, Host, ShellCall } from "./host-stack.ts";

/** 索引通道命令前缀（多条用例共用同一份字面量，免 no-duplicate-string）。 */
export const INDEX_CALL_PREFIX = "zg --index";
/** 0.3.0 未配置索引的 status 报告字样（多条用例共用）。 */
export const NOT_CONFIGURED = "index not configured";
/** 预检用例里那条"不存在"的忽略文件名（多处引用，提成常量免得字面量重复触发 sonarjs）。 */
export const MISSING_IGNORE = "does-not-exist.ignore";

/** 建一个带源文件的临时工作区，并登记到给定 describe 名下回收。 */
export function workspace(cleanups: Cleanups, files: Record<string, string> = {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), "zg-int-"));
  writeFileSync(
    path.join(dir, "auth.ts"),
    'export function authService() {\n  return "token";\n}\n',
  );
  for (const [name, body] of Object.entries(files)) {
    const target = path.join(dir, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

/**
 * 以该前缀递进官方执行器的命令行名单（`host.shellCalls` 是台架记下的真实请求，不是文案）。
 */
export function commandsSent(host: Host, prefix: string): string[] {
  return host.shellCalls
    .filter((row) => row.request.command.startsWith(prefix))
    .map((row) => row.request.command);
}

/**
 * 该前缀的第一条请求。缺席时红在「没递出这条命令」并带上实际递过的前缀，
 * 而不是红在一次可选链读出的 `undefined`（那只能说明断言拿到的不是字符串）。
 */
export function firstCall(host: Host, prefix: string): ShellCall {
  const call = host.shellCalls.find((row) => row.request.command.startsWith(prefix));
  if (call === undefined) {
    const seen = [
      ...new Set(
        host.shellCalls.map((row) => row.request.command.split(" ").slice(0, 2).join(" ")),
      ),
    ];
    assert.fail(`本应递出以 ${prefix} 开头的命令，实际递过的是 ${JSON.stringify(seen)}`);
  }
  return call;
}

/** 「一条都不该递」的判据：红时把命中的命令行原样打出来，便于定位是哪条路径起错了进程。 */
export function expectNoCommand(host: Host, prefix: string): void {
  assert.deepEqual(commandsSent(host, prefix), [], `不该递出以 ${prefix} 开头的命令`);
}

/** 取一个当前空闲的回环端口（监听 0 拿到端口后立刻释放，留给 daemon 用）。 */
export async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  server.close();
  await once(server, "close");
  return port;
}

/** 在指定 ZVEC_GREP_HOME 下跑 `zg --server status`，交回 stdout+stderr（非零退出也读）。 */
export async function zgStatus(home: string): Promise<string> {
  const child = execFile("zg", ["--server", "status"], {
    env: { ...process.env, ZVEC_GREP_HOME: home },
  });
  let text = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    text += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    text += chunk.toString("utf8");
  });
  await once(child, "close");
  return text;
}

/** 兜底终止沙箱 home 里的 daemon（token 已随卸载丢失，只能按 status 打印的 PID 收）。 */
export async function stopDaemonByPid(home: string): Promise<void> {
  const status = await zgStatus(home);
  const pid = /PID:\s*(?<pid>\d+)/u.exec(status)?.groups?.["pid"];
  if (pid !== undefined) {
    try {
      process.kill(Number(pid), "SIGTERM");
    } catch {
      // gates-allow: 进程可能已退出：兜底清理失败不改变用例结论。
    }
  }
}
