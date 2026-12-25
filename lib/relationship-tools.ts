// lib/relationship-tools.ts —— 关系查询工具的纯参数表与标题辅助。
//
// 与 host.ts 的注册流程分开：这里只产出 JSON Schema 和调用态标题，不接触宿主运行时。
// 关系查询的 symbol 必填（required 由 host.ts 的 define() 与 schema 双声明），其余过滤项
// 复用检索侧同一套 path filter 形状。

import type { JsonSchemaNode, ToolDefinition } from "@deepseek-ai/dsh-tools";
import type { ZvecGrepMessages } from "./messages.ts";

type ToolParameters = ToolDefinition["parameters"];

/**
 * 路径过滤类参数的 JSON Schema：单个字符串或字符串数组。
 *
 * 用 `oneOf` 而不是更常见的 `anyOf`：宿主对工具参数执行的是一个受限子集，
 * `anyOf` 不在其中（实测 `assertSupportedJsonSchema` 报 `anyOf is not a supported
 * keyword`），`oneOf` 才被接受，且至少要两个分支。`description` 是标注、与 `oneOf` 并存
 * 不冲突（实测通过），所以描述不丢。
 */
export function pathFilterParameter(description: string): JsonSchemaNode {
  return {
    oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
    description,
  };
}

/** zg_callers / zg_callees 的参数表：symbol 必填（required 由 define() 与 schema 双声明）。
 *  definitions=true 时额外加 HEAD 的 preview 枚举（zg --find-definition）。 */
export function relationshipToolParameters(
  registered: ZvecGrepMessages,
  options: { readonly preview?: boolean } = {},
): ToolParameters {
  const properties: Record<string, JsonSchemaNode> = {
    root: { type: "string", description: registered.rootRelationshipDescription },
    symbol: { type: "string", description: registered.symbolDescription },
    globs: pathFilterParameter(registered.globsDescription),
    insensitiveGlobs: pathFilterParameter(registered.insensitiveGlobsDescription),
    limit: { type: "integer", description: registered.relationshipLimitDescription },
  };
  if (options.preview === true) {
    properties["preview"] = {
      type: "string",
      enum: ["short", "signatures", "full"],
      description: registered.definitionPreviewDescription,
    };
  }
  return {
    type: "object",
    properties,
    required: ["symbol"],
  };
}

/**
 * 关系查询调用态的标题：优先用模型给的符号名，没有就回落工具名。
 * 与 queryTitleOf 同一条纪律：只读未校验参数、先判类型，不猜解析后的值。
 */
export function symbolTitleOf(args: Record<string, unknown>, toolName: string): string {
  const { symbol } = args;
  return typeof symbol === "string" && symbol.length > 0 ? symbol : toolName;
}
