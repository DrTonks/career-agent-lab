import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { Store } from "../src/storage.js";
import { Runtime } from "../src/runtime.js";
import { DomainTools } from "../src/tools.js";
import { ReplayProvider } from "../src/providers.js";
import { loadDataset } from "../src/data.js";
import { Knowledge } from "../src/retrieval.js";
import { ROOT } from "../src/config.js";
import { Dimensions, type RunRecord } from "../src/contracts.js";
import { config } from "./test-config.js";
const knowledge = new Knowledge(
  loadDataset(resolve(ROOT, "data/synthetic/dataset.json")),
);
function fixture() {
  const store = new Store(":memory:");
  const rt = new Runtime(store, knowledge, new ReplayProvider([]), config());
  const create = (resumeText: string, request = "请匹配岗位") =>
    rt.create({
      userId: "u",
      conversationId: "test",
      request,
      resumeText,
      constraints: { skills: ["Git", "CSS"] },
    });
  const reply = (r: RunRecord, text: string, resumeText?: string) => {
    store.update(r.id, { status: "partial" });
    return rt.reply(r.id, "u", {
      operationId: "op-" + r.id,
      reply: text,
      ...(resumeText === undefined ? {} : { resumeText }),
    });
  };
  const tools = (role: "match" | "profile", r: RunRecord) =>
    new DomainTools(
      role,
      r,
      role,
      store,
      knowledge,
      [],
      new AbortController().signal,
    );
  return { store, rt, create, reply, tools };
}

const job = "synthetic-1-1";
async function check(
  t: DomainTools,
  skills = ["Vue", "TypeScript", "Git", "invented"],
) {
  await t.invoke(
    "knowledge_read",
    { id: "job:" + job, maxChars: 6000 },
    "read-job",
  );
  const result = (await t.invoke(
    "jobs_check",
    { jobIds: [job], observedSkills: skills },
    "check",
  )) as {
    results: {
      matchedSkills: string[];
      missingSkills: string[];
      unverifiedSkills: string[];
      overlap: number;
    }[];
    skillFacts: { skill: string; sourceId?: string; reason: string }[];
  };
  return { ...result.results[0]!, facts: result.skillFacts };
}

test("job overlap cannot be manufactured with tool arguments, constraints or an unverified teammate", async () => {
  const f = fixture();
  try {
    const r = f.create(
      "队友使用 Vue 编写表单。我用 TypeScript 实现了校验。我从没用过 Git。",
    );
    const t = f.tools("match", r);
    const v = await check(t);
    assert.deepEqual(v.matchedSkills, ["TypeScript"]);
    assert.deepEqual(v.missingSkills, ["Git"]);
    assert.deepEqual(v.unverifiedSkills, ["Vue", "CSS"]);
    assert.equal(v.overlap, 0.25);
    assert.ok(!v.facts.some((x) => x.skill === "invented"));
    assert.ok(!JSON.stringify(v).includes("编写表单"));
    assert.ok(!t.seen.has("input:" + r.id + ":resume"));
    await t.invoke("input_read", { source: "resume" }, "read");
    assert.deepEqual(await check(t), v);
    assert.deepEqual((await check(t, [])).matchedSkills, ["TypeScript"]);
  } finally {
    f.store.close();
  }
});

test("a denial survives a city change and identical resume upload, then a sourced correction restores practice", async () => {
  const f = fixture();
  try {
    const text = "我用 Vue 开发表单。";
    const first = f.create(text);
    assert.deepEqual((await check(f.tools("match", first))).matchedSkills, [
      "Vue",
    ]);
    const second = f.reply(first, "更正，之前我没用过 Vue。");
    const third = f.reply(second, "工作地点换深圳", text);
    const after = await check(f.tools("match", third));
    assert.deepEqual(after.matchedSkills, []);
    assert.deepEqual(after.missingSkills, ["Vue"]);
    assert.ok(
      after.facts
        .find((x) => x.skill === "Vue")
        ?.sourceId?.includes(":turn:1:request"),
    );
    const fourth = f.reply(third, "后来我用 Vue 写了筛选组件。");
    assert.deepEqual((await check(f.tools("match", fourth))).matchedSkills, [
      "Vue",
    ]);
    const fifth = f.reply(fourth, "替换简历", "我用 TypeScript 完成了新项目。");
    assert.deepEqual((await check(f.tools("match", fifth))).matchedSkills, [
      "TypeScript",
    ]);
    assert.equal(f.store.run(first.id).request.resumeText, text);
    assert.equal(f.store.memoryHeads("u").length, 0);
  } finally {
    f.store.close();
  }
});

test("a suggested clarification has no effect until the user replies and can be revised", async () => {
  const f = fixture();
  try {
    const first = f.create("我正在学 Vue，试着看组件文档。");
    const ask = async (r: RunRecord) => {
      const t = f.tools("match", r);
      await t.invoke(
        "knowledge_read",
        { id: "job:" + job, maxChars: 6000 },
        "read-job",
      );
      return (await t.invoke(
        "jobs_check",
        { jobIds: [job], observedSkills: ["Vue"] },
        "check",
      )) as {
        suggestedClarification: null | {
          skill: string;
          replies: { yes: string; no: string; defer: string };
        };
        skillFacts: { skill: string; reason: string }[];
        results: { matchedSkills: string[] }[];
      };
    };
    const original = await ask(first);
    const q = original.suggestedClarification!;
    assert.equal(q.skill, "Vue");
    assert.deepEqual(original.results[0]!.matchedSkills, []);
    const later = f.reply(first, q.replies.defer);
    assert.equal((await ask(later)).suggestedClarification, null);
    const yes = f.reply(later, q.replies.yes);
    assert.deepEqual((await ask(yes)).results[0]!.matchedSkills, ["Vue"]);
    const no = f.reply(yes, q.replies.no);
    const corrected = await ask(no);
    assert.deepEqual(corrected.results[0]!.matchedSkills, []);
    assert.equal(
      corrected.skillFacts.find((x) => x.skill === "Vue")?.reason,
      "user_denied",
    );
    assert.equal(f.store.memoryHeads("u").length, 0);
  } finally {
    f.store.close();
  }
});

test("a scoped correction survives a tool cache and a neutral follow-up without changing the original run", async () => {
  const f = fixture();
  try {
    const first = f.create("我用 Vue 完成了选课表单。");
    const second = f.reply(
      first,
      "刚才的 Vue 经历我不能确认，先别作为我的技能。",
    );
    const third = f.reply(second, "暂时只看深圳。");
    const t = f.tools("match", third);
    const before = await check(t);
    assert.ok(before.unverifiedSkills.includes("Vue"));
    assert.deepEqual(before.matchedSkills, []);
    assert.deepEqual(before.missingSkills, []);
    assert.equal(
      before.facts.find((x) => x.skill === "Vue")?.reason,
      "withdrawn",
    );
    assert.deepEqual(await check(f.tools("match", third)), before);
    assert.equal(
      f.store.run(first.id).request.resumeText,
      "我用 Vue 完成了选课表单。",
    );
  } finally {
    f.store.close();
  }
});

test("profile submission overwrites model supplied verdicts and requires the action's complete published sentence", async () => {
  for (const publish of [true, false]) {
    const f = fixture();
    try {
      const r = f.create(
        "队友使用 Vue 编写表单。我用 TypeScript 实现表单校验。",
      );
      const t = f.tools("profile", r);
      await t.invoke("resume_read", {}, "resume");
      await t.invoke(
        "expert_finish",
        {
          status: "needs_input",
          summary: "请核实分工",
          evidenceIds: publish ? ["resume:1"] : [],
          conflicts: [],
          unknowns: ["分工"],
          nextActions: [],
          artifact: {
            scores: Object.fromEntries(Dimensions.map((d) => [d, null])),
            skills: ["Vue", "TypeScript", "Git"],
            evidence: [],
            skillFacts: [{ skill: "Vue", state: "supported" }],
          },
        },
        "finish",
      );
      assert.deepEqual(
        t.result!.artifact.skills,
        publish ? ["TypeScript"] : [],
      );
      const facts = t.result!.artifact.skillFacts as {
        skill: string;
        state: string;
      }[];
      assert.equal(facts.find((x) => x.skill === "Vue")?.state, "uncertain");
    } finally {
      f.store.close();
    }
  }
});
