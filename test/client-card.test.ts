// 设置卡契约测试（happy-dom + react-dom/act）。
//
// 卡片入口覆盖两类风险：设置卡片的受控草稿/保存语义，以及「工作区重建」这条
// 需要真实 DOM 事件与定时器才能走到的异步状态机。所有断言都从 apply 注册出来的
// 真实组件出发，不直接调用内部函数。
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import React, { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import type { ConfigFormSnapshot } from "@deepseek-ai/dsh-client-ui-settings/client";
import { apply } from "../src/client-entry.ts";
import type { ClientCtx } from "../src/client-entry.ts";
import type { RebuildReader } from "../src/rebuild-reader.ts";
import type { CardSnapshot, SettingScope } from "../lib/card-logic.ts";
import { cardStore } from "../lib/card-logic.ts";
import { UI_MESSAGES } from "../src/ui-messages.ts";
import type { Translate } from "../src/ui-messages.ts";

const REACT_PROPS_KEY_PREFIX = "__reactProps$";

type FormSnapshot = ConfigFormSnapshot<Record<string, unknown>>;

function snap(over: Partial<FormSnapshot> = {}): FormSnapshot {
  return {
    status: "ready",
    value: {},
    base: {},
    user: {},
    revision: 1,
    writable: true,
    ...over,
  };
}

function fill(text: string, params: Record<string, string | number>): string {
  return text.replaceAll(
    /\{(?<key>\w+)\}/gu,
    (_match, _capture, _offset, _input, groups: Record<string, string>) =>
      String(params[groups["key"] ?? ""] ?? ""),
  );
}

interface Deferred<Value> {
  readonly promise: Promise<Value>;
  resolve: (value: Value) => void;
  reject: (reason: unknown) => void;
}

function deferred<Value>(): Deferred<Value> {
  const { promise, resolve, reject } = Promise.withResolvers<Value>();
  return { promise, resolve, reject };
}

/** 让 React 的微任务队列走完；写路径有 12 个串行 await，逐个放行。 */
async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

const CARD_SLOT = "plugins.bundle.config";
const PANEL_SLOT = "conversation.session.panel.section";
const ROOT_INPUT_SELECTOR = 'input[list="zgc-rebuild-root-options"]';

const tZh: Translate = (key, params) =>
  fill(
    UI_MESSAGES.zh[key as keyof typeof UI_MESSAGES.zh],
    (params ?? {}) as Record<string, string | number>,
  );

interface ScopeMock extends SettingScope {
  push: (value: FormSnapshot) => void;
  calls: { op: "set" | "unset"; field: string; value?: unknown }[];
  setAccepted: boolean;
  setFailure: Error | null;
  unsetFailure: Error | null;
}

function makeScope(initial: FormSnapshot): ScopeMock {
  let current = initial;
  const listeners = new Set<() => void>();
  const calls: ScopeMock["calls"] = [];
  const scope: ScopeMock = {
    calls,
    setAccepted: true,
    setFailure: null,
    unsetFailure: null,
    getSnapshot: () => current,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    mutate: async () => true,
    set: async (field: string, value: unknown) => {
      calls.push({ op: "set", field, value });
      if (scope.setFailure !== null) {
        throw scope.setFailure;
      }
      return scope.setAccepted;
    },
    unset: async (field: string) => {
      calls.push({ op: "unset", field });
      if (scope.unsetFailure !== null) {
        throw scope.unsetFailure;
      }
      return scope.setAccepted;
    },
    push: (value: FormSnapshot) => {
      current = value;
      for (const listener of listeners) {
        listener();
      }
    },
  };
  return scope;
}

interface Captured {
  name: string;
  key: string | undefined;
  component: React.ComponentType<Record<string, unknown>>;
  desc: Record<string, unknown>;
}

async function loadCard(options: { remote?: "missing" | "namespace" } = {}): Promise<{
  scope: ScopeMock;
  views: Captured[];
  card: React.ComponentType<Record<string, unknown>>;
  panel: React.ComponentType<Record<string, unknown>>;
  effectFactoryRuns: number;
  cardInjection: Record<string, unknown>;
  panelInjection: Record<string, unknown>;
}> {
  const scope = makeScope(snap());
  const views: Captured[] = [];
  let effectFactoryRuns = 0;
  const fakeGet = (name: string): unknown => {
    if (options.remote === undefined || name !== "remote") {
      return null;
    }
    return options.remote === "missing"
      ? null
      : { $mount: async (): Promise<Record<string, unknown>> => ({}) };
  };
  // type-escape: 这里是最小 ClientCtx 替身，只实现 apply 真正触碰的几位；整体重铸才能交给 apply
  const fakeCtx = {
    ...(options.remote === undefined ? {} : { get: fakeGet }),
    effect: (factory: () => unknown) => {
      effectFactoryRuns += 1;
      return factory();
    },
    configForms: { get: () => scope },
    locale: {
      register: () => () => {
        // locale 注册的 disposer：测试里没有可回收状态。
        void 0;
      },
      bind: () => tZh,
    },
    slots: {
      inject: (_name: string, factory: () => unknown) => factory(),
      register: (desc: Record<string, unknown>, component: unknown) => {
        views.push({
          name: String(desc["name"]),
          key: typeof desc["key"] === "string" ? desc["key"] : undefined,
          component: component as React.ComponentType<Record<string, unknown>>,
          desc,
        });
        return () => {
          // slot disposer：测试里没有可回收状态。
          void 0;
        };
      },
    },
  } as unknown as ClientCtx;
  apply(fakeCtx);
  const card = views.find((entry) => entry.name === CARD_SLOT);
  const panel = views.find((entry) => entry.name === PANEL_SLOT);
  assert.ok(card, "卡片已注册");
  assert.ok(panel, "侧栏小节已注册");
  const cardInjection =
    typeof card.desc["inject"] === "function"
      ? (card.desc["inject"] as () => Record<string, unknown>)()
      : {};
  const panelInjection =
    typeof panel.desc["inject"] === "function"
      ? (panel.desc["inject"] as () => Record<string, unknown>)()
      : {};
  if (typeof card.desc["label"] === "function") {
    (card.desc["label"] as () => string)();
  }
  if (typeof panel.desc["label"] === "function") {
    (panel.desc["label"] as () => string)();
  }
  return {
    scope,
    views,
    card: card.component,
    panel: panel.component,
    effectFactoryRuns,
    cardInjection,
    panelInjection,
  };
}

function reactPropsOf(element: Element): Record<string, unknown> {
  const key = Object.keys(element).find((name) => name.startsWith(REACT_PROPS_KEY_PREFIX));
  assert.ok(key !== undefined, "拿到 React props");
  // type-escape: React 把 props 挂在 DOM 节点的 __reactProps$* 私有键上，公开类型没有这一位
  return (element as unknown as Record<string, Record<string, unknown>>)[key] ?? {};
}

function onChangeOf(element: Element): (event: { target: { value: string } }) => void {
  const handler = reactPropsOf(element)["onChange"];
  assert.equal(typeof handler, "function", "onChange 已挂上");
  return handler as (event: { target: { value: string } }) => void;
}

function inputOf(container: HTMLElement, field: string): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(`[data-field="${field}"]`);
  assert.ok(input, `${field} 输入框已渲染`);
  return input;
}

function buttonOf(container: HTMLElement, field: string): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(`[data-field="${field}"]`);
  assert.ok(button, `${field} 按钮已渲染`);
  return button;
}

async function pickSelect(container: HTMLElement, field: string, value: string): Promise<void> {
  const trigger = container.querySelector<HTMLButtonElement>(`[data-field="${field}"]`);
  assert.ok(trigger, `${field} 下拉已渲染`);
  await act(async () => {
    trigger.click();
  });
  const option = [...container.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(
    (entry) => entry.dataset["value"] === value,
  );
  assert.ok(option, `${field} 选项 ${value} 已展开`);
  await act(async () => {
    option.click();
  });
}

function cardProps(scope: ScopeMock, reader?: RebuildReader): Record<string, unknown> {
  const store = cardStore(scope);
  const useCard = <Value>(selector: (snapshot: CardSnapshot) => Value): Value =>
    useSyncExternalStore(store.subscribe, () => selector(store.getSnapshot()));
  return {
    t: tZh,
    useCard,
    hooks: { card: store },
    set: async (field: string, value: unknown) => scope.set(field, value),
    unset: async (field: string) => scope.unset(field),
    rebuildRemote: reader,
  };
}

function makeReader(over: Partial<RebuildReader>): RebuildReader {
  return {
    roots: async () => ({ roots: ["/tmp/a"], serverReady: true }),
    rebuild: async () => ({ ok: true, jobId: "job-1" }),
    status: async () => ({}),
    ...over,
  };
}

function makePending(): {
  reader: RebuildReader;
  resolve: () => void;
  reject: () => void;
} {
  const status = deferred<Record<string, unknown>>();
  const reader: RebuildReader = {
    roots: async () => ({ roots: ["/tmp/a"], serverReady: true }),
    rebuild: async () => ({ ok: true, jobId: "job-1" }),
    status: () => status.promise,
  };
  return {
    reader,
    resolve: () => {
      status.resolve({ status: "completed", exitCode: 0 });
    },
    reject: () => {
      status.reject(new Error("late"));
    },
  };
}

describe("zvec-grep 设置卡", () => {
  let win: Window;
  let container: HTMLElement;
  let root: Root | null = null;

  beforeEach(() => {
    win = new Window();
    // type-escape: happy-dom 的 window/document 要装进 Node 的 globalThis，类型面不同源
    const globals = globalThis as unknown as Record<string, unknown>;
    Object.defineProperty(globals, "window", { value: win, configurable: true, writable: true });
    Object.defineProperty(globals, "document", {
      value: win.document,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globals, "navigator", {
      value: win.navigator,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globals, "Node", {
      value: win.Node,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globals, "IS_REACT_ACT_ENVIRONMENT", {
      value: true,
      configurable: true,
      writable: true,
    });
    // type-escape: happy-dom 的 Element 与 lib.dom 的 HTMLElement 不同源
    container = win.document.createElement("div") as unknown as HTMLElement;
    // type-escape: body append 只用到这一个方法，happy-dom 的 body 与 lib.dom 的 HTMLElement 不同源
    (win.document.body as unknown as { append: (child: unknown) => void }).append(container);
  });

  afterEach(async () => {
    if (root !== null) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    await win.happyDOM.close();
    // type-escape: 与注入时同一枚 globalThis 收口，删除测试全局
    const globals = globalThis as unknown as Record<string, unknown>;
    delete globals["window"];
    delete globals["document"];
    delete globals["navigator"];
    delete globals["Node"];
    delete globals["IS_REACT_ACT_ENVIRONMENT"];
  });

  async function render(ui: React.ReactElement): Promise<void> {
    root = createRoot(container);
    await act(async () => {
      root!.render(ui);
    });
  }

  it("默认快照渲染两节、未改动时保存禁用；daemon 未知时整行不画", async () => {
    const { card, scope } = await loadCard();
    await render(React.createElement(card, cardProps(scope)));
    assert.match(container.textContent, /检索模型/u);
    assert.match(container.textContent, /网络与索引/u);
    assert.equal(buttonOf(container, "save").disabled, true, "干净草稿保存禁用");
    assert.equal(container.querySelector('[data-field="daemon-status"]'), null);
    assert.equal(
      container.querySelector('[data-field="rebuild"]')?.textContent,
      "重建索引（动作，点击即执行）",
    );
  });

  it("defaultEmbedding 是自定义 http/<名称> 时补进候选项并显示原值", async () => {
    const { card, scope } = await loadCard();
    scope.push(snap({ value: { defaultEmbedding: "http/private-embed" } }));
    await render(React.createElement(card, cardProps(scope)));
    const trigger = container.querySelector<HTMLButtonElement>('[data-field="defaultEmbedding"]');
    assert.ok(trigger);
    assert.match(trigger.textContent, /http\/private-embed/u);
  });

  it("七个字段的改动只进草稿，保存时一次性写出；清空数字走 unset", async () => {
    const { card, scope } = await loadCard();
    await render(React.createElement(card, cardProps(scope)));
    await act(async () => {
      await pickSelect(container, "defaultEmbedding", "qwen/qwen3-vl-embedding");
      onChangeOf(inputOf(container, "defaultLimit"))({ target: { value: "20" } });
      onChangeOf(inputOf(container, "hfEndpoint"))({ target: { value: "https://hf.example" } });
      const enforce = container.querySelector<HTMLButtonElement>(
        '[data-field="enforceSearchFirst"]',
      );
      assert.ok(enforce);
      enforce.click();
      onChangeOf(inputOf(container, "grepBudgetPerSearch"))({ target: { value: "7" } });
      onChangeOf(inputOf(container, "unlockWindowMin"))({ target: { value: "9" } });
      await pickSelect(container, "transport", "mcp");
    });
    assert.equal(buttonOf(container, "save").disabled, false, "有草稿后可保存");
    await act(async () => {
      buttonOf(container, "save").click();
      await settle();
    });
    const fields = new Set(scope.calls.map((call) => call.field));
    for (const field of [
      "defaultEmbedding",
      "defaultLimit",
      "hfEndpoint",
      "enforceSearchFirst",
      "grepBudgetPerSearch",
      "unlockWindowMin",
      "transport",
    ]) {
      assert.equal(fields.has(field), true, `${field} 被保存`);
    }
    assert.equal(buttonOf(container, "save").disabled, true, "保存成功后回到干净态");

    await act(async () => {
      scope.push(snap({ value: { defaultLimit: 20 }, revision: 2 }));
    });
    await act(async () => {
      onChangeOf(inputOf(container, "defaultLimit"))({ target: { value: "" } });
    });
    await act(async () => {
      buttonOf(container, "save").click();
      await settle();
    });
    assert.deepEqual(
      scope.calls.filter((call) => call.op === "unset").map((call) => call.field),
      ["defaultLimit"],
    );
  });

  it("宿主拒绝受理时保留草稿并显示 saveRejected；传输异常显示 saveFailed", async () => {
    const { card, scope } = await loadCard();
    scope.setAccepted = false;
    await render(React.createElement(card, cardProps(scope)));
    await act(async () => {
      onChangeOf(inputOf(container, "defaultLimit"))({ target: { value: "20" } });
    });
    await act(async () => {
      buttonOf(container, "save").click();
      await settle();
    });
    assert.match(container.textContent, /保存被宿主拒绝/u);
    assert.equal(buttonOf(container, "save").disabled, false, "拒绝后草稿保留");

    scope.setAccepted = true;
    scope.setFailure = new Error("wire down");
    await act(async () => {
      buttonOf(container, "save").click();
      await settle();
    });
    assert.match(container.textContent, /保存失败/u);
    assert.match(container.textContent, /wire down/u);
  });

  it("越界数字挡住保存，撤销清掉草稿；外部快照变化回同步", async () => {
    const { card, scope } = await loadCard();
    await render(React.createElement(card, cardProps(scope)));
    await act(async () => {
      onChangeOf(inputOf(container, "defaultLimit"))({ target: { value: "0" } });
    });
    assert.equal(buttonOf(container, "save").disabled, true, "越界时保存禁用");
    assert.match(container.textContent, /有字段超出范围/u);
    await act(async () => {
      buttonOf(container, "discard").click();
    });
    assert.equal(inputOf(container, "defaultLimit").value, "10", "撤销回快照值");

    await act(async () => {
      scope.push(snap({ value: { defaultLimit: 33 }, revision: 2 }));
    });
    assert.equal(inputOf(container, "defaultLimit").value, "33", "外部快照回同步");
  });

  it("没有读取器时点重建给点名错误；非法 root 不发起请求", async () => {
    const { card, scope } = await loadCard();
    await render(React.createElement(card, cardProps(scope)));
    await act(async () => {
      assert.notEqual(inputOf(container, "defaultLimit"), null);
      const rootInput = container.querySelector<HTMLInputElement>(ROOT_INPUT_SELECTOR);
      assert.ok(rootInput);
      onChangeOf(rootInput)({ target: { value: "relative/path" } });
    });
    await act(async () => {
      buttonOf(container, "rebuild").click();
    });
    assert.match(container.textContent, /绝对路径/u);

    await act(async () => {
      const rootInput = container.querySelector<HTMLInputElement>(ROOT_INPUT_SELECTOR);
      assert.ok(rootInput);
      onChangeOf(rootInput)({ target: { value: "/tmp/workspace" } });
    });
    await act(async () => {
      buttonOf(container, "rebuild").click();
      await settle();
    });
    assert.match(container.textContent, /不可用|没有.*远程/u);
  });

  it("有读取器时重建轮询推进到完成；daemon 就绪行按 true/false 渲染", async () => {
    vi.useFakeTimers();
    const roots = { roots: ["/tmp/a", "/tmp/b"], serverReady: true };
    const reader: RebuildReader = {
      roots: async () => roots,
      rebuild: async (workspaceRoot) => ({ ok: true, jobId: `job:${workspaceRoot}` }),
      status: async () => ({ status: "completed", exitCode: 0, output: "done!" }),
    };
    const { card, scope } = await loadCard();
    await render(React.createElement(card, { ...cardProps(scope, reader) }));
    await act(async () => {
      await Promise.resolve();
    });
    assert.match(container.textContent, /守护进程/u);
    const rootInput = container.querySelector<HTMLInputElement>(ROOT_INPUT_SELECTOR);
    assert.ok(rootInput);
    await act(async () => {
      onChangeOf(rootInput)({ target: { value: "/tmp/a" } });
    });
    await act(async () => {
      buttonOf(container, "rebuild").click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
      await Promise.resolve();
    });
    assert.match(container.textContent, /done!/u);
    vi.useRealTimers();
  });

  it("侧栏小节：无读取器返回 null；有读取器按 roots/serverReady 渲染", async () => {
    const { panel } = await loadCard();
    await render(React.createElement(panel, { t: tZh, reader: undefined }));
    assert.equal(container.textContent, "", "无读取器不画");
    await act(async () => {
      root!.unmount();
    });
    root = null;

    const reader: RebuildReader = {
      roots: async () => ({ roots: ["/tmp/a"], serverReady: false }),
      rebuild: async () => ({ ok: true, jobId: "x" }),
      status: async () => ({}),
    };
    await render(React.createElement(panel, { t: tZh, reader }));
    await act(async () => {
      await Promise.resolve();
    });
    assert.match(container.textContent, /未就绪/u);
    assert.match(container.textContent, /1/u);
  });

  it("apply 注册两处槽位并由 locale 注册字典；cardStore 缓存同一快照", async () => {
    const { scope, views, effectFactoryRuns } = await loadCard();
    assert.equal(effectFactoryRuns, 1);
    assert.deepEqual(views.map((entry) => entry.name).toSorted(), [
      "conversation.session.panel.section",
      "plugins.bundle.config",
    ]);
    assert.equal(views.find((entry) => entry.name === CARD_SLOT)?.key, "@jayyuen66/dsh-zvec-grep");
    const store = cardStore(scope);
    const first = store.getSnapshot();
    assert.equal(store.getSnapshot(), first, "未变化快照复用");
    scope.push(snap({ value: undefined, status: "loading", writable: false, revision: 2 }));
    const next = store.getSnapshot();
    assert.notEqual(next, first);
    assert.deepEqual(next, { status: "loading", writable: false, value: {} });
  });

  it("apply 注入的 set/unset 包装把失败原样上抛，成功透传受理位", async () => {
    const { cardInjection, scope } = await loadCard();
    const set = cardInjection["set"] as (field: string, value: unknown) => Promise<boolean>;
    const unset = cardInjection["unset"] as (field: string) => Promise<boolean>;
    const logged: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    try {
      assert.equal(await set("defaultLimit", 3), true);
      assert.equal(await unset("defaultLimit"), true);
      scope.setFailure = new Error("set wire");
      await assert.rejects(set("defaultLimit", 3), /set wire/u);
      scope.setFailure = null;
      scope.unsetFailure = new Error("unset wire");
      await assert.rejects(unset("defaultLimit"), /unset wire/u);
    } finally {
      spy.mockRestore();
    }
    assert.equal(logged.length, 2);
    assert.match(logged[0] ?? "", /\[zvec-grep\] set defaultLimit failed/u);
    assert.match(logged[1] ?? "", /\[zvec-grep\] unset defaultLimit failed/u);
  });

  it("远程读取器缺席与命名空间缺席各自给点名错误", async () => {
    const missing = await loadCard({ remote: "missing" });
    const missingReader = missing.cardInjection["rebuildRemote"] as RebuildReader;
    await assert.rejects(missingReader.roots(), /远程|不可用/u);
    const namespace = await loadCard({ remote: "namespace" });
    const namespaceReader = namespace.cardInjection["rebuildRemote"] as RebuildReader;
    await assert.rejects(namespaceReader.roots(), /命名空间|没有/u);
  });

  it("重建：缺 jobId / status 失败 / 空输出完成都落到面板", async () => {
    vi.useFakeTimers();
    const missing = await loadCard();
    const missingReader = makeReader({ rebuild: async () => ({}) as never });
    await render(React.createElement(missing.card, cardProps(missing.scope, missingReader)));
    await act(async () => {
      await Promise.resolve();
    });
    const input = container.querySelector<HTMLInputElement>(ROOT_INPUT_SELECTOR);
    assert.ok(input);
    await act(async () => {
      onChangeOf(input)({ target: { value: "/tmp/a" } });
    });
    await act(async () => {
      buttonOf(container, "rebuild").click();
    });
    assert.match(container.textContent, /jobId|作业/u);
    await act(async () => {
      root!.unmount();
    });
    root = null;

    const failing = await loadCard();
    const failingReader = makeReader({
      status: async () => {
        throw new Error("status wire");
      },
    });
    await render(React.createElement(failing.card, cardProps(failing.scope, failingReader)));
    await act(async () => {
      await Promise.resolve();
    });
    const input2 = container.querySelector<HTMLInputElement>(ROOT_INPUT_SELECTOR);
    assert.ok(input2);
    await act(async () => {
      onChangeOf(input2)({ target: { value: "/tmp/a" } });
    });
    await act(async () => {
      buttonOf(container, "rebuild").click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    assert.match(container.textContent, /status wire/u);
    await act(async () => {
      root!.unmount();
    });
    root = null;

    const empty = await loadCard();
    const emptyReader = makeReader({
      status: async () => ({ status: "completed", exitCode: 0, output: "" }),
    });
    await render(React.createElement(empty.card, cardProps(empty.scope, emptyReader)));
    await act(async () => {
      await Promise.resolve();
    });
    const input3 = container.querySelector<HTMLInputElement>(ROOT_INPUT_SELECTOR);
    assert.ok(input3);
    await act(async () => {
      onChangeOf(input3)({ target: { value: "/tmp/a" } });
    });
    await act(async () => {
      buttonOf(container, "rebuild").click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    assert.match(container.textContent, /重建完成/u);
    vi.useRealTimers();
  });

  it("轮询在途时下一发直接让位；卸载后完成的 roots 不写侧栏", async () => {
    vi.useFakeTimers();
    const pending: Deferred<Record<string, unknown>>[] = [];
    const reader: RebuildReader = {
      roots: async () => ({ roots: ["/tmp/a"], serverReady: true }),
      rebuild: async () => ({ ok: true, jobId: "job-1" }),
      status: () => {
        const next = deferred<Record<string, unknown>>();
        pending.push(next);
        return next.promise;
      },
    };
    const { card, scope } = await loadCard();
    await render(React.createElement(card, cardProps(scope, reader)));
    await act(async () => {
      await Promise.resolve();
    });
    const input = container.querySelector<HTMLInputElement>(ROOT_INPUT_SELECTOR);
    assert.ok(input);
    await act(async () => {
      onChangeOf(input)({ target: { value: "/tmp/a" } });
    });
    await act(async () => {
      buttonOf(container, "rebuild").click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000);
    });
    assert.equal(pending.length, 1, "同一代只发一发 status");
    await act(async () => {
      pending[0]?.resolve({ status: "running", output: "" });
      await Promise.resolve();
    });
    vi.useRealTimers();
  });

  it("侧栏小节：roots 在卸载后才回来不写状态；serverReady=true 显示就绪", async () => {
    const { panel } = await loadCard();
    const rootsDeferred = deferred<{ roots: string[]; serverReady: boolean }>();
    const slow: RebuildReader = {
      roots: () => rootsDeferred.promise,
      rebuild: async () => ({ ok: true, jobId: "x" }),
      status: async () => ({}),
    };
    await render(React.createElement(panel, { t: tZh, reader: slow }));
    await act(async () => {
      root!.unmount();
    });
    root = null;
    rootsDeferred.resolve({ roots: ["/tmp/a"], serverReady: true });
    await act(async () => {
      await Promise.resolve();
    });

    const ready: RebuildReader = {
      roots: async () => ({ roots: ["/tmp/a", "/tmp/b"], serverReady: true }),
      rebuild: async () => ({ ok: true, jobId: "x" }),
      status: async () => ({}),
    };
    await render(React.createElement(panel, { t: tZh, reader: ready }));
    await act(async () => {
      await Promise.resolve();
    });
    assert.match(container.textContent, /就绪/u);
  });

  it("空端点草稿走 undefined 分支；干净卡片直接点 save 早退", async () => {
    const { card, scope } = await loadCard();
    await render(React.createElement(card, cardProps(scope)));
    const save = buttonOf(container, "save");
    const onClick = reactPropsOf(save)["onClick"] as () => void;
    assert.equal(typeof onClick, "function");
    await act(async () => {
      onClick();
    });
    assert.equal(scope.calls.length, 0, "干净草稿早退");

    await act(async () => {
      scope.push(snap({ value: { hfEndpoint: "https://hf.example" }, revision: 2 }));
    });
    await act(async () => {
      onChangeOf(inputOf(container, "hfEndpoint"))({ target: { value: "   " } });
    });
    await act(async () => {
      buttonOf(container, "save").click();
      await settle();
    });
    const [firstCall] = scope.calls;
    assert.ok(firstCall);
    assert.equal(firstCall.field, "hfEndpoint");
    assert.equal(firstCall.value, undefined);
  });

  it("status 在卸载后才回成功/失败：都不写面板、也不留下错误", async () => {
    vi.useFakeTimers();
    const first = makePending();
    const { card, scope } = await loadCard();
    await render(React.createElement(card, cardProps(scope, first.reader)));
    await act(async () => {
      await Promise.resolve();
    });
    const input = container.querySelector<HTMLInputElement>(ROOT_INPUT_SELECTOR);
    assert.ok(input);
    await act(async () => {
      onChangeOf(input)({ target: { value: "/tmp/a" } });
    });
    await act(async () => {
      buttonOf(container, "rebuild").click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await act(async () => {
      root!.unmount();
    });
    root = null;
    first.resolve();
    await act(async () => {
      await Promise.resolve();
    });

    const second = makePending();
    const secondCard = await loadCard();
    await render(React.createElement(secondCard.card, cardProps(secondCard.scope, second.reader)));
    await act(async () => {
      await Promise.resolve();
    });
    const input2 = container.querySelector<HTMLInputElement>(ROOT_INPUT_SELECTOR);
    assert.ok(input2);
    await act(async () => {
      onChangeOf(input2)({ target: { value: "/tmp/a" } });
    });
    await act(async () => {
      buttonOf(container, "rebuild").click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await act(async () => {
      root!.unmount();
    });
    root = null;
    second.reject();
    await act(async () => {
      await Promise.resolve();
    });
    vi.useRealTimers();
  });
});
