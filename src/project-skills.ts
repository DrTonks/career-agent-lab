import { z } from "zod";
import {
  assessSkill,
  skillKey,
  type SkillSource,
  type SkillFact,
} from "./skill-facts.js";
import { mentionsSkill } from "./skill-mention.js";

export const ProjectNames = z.array(z.string().trim().min(1).max(80)).max(20);
const state = z.enum(["supported", "denied", "uncertain"]);
export const ProjectClaim = z
  .object({
    project: z.string().trim().min(1).max(80),
    skill: z.string().trim().min(1).max(100),
    state,
    sourceId: z.string().min(1).max(300),
    quote: z.string().min(1).max(1000),
  })
  .strict();
export type ProjectClaim = z.infer<typeof ProjectClaim>;
export type Proposal = Pick<ProjectClaim, "project" | "state" | "quote"> & {
  turn: number;
};
export type ProjectFact = SkillFact & {
  project: string;
  turn?: number;
  validation?: "agreed" | "grounded" | "rejected" | "disputed";
};
type Span = { turn: number; offset: number; text: string };
const changes =
  /更正|纠正|不是我|说错|写错|实际|其实|撤回|收回|弄反|写反|记错|误写|换成|改用|用的[是却]|后来|上周|这周|上个月|最近|这学期|澄清|改口|没用|未用|不确定|记混|搞错|不能确认|记不清|用错|删掉|不算|写串|没有|从未|并未|并非|\b(?:actually|correction|never|didn't)\b/i;
const other =
  /队友|助教|队长|组长|测试员|同事|搭档|同学|团队|组员|小组|我们|学长|学姐|老师|他人|师兄|师姐|伙伴|别人|室友|全组|同伴|外包|\b(?:we|colleague|teammate|team|partner|they)\b/i;
const caution =
  /想用|将会|可能|是否|能否|如果|例如|示例|假设|打算|计划|不确定|模[板版]|问号|要求|希望|准备|学习|在学|了解|考虑|教程|试试|[？?“”"]|\b(?:if|plan|example|learning)\b/i;
const dispute =
  /撤回|撤掉|收回|拿掉|别算|待核实|待确认|(?:把|误).{0,18}写成|改掉|不算|记不清|不能确认|不确定|无法确认|暂[缓停]|作废|删掉|记混|搞混|弄混|记不准/;
const negative =
  /没(?:有)?(?:实际|亲自|真正|再|直接|独立)?(?:用|使用|做|接触|参与|写|碰|上手)|从未|未使用|未用过|没有.{0,12}经验|不曾用|不用过|没.{0,5}用过|并未|从来没|\b(?:never used|didn't use|did not use)\b/i;

export function projectNames(
  resume: string,
  names: readonly string[] = [],
): string[] {
  const found = new Map<string, string>();
  function add(name: string) {
    const key = skillKey(name);
    if (key && !found.has(key) && found.size < 20) found.set(key, name.trim());
  }
  for (const name of names) add(name);
  for (const match of resume.matchAll(
    /(?:^|[\r\n。；])\s*【([^【】\r\n]{1,80})】/gu,
  ))
    add(match[1]!);
  return [...found.values()];
}

// Prefer the longest explicit label at a given position. Do not use arbitrary
// model-supplied text as a regular expression or silently equate two projects.
function namesIn(text: string, names: readonly string[]) {
  let rest = text.normalize("NFKC").toLowerCase();
  const hits: { name: string; index: number }[] = [];
  for (const name of names) {
    const key = skillKey(name);
    const index = rest.indexOf(key);
    if (index === -1) continue;
    hits.push({ name, index });
    rest = rest.replaceAll(key, " ".repeat(key.length));
  }
  return hits.sort((a, b) => a.index - b.index).map((h) => h.name);
}
function statements(
  source: SkillSource,
  turn: number,
  names: readonly string[],
) {
  const spans: Span[] = [];
  for (const m of source.text
    .replace(/\.(?=\s|$)/gu, "。")
    .matchAll(/[^。；;!！?？\r\n]+[?？]?/gu)) {
    const text = source.text.slice(m.index, m.index + m[0].length);
    let start = 0;
    // Split only between separately named project claims, not between a
    // subject and its verb or a negation and the skill.
    for (const comma of text.matchAll(/[,，]/gu)) {
      const left = text.slice(start, comma.index);
      const right = text.slice(comma.index + 1).split(/[,，]/u, 1)[0]!;
      if (!namesIn(left, names).length || !namesIn(right, names).length)
        continue;
      spans.push({ turn, offset: m.index + start, text: left });
      start = comma.index + 1;
    }
    spans.push({ turn, offset: m.index + start, text: text.slice(start) });
  }
  return spans;
}

// Only infer a nickname when the speaker explicitly defines it next to
// exactly one known label. A colliding alias stays ambiguous for this resume.
function learnAliases(
  source: string,
  labels: readonly string[],
  aliases: Map<string, string | null>,
) {
  for (const fragment of source.split(/[。；;，,！!？?\r\n]/u)) {
    if (
      !/简称|代号|改名|别名|又名|立项名|别称|也叫|昵称|取名/.test(fragment) ||
      /不是|不要|是否|假设|如果|打算|可能|例如|计划/.test(fragment)
    )
      continue;
    const refs = namesIn(fragment, labels);
    if (refs.length !== 1) continue;
    const alias =
      fragment.match(
        /(?:简称|代号|改名|别名|又名|立项名|别称|也叫|昵称|取名)(?:叫|是|为|作|成)?\s*[“「『"《]([^”」』"》]{2,40})[”」』"》]/u,
      )?.[1] ??
      fragment.match(
        /[“「『"《]([^”」』"》]{2,40})[”」』"》]\s*是.{1,80}的(?:代号|别名|简称|别称|昵称)/u,
      )?.[1];
    if (
      !alias ||
      !/^[\p{L}\p{N}_.+() /-]+$/u.test(alias) ||
      labels.some((n) => skillKey(n) === skillKey(alias)) ||
      aliases.size >= 40
    )
      continue;
    const value = refs[0]!;
    aliases.set(
      alias,
      aliases.has(alias) && aliases.get(alias) !== value ? null : value,
    );
  }
}

// A shortened Chinese label is local to this utterance. Require a locative
// marker, a single matching resume title, and at least three Han characters.
// Never learn arbitrary model-supplied synonyms from the candidate itself.
function shortNames(
  text: string,
  titles: readonly string[],
  aliases: Map<string, string | null>,
) {
  const found = new Map(aliases);
  for (const match of text.matchAll(
    /(?:^|[。；;，,！!？?\r\n])\s*([\p{Script=Han}]{3,15}?)(?=那边|这边|那个|这个|改版时|项目中|里我|中我|上那个|我(?:还|也|没)|有一段)/gu,
  )) {
    const token = match[1]!;
    if (
      found.has(token) ||
      /^(?:小程序|管理系统|后台系统|服务端|客户端|数据库|毕业设计|课程设计|实习项目|这个项目|另一个)$/.test(
        token,
      )
    )
      continue;
    const owners = titles.filter((n) => n.includes(token));
    if (owners.length === 1 && owners[0] !== token)
      found.set(token, owners[0]!);
  }
  return found;
}

// Mask quoted speech before looking for a personal action. Keep the original
// offsets for evidence publication. A teammate's “I” is not the applicant.
function narration(text: string) {
  return text.replace(
    /(?:说|写道?|提到|表示|声称|原话是)\s*[：:]?\s*[“「『"][^”」』"]*[”」』"]/gu,
    " ",
  );
}
const self = /我(?!们)|本人|自己|亲自|独立|\bI\b/i;

function performed(text: string, skill: string) {
  const clauses = narration(text).split(/[,，]|(?=但我|而我|我则|但本人)/u);
  return clauses.some(
    (c) =>
      mentionsSkill(c, skill) &&
      self.test(c) &&
      !other.test(c) &&
      !negative.test(c) &&
      !caution.test(c) &&
      !/也许|可能|还没|不会|没法|有没有|不记得|并非|不算|没能|仅看|只看|能不能|想要|是否|听说|观看|协助别人|由他/.test(
        c,
      ) &&
      /(?:我(?!们)|本人|自己|亲自|独立).{0,30}(?:用|借助|通过|拿).{1,42}(?:了|过|完成|实现|搭建|跑通|合并|复现|开发|画的|写的|做的|打的|改的|查出|配置|部署|设计|调试|修复|搭的|算的)/u.test(
        c,
      ),
  );
}

// A withdrawal can refer to one output of a project, without disputing
// another explicit practice. Only retain a separately attributable clause
// if the withdrawn output matches a different clause of the same evidence.
function remainingPractice(
  prev: ProjectFact,
  sources: readonly SkillSource[],
  correction: string,
): ProjectFact | undefined {
  if (
    prev.state !== "supported" ||
    prev.turn === undefined ||
    prev.offset === undefined ||
    prev.length === undefined ||
    !/撤回|撤掉|收回|删掉/.test(correction) ||
    /全部|所有|整段|从未|没用/.test(correction)
  )
    return;
  const original = sources[prev.turn]!.text.slice(
    prev.offset,
    prev.offset + prev.length,
  );
  const anchors = correction
    .replaceAll(prev.project, " ")
    .replaceAll(prev.skill, " ")
    .replace(/撤回|收回|撤掉|删掉|那一条|我的|两处|项目|部分|经历|说法/gu, " ")
    .matchAll(/(?=([\p{Script=Han}]{2}))/gu);
  const keys = Array.from(anchors, (a) => a[1]!);
  const parts = [...original.matchAll(/[^，,]+/gu)].filter((c) =>
    mentionsSkill(c[0], prev.skill),
  );
  const hits = (s: string) => keys.some((k) => s.includes(k));
  if (!parts.some((c) => hits(c[0]))) return;
  const first = parts[0]!;
  const prefix = original.slice(0, first.index);
  if (
    prefix.includes(prev.project) &&
    !hits(prefix) &&
    !hits(first[0]) &&
    performed(first[0], prev.skill)
  )
    return { ...prev, length: first.index + first[0].length };
  const kept = parts.find(
    (c) =>
      c[0].includes(prev.project) && !hits(c[0]) && performed(c[0], prev.skill),
  );
  if (kept)
    return {
      ...prev,
      offset: prev.offset + kept.index,
      length: kept[0].length,
    };
}

function localFact(
  skill: string,
  s: SkillSource,
  span: Span,
  names: readonly string[],
): SkillFact {
  let text = narration(span.text);
  for (const name of names) text = text.replaceAll(name, " ");
  text = text.replace(/^[\s【】《》:：、]+/u, "");
  // An explicit first person inside a named project clause can follow a
  // locative prefix. Keep the entire sentence for attribution and citations.
  const actor =
    s.kind === "resume" || /(?:我(?!们)|本人|自己|独立|亲自|\bI\b)/i.test(text);
  const raw = assessSkill(skill, [
    { ...s, text, kind: actor ? "resume" : "request" },
  ]);
  const personal = /我(?!们)|本人|自己|亲自|独立|\bI\b/i.test(text);
  if (
    dispute.test(text) ||
    /有没有|是否用过|记不得|不敢确定|说不准|不清楚|分不清|没法确认/.test(text)
  )
    return { skill, state: "uncertain", reason: "withdrawn" };
  if (
    !caution.test(text) &&
    !negative.test(text) &&
    raw.reason !== "conflict" &&
    performed(text, skill)
  )
    return { skill, state: "supported", reason: "personal_action" };
  // Resolve an explicit self-denial in its own clause, distinct from a teammate's work.
  if (
    !caution.test(text) &&
    other.test(text) &&
    text
      .split(/[,，]/u)
      .some(
        (c) =>
          /(?:我(?!们)|本人|自己|I\b)/i.test(c) &&
          !other.test(c) &&
          negative.test(c) &&
          mentionsSkill(c, skill),
      )
  )
    return { skill, state: "denied", reason: "explicit_denial" };

  if (
    !caution.test(text) &&
    text
      .split(/[,，]|(?=但我|而我|我则|但本人|但用|但使用)/u)
      .some(
        (c) => negative.test(c) && mentionsSkill(c, skill) && !other.test(c),
      ) &&
    (personal || !other.test(text)) &&
    !/没(?:有)?独立|并非没|不是没|不确定/.test(text) &&
    raw.reason !== "conflict"
  )
    return { skill, state: "denied", reason: "explicit_denial" };
  if (
    raw.state === "supported" &&
    (caution.test(text) || (other.test(text) && !personal))
  )
    return {
      skill,
      state: "uncertain",
      reason: other.test(text) ? "other_actor" : "hypothetical",
    };
  return raw;
}

/** Sources are ordered, authorized user messages. Model spans are proposals,
 * not evidence grants. The latest relevant event is resolved per project. */
export function projectSkillFacts(
  skill: string,
  projects: readonly string[],
  sources: readonly SkillSource[],
  proposals: readonly Proposal[] = [],
): ProjectFact[] {
  const list = projectNames("", projects);
  const labels = [...list].sort((a, b) => b.length - a.length);
  const order = namesIn(sources[0]?.text ?? "", labels);
  const aliases = new Map<string, string | null>();
  const facts = new Map(
    list.map((project) => [
      project,
      {
        project,
        skill,
        state: "uncertain",
        reason: "no_evidence",
      } as ProjectFact,
    ]),
  );
  let focus: string | undefined;
  for (const [turn, s] of sources.entries()) {
    learnAliases(s.text, labels, aliases);
    const referents =
      s.kind === "request" ? shortNames(s.text, order, aliases) : aliases;
    const names = [...labels, ...referents.keys()].sort(
      (a, b) => b.length - a.length,
    );
    const resolveNames = (hits: readonly string[]) => [
      ...new Set(
        hits.flatMap((h) => (referents.has(h) ? (referents.get(h) ?? []) : h)),
      ),
    ];
    const active = resolveNames(namesIn(s.text, names));
    const referent: string | undefined = focus;
    // Resolve a demonstrative only across one adjacent turn with a unique focus.
    focus = active.length === 1 ? active[0] : undefined;
    let heading: string | undefined;
    let recent: string | undefined = referent;
    let correcting: string | undefined;
    for (const span of statements(s, turn, names)) {
      const { text } = span;
      const explicit = namesIn(text, names);
      const direct = resolveNames(explicit);
      const antecedent: string | undefined = recent;
      const followUp: string | undefined = correcting;
      correcting =
        direct.length === 1 && dispute.test(text) ? direct[0] : undefined;
      recent = direct.length === 1 ? direct[0] : undefined;
      if (explicit.length)
        heading =
          direct.length === 1 && /^\s*【/.test(text) ? direct[0] : undefined;
      const ordinal =
        order.length === 2
          ? text.includes("前者")
            ? order[0]
            : text.includes("后者")
              ? order[1]
              : undefined
          : undefined;
      // "All the screens were drawn by me" quantifies deliverables. It
      // cannot implicitly extend practice to two different projects.
      const all =
        !/(?:其中)?一个|之一/.test(text) &&
        (/所有项目|全部项目|从来没|从未|任何项目/.test(text) ||
          (list.length === 2 &&
            ((direct.length === 2 && /都|均|两者/.test(text)) ||
              /两(?:个项目|段经历|段实习|次实习|个课设|个作业|个实习)|两(?:边|段|处|套).{0,30}(?:撤回|收回|撤掉|拿掉|都没|都未)/.test(
                text,
              ))));
      const target = explicit.length
        ? direct
        : ordinal
          ? [ordinal]
          : followUp && dispute.test(text) && !all
            ? [followUp]
            : antecedent &&
                (/这个项目|该项目|这个经历|这段经历/.test(text) ||
                  /(?:我把|写到).{0,22}(?:经历|自己).{0,30}(?:有没有|不确定|没核实)/.test(
                    text,
                  ))
              ? [antecedent]
              : heading
                ? [heading]
                : all
                  ? list
                  : [];
      const named = mentionsSkill(
        explicit.reduce((str, n) => str.replaceAll(n, " "), text),
        skill,
      );
      if (direct.length === 1 && s.kind === "request") {
        const project = direct[0]!;
        const answers = projectQuestion(skill, project)?.replies;
        if (answers) {
          const choice = (["yes", "no", "defer"] as const).find(
            (k) => skillKey(answers[k]) === skillKey(s.text),
          );
          if (choice) {
            const prev = facts.get(project)!;
            facts.set(project, {
              project,
              skill,
              turn,
              sourceId: s.sourceId,
              offset: 0,
              length: s.text.length,
              state:
                choice === "yes"
                  ? "supported"
                  : choice === "no"
                    ? "denied"
                    : "uncertain",
              reason:
                choice === "yes"
                  ? "user_confirmed"
                  : choice === "no"
                    ? "user_denied"
                    : "user_deferred",
              ...(prev.sourceId ? { replacesSourceId: prev.sourceId } : {}),
            });
            continue;
          }
        }
      }
      const unresolved =
        named &&
        !target.length &&
        performed(text, skill) &&
        /(?:两|其中).{0,16}一个/.test(s.text) &&
        /分不清|分不出|认不出|记不清|不确定|忘了|不记得/.test(s.text);
      const revision =
        s.kind === "request" &&
        (unresolved ||
          changes.test(text) ||
          dispute.test(text) ||
          (other.test(text) && /有一?个项目|其中一|说错了/.test(text)) ||
          /改版时|放错|已(?:经)?结束|第一次|做过了|确实|刚刚|现在|之后|又给|放假|暑假|寒假|开学|结束后|忘了|说不准|有没有|分不清/.test(
            text,
          ));
      // Unspecified changes to a plan are not corrections of a prior action.
      if (
        !direct.length &&
        !target.length &&
        /下个|打算|计划|考虑|准备/.test(text)
      )
        continue;
      if (
        !named &&
        !(
          revision &&
          (target.length === 1 || (all && dispute.test(text))) &&
          (other.test(text) || dispute.test(text)) &&
          !/[A-Za-z]/.test(names.reduce((t, n) => t.replaceAll(n, ""), text))
        )
      )
        continue;
      const ambiguous = target.length === 0 || (target.length > 1 && !all);
      if (ambiguous && !revision && s.kind !== "resume") continue;
      const observation = localFact(skill, s, span, explicit);
      for (const project of target.length ? target : list) {
        const prev = facts.get(project)!;
        if (((ambiguous && !direct.length) || !named) && !prev.sourceId)
          continue;
        if (!ambiguous && revision && dispute.test(text)) {
          const kept = remainingPractice(prev, sources, text);
          if (kept) {
            facts.set(project, kept);
            continue;
          }
        }
        let reason = observation.reason,
          value = observation.state;
        if (ambiguous || !named) {
          value = "uncertain";
          reason = "unresolved_correction";
        } else if (
          value === "uncertain" &&
          prev.sourceId &&
          !revision &&
          reason !== "conflict"
        )
          continue;
        else if (
          prev.state !== "uncertain" &&
          value !== "uncertain" &&
          prev.state !== value &&
          (prev.turn === turn || value === "supported") &&
          !revision
        ) {
          value = "uncertain";
          reason = "conflict";
        }
        facts.set(project, {
          project,
          skill,
          state: value,
          reason,
          turn,
          sourceId: s.sourceId,
          offset: span.offset,
          length: text.length,
          ...(prev.sourceId && prev.sourceId !== s.sourceId
            ? { replacesSourceId: prev.sourceId }
            : {}),
        });
      }
    }
  }
  return list.map((project) => {
    const f = facts.get(project)!;
    const candidates = proposals.filter((p) => p.project === project);
    if (!candidates.length || f.reason.startsWith("user_")) return f;
    const [p] = candidates;
    const reject = (): ProjectFact => ({ ...f, validation: "rejected" });
    if (
      candidates.length !== 1 ||
      !p ||
      p.turn !== f.turn ||
      f.turn === undefined ||
      !p.quote?.trim()
    )
      return reject();
    const text = sources[f.turn]!.text;
    const span = text.slice(f.offset!, f.offset! + f.length!);
    if (
      !text.includes(p.quote) ||
      !span.includes(p.quote.replace(/[。；;！!]\s*$/u, "").trim()) ||
      !p.quote.includes(project) ||
      !mentionsSkill(p.quote, skill) ||
      !span.includes(project)
    )
      return reject();
    if (p.state === f.state) return { ...f, validation: "agreed" };
    if (f.state !== "uncertain") {
      if (p.state === "uncertain" || f.state === "denied") return reject();
      return {
        ...f,
        state: "uncertain",
        reason: "conflict",
        validation: "disputed",
      };
    }
    // Allow a model to recognize an unfamiliar action verb, but never
    // promote learning, a teammate, a withdrawn claim or an ambiguous scope.
    if (
      f.reason !== "mention" ||
      caution.test(span) ||
      other.test(span) ||
      dispute.test(span) ||
      !/我(?!们)|本人|自己|亲自|独立|\bI\b/i.test(span)
    )
      return reject();
    if (
      p.state === "supported" &&
      !negative.test(span) &&
      !/不|未|没|无|没有|只看|听过|尚待|仅列|想学/.test(span) &&
      /用|拿|做|改|调|搭|建|配|迁|测|查|写|跑|修|实现|维护|执行|操作|部署|开发|处理|构建|实操|复现|集成|排查|验证|设计|coded|built|used/i.test(
        span,
      )
    )
      return {
        ...f,
        state: "supported",
        reason: "personal_action",
        validation: "grounded",
      };
    return reject();
  });
}

/** One project-scoped denial cannot disprove experience elsewhere. */
export function projectVerdict(
  skill: string,
  sources: readonly SkillSource[],
  facts: readonly ProjectFact[],
): SkillFact {
  const flat = assessSkill(skill, sources);
  const scoped = facts.filter((f) => f.sourceId);
  if (!scoped.length) return flat;
  const latest = Math.max(...scoped.map((f) => f.turn ?? -1));
  const globalTurn = sources.findIndex((s) => s.sourceId === flat.sourceId);
  if (globalTurn >= latest && flat.reason.startsWith("user_")) return flat;
  if (
    globalTurn > latest &&
    ["withdrawn", "unresolved_correction"].includes(flat.reason)
  )
    return flat;
  const confirmed = scoped.find((f) => f.state === "supported");
  if (confirmed) return confirmed;
  const pending = scoped.find((f) => f.state === "uncertain");
  if (pending) return pending;
  if (
    scoped.every((f) => f.state === "denied") &&
    flat.state === "denied" &&
    globalTurn >= latest &&
    /从来没|从未|任何项目/.test(sources[globalTurn]?.text ?? "")
  )
    return flat;
  return { skill, state: "uncertain", reason: "project_only_denial" };
}

export function projectQuestion(skill: string, project: string) {
  if (
    !/^[\p{L}\p{N}_.+#() /-]{1,64}$/u.test(skill) ||
    !/^[\p{L}\p{N}_.+#() /-]{1,80}$/u.test(project)
  )
    return null;
  const target = "【" + project + "】";
  return {
    skill,
    project,
    question: "在" + target + "中，你本人实际用过 " + skill + " 吗？",
    replies: {
      yes: "我确认在" + target + "中本人用过 " + skill + "。",
      no: "我确认在" + target + "中本人没用过 " + skill + "。",
      defer: "我暂时不确认" + target + "中的 " + skill + " 经历。",
    },
  };
}

export function inspectProjects(
  skill: string,
  projects: readonly string[],
  sources: readonly SkillSource[],
  claims: readonly ProjectClaim[],
): ProjectFact[] {
  if (!projects.length) return [];
  const proposals = claims
    .filter((c) => skillKey(c.skill) === skillKey(skill))
    .map((c) => ({
      ...c,
      turn: sources.findIndex((s) => s.sourceId === c.sourceId),
    }));
  return projectSkillFacts(skill, projects, sources, proposals).filter(
    (f) => f.sourceId,
  );
}
