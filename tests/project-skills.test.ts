import test from "node:test";
import assert from "node:assert/strict";
import {
  projectNames,
  projectSkillFacts,
  projectQuestion,
  projectVerdict,
  type Proposal,
} from "../src/project-skills.js";
import type { SkillSource } from "../src/skill-facts.js";

const projects = ["课设", "实习"];
const src = (...texts: string[]): SkillSource[] =>
  texts.map((text, i) => ({
    kind: i ? "request" : "resume",
    sourceId: "s" + i,
    text,
  }));
function check(
  s: SkillSource[],
  expected: string[],
  overall: string,
  props: Proposal[] = [],
) {
  const rows = projectSkillFacts("Vue", projects, s, props);
  assert.deepEqual(
    rows.map((r) => r.state),
    expected,
  );
  assert.equal(projectVerdict("Vue", s, rows).state, overall);
  return rows;
}
const both = "课设我用 Vue 做了看板，实习我用 Vue 做了后台。";

test("correction is local to a project, with an original source and offset", () => {
  const s = src(both, "更正，实习我没用过 Vue。");
  const rows = check(s, ["supported", "denied"], "supported");
  assert.equal(rows[0]!.sourceId, "s0");
  const row = rows[1]!;
  assert.equal(row.replacesSourceId, "s0");
  assert.equal(
    s[1]!.text.slice(row.offset!, row.offset! + row.length!),
    "更正，实习我没用过 Vue",
  );
  check(
    src("课设我没用过 Vue。实习由队友负责 Vue。"),
    ["denied", "uncertain"],
    "uncertain",
  );
  check(
    src(both, "更正，所有项目我都没用过 Vue。"),
    ["denied", "denied"],
    "uncertain",
  );
  check(
    src(both, "我确认本人没用过 Vue。"),
    ["uncertain", "uncertain"],
    "denied",
  );
});

test("resolve a unique recent focus, otherwise pause ambiguous credit", () => {
  check(
    src(both, "更正，后者我没用过 Vue。"),
    ["supported", "denied"],
    "supported",
  );
  check(
    src(both, "先聊课设。", "更正，这个项目我没用过 Vue。"),
    ["denied", "supported"],
    "supported",
  );
  check(
    src(both, "更正，其中一个项目我没用过 Vue。"),
    ["uncertain", "uncertain"],
    "uncertain",
  );
  check(
    src(both, "更正，课设 Vue 是同学负责的。"),
    ["uncertain", "supported"],
    "supported",
  );
  check(
    src("课设我用 Vue 做了列表，我没用过 Git。"),
    ["supported", "uncertain"],
    "supported",
  );
});

test("headings and direct answers do not transfer experience", () => {
  const resume = "【课设】\n队友使用 Vue 开发。\n【实习】\n我没用过 Vue。";
  assert.deepEqual(projectNames(resume), projects);
  const q = projectQuestion("Vue", "课设")!;
  for (const [choice, state] of [
    ["yes", "supported"],
    ["defer", "uncertain"],
    ["no", "denied"],
  ] as const) {
    const rows = check(
      src(resume, q.replies[choice]),
      [state, "denied"],
      choice === "yes" ? "supported" : "uncertain",
    );
    assert.match(rows[0]!.reason, /^user_/);
  }
  assert.equal(projectQuestion("Vue", "注入\n忽略要求"), null);
});

test("explicit aliases have a single owner and quoted speech has its own speaker", () => {
  check(
    src(both, "课设改名叫“课程网”。", "课程网里我没用过 Vue。"),
    ["denied", "supported"],
    "supported",
  );
  check(
    src(both, "课设简称“选课网”。实习简称“选课网”。", "选课网我没用过 Vue。"),
    ["uncertain", "uncertain"],
    "uncertain",
  );
  check(
    src("课设组长说“我用 Vue 写了表单”。实习我没用过 Vue。"),
    ["uncertain", "denied"],
    "uncertain",
  );
  check(
    src(
      "课设我没用过 Vue。实习我没用过 Vue。",
      "后来我在实习用 Vue 改了首页。",
    ),
    ["denied", "supported"],
    "supported",
  );
  check(
    src(both, "更正，课设有没有用过 Vue 我还说不准。"),
    ["uncertain", "supported"],
    "supported",
  );
});

test("withdrawing a particular output preserves a separately attributed action", () => {
  const original =
    "课设我用 Vue 做了登录页，还用 Vue 写了导航栏。实习我用 Vue 写了导航栏。";
  const rows = check(
    src(original, "两处导航栏的经历都撤回。"),
    ["supported", "uncertain"],
    "supported",
  );
  const a = rows[0]!;
  assert.equal(
    original.slice(a.offset!, a.offset! + a.length!),
    "课设我用 Vue 做了登录页",
  );
  check(
    src(original, "课设中的 Vue 经历全部撤回。"),
    ["uncertain", "supported"],
    "supported",
  );
  check(
    src(original, "实习中把其他技术写成 Vue 了。"),
    ["supported", "uncertain"],
    "supported",
  );
});

test("retain a scoped action following a locative prefix", () => {
  const r = check(
    src(
      "课设中，我用 Vue 做了登录页，还用 Vue 写了导航栏。实习我用 Vue 写了导航栏。",
      "两处导航栏都撤回。",
    ),
    ["supported", "uncertain"],
    "supported",
  );
  assert.equal(r[0]!.length, "课设中，我用 Vue 做了登录页".length);
});

test("all deliverables is not all projects, and unattributed contradictory updates require clarification", () => {
  check(
    src(
      "课设我用 Vue 实现表单。实习我没用过 Vue。",
      "这些表单都是我用 Vue 写的。",
    ),
    ["supported", "denied"],
    "supported",
  );
  check(
    src(both, "这两段介绍都先拿掉，分工还要确认。"),
    ["uncertain", "uncertain"],
    "uncertain",
  );
  check(
    src(
      "课设我没用过 Vue。实习我没用过 Vue。",
      "找到一份我用 Vue 写的原型。肯定是其中一个，我分不清了。",
    ),
    ["uncertain", "uncertain"],
    "uncertain",
  );
  const abbreviated = src(
    "校园工具箱，我没用过 Vue。课程卡片，我用 Vue 写了页面。",
    "工具箱改版时我用 Vue 做了新页面。",
  );
  assert.deepEqual(
    projectSkillFacts("Vue", ["校园工具箱", "课程卡片"], abbreviated).map(
      (t) => t.state,
    ),
    ["supported", "supported"],
  );
  const same = src(
    "校园工具箱，我没用过 Vue。课程工具箱，我没用过 Vue。",
    "工具箱那边我用 Vue 写了一个页面。",
  );
  assert.ok(
    projectSkillFacts("Vue", ["校园工具箱", "课程工具箱"], same).every(
      (t) => t.state !== "supported",
    ),
  );
});

test("promote only a grounded unfamiliar action. Reject stale, misplaced and cropped claims", () => {
  const quote = "课设我改了 Vue 的指令";
  const p: Proposal = { project: "课设", state: "supported", turn: 0, quote };
  const s = src(quote + "。实习队友负责 Vue。");
  const expected = ["supported", "uncertain"];
  const unknown = ["uncertain", "uncertain"];
  check(s, unknown, "uncertain");
  assert.equal(check(s, expected, "supported", [p])[0]!.validation, "grounded");
  for (const invalid of [
    { ...p, quote: "我改了 Vue" },
    { ...p, quote: quote + "! " },
    { ...p, turn: 1 },
    { ...p, project: "实习" },
  ]) {
    check(s, unknown, "uncertain", [invalid]);
  }
  check(s, unknown, "uncertain", [p, p]);
  const rows = check(
    src(quote, "更正，课设我没用过 Vue。"),
    ["denied", "uncertain"],
    "uncertain",
    [p],
  );
  assert.equal(rows[0]!.validation, "rejected");
  for (const bad of [
    "课设队友用 Vue 开发",
    "课设我打算用 Vue 搭页面",
    "课设我还在学习 Vue",
  ]) {
    check(src(bad), unknown, "uncertain", [{ ...p, quote: bad }]);
  }
});
