// lib/server-probe.ts 的直测：生产路径不装测试桩时，探测必须走全局 fetch。
//
// host.test.ts 的 makeCtx 总会装 setServerProbeFetch 的桩，于是 `serverProbeFetch ??
// globalThis.fetch` 的右侧在那一整套用例里永远走不到；这一条把该分支补上，同时钉住
// 「initialize 200 + mcp-session-id 后要补发 notifications/initialized」这条收尾。

import { describe, it, expect, afterEach, vi } from "vitest";
import assert from "node:assert/strict";
import { createZgServerGate, setServerProbeFetch } from "../lib/server-probe.ts";

describe("lib/server-probe", () => {
  afterEach(() => {
    setServerProbeFetch(undefined);
    vi.unstubAllGlobals();
  });

  it("未装测试桩时走全局 fetch：200+会话头 = 就绪，并补发 initialized", async () => {
    setServerProbeFetch(undefined);
    const calls: { body: string; headers: Record<string, string> }[] = [];
    const fetchStub = vi.fn<(url: unknown, init?: unknown) => Promise<Response>>(
      async (_url, init) => {
        const typed = init as { body?: string; headers?: Record<string, string> } | undefined;
        calls.push({
          body: typed?.body ?? "",
          headers: typed?.headers ?? {},
        });
        return new Response("", {
          status: 200,
          headers: { "mcp-session-id": "probe-session" },
        });
      },
    );
    vi.stubGlobal("fetch", fetchStub);

    const gate = createZgServerGate(
      "http://127.0.0.1:7999/mcp",
      // oxlint-disable-next-line unicorn/no-useless-undefined -- tokenOf 的契约就是 string | undefined
      () => undefined,
    );
    assert.equal(await gate.ready(), true);

    expect(fetchStub).toHaveBeenCalledTimes(2);

    assert.match(calls[0]?.body ?? "", /"method":"initialize"/u);
    assert.equal(calls[0]?.headers["mcp-session-id"], undefined);
    assert.match(calls[1]?.body ?? "", /"method":"notifications\/initialized"/u);
    assert.equal(calls[1]?.headers["mcp-session-id"], "probe-session");
  });
});
