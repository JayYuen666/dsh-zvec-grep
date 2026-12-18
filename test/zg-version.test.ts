// lib/zg-version.ts 的单元测试：版本解析、阈值比较、以及「读不懂 ≠ 太老」这条分界。
// 纯逻辑，不碰宿主接口。
import { describe, it } from "vitest";
import assert from "node:assert/strict";
import {
  MINIMUM_ZG_VERSION,
  formatZgVersion,
  isBelowMinimumZgVersion,
  minimumIndexVersion,
  parseZgVersion,
  tooOldZgVersion,
  versionAtLeast,
} from "../lib/zg-version.ts";
import type { ZgVersion } from "../lib/zg-version.ts";

/** 实测 `zg --version` 的形态：stdout 只有版本号一行（末尾带换行）。 */
const ver = (text: string): ZgVersion => {
  const parsed = parseZgVersion(text);
  assert.ok(parsed !== undefined, `应能解析：${JSON.stringify(text)}`);
  return parsed;
};

/** 阈值上下反复用到的几个版本字面量，集中成常量免得散落各处改一半。 */
const BELOW = "0.2.2";
const OLD = "0.1.9";
const AT = "0.3.1";
const ABOVE = "0.3.2";
/** 字符串比会判错的那一对（`0.10.0 < 0.9.0`）：阈值判定必须逐段比数值。 */
const TEN = "0.10.0";
const NINE = "0.9.0";
/** 高段优先的一对。 */
const ONE_ZERO = "1.0.0";
const NINETY_NINE = "0.99.99";

describe("parseZgVersion", () => {
  it("认得实测形态：纯版本号 + 尾随换行", () => {
    assert.deepEqual(ver("0.2.2\n"), { major: 0, minor: 2, patch: 2 });
  });

  it("前后空白一律容忍（某些 shell 会把它包进引号回显）", () => {
    assert.deepEqual(ver("  1.10.3  \n"), { major: 1, minor: 10, patch: 3 });
    // 带引号的形态属于「读不懂」⇒ fail-open 放行：这是设计取舍，写死在这里。
    assert.equal(parseZgVersion('"0.2.2"\n'), undefined, "引号不剥：读不懂按放行");
  });

  it("v 前缀容忍：老 zg 若输出 v0.1.0，门槛要拦得住它而不是当成「读不懂」放行", () => {
    assert.deepEqual(ver("v0.2.2"), { major: 0, minor: 2, patch: 2 });
    assert.deepEqual(ver("v1.2.3\n"), { major: 1, minor: 2, patch: 3 });
  });

  it("分量至多 9 位数字：超长数字串会被 Number() 折成丢精度的巨数，宁可读不懂", () => {
    // 10 个 9 的分量若被解析成 Infinity/巨数，「版本极大」会静默通过门槛——fail-open。
    assert.equal(parseZgVersion("9999999999.0.0"), undefined);
    assert.equal(parseZgVersion("1.99999999999.0"), undefined);
    // 正向边界：9 位分量恰好合法（\d{1,9} 被误改成 {1,8} 时这条红）。
    assert.deepEqual(ver("123456789.0.0"), { major: 123_456_789, minor: 0, patch: 0 });
  });

  it("多段版本号（1.2.3.4）不认：宁可读不懂也不猜", () => {
    assert.equal(parseZgVersion("1.2.3.4"), undefined);
  });

  it("标题前缀/pre-release/比较符一律不认", () => {
    for (const text of ["0.2.2-rc.1", ">=0.2.2", "zvec-grep 0.2.2", "0.2", "0.2.x", "", "   \n"]) {
      assert.equal(parseZgVersion(text), undefined, `不该认：${JSON.stringify(text)}`);
    }
  });

  it("非数字段不认（Number() 的八进制/空串陷阱由正则先挡掉）", () => {
    for (const text of ["0x1.2.3", "01.2.3x", "..", "0..2"]) {
      assert.equal(parseZgVersion(text), undefined, `不该认：${JSON.stringify(text)}`);
    }
    // 前导零（无尾随杂字）被正则接受并按十进制归一：01.2.3 解析成 1.2.3，不是八进制。
    // 这一规则写死在这里——将来若改成正则拒前导零，这条会红着提醒同步。
    assert.deepEqual(ver("01.2.3"), { major: 1, minor: 2, patch: 3 });
  });
});

describe("versionAtLeast", () => {
  it("同版本算够（阈值是「低于才拒」）", () => {
    assert.equal(versionAtLeast(ver(AT), ver(AT)), true);
  });

  it("逐段比数值而不是比字符串：0.10.0 > 0.9.0", () => {
    assert.equal(versionAtLeast(ver(TEN), ver(NINE)), true);
    assert.equal(versionAtLeast(ver(NINE), ver(TEN)), false);
  });

  it("高段优先：1.0.0 > 0.99.99，0.99.99 < 1.0.0", () => {
    assert.equal(versionAtLeast(ver(ONE_ZERO), ver(NINETY_NINE)), true);
    assert.equal(versionAtLeast(ver(NINETY_NINE), ver(ONE_ZERO)), false);
  });

  it("次段优先于修订段：0.3.0 > 0.2.99", () => {
    assert.equal(versionAtLeast(ver("0.3.0"), ver("0.2.99")), true);
  });

  it("修订段也是数值比：0.3.1 > 0.3.0", () => {
    assert.equal(versionAtLeast(ver("0.3.1"), ver("0.3.0")), true);
    assert.equal(versionAtLeast(ver("0.3.0"), ver("0.3.1")), false);
  });

  it("修订段也是数值比：0.2.10 > 0.2.9（字符串比会判反）", () => {
    assert.equal(versionAtLeast(ver("0.2.10"), ver("0.2.9")), true);
    assert.equal(versionAtLeast(ver("0.2.9"), ver("0.2.10")), false);
  });
});

describe("tooOldZgVersion", () => {
  it("阈值本身：放行（交回 undefined）", () => {
    assert.equal(tooOldZgVersion(`${AT}\n`), undefined);
  });

  it("更高版本一律放行", () => {
    for (const text of [ABOVE, ONE_ZERO, "2.0.0"]) {
      assert.equal(tooOldZgVersion(text), undefined, `${text} 应放行`);
    }
  });

  it("更低版本：交回实际版本供文案回显", () => {
    assert.deepEqual(tooOldZgVersion(`${BELOW}\n`), { major: 0, minor: 2, patch: 2 });
    assert.deepEqual(tooOldZgVersion(`${OLD}\n`), { major: 0, minor: 1, patch: 9 });
    assert.deepEqual(tooOldZgVersion("0.3.0\n"), { major: 0, minor: 3, patch: 0 });
  });

  it("读不懂的一律按「探测不到」放行，绝不拿猜出来的版本去拦真实用户", () => {
    // 「读不懂」含极老但形态不匹配的输出（0.1.0-rc.1、带包名前缀）——这些形态
    // fail-open 是设计取舍：门槛的职责是拦「确知太老」，不是逼人修 shell 输出。
    // 将来若把「读不懂」改判为拒绝，这组用例会红着提醒同步。
    for (const text of ["", "not a version", "0.2.1-rc.1", "zvec-grep 0.1.0", "0.1.0-rc.1\n"]) {
      assert.equal(tooOldZgVersion(text), undefined, `读不懂就放行：${JSON.stringify(text)}`);
    }
  });

  it("带 v 前缀的老版本不再逃过门槛：v0.2.1 确知太老，交回实际版本", () => {
    assert.deepEqual(tooOldZgVersion("v0.2.1"), { major: 0, minor: 2, patch: 1 });
  });

  it("阈值常量与比较用的字面量同源（改一处必须改两处，这里钉住）", () => {
    // MINIMUM_ZG_VERSION 是给用户看的字符串，也是 tooOldZgVersion 内部比较的对象。
    // 解析失败不能伪装成 0.0.0：那个兜底会让「lib 侧阈值或正则漂了」表现成
    // 「0.0.0 !== 0.2.2」，真正的原因不可见。先钉解析成功，再比同源。
    const parsedMinimum = parseZgVersion(MINIMUM_ZG_VERSION);
    assert.ok(
      parsedMinimum !== undefined,
      `MINIMUM_ZG_VERSION（${MINIMUM_ZG_VERSION}）解析失败：lib 侧阈值或正则漂了`,
    );
    assert.equal(formatZgVersion(parsedMinimum), MINIMUM_ZG_VERSION);
    assert.equal(tooOldZgVersion(MINIMUM_ZG_VERSION), undefined);
  });
});

describe("索引版本下限（minimumIndexVersion）", () => {
  it("0.3.2 及以上要求 indexVersion 3；0.3.1 及更老或版本未知按 2", () => {
    assert.equal(minimumIndexVersion({ major: 0, minor: 3, patch: 2 }), 3);
    assert.equal(minimumIndexVersion({ major: 0, minor: 4, patch: 0 }), 3);
    assert.equal(minimumIndexVersion({ major: 1, minor: 0, patch: 0 }), 3);
    assert.equal(minimumIndexVersion({ major: 0, minor: 3, patch: 1 }), 2);
    assert.equal(minimumIndexVersion({ major: 0, minor: 2, patch: 9 }), 2);
    assert.equal(minimumIndexVersion(undefined), 2);
  });

  it("isBelowMinimumZgVersion 与 tooOldZgVersion 同源：0.3.1 够新、0.3.0 太老", () => {
    assert.equal(isBelowMinimumZgVersion({ major: 0, minor: 3, patch: 0 }), true);
    assert.equal(isBelowMinimumZgVersion({ major: 0, minor: 3, patch: 1 }), false);
    assert.equal(isBelowMinimumZgVersion({ major: 0, minor: 4, patch: 0 }), false);
  });
});
