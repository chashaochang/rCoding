import type { InputRequest } from "./input-request.js";
import { confirmedOffer } from "./project-memory-offer.js";
import { redactMemorySecrets } from "./gateway-memory-validation.js";

/** 额外来源只取适合跨会话引用的一小段；遇到凭据、历史注入或内部端点直接略过整段。 */
export function safePiece(value: unknown, max = 360): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= max && !/[\x00-\x08\x0b-\x1f]|<[/\w]|```|gateway_memory_reference|已隐藏|(?:https?|ssh):\/\/|[\w+.-]+@[\w.-]+|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:密码|口令|令牌|密钥|凭据|私钥|api.?key|password|secret|token|\.env\b|\/home\/|\/Users\/)/iu.test(value)
    && redactMemorySecrets(value) === value;
}
export const refuseCapture = (text: string) => /(?:不要|别|不用|无需|不必).{0,8}(?:记住|记忆|记下|保存|记录)|(?:do not|don't|never)\s+(?:remember|memorize)/iu.test(text);
export const withdrawChoice = (text: string) => /^(?:撤回|取消|收回|作废|撤销)(?:刚才|之前|上次|上一轮|上一个)?(?:的)?(?:选择|决定|方案|推荐)[。！.!]?$/u.test(text.trim());
type Option = { key: string; label: string; recommended: boolean };
type Proposal = { options: Option[]; recommended?: string; asksConfirmation?: boolean; whole?: boolean };
const strip = (s: string) => s.replace(/\*\*|`/gu, "").trim();
const cleanLabel = (s: string) => strip(s).replace(/^[（(]?(?:推荐|recommended)[）)]?\s*[:：]\s*|[（(](?:推荐|recommended)[）)]/giu, "").trim();
function normalizeKey(s: string) {
  return ({ 一: "1", 二: "2", 三: "3", 四: "4", 五: "5", 六: "6" } as Record<string, string>)[s] ?? s.toUpperCase();
}
export function readProposal(text: string): Proposal | undefined {
  if (text.length > 8000 || !text.trim() || /```|gateway_memory_reference|<system/iu.test(text)) return;
  const whole = confirmedOffer(text,safePiece);
  if (whole) return { whole:true, asksConfirmation:true, recommended:"1", options:[{ key:"1", label:whole, recommended:true }] };
  const options: Option[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const m = strip(line).match(/^(?:[-*•]\s*)?(?:方案\s*)?([A-F1-6])\s*([（(](?:推荐|recommended)[）)])?\s*[.:：、)）]\s*(.+)$/iu);
    if (!m) continue;
    const label = cleanLabel(m[3]!);
    if (!safePiece(label) || options.some(x => x.key === normalizeKey(m[1]!))) return;
    options.push({ key: normalizeKey(m[1]!), label, recommended: !!m[2] || /^(?:推荐|recommended)\s*[:：]|[（(](?:推荐|recommended)[）)]/iu.test(m[3]!) });
  }
  const refs = [...strip(text).matchAll(/(?:我(?:的)?(?:建议|推荐)|推荐采用)\s*(?:采用|选择|选|用|走|按)?\s*(?:第|方案)?\s*([A-F1-6一二三四五六])(?=[种项个方案\s，。,:：]|$)/giu)].map(m => normalizeKey(m[1]!));
  if (!options.length) {
    // 单一明确建议也可回答；只把完整的一句话交给整理模型，多项或混合建议不猜。
    const proposals = text.split(/\r?\n/u).map(strip).filter(line => /^(?:我的建议是|我建议|我推荐|建议采用|推荐采用|I recommend\b)/iu.test(line));
    if (proposals.length !== 1) return;
    const label = proposals[0]!.replace(/^(?:我的建议是|我建议|我推荐|建议采用|推荐采用|I recommend\b)\s*[:：]?\s*/iu, "");
    if (!safePiece(label, 300) || /[?？]|或者|还是|另一种|\bor\b/iu.test(label)) return;
    return { whole:true, options: [{ key: "1", label, recommended: true }], recommended: "1",
      asksConfirmation: /(?:这个方案|这样(?:处理|做)|按这个(?:方案)?(?:执行|做))可以吗[？?]\s*$/u.test(strip(text)) };
  }
  const recommended = [...new Set([...refs, ...options.filter(x => x.recommended).map(x => x.key)])];
  const confirm = strip(text).match(/(?:按|采用)(?:方案|第)?\s*([A-F1-6一二三四五六])\s*(?:种|项|个)?(?:方案)?(?:执行|做|处理)?可以吗[？?]\s*$/iu);
  return { options, recommended: recommended.length === 1 ? recommended[0] : undefined,
    asksConfirmation: !!confirm && recommended.length === 1 && normalizeKey(confirm[1]!) === recommended[0] };
}
export function resolveChoice(proposal: Proposal | undefined, answer: string): string | undefined {
  if (!proposal || !safePiece(answer, 420) || /[?？]|(?:仅|只限|这次|本次|临时|暂时|或者|但[是，,])|不要记|撤回/iu.test(answer)) return;
  const s = strip(answer).replace(/[。！.!]+$/u, "").trim();
  const explicit = s.match(/^(?:我(?:选择|选)|选择|选|采用|用|按)?\s*(?:方案|第)?\s*([A-F1-6一二三四五六])\s*(?:种|项|个|方案)?(?:[：:]\s*(.+))?$/iu);
  if (explicit) {
    if (proposal.whole) return;
    const option = proposal.options.find(o => o.key === normalizeKey(explicit[1]!));
    if (option && !completedClaim(option.label) && (!explicit[2] || strip(explicit[2]).replace(/[。.!]$/u, "") === option.label.replace(/[。.!]$/u, ""))) return option.label;
    return;
  }
  const shortYes = proposal.asksConfirmation && /^(?:可以|同意|好的|行)(?:[,，\s]*(?:就这么[做弄]吧|开始[做弄]吧))?$/u.test(s);
  if (!shortYes && !/^(?:(?:可以|好的?|行|同意)[,，、\s]*)?(?:(?:就)?按(?:照)?(?:你(?:的)?)?(?:推荐|建议)(?:的)?(?:方案|思路)?(?:来做|来吧|来|做|执行|实施)?|按你的来|用推荐(?:的|方案)?|go with your recommendation)(?:[,，、\s]*(?:继续|执行|开始|做吧))?$/iu.test(s)) return;
  const label = proposal.options.find(o => o.key === proposal.recommended)?.label;
  return label && !completedClaim(label) ? label : undefined;
}
const completedClaim = (s: string) => /已(?:经)?(?:验证通过|测试通过|部署|发布|上线)|(?:部署|发布|上线)成功|\b(?:already|successfully) (?:released|deployed)\b/iu.test(s);
export function submittedChoices(request: InputRequest): { questionId: string; answer: string; selected: string }[] {
  if (request.status !== "submitted" || !request.answers || request.questions.length > 8) return [];
  return request.questions.flatMap(q => {
    const values = request.answers?.[q.id];
    if (!/^[A-Za-z0-9_.:-]{1,120}$/u.test(q.id) || q.isSecret || request.skippedQuestionIds?.includes(q.id) || !safePiece(q.question, 180) || !Array.isArray(values)
      || !values.length || values.length > (q.multiSelect ? 4 : 1) || new Set(values).size !== values.length || q.options.length > 24) return [];
    const matches = values.map(label => q.options.filter(o => o.label === label));
    if (matches.some(m => m.length !== 1)) return [];
    const answer = values.join("、");
    const selected = `${q.question} → ${matches.map(([o]) => `${o!.label}${o!.description ? `：${o!.description}` : ""}`).join("；")}`;
    return safePiece(selected) && !completedClaim(selected) && !/暂不|跳过|仅本次|\bskip\b/iu.test(answer) ? [{ questionId: q.id, answer, selected }] : [];
  });
}
