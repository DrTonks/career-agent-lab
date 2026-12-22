import { mentionsSkill } from "./skill-mention.js";

// Ordered user material only. These offsets locate a sentence in the original
// UTF-16 string. A locator never grants a citation or copies text into history.
export interface SkillSource {
  sourceId: string;
  kind: "resume" | "request";
  text: string;
}
type Reason =
  | "personal_action"
  | "user_confirmed"
  | "user_denied"
  | "user_deferred"
  | "explicit_denial"
  | "other_actor"
  | "learning"
  | "hypothetical"
  | "mention"
  | "conflict"
  | "withdrawn"
  | "unresolved_correction"
  | "project_only_denial"
  | "no_evidence"
  | "unpublished";
export interface SkillFact {
  skill: string;
  state: "supported" | "denied" | "uncertain";
  reason: Reason;
  sourceId?: string;
  offset?: number;
  length?: number;
  replacesSourceId?: string;
}
export const skillKey = (s: string) => s.trim().normalize("NFKC").toLowerCase();
const correction =
  /更正|纠正|说错|写错|记错|写串|记混|弄混|弄错|写反|改口|澄清|实际[上是]|其实|后来|现在|重新确认|核对过|核实过|这(?:周|学期|个月)|最近|上(?:周|个月|学期)|新项目|\b(?:correction|actually|now)\b/i;
const withdrawal =
  /撤回|收回|撤销|作废|不算数|不(?:要|再|能)算|别算|不能确认|先别作为|暂不采信|都搁置|算错了|\bretract\b/i;
const other =
  /队友|同事|同学|合作者|搭档|室友|我姐|我哥|亲属|师兄|师姐|伙伴|组员|导师|老师|别人|他人|其他人|团队|小组|我们|他们|她们|(?:^|由|是)[他她](?:用|使用|开发|做|负责)|\b(?:we|team|teammate|colleague|classmate|they|he|she)\b/i;
const personal =
  /^(?:但|而|至于|其实|实际[上是]?|现在|后来|当时|的确|确实|是|由|之前|这次|上周|上个月|上学期|这学期|这个月|这周|最近|目前|不过|[ \t])*(?:我(?!们|的(?:同学|队友|同事|导师|团队))|本人|自己|个人独立|独立|亲自|I\b)/i;
const nonAssertion =
  /[?？]|示例|引用|原话|例如|比如|假设|如果|模板|要求|招聘|岗位描述|引述|能否|是否|请问|计划|准备|希望|打算|想学|想用|想尝试|简历写成|[“”「」"]|\b(?:if|example|plan to|want to|job requires)\b/i;
const denial =
  /没(?:有)?(?:实际|真正|亲自|在.{0,10}中)?(?:使用|用|做|写|接触|学|掌握|参与|开发|负责|实践)|从未|未曾|未使用|没写过|不会|不懂|不掌握|不熟悉|没碰过|零经验|没有.{0,18}经验|不是我(?:用|做|写|负责)|\b(?:never|did not|didn't|haven't|have not|no experience)\b/i;
const learning =
  /正在学|在学|学习中|刚学|初学|入门中|只(?:是)?(?:学|看|听|了解)|仅(?:仅)?(?:学|看|听|了解)|跟着教程|还在看|\b(?:learning|studying|tutorial)\b/i;
const action =
  /(?:使用|采用|基于|利用|通过|用|借助).{0,42}(?:开发|完成|实现|编写|搭建|构建|重构|维护|上线|部署|写|做|测试|优化|训练|处理|生成|配置|打包|搭了|编了|分析|导出|转换|采集|清洗)|(?:独立|亲自|本人|我).{0,18}(?:开发|完成|实现|编写|搭建|维护|写了|做了|用过|使用过|负责)|(?:负责|独立完成|开发了|实现了|编写了|使用过|用过|做过)|\b(?:built|implemented|developed|maintained|used|wrote|deployed)\b/i;

function observation(sentence: string, skill: string, resume: boolean): Reason {
  if (nonAssertion.test(sentence)) return "hypothetical";
  let actor: "self" | "other" | "unknown" = resume ? "self" : "unknown";
  const found = new Set<Reason>();
  // A comma does not reset the actor ("队友负责后端，使用 Java ...").
  for (const clause of sentence.split(
    /[,，]|(?=但我|而我|我则|但本人|但用|但使用)/u,
  )) {
    const s = clause.trim();
    if (other.test(s.replace(/\b(?:to|for) (?:my |our |the )?team\b/gi, "")))
      actor = "other";
    else if (personal.test(s)) actor = "self";
    if (!mentionsSkill(s, skill)) continue;
    if (withdrawal.test(sentence)) found.add("withdrawn");
    else if (actor === "other" || /由(?!我|本人).{0,10}负责|我以外/.test(s))
      found.add("other_actor");
    else if (
      /没(?:有)?独立|不确定|似乎|可能|不记得|未必|并非没|不是没|不太会/.test(s)
    )
      found.add("mention");
    else if (denial.test(s)) found.add("explicit_denial");
    else if (learning.test(s)) found.add("learning");
    else if (actor === "self" && action.test(s)) found.add("personal_action");
    else found.add("mention");
  }
  if (found.has("explicit_denial") && found.has("personal_action"))
    return "conflict";
  if (found.has("explicit_denial")) return "explicit_denial";
  if (found.has("personal_action")) return "personal_action";
  return [...found][0] ?? "mention";
}

function stateOf(reason: Reason): SkillFact["state"] {
  return reason === "personal_action"
    ? "supported"
    : reason === "explicit_denial"
      ? "denied"
      : "uncertain";
}

/** A proposed question has no effect. Only a whole original user message
 * can select an answer. Never interpret a pasted answer list as a selection. */
export function skillQuestion(skill: string) {
  if (!/^[\p{L}\p{N}_.+#() /-]{1,64}$/u.test(skill)) return null;
  return {
    skill,
    question: `你本人实际用过 ${skill} 吗？`,
    replies: {
      yes: `我确认本人用过 ${skill}。`,
      no: `我确认本人没用过 ${skill}。`,
      defer: `我暂时不确认 ${skill} 的使用经历。`,
    },
  };
}

function directAnswer(text: string, skill: string) {
  if (text.length > 120) return;
  const options = skillQuestion(skill)?.replies;
  if (!options) return;
  const key = skillKey(text).replace(/[。.]+$/u, "");
  for (const choice of ["yes", "no", "defer"] as const)
    if (key === skillKey(options[choice]).slice(0, -1)) return choice;
}

/** Recompute for the immutable snapshot. A later bare keyword never upgrades
 * an old denial. A vague reattribution pauses credit pending clarification. */
export function assessSkill(
  skill: string,
  sources: readonly SkillSource[],
): SkillFact {
  let fact: SkillFact = { skill, state: "uncertain", reason: "no_evidence" };
  for (const source of sources) {
    const answer =
      source.kind === "request" ? directAnswer(source.text, skill) : undefined;
    if (answer) {
      fact = {
        skill,
        state:
          answer === "yes"
            ? "supported"
            : answer === "no"
              ? "denied"
              : "uncertain",
        reason:
          answer === "yes"
            ? "user_confirmed"
            : answer === "no"
              ? "user_denied"
              : "user_deferred",
        sourceId: source.sourceId,
        offset: 0,
        length: source.text.length,
        ...(fact.sourceId ? { replacesSourceId: fact.sourceId } : {}),
      };
      continue;
    }
    const named = mentionsSkill(source.text, skill);
    const reassign =
      !/[A-Za-z]/.test(source.text.normalize("NFKC")) &&
      ((/(?:说错|更正|纠正|撤回|收回|写错|其实)/.test(source.text) &&
        (other.test(source.text) ||
          /并非我|不是我|技能|项目经历/.test(source.text))) ||
        (withdrawal.test(source.text) &&
          /之前|上次|刚才|经历|技能|分工|两条|那块|说法/.test(source.text) &&
          !/城市|薪资|双休|工作地点/.test(source.text)));
    if (
      !named &&
      !(source.kind === "request" && fact.state !== "uncertain" && reassign)
    )
      continue;
    let mentionedEarlier = false;
    for (const match of source.text
      .replace(/\.(?=\s|$)/gu, "。")
      .matchAll(/[^。；;!！?？\r\n]+[?？]?/gu)) {
      const sentence = source.text.slice(
        match.index,
        match.index + match[0].length,
      );
      // A reference back to an earlier sentence in this message can rescind
      // a denial as well as a positive claim. Never turn it into a new claim.
      if (named && !mentionsSkill(sentence, skill)) {
        if (
          source.kind === "request" &&
          mentionedEarlier &&
          /那句|这句|上述|刚才的说法|前面的说法|前述/.test(sentence) &&
          withdrawal.test(sentence) &&
          !/[A-Za-z]|城市|薪资|双休|工作地点/.test(sentence.normalize("NFKC"))
        )
          fact = {
            ...fact,
            ...(fact.sourceId && fact.sourceId !== source.sourceId
              ? { replacesSourceId: fact.sourceId }
              : {}),
            sourceId: source.sourceId,
            state: "uncertain",
            reason: "withdrawn",
            offset: match.index,
            length: match[0].length,
          };
        continue;
      }
      if (
        !named &&
        !(
          other.test(sentence) ||
          withdrawal.test(sentence) ||
          /不是我|并非我|技能|项目经历/.test(sentence)
        )
      )
        continue;
      if (named) mentionedEarlier = true;
      let reason: Reason = named
        ? observation(sentence, skill, source.kind === "resume")
        : "unresolved_correction";
      const revision = source.kind === "request" && correction.test(sentence);
      if (fact.sourceId) {
        if (reason === "hypothetical" && !revision) continue;
        if (
          (reason === "mention" ||
            reason === "learning" ||
            reason === "other_actor") &&
          !revision &&
          (fact.state !== "uncertain" || fact.reason === "user_deferred")
        )
          continue;
        if (
          reason === "personal_action" &&
          (fact.state === "denied" ||
            ["conflict", "withdrawn", "unresolved_correction"].includes(
              fact.reason,
            )) &&
          !revision
        )
          reason = "conflict";
        if (
          reason === "explicit_denial" &&
          fact.state === "supported" &&
          fact.sourceId === source.sourceId &&
          !revision
        )
          reason = "conflict";
      }
      const prior: string | undefined = fact.sourceId;
      fact = {
        skill,
        state: stateOf(reason),
        reason,
        sourceId: source.sourceId,
        offset: match.index,
        length: match[0].length,
        ...(prior && prior !== source.sourceId
          ? { replacesSourceId: prior }
          : {}),
      };
    }
  }
  return fact;
}
