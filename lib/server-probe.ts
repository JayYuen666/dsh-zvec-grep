// 守护进程就绪探测（transport=mcp / auto 共用）。
//
// 判据是对 daemonUrl 做一次 MCP initialize 握手：HTTP 200 + mcp-session-id = 就绪，
// 401/网络错/超时/非 200 一律未就绪。为什么弃用 `zg --server status --check-ready`：
// 那发 CLI 的判据链含 PID 可见性——DSH 沙箱（bwrap --unshare-pid）里宿主 PID 不可见，
// 活着、端口正常应答的 daemon 会被它判成 not ready（退出码恒 1），mcp 档于是反复拉起
// 撞端口、auto 档被误判拖去 CLI 冷加载；网络栈不受 PID namespace 隔离，裸 fetch 实测
// 91ms 拿到应答（这是 --check-ready 唯一已知的失真场景）。`zg_status` 的 `--check-ready`
// 透传保留不动：那是给人看的诊断输出，不是判定输入。
//
// 判据取「initialize 握手 200 + mcp-session-id 应答头」而不是「端口可连」：后者会把任何
// 占了 7999 的进程误判成 daemon，前者与 lib/daemon-client.ts 的 MCP 调用同源——对端不是
// 预期的 MCP HTTP 面就不算就绪。401 明确算未就绪（token 不匹配时 MCP 调用必 401，判 ready
// 是自欺）。
//
// 探测请求形态与 lib/daemon-client.ts 的 initialize 同款但不 import 它——探测要独立于
// 会话池（无会话状态、独立超时），且 daemon-client 的握手绑会话生命周期。

import type { TokenReader } from "./daemon-token.ts";

/** 就绪态缓存时长：daemon 可被随时 `zg --server on/off` 起停，比版本探测勤得多。 */
const SERVER_READY_TTL_MS = 60_000;
/** 探测自身超时：initialize 握手是纯读，不该借检索超时。语义与旧 CLI 探测不同——旧 10s 是
 * 子进程墙钟（超时后 kill 收尾），新 10s 是 AbortSignal（超时后 abort 掉 fetch 本身）。 */
const SERVER_READY_PROBE_TIMEOUT_MS = 10_000;

/**
 * 就绪探测的 fetch 入口：缺省 undefined = 每次探测现取全局 fetch。不用 apply 期绑定，
 * 是为了让测试能整条替换网络层（`setServerProbeFetch`）；生产路径零差异——同走 Node
 * 全局 fetch，与 lib/daemon-client.ts 同款，不引入新依赖。
 */
let serverProbeFetch: typeof fetch | undefined;

/**
 * 仅测试使用：替换/还原就绪探测的 fetch（host.ts 单测不经真网络）。生产代码不调用；
 * 传 undefined 还原为全局 fetch。
 */
export function setServerProbeFetch(impl: typeof fetch | undefined): void {
  serverProbeFetch = impl;
}

/** 守护进程就绪门槛的执行上下文。 */
export interface ZgServerGate {
  /** 就绪返回 true；未就绪、探测不出来（网络错/超时/非 200/401）都返回 false。**从不抛错**。 */
  ready: () => Promise<boolean>;
  /** 清空就绪缓存：插件自启 daemon 后立即重探，不等 TTL 走完。 */
  invalidate: () => void;
}

/** 消费/释放应答 body，防止 SSE 200 长应答钉住连接；无 body（202 等）则无事可做。 */
async function drain(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // gates-allow: cancel 失败（连接已断/已消费）不是判据：释放失败不影响就绪判定。
  }
}

/**
 * 探一次守护进程就绪态：对 daemonUrl 发 MCP initialize 握手，HTTP 200 = 就绪。
 * 任何异常（网络错、超时 abort）与任何非 200（含 401：有内存 token 时凭据不匹配
 * 算未就绪）都算未就绪——拉起流程与恢复文案照旧走 daemonStartFailed 那一侧。
 * 注：插件自启的 daemon 带自生成 token，探测必须带同一枚 Bearer，否则 401 会被
 * 误读成「未就绪」并触发重复拉起（四路同源纪律见 host.ts 的 createDaemonHandle 头注）。
 */
async function probeServerReady(daemonUrl: string, tokenOf: TokenReader): Promise<boolean> {
  const signal = AbortSignal.timeout(SERVER_READY_PROBE_TIMEOUT_MS);
  try {
    const token = await tokenOf();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
    };
    const res = await (serverProbeFetch ?? globalThis.fetch)(daemonUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 0,
        method: "initialize",
        params: {
          // 协议版本与 lib/daemon-client.ts 的 PROTOCOL_VERSION 同值（"2025-06-18"，
          // 上游实测接受）；独立抄一份而不是 import——本函数刻意不依赖 daemon-client。
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "dsh-zvec-grep-readiness-probe", version: "0.0.0" },
        },
      }),
      signal,
    });
    // SSE 200 应答的 body 不消费就会钉住连接——判定期统一 cancel，收尾不做第二判据。
    await drain(res);
    if (res.status !== 200) {
      return false;
    }
    // 头校验与 lib/daemon-client.ts 的 initialize 同源：无 mcp-session-id 的 200 说明
    // 对端不是预期的 MCP HTTP 面（daemon-client 侧同为硬失败），不算就绪。
    const sessionId = res.headers.get("mcp-session-id");
    if (sessionId === null) {
      return false;
    }
    // 补发 notifications/initialized（202 即可、不期待应答），避免每发一次探测就在
    // daemon 侧遗留一条半开会话。失败不改判：就绪事实由上面 200+会话头确立。
    try {
      await drain(
        await (serverProbeFetch ?? globalThis.fetch)(daemonUrl, {
          method: "POST",
          headers: { ...headers, "mcp-session-id": sessionId },
          body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
          signal,
        }),
      );
    } catch {
      // gates-allow: 初始化通知发不出去不影响就绪判定（探测结论已确立）；半开会话由 daemon 侧超时收。
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 建这道门槛。缓存挂闭包（随 apply 生死），TTL 到期后重探。
 *
 * **并发不合并**：两条检索同时撞上 TTL 边界会各探一次，多发一发纯读 HTTP 而已——
 * 换来的是没有「在途 Promise 该不该共享」这层状态可测（与版本下限同一种做法）。
 */
export function createZgServerGate(daemonUrl: string, tokenOf: TokenReader): ZgServerGate {
  let cachedAt = 0;
  let cachedReady = false;
  let probed = false;
  return {
    async ready(): Promise<boolean> {
      // 首次探测前等持久化 token 加载完成；否则外部已带 token 的 daemon 会被误判 401，
      // 并把未就绪缓存一个 TTL。加载失败时 tokenOf 自行回落 undefined，不阻塞探测。
      await tokenOf();
      const now = Date.now();
      if (probed && now - cachedAt < SERVER_READY_TTL_MS) {
        return cachedReady;
      }
      cachedReady = await probeServerReady(daemonUrl, tokenOf);
      cachedAt = now;
      probed = true;
      return cachedReady;
    },
    invalidate(): void {
      probed = false;
      cachedReady = false;
    },
  };
}
