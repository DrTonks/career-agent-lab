import test from "node:test";
import assert from "node:assert/strict";
import { assessSkill, type SkillSource } from "../src/skill-facts.js";

function check(skill: string, resume: string, ...turns: string[]) {
  const sources: SkillSource[] = [
    { sourceId: "resume", text: resume, kind: "resume" },
    ...turns.map((text, i) => ({
      sourceId: "reply-" + i,
      kind: "request" as const,
      text,
    })),
  ];
  return assessSkill(skill, sources);
}

test("skill attribution keeps personal actions separate from other actors and intentions", () => {
  const text = "队友负责后端，使用 Java 开发接口。我使用 Vue3 编写表单。";
  assert.equal(check("Java", text).reason, "other_actor");
  const vue = check("Vue", text);
  assert.equal(vue.state, "supported");
  assert.equal(
    text.slice(vue.offset, vue.offset! + vue.length!),
    "我使用 Vue3 编写表单",
  );
  for (const resume of [
    "我们用 Java 做了系统",
    "我想用 Java 写服务",
    "我正在学习 Java",
    "例如我用 Java 编写接口",
    "Java",
    "岗位要求使用 Java 完成开发",
    "我用 JavaScript 写网页",
  ])
    assert.equal(check("Java", resume).state, "uncertain", resume);
  assert.equal(check("Java", "我从未用过 Java").state, "denied");
  assert.equal(check("Java", "I built APIs with Java.").state, "supported");
});
test("time-qualified practice can supersede a past denial, recipients are not necessarily the actor", () => {
  assert.equal(
    check("Python", "我从没用过 Python", "最近我用 Python 生成了测试报告。")
      .state,
    "supported",
  );
  assert.equal(
    check("Python", "I built a Python script for my team.").state,
    "supported",
  );
  assert.equal(
    check("Python", "My team built a Python script.").state,
    "uncertain",
  );
});
test("new evidence can withdraw, contradict or explicitly correct a skill claim", () => {
  const text = "我使用 Java 编写接口。我用 Vue 实现了表单。";
  const correction = "更正，Java 接口是队友开发的。";
  assert.equal(check("Java", text, correction).state, "uncertain");
  assert.equal(check("Vue", text, correction).state, "supported");
  assert.equal(
    check("Java", text, "之前说错了，后端其实是队友做的。").reason,
    "unresolved_correction",
  );
  const negative = "我没有使用过 Java。";
  assert.equal(check("Java", text, negative, "想找 Java 岗位").state, "denied");
  assert.equal(
    check("Java", text, negative, "我用 Java 写了服务。").reason,
    "conflict",
  );
  const restored = check("Java", text, negative, "更正，我用 Java 写了服务。");
  assert.equal(restored.state, "supported");
  assert.equal(restored.replacesSourceId, "reply-0");
  assert.equal(check("Vue", text, "撤回 Vue 相关描述").reason, "withdrawn");
  assert.equal(check("Vue", text, "只换城市到深圳").state, "supported");
});
