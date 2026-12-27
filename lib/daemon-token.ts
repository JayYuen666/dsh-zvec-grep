// lib/daemon-token.ts —— transport=mcp 自启 daemon 的 token 持久化（崩溃/重启可恢复）。
//
// 为什么落盘：token 只在内存里时，插件崩溃/重启后旧 daemon 仍在而令牌已失——CLI 管理命令
// 与 MCP 调用都会撞 401，用户只能按 PID 杀进程。持久化到 zg 自己的 home 下（0600）后，
// 新实例能读同一枚 token 继续认证；只有**本次真正自启** daemon 的会话才会在卸载时停它
// （见 host.ts 的 startedByUs），避免把用户自己起的 daemon 当成自己的停掉。
//
// 安全边界：token 本来就在 daemon 的子进程环境里（同用户进程可读），落盘不扩大同一用户内
// 的暴露面；文件权限仍按 0600 写。路径由 `ZVEC_GREP_HOME`（zg 的运行时目录）决定，
// 默认 `~/.zvec-grep/dsh-zvec-grep.token`；不写进发布包、不写宿主数据目录。
//
// `ZVEC_GREP_SERVER_TOKEN_FILE` 指向的是外部 daemon 的凭据文件。插件只读该文件，并把路径
// 显式转发给 zg 子进程；它不进入认领、原子写入或卸载删除路径。只有插件自管的默认文件在
// 自启认领时遇到损坏内容，才按现有语义删除并重建。

import { readFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { writeFileAtomic } from "@deepseek-ai/dsh-atomic-write";

/** 文件名（放在 zg home 下，与 daemon 的 instance.lock / logs 同级）。 */
const TOKEN_FILE_NAME = "dsh-zvec-grep.token";

export const SERVER_TOKEN_ENV = "ZVEC_GREP_SERVER_TOKEN";
export const SERVER_TOKEN_FILE_ENV = "ZVEC_GREP_SERVER_TOKEN_FILE";

/** 同步取内存 token，或异步从持久化文件加载；探测与 CLI 环境都接受两种形态。 */
export type TokenReader = () => string | undefined | Promise<string | undefined>;

/**
 * zg 0.3.1 Rust daemon 的校验是长度至少 32 且不含 ASCII 控制字符。文件内容会先 trim；
 * 空格属于合法字符，不能再用只允许可见 ASCII 的旧正则收窄外部 token。
 */
// oxlint-disable-next-line no-control-regex -- 控制字符范围是 zg 上游 token 校验的本地镜像。
const TOKEN_CONTROL_CHAR = /[\u0000-\u001F\u007F]/u;

export function isValidToken(token: string): boolean {
  return token.length >= 32 && !TOKEN_CONTROL_CHAR.test(token);
}

/**
 * token 文件的默认路径：`ZVEC_GREP_HOME` 优先于 `~/.zvec-grep`（与上游 daemon 的 home
 * 规则同源），文件名固定。这是插件自管文件，不是 zg 原生的 `daemon/token`。
 * @param env 环境变量表（测试可注入）
 * @returns 绝对路径
 */
export function tokenFilePath(env: NodeJS.ProcessEnv = process.env): string {
  const home = env["ZVEC_GREP_HOME"] ?? path.join(homedir(), ".zvec-grep");
  return path.join(home, TOKEN_FILE_NAME);
}

/** 直接 token 环境变量。变量存在（包括空字符串）时，Rust 端优先于 token 文件。 */
export function directServerToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return Object.hasOwn(env, SERVER_TOKEN_ENV) && typeof env[SERVER_TOKEN_ENV] === "string"
    ? env[SERVER_TOKEN_ENV]
    : undefined;
}

/** 外部 token 文件路径。空字符串也按“已显式配置”保留，交给 zg 原生报错。 */
export function configuredTokenFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return Object.hasOwn(env, SERVER_TOKEN_FILE_ENV) && typeof env[SERVER_TOKEN_FILE_ENV] === "string"
    ? env[SERVER_TOKEN_FILE_ENV]
    : undefined;
}

export function resolveTokenFilePath(file: string, cwd: string = process.cwd()): string {
  return path.isAbsolute(file) ? file : path.resolve(cwd, file);
}

export type TokenSourceKind = "direct" | "external-file" | "managed-default";

interface TokenSourceBase {
  /** 传给 zg 子进程的原始路径；相对路径保持原样，由 zg 按其工作目录解析。 */
  rawFile?: string | undefined;
  /** 是否配置了外部显式 TOKEN_FILE；即使直接 token 优先，路径仍需转发给 zg。 */
  externalFile: boolean;
}

export type TokenSource =
  | (TokenSourceBase & {
      kind: "direct";
      /** 直接环境变量的原始值，不 trim；空字符串表示变量已设置但形状非法。 */
      token: string;
    })
  | (TokenSourceBase & {
      kind: "external-file";
      /** 插件读取用的绝对路径。 */
      file: string;
    })
  | (TokenSourceBase & {
      kind: "managed-default";
      /** 插件自管默认 token 文件的绝对路径。 */
      file: string;
    });

/**
 * 解析插件本轮应使用的凭据来源。优先级与 zg 0.3.1 Rust 实现一致：
 * 直接 `ZVEC_GREP_SERVER_TOKEN` 存在时不再读文件；否则使用显式
 * `ZVEC_GREP_SERVER_TOKEN_FILE`；都没有时才使用插件自管的默认文件。
 */
export function resolveTokenSource(
  defaultFile: string,
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): TokenSource {
  const direct = directServerToken(env);
  const rawFile = configuredTokenFile(env);
  if (direct !== undefined) {
    return {
      kind: "direct",
      token: direct,
      rawFile,
      externalFile: rawFile !== undefined,
    };
  }

  if (rawFile !== undefined) {
    return {
      kind: "external-file",
      file: resolveTokenFilePath(rawFile, cwd),
      rawFile,
      externalFile: true,
    };
  }

  return {
    kind: "managed-default",
    file: defaultFile,
    externalFile: false,
  };
}

/** 读 token 文件；文件缺失、不可读或形状不合一律 undefined（不猜、不半信）。 */
export async function readTokenFile(file: string): Promise<string | undefined> {
  let token: string | undefined;
  try {
    const raw = await readFile(file, "utf8");
    const trimmed = raw.trim();
    token = isValidToken(trimmed) ? trimmed : undefined;
  } catch {
    // gates-allow: 读不到按「没有」处理；是否认领、删除或重建由具体调用路径决定。
  }
  return token;
}

/** 兼容旧调用名。 */
export const readPersistedToken = readTokenFile;

/** 只读 token 加载器：合并并发读取，成功后写回宿主内存；失败不缓存否定结果。 */
export interface TokenLoader {
  load: TokenReader;
}

export interface CreateTokenLoaderOptions {
  resolveSource: () => TokenSource;
  getCurrent: () => string | undefined;
  setCurrent: (token: string | undefined) => void;
  readToken?: (file: string) => Promise<string | undefined>;
}

export function createTokenLoader(options: CreateTokenLoaderOptions): TokenLoader {
  const { resolveSource, getCurrent, setCurrent, readToken = readTokenFile } = options;
  let inFlight: Promise<string | undefined> | undefined;

  const load: TokenReader = async () => {
    const source = resolveSource();
    if (source.kind === "direct") {
      const { token } = source;
      if (getCurrent() !== token) {
        setCurrent(token);
      }
      return token;
    }

    const current = getCurrent();
    if (current !== undefined) {
      return current;
    }
    if (inFlight !== undefined) {
      return inFlight;
    }

    const read = (async () => {
      const token = await readToken(source.file);
      if (token !== undefined && getCurrent() === undefined) {
        setCurrent(token);
      }
      return token;
    })();
    inFlight = read;
    try {
      return await read;
    } finally {
      inFlight = undefined;
    }
  };

  return { load };
}

/** 兼容旧调用名：加载插件自管默认 token 文件。 */
export function createPersistedTokenLoader(
  tokenFile: string,
  getCurrent: () => string | undefined,
  setCurrent: (token: string | undefined) => void,
): TokenLoader {
  return createTokenLoader({
    resolveSource: () => ({
      kind: "managed-default",
      file: tokenFile,
      externalFile: false,
    }),
    getCurrent,
    setCurrent,
  });
}

/** 同步读取并校验 token；仅用于业务子进程构造环境时的首次兜底，避免异步 I/O 改变时序。 */
export function readTokenFileFromDisk(file: string): string | undefined {
  let token: string | undefined;
  try {
    const raw = readFileSync(file, "utf8").trim();
    token = isValidToken(raw) ? raw : undefined;
  } catch {
    // gates-allow: 读不到按「没有 token」处理；是否认领、删除或重建由调用路径决定。
  }
  return token;
}

/** 兼容旧调用名。 */
export const readPersistedTokenFromDisk = readTokenFileFromDisk;

export interface DaemonCredentials {
  tokenOf: () => string | undefined;
  load: TokenReader;
  setToken: (token: string | undefined) => void;
  env: (workdir?: string) => Record<string, string> | undefined;
}

/** 汇总直接变量、外部 token 文件与插件默认文件，供探活、CLI 与后台索引复用。 */
export function createDaemonCredentials(
  defaultFile: string,
  processEnv: NodeJS.ProcessEnv = process.env,
): DaemonCredentials {
  let current: string | undefined;

  const sourceFor = (workdir?: string): TokenSource =>
    resolveTokenSource(defaultFile, processEnv, workdir ?? process.cwd());

  const tokenOf = (): string | undefined => directServerToken(processEnv) ?? current;

  const setToken = (token: string | undefined): void => {
    current = token;
  };

  const { load } = createTokenLoader({
    resolveSource: () => sourceFor(),
    getCurrent: () => current,
    setCurrent: setToken,
  });

  const env = (workdir?: string): Record<string, string> | undefined => {
    const source = sourceFor(workdir);
    let token: string | undefined;
    if (source.kind === "direct") {
      const { token: directToken } = source;
      token = directToken;
    } else if (current === undefined) {
      token = readTokenFileFromDisk(source.file);
    } else {
      token = current;
    }

    if (token !== undefined && token !== current) {
      current = token;
    }

    // 已缓存 token 不随本次命令的 workdir 重新解析；跨工作区使用不同的相对 TOKEN_FILE 时，
    // 应配置绝对路径，或在切换工作区后清空缓存。
    const result: Record<string, string> = {};
    if (token !== undefined) {
      result[SERVER_TOKEN_ENV] = token;
    }
    if (source.rawFile !== undefined) {
      result[SERVER_TOKEN_FILE_ENV] = source.rawFile;
    }
    return Object.keys(result).length > 0 ? result : undefined;
  };

  return { tokenOf, load, setToken, env };
}

/**
 * 原子写入 token，权限 0600。原子替换本体交官方 `writeFileAtomic`（同目录随机后缀临时件 +
 * rename；`wx` 独占创建保证新建 inode 必带 mode，失败自带临时件清理，win32 对瞬态 rename
 * 错误退避重试）。失败**不外抛**：持久化只是恢复路径的增强，写不进去时本次会话仍用内存
 * token，恢复退化为 daemonStartFailed 的指引——官方件抛错，吞错语义由本函数这一层保持。
 * @param file 目标路径
 * @param token 待写入的 token
 * @returns 是否写入成功（测试用；生产调用可忽略）
 */
export async function persistToken(file: string, token: string): Promise<boolean> {
  try {
    await writeFileAtomic(file, token, { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

/** 一次 token 认领的结果：最终使用的 token 与「是不是本进程创建的」。 */
export interface ClaimedToken {
  readonly token: string;
  /**
   * 文件由本次调用以 O_EXCL 创建 ⇒ 本进程是持久化 token 的第一位声明者。多进程同时
   * 自启时只有一位拿到 true；只有它会在卸载时停掉自己拉起的 daemon（见 host.ts）。
   */
  readonly owned: boolean;
}

/** `wx` 撞上已有文件时 Node 交回的错误码；只认这一种，其余按「写不进去」处理。 */
function isAlreadyExists(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && (error as { code?: unknown }).code === "EEXIST"
  );
}

/**
 * 读 token 并允许极短的可见性重试：并发的 `wx` 失败方看到文件已存在时，成功方可能
 * 刚 open 完还没写完内容，此刻读会得到空串。让出事件循环再读，最多三次；仍读不出
 * 才按「坏文件」处理（那时才允许删除重建）。
 */
async function readTokenRetrying(file: string, attempts: number): Promise<string | undefined> {
  const token = await readPersistedToken(file);
  if (token !== undefined || attempts <= 1) {
    return token;
  }
  const { promise, resolve } = Promise.withResolvers<undefined>();
  setImmediate(() => {
    resolve(undefined);
  });
  await promise;
  return readTokenRetrying(file, attempts - 1);
}

/**
 * 认领持久化 token：第一位写者原子创建文件，后来者读回同一枚。
 *
 * 为什么不能沿用「先读、没有就写」：多个 dsh 宿主进程同时冷启动时，两边都会读到
 * 「没有」，各自生成一枚再以 `zg --server on` 拉起同一个 daemon。上游对重复启动退 0
 * 并交回同一个 PID，并不校验调用方 env 里的 token；于是后写者的 token 覆盖文件、
 * 却认证不了先启动的 daemon——两边都只看到「拉起退 0 但探测 401」。把创建改成 O_EXCL
 * 后，所有进程拿到同一枚 token，重复启动退 0 后的探测也能通过。
 *
 * 文件存在但形状不合（半截写入、旧垃圾）：删掉后重试一次，仍抢不到就按「这次写不进去」
 * 处理——调用方用内存 token 继续，恢复退化为下一次重试。
 *
 * 该删除重建只适用于插件自管默认文件。显式 `ZVEC_GREP_SERVER_TOKEN_FILE` 指向的外部文件
 * 绝不能传入本函数；外部文件缺失、不可读或形状非法时只按无内存 token 处理，并把原路径
 * 交给 zg 子进程按上游规则报错。
 *
 * @param file 插件自管的默认 token 文件路径
 * @param candidate 本进程生成的候选 token（仅在抢到创建权时落盘）
 * @returns 最终 token 与创建权
 */
export async function claimPersistedToken(file: string, candidate: string): Promise<ClaimedToken> {
  try {
    await mkdir(path.dirname(file), { recursive: true });
  } catch {
    return { token: candidate, owned: false };
  }
  try {
    await writeFile(file, candidate, { mode: 0o600, flag: "wx" });
    return { token: candidate, owned: true };
  } catch (error) {
    if (!isAlreadyExists(error)) {
      return { token: candidate, owned: false };
    }
  }
  const existing = await readTokenRetrying(file, 3);
  if (existing !== undefined) {
    return { token: existing, owned: false };
  }
  // 文件存在但形状不合（半截写入、外部垃圾）：删掉后用原子 rename 重新写入。这里用
  // persistToken 而不是再抢一次 `wx`：清掉坏文件之后，本进程已经有权决定它的内容；
  // 并发窗口只剩「rm 与 rename 之间另一进程重建了文件」，那时后写者胜出——双方随后都
  // 用文件里最后一枚 token 探活，行为与正常认领一致。
  try {
    await rm(file, { force: true });
  } catch {
    return { token: candidate, owned: false };
  }
  const written = await persistToken(file, candidate);
  return { token: candidate, owned: written };
}

/** 成功后清理 token 文件（停 daemon 失败时保留，供下一次恢复）。 */
export async function clearPersistedToken(file: string): Promise<void> {
  try {
    await rm(file, { force: true });
  } catch {
    // gates-allow: 清理失败不改变调用方结论：文件残留最多让下一次复用同一枚 token。
  }
}
