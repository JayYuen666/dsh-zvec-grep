// lib/cache-eviction.ts —— 常驻表的有效期/LRU 淘汰与索引探测 TTL 缓存。

/**
 * 淘汰一张常驻表：先按**有效期**丢过期项，再按**最近使用**丢最老项到不超过上限。
 *
 * 为什么不是纯插入序：`Map` 的插入序在 `delete` 后重排，故只按插入序淘汰实际是
 * 「最早插入且此后没被重新插入的先走」——一张每轮都被 `set` 命中的表（解锁额度就是，
 * 每次成功检索都重置同一批键）永远淘汰不掉真正冷掉的项，而一条很久没被碰过的键会一直占位。
 * 改成：命中即触摸（`delete` + `set` 把键挪到队尾），淘汰从队首取。这样「最久没用过」
 * 才有确定含义。
 *
 * 有效期同样必要：一个只在半小时前出现过一次的工作区，到明天早就不该还占着白名单名额。
 * 两者都保留，故上界（内存有界）与语义（冷掉的先走）同时成立。
 *
 * @param map 目标表（就地改）
 * @param max 条数上限
 * @param expiresAt 取某条目的过期时刻；无则视为永不过期
 * @param now 当前时刻（epoch ms）
 */
export function evictAged<Key, Value>(
  map: Map<Key, Value>,
  max: number,
  expiresAt: (value: Value) => number | undefined,
  now: number,
): void {
  for (const [key, value] of map) {
    const expiry = expiresAt(value);
    if (expiry !== undefined && expiry <= now) {
      map.delete(key);
    }
  }
  // Map 的迭代序即插入序，队首就是最久没被触摸的那一个。
  for (const key of map.keys()) {
    if (map.size <= max) {
      break;
    }
    map.delete(key);
  }
}

/** 命中即触摸：把键挪到队尾，使「最近使用」在插入序上成立。 */
export function touch<Key, Value>(map: Map<Key, Value>, key: Key, value: Value): void {
  map.delete(key);
  map.set(key, value);
}

/** 索引探测缓存的条目：探测结果 + 探测时刻（epoch ms，TTL 与 LRU 触摸的判据）。 */
interface IndexProbeEntry {
  result: boolean;
  probedAt: number;
}

/** 探测缓存的 TTL（ms）：负向条目（当时无索引）的陈旧上界，选型论证见下。 */
export const INDEX_PROBE_TTL_MS = 60_000;
/** 探测缓存容量（条）：guard 一次调用至多探 9 层祖先，32 条覆盖多工作区来回切换。 */
export const INDEX_PROBE_CACHE_MAX = 32;

/**
 * zg 索引库存在性探测的**按目录缓存**（P2：guard 每次工具调用里 findIndexRoot 最多
 * 向上探 9 层 existsSync，同一工作区的连续调用命中的是同一串祖先目录；zg_search 的
 * 解锁路径也要再走一遍同样的上溯）。
 *
 * 失效策略选**进程内 TTL（60s）**而不是会话内不过期：正向条目（有索引）在「索引目录
 * 运行期不会消失」的假设下永不陈旧，TTL 对它只是内存有界的双保险；真正需要 TTL 的是
 * **负向**条目——zg_index 是运行期动作，新索引落地后若永不过期，门禁要到进程重启才
 * 看得见它。60s 的负向陈旧只是「索引出现前的既有行为」（grep 不被拦）的短暂延续，
 * 方向安全，且与「建索引后立刻去搜」的真实节奏相比可忽略。
 *
 * 缓存是**纯性能优化**：只替探测函数的答案，不改 findIndexRoot 的走法——root 不
 * 存在（probe 恒 false）、走满 maxDepth、上溯到 / 等失败路径在相同探测结果下与原实现
 * 逐分支一致。命中即触摸（delete+set 挪到队尾），配合 evictAged 的插入序淘汰 ⇒ LRU。
 *
 * @param probe 目录探测（生产注入 indexProbeOf；测试注入计数桩）
 * @param now 时钟注入（默认 Date.now；测试用它推进过 TTL）
 * @param ttlMs 条目存活时长（默认 {@link INDEX_PROBE_TTL_MS}）
 * @param max 容量上限（默认 {@link INDEX_PROBE_CACHE_MAX}）
 * @returns 与 probe 同签名的缓存化探测函数，附带单目录 `invalidate` 与整表 `clear`
 */
export function createIndexProbeCache(
  probe: (dir: string) => boolean,
  now: () => number = Date.now,
  ttlMs: number = INDEX_PROBE_TTL_MS,
  max: number = INDEX_PROBE_CACHE_MAX,
): ((dir: string) => boolean) & {
  invalidate: (dir: string) => void;
  clear: () => void;
} {
  const cache = new Map<string, IndexProbeEntry>();
  /** 显式失效通道：zg_index 的 drop / 重建成功会真删真建 `.zvec-grep/`，缓存的
   *  `result: true` 若只等 TTL 过期，60 秒内门禁仍按「已建索引」拦 grep/rg，
   *  findIndexRoot 也仍走索引通道（实际会以 WORKSPACE_INDEX_NOT_FOUND 失败）——
   *  模型被卡在既搜不到也 grep 不了的窗口里。 */
  const invalidate = (dir: string): void => {
    cache.delete(dir);
  };
  /** 整表失效：版本门槛变化会让同一目录的判定口径整体改变，旧的逐目录答案不能继续沿用。 */
  const clear = (): void => {
    cache.clear();
  };
  const cached = (dir: string): boolean => {
    const at = now();
    const hit = cache.get(dir);
    if (hit !== undefined && at - hit.probedAt < ttlMs) {
      // 命中：答案照旧，顺手触摸到队尾（LRU）。
      touch(cache, dir, hit);
      return hit.result;
    }
    // 未命中或已过期：真探测一回并记录下来（过期条目先删再插，同样摸到队尾）。
    const result = probe(dir);
    cache.delete(dir);
    cache.set(dir, { result, probedAt: at });
    evictAged(cache, max, (entry) => entry.probedAt + ttlMs, at);
    return result;
  };
  cached.invalidate = invalidate;
  cached.clear = clear;
  return cached;
}

/**
 * 带整体口径键的探测缓存：口径键（例如当前 zg 版本对应的最低 indexVersion）变化时
 * 清空整表，键不变时沿用逐目录 TTL/LRU 缓存。避免版本门槛切换后继续返回旧的探测结论。
 */
export function createVersionedIndexProbe(
  probe: (dir: string) => boolean,
  versionKey: () => number,
  now: () => number = Date.now,
  ttlMs: number = INDEX_PROBE_TTL_MS,
  max: number = INDEX_PROBE_CACHE_MAX,
): ((dir: string) => boolean) & { invalidate: (dir: string) => void } {
  const cached = createIndexProbeCache(probe, now, ttlMs, max);
  let currentKey = versionKey();
  return Object.assign(
    (dir: string): boolean => {
      const nextKey = versionKey();
      if (nextKey !== currentKey) {
        cached.clear();
        currentKey = nextKey;
      }
      return cached(dir);
    },
    { invalidate: cached.invalidate },
  );
}
