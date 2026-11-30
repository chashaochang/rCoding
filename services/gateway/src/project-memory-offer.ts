/** 整体方案与互斥选项分开绑定。只取完整、自足的提议，不能把助手的分析、示例或替代做法当成采纳内容。 */
export function confirmedOffer(text: string, safe: (s: string, max?: number) => boolean): string | undefined {
  const lines = text.replace(/\*\*|`/gu,"").split(/\r?\n/u).map(line=>line.trim()).filter(Boolean);
  const last = lines.at(-1) ?? "";
  const pointsBack = /(?:按|照)(?:这(?:个|套|种|些|[一二三四五六\d]+种)|上面|上述)[^。！？?\n]{0,85}(?:可以吗|行吗|好吗)[？?]$/u.test(last);
  const steps = lines.findIndex(line=>/^(?:我(?:的)?(?:建议|推荐)|建议)(?:这样|如下|按以下)(?:调整|修改|处理|实现|做)?[:：]$/u.test(line));
  if (pointsBack && steps >= 0) {
    const selected: string[] = [];
    for (const line of lines.slice(steps + 1)) {
      const match = /^([1-6])[.、)]\s*(.+)$/u.exec(line);
      if (!match) break;
      if (Number(match[1]) !== selected.length + 1 || !safe(match[2]!) || /推荐[:：]|(?:方案|选项)\s*[A-F1-6]|[？?]/u.test(match[2]!)) return;
      selected.push(match[2]!);
    }
    const body = selected.join(" ");
    return selected.length >= 2 && selected.length <= 4 && safe(body, 500) ? body : undefined;
  }
  if (pointsBack) {
    // 首句可以独立回答“这次采纳了什么”；保留条件与否定，不采后续的效果推断。
    const opening = lines[0]?.match(/^(?:(?:我)?建议|我的建议是)([^。！？?]{4,240}。)/u)?.[1];
    if (opening && !/或者|还是|另一种|这(?:样|个方案)|可能|也许/u.test(opening) && safe(opening)) return opening;
  }
  const offer = lines.findIndex(line => /^(?:这版|这个方案|这套方案)(?:确定|定了|确认)(?:的话)?[，,]/u.test(line));
  if (offer < 1 || lines.slice(offer+1).some(line=>!/^\d+[.、)]\s/u.test(line))) return;
  const rule = lines[offer-1]!;
  // 对长方案，只绑定紧邻确认邀请的明确延续约定；其余字段、例子、执行步骤不外发。
  if (/(?:保持|沿用|照.{1,12}不变|统一|默认)/u.test(rule) && /[。.]$/u.test(rule)
    && !/[？?]|(?:如果|假如|比如|例如|可能)/u.test(rule) && safe(rule,300)) return rule;
  return undefined;
}
