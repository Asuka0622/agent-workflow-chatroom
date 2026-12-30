// Keep task constraints separate from generated suggestions. These are editorial
// checks for common small-model mistakes, not a validator for arbitrary text.
function safeguards(source: string) {
  const checks: string[] = [];
  const limit = source.match(/(\d+)\s*字(?:以内|内|以下)/);
  if (limit) checks.push('交付前核对正文不超过' + limit[1] + '字，超出时先删减重复表述。');
  if (/(不[要得]?|别|禁止)(?:编造|虚构|杜撰|擅自填写)/.test(source)) {
    checks.push('仅使用已提供的事实，缺失信息标注为“待确认”。');
  }
  if (/横向滚动|横向溢出|左右滑动/.test(source) && /不要|避免|去掉|消除|禁止|不能|不应|修复/.test(source)) {
    checks.push('在目标屏幕宽度下核对内容没有超出可视区域，确认文字和控件没有被裁掉。');
  }
  if (/只分析|仅分析|不写代码|不要改代码|不改代码|不修改文件/.test(source)) {
    checks.push('逐项说明问题出现的位置、观察依据和影响，保持现有文件不变。');
  }
  if (/上周/.test(source) && /数据|分析|报告|报表/.test(source)) {
    checks.push('核对统计范围为上周，注明起止日期和数据来源，标出缺失的数据。');
  }
  return checks;
}

function normalize(line: string) {
  return line.toLowerCase().replace(/[\s\p{P}]/gu, '');
}

export function refineSuggestions(source: string, output: string) {
  const checks = safeguards(source);
  const original = normalize(source);
  const accepted: string[] = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.replace(/^\s*(?:[-*•]|\d{1,2}[.、)）])\s*/, '').trim();
    const text = normalize(line);
    if (text.length < 5 || original.includes(text) || (original.length > 7 && text.startsWith(original))) continue;
    // A short restatement with only a generic verb adds no review criterion.
    const rest = text.replace(/^(?:请选择|选择|分析|检查|明确|确定|了解|识别)/, '');
    if (rest !== text && rest.length >= 4 && rest.length <= 24) {
      let matching = 0;
      for (let i = 1; i < rest.length; i++) {
        if (original.includes(rest.slice(i - 1, i + 1))) matching++;
      }
      if (matching / (rest.length - 1) >= 0.8) continue;
    }
    if (/@|\{\{|\}\}|(.{2,18})\1{2,}/iu.test(line)) continue;
    if (/发送|群发|发布|部署|提交代码|删除文件|上传|转账|付款|下单|\b(send|publish|deploy|upload|purchase|pay|delete)\b/i.test(line)) continue;
    if (/^(我会|我将|请提供|当然|好的|以下是|Here (are|is)|I will)/i.test(line)) continue;
    if (/(不写代码|不改代码|只分析|仅分析|不修改文件)/.test(source) && /编写|实现|修改|重构|编码|修复/.test(line)) continue;
    if (/横向滚动|横向溢出/.test(source) && !/溢出|横向|宽度|视口|换行|超出/.test(line)) continue;
    if (/上周/.test(source) && /本周|这周|当前周|最近的一个工作日/.test(line)) continue;
    if (/不[要得]?(编造|虚构|杜撰)|别编造/.test(source) && /(?:周[一二三四五六日天]|\d+\s*[年月日点时]|明天|后天|由于|因为)/.test(line)) continue;
    if (accepted.some(prev => normalize(prev).includes(text) || text.includes(normalize(prev)))) continue;
    accepted.push(line);
    if (accepted.length >= 3) break;
  }
  return { checks, accepted };
}
