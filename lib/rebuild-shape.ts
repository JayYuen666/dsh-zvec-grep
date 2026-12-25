// lib/rebuild-shape.ts —— 工作区重建（Typert Remote）两侧共用的**线上形状**。
//
// 为什么单列：宿主侧的服务实现与客户端读取器分属两个产物（host.js / client.js），
// 各自内联一份 lib/。把形状放在这个零依赖叶子上，两边引的是同一份声明；写成
// `import type` 后对任一产物的字节数贡献都是零。
//
// 状态词表照抄官方作业注册表的五种取值（running / stopping / completed / killed /
// failed）。这里独立写死而不是从 `@deepseek-ai/dsh-jobs` 借类型：客户端类型程序不该
// 被拖进宿主包的类型图，而服务侧把 `view.status` 赋给这个联合时，官方一旦增删状态词
// 就是编译错误——漂移仍由眼睛之外的东西钉住。
//
// embedding 目录是**类型-only** 引用：本文件运行时仍只有常量一个，模型解析逻辑不会
// 被打进客户端 bundle（客户端只消费结构）。

import type { EmbeddingCatalogResolution } from "./embedding-catalog.ts";

/** 宿主服务键 = 客户端线上命名空间（两侧共用的唯一来源）。 */
export const REBUILD_REMOTE_NAMESPACE = "zvecGrepRebuild";

/** 官方作业状态在卡片契约里的取值域。 */
export type RebuildJobStatus = "running" | "stopping" | "completed" | "killed" | "failed";

/** 引导读取接口：白名单里的工作区 + 守护进程就绪态。
 *  `serverReady` 为 undefined 是**必需**的一种取值：读不到这一位时卡片不显示，而不是把
 *  「不知道」说成「未就绪」（判据收在 lib/card-logic.ts 的 daemonNoteKey）。 */
export interface RebuildRoots {
  readonly roots: readonly string[];
  readonly serverReady: boolean | undefined;
  /**
   * 按当前 zg 帮助/版本/实验开关解析的模型目录。旧宿主或探测失败时缺省，卡片回落
   * 0.3.1 基线；存在时设置卡只渲染其中的内置模型，自定义 http 项仍由远程部署开关与
   * 已保存值的兼容追加处理。
   */
  readonly embeddingCatalog?: EmbeddingCatalogResolution | undefined;
}

/** 启动请求：wire 字段名与宿主方法的参数名同源（源码模式下网关按签名取参数名）。 */
export interface RebuildStartRequest {
  readonly root: string;
}

export interface RebuildStarted {
  readonly ok: true;
  readonly jobId: string;
  /** 同根已有一条在跑，这次没有新起进程——卡片据此知道跟随的是旧作业。 */
  readonly reused?: true;
}

/**
 * 拒绝应答的语义码，字面沿用自本包还没有 Remote 数据那一栏时那套 HTTP 应答（本包现在不自建
 * HTTP 路由，这些码随 Typert Remote 的拒绝回执返回），逐字取自构造点的实发值
 * （lib/rebuild-remote.ts 的 400/403/404/409/500/503）。收敛成字面量联合而不是裸 `number`：
 * 构造点误填别的数字在编译期就红，而不是带着一个没人认识的码上线。客户端只读 error，
 * 测试用它保语义。
 */
export type RebuildRefusedStatus = 400 | 403 | 404 | 409 | 500 | 503;

export interface RebuildRefused {
  readonly ok: false;
  readonly error: string;
  readonly status: RebuildRefusedStatus;
}

export type RebuildStartResult = RebuildStarted | RebuildRefused;

/** 轮询请求（同上：wire 字段名即宿主方法参数名）。 */
export interface RebuildStatusRequest {
  readonly jobId: string;
}

/**
 * 沙箱事实的跨网结构声明：这份叶子文件同时被宿主与卡片读，而 `ShellSandboxInfo` 属
 * dsh-shell（客户端类型图里不该出现它），所以这里按两侧真正读到的位重复声明一次。
 * 全部可选：dsh-shell 只在带沙箱的执行器下填它，`mode` 的两名枚举值本包不复制。
 */
export interface RebuildSandbox {
  readonly mode?: string;
  readonly denied?: boolean;
  readonly enforcement?: string;
  readonly runnerFailed?: boolean;
}

/** 一次成对读数：官方状态投影 + 本包侧表里注册表给不出的事实。 */
export interface RebuildSnapshot {
  readonly ok: true;
  readonly status: RebuildJobStatus;
  readonly exitCode: number | null;
  readonly root: string;
  /** 执行器交回的沙箱事实；`runnerFailed` 为真时这次重建根本没跑起来，不是「完成」。 */
  readonly sandbox?: RebuildSandbox;
  readonly output: string;
}

export type RebuildStatusResult = RebuildSnapshot | RebuildRefused;
