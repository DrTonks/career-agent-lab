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
  const details = result as typeof result & {
    projectSkillFacts: { project: string; state: string }[];
    suggestedClarification?: { project: string; replies: { yes: string } };
  };
  return {
    ...result.results[0]!,
    facts: result.skillFacts,
    projects: details.projectSkillFacts,
    question: details.suggestedClarification,
  };
}

test("jobs_check keeps other projects after a child correction and asks a scoped question", async () => {
  const f = fixture();
  try {
    const r = f.rt.create({
      userId: "u",
      conversationId: "test",
      request: "匹配",
      resumeText: "课设我用 Vue 做了表单。实习我用 Vue 做了页面。",
      projectNames: ["课设", "实习"],
    });
    const child = f.reply(r, "更正，实习中我没用过 Vue。");
    const after = await check(f.tools("match", child));
    assert.deepEqual(after.matchedSkills, ["Vue"]);
    assert.deepEqual(
      after.projects?.map((x) => [x.project, x.state]),
      [
        ["课设", "supported"],
        ["实习", "denied"],
      ],
    );
    const pending = f.reply(child, "更正，课设的 Vue 是队友负责的。");
    const uncertain = await check(f.tools("match", pending));
    assert.deepEqual(uncertain.matchedSkills, []);
    assert.equal(uncertain.question?.project, "课设");
    const confirmed = f.reply(pending, uncertain.question!.replies.yes);
    assert.deepEqual((await check(f.tools("match", confirmed))).matchedSkills, [
      "Vue",
    ]);
    const replacement = f.reply(confirmed, "匹配", "另一个项目仅列出 Git。");
    assert.equal(replacement.request.projectNames, undefined);
    assert.deepEqual((await check(f.tools("match", replacement))).projects, []);
    await assert.rejects(
      check(f.tools("match", child)),
      /Conversation input changed/,
    );
  } finally {
    f.store.close();
  }
});

test("profile claims need the exact read and published source, and the server owns the resulting ledger", async () => {
  for (const [publish, quote, passes] of [
    [true, "【课设】我改了 Vue 的指令", true],
    [false, "【课设】我改了 Vue 的指令", false],
    [true, "我改了 Vue 的指令", false],
  ] as const) {
    const f = fixture();
    try {
      const r = f.create(
        "【课设】我改了 Vue 的指令。\n【实习】队友用 Vue 实现页面。",
      );
      const t = f.tools("profile", r);
      await t.invoke("resume_read", {}, "resume");
      await t.invoke(
        "expert_finish",
        {
          status: "needs_input",
          summary: "请核实",
          evidenceIds: publish ? ["resume:1"] : [],
          conflicts: [],
          unknowns: ["分工"],
          nextActions: [],
          artifact: {
            scores: Object.fromEntries(Dimensions.map((d) => [d, null])),
            skills: ["Vue"],
            evidence: [],
            projectClaims: [
              {
                skill: "Vue",
                project: "课设",
                state: "supported",
                sourceId: "resume:1",
                quote,
              },
            ],
            projectSkillFacts: [
              { skill: "Vue", project: "实习", state: "supported" },
            ],
          },
        },
        "finish",
      );
      const a = t.result!.artifact;
      assert.deepEqual(a.skills, passes ? ["Vue"] : []);
      assert.equal(a.projectClaims, undefined);
      const rows = a.projectSkillFacts as { project: string; state: string }[];
      assert.deepEqual(
        rows.filter((x) => x.state === "supported").map((x) => x.project),
        passes ? ["课设"] : [],
      );
      if (!publish) assert.deepEqual(rows, []);
      const match = new DomainTools(
        "match",
        r,
        "match",
        f.store,
        knowledge,
        [
          {
            id: "profile",
            runId: r.id,
            stepId: "profile",
            expert: "profile",
            version: 1,
            result: t.result!,
            publishedEvidence: publish ? [t.seen.get("resume:1")!] : [],
          },
        ],
        new AbortController().signal,
      );
      assert.deepEqual(
        (await check(match)).matchedSkills,
        passes ? ["Vue"] : [],
      );
    } finally {
      f.store.close();
    }
  }
});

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
