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
test("suspending a disputed claim pauses credit even when the reply omits the keyword", () => {
  const prior = "我用 Vue 开发界面。";
  for (const msg of [
    "Vue 经历我不能确认，先别作为我的技能。",
    "上次那块是搭档做的，不要算给我。",
  ])
    assert.equal(check("Vue", prior, msg).state, "uncertain");
  assert.equal(check("Vue", prior, "撤回上次的城市限制").state, "supported");
  assert.equal(
    check("Vue", prior, "我没用过 Vue。", "刚才说法有问题，两条都搁置。").state,
    "uncertain",
  );
});
test("choosing a skill response requires an exact user answer and cannot confirm adjacent labels", () => {
  const yes = "我确认本人用过 JavaScript。";
  assert.equal(check("JavaScript", "", yes).reason, "user_confirmed");
  assert.equal(check("Java", "", yes).reason, "no_evidence");
  assert.notEqual(check("JavaScript", yes).reason, "user_confirmed");
  assert.notEqual(check("JavaScript", "", "例如：" + yes).state, "supported");
  assert.equal(
    check(
      "React",
      "我用 React 写了前端",
      "其实用的是 Vue，简历里 React 写串了。",
    ).state,
    "uncertain",
  );
});
test("a later sentence can withdraw a denial without reviving the prior claim", () => {
  const resume = "我用 Vue 开发系统。";
  const retract = check(
    "Vue",
    resume,
    "我没用过 Vue。记不清了，先把那句收回。",
  );
  assert.equal(retract.state, "uncertain");
  assert.equal(retract.reason, "withdrawn");
  const qualified = check(
    "Vue",
    "我没用过 Vue。",
    "之前说没用过 Vue 可能不准。先收回那句。",
  );
  assert.equal(qualified.reason, "withdrawn");
  assert.equal(qualified.sourceId, "reply-0");
  assert.equal(qualified.replacesSourceId, "resume");
  assert.equal(
    check("Vue", resume, "我没用过 Vue。撤回那句城市限制。").state,
    "denied",
  );
  assert.equal(
    check("Vue", resume, "我没用过 Vue。撤回那句 Java 描述。").state,
    "denied",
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
