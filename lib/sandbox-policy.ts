// 沙箱策略随会话下发（issue #4）：插件自己 spawn 的 zg 不经过模型侧 bash，不显式带
// `sandboxPolicy` 时宿主会回落到无会话默认值（workspace-write 的 root 是部署目录），
// 会话工作区里的 `.zvec-grep/locks` 会被判只读。这里只做三件事：按会话解析、把解析
// 结果并进 shell 请求、把降级事实写成结果尾注。三档降级都不抛错、不带字段，避免一个
// 可选服务把工具打成失败。

import type { SandboxExecutionPolicy } from "@deepseek-ai/dsh-sandbox";

import { fill } from "./messages.ts";
import type { ZvecGrepMessages } from "./messages.ts";

/** 宿主 `Context.get("sandboxPolicy")` 的方法子集；只按「有 resolve」收窄一层。 */
interface SandboxPolicyHost {
  readonly get: (service: string) => unknown;
}

/** 工具执行里只用到会话这一位；结构类型让本模块不反向依赖 host.ts。 */
interface SandboxPolicyExec {
  readonly agent?: { readonly session?: unknown } | null | undefined;
}

/** 宿主服务面：官方 `SandboxPolicyService.resolve` 可能抛 `SandboxInvalidRootError`。 */
interface SandboxPolicyFace {
  readonly resolve: (request?: { readonly session?: unknown }) => SandboxExecutionPolicy;
}

function isSandboxPolicyFace(value: unknown): value is SandboxPolicyFace {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { readonly resolve?: unknown }).resolve === "function"
  );
}

/** 策略未下发的原因；只在结果尾注里用，三档都表示「没带字段」。 */
export const SANDBOX_POLICY_DEGRADE = {
  noSession: "no-session",
  serviceMissing: "service-missing",
  resolveFailed: "resolve-failed",
} as const;

export type SandboxPolicyDegrade =
  (typeof SANDBOX_POLICY_DEGRADE)[keyof typeof SANDBOX_POLICY_DEGRADE];

/** 一次执行解析出的策略与降级事实：两者互斥，`degrade` 有值时 `policy` 必缺席。 */
export interface SandboxPolicyPick {
  readonly policy?: SandboxExecutionPolicy | undefined;
  readonly degrade?: SandboxPolicyDegrade | undefined;
}

/**
 * 按**当前会话**解析沙箱策略。
 *
 * 三档降级都不抛错、也不带字段（让 shell 保持它自己的默认行为）：没有会话、宿主没装
 * sandbox-policy（或替身没有这一位）、`resolve` 抛错（官方 `SandboxInvalidRootError`
 * 就是其中一档——会话目录相对路径或含 NUL）。降级事实由调用方经结果尾注交代。
 */
export function sandboxPolicyOf(
  host: SandboxPolicyHost,
  exec: SandboxPolicyExec,
): SandboxPolicyPick {
  const session = exec.agent?.session;
  if (session === undefined) {
    return { degrade: SANDBOX_POLICY_DEGRADE.noSession };
  }
  const service = host.get("sandboxPolicy");
  if (!isSandboxPolicyFace(service)) {
    return { degrade: SANDBOX_POLICY_DEGRADE.serviceMissing };
  }
  try {
    return { policy: service.resolve({ session }) };
  } catch {
    return { degrade: SANDBOX_POLICY_DEGRADE.resolveFailed };
  }
}

/** 把策略并进一份 shell 请求；策略缺席时原样交回，保持「不带字段」。 */
export function withSandboxPolicy<Base extends object>(
  base: Base,
  policy: SandboxExecutionPolicy | undefined,
): Base & { readonly sandboxPolicy?: SandboxExecutionPolicy } {
  return policy === undefined ? base : { ...base, sandboxPolicy: policy };
}

/** 降级事实的结果尾注；策略正常下发时是空串（调用方据此不追加）。 */
export function sandboxPolicyNote(pick: SandboxPolicyPick, messages: ZvecGrepMessages): string {
  const { degrade } = pick;
  if (degrade === undefined) {
    return "";
  }
  const reasons: Record<SandboxPolicyDegrade, string> = {
    [SANDBOX_POLICY_DEGRADE.noSession]: messages.sandboxPolicyNoSession,
    [SANDBOX_POLICY_DEGRADE.serviceMissing]: messages.sandboxPolicyServiceMissing,
    [SANDBOX_POLICY_DEGRADE.resolveFailed]: messages.sandboxPolicyResolveFailed,
  };
  return fill(messages.sandboxPolicyDegraded, { reason: reasons[degrade] });
}
