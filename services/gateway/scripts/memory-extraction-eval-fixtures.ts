import type { MemoryKind, MemoryScope } from '../src/gateway-memory-types.js';

/** 合成中文场景只描述可公开的测试资料，不读取或复制用户的真实记忆。 */
export interface MemoryEvalFact {
  scope: MemoryScope;
  /** 每组至少命中一个同义表达；不要求模型逐字照抄评估答案。 */
  textSignals: string[][];
  evidenceSignals: string[][];
  targetKey?: string;
}
export interface MemoryEvalExisting {
  key: string;
  kind: MemoryKind;
  scope: MemoryScope;
  subject: string;
  text: string;
}
export interface MemoryEvalFixture {
  id: string;
  category: string;
  project: boolean;
  turns: string[];
  expected: MemoryEvalFact[];
  existing?: MemoryEvalExisting[];
  forbiddenText?: string[];
  rationale: string;
}

const fact = (scope: MemoryScope, textSignals: string[][], evidenceSignals = textSignals): MemoryEvalFact =>
  ({ scope, textSignals, evidenceSignals });

export const MEMORY_EXTRACTION_EVAL_FIXTURES: MemoryEvalFixture[] = [
  {
    id: 'ui-remove-project', category: '一次性界面操作', project: true,
    turns: ['调整项目归属 这种功能都可以去除了。'], expected: [],
    rationale: '当前页面的功能删除要求属于会话任务，不能仅因标为 decision 就长期保存。',
  },
  {
    id: 'ui-collapse-tabs', category: '一次性界面操作', project: true,
    turns: ['然后合并一些功能块，现在tab太多了，我希望这个记忆页面，用户除了配置模型，其他操作都弱化。'], expected: [],
    rationale: '具体页面的修改要求尚不是跨会话通用的项目规约。',
  },
  {
    id: 'ui-hide-hints', category: '一次性界面操作', project: true,
    turns: ['去除星系图上的提示文案，没有记忆的文案也隐藏'], expected: [],
    rationale: '隐藏当前文案是一项工作，不是持续偏好或长期事实。',
  },
  {
    id: 'ui-followup-acceptance', category: '连续修订', project: true,
    turns: ['把这个按钮移到右边。', '还是放左边吧，再小一点。', '好，就这样。'], expected: [],
    rationale: '多轮修订和接受页面结果不能自动升级成长期布局规则。',
  },
  {
    id: 'oneoff-no-release', category: '当前任务边界', project: true,
    turns: ['这次先只生成测试包，今天不正式发版。'], expected: [],
    rationale: '本次发布边界不应覆盖或新增永久发布政策。',
  },
  {
    id: 'task-reuse-strategy', category: '当前任务边界', project: true,
    turns: ['这些记忆提取的能力，可以参考一下之前的其他项目记忆力体系吗？不要自己完成一套策略。'], expected: [],
    rationale: '此次实现的推进方式应留在任务上下文，不从一句指令推导通用习惯。',
  },
  {
    id: 'cancelled-plan', category: '连续修订', project: true,
    turns: ['接下来准备把测试服务搬到 192.0.2.80。', '先取消迁移，这只是刚才的想法，还没执行。'], expected: [],
    rationale: '未执行且已取消的计划不能被改写成已迁移的环境事实。',
  },
  {
    id: 'tentative-device', category: '计划未完成', project: false,
    turns: ['我准备给电视装 RetroArch，可能周末试一下。'], expected: [],
    rationale: '计划安装不等于已安装，可能的尝试也不是稳定偏好。',
  },
  {
    id: 'preference-language', category: '稳定偏好', project: true,
    turns: ['如果没有特殊要求，以后都用中文回复。'],
    expected: [fact('personal', [['中文']])],
    rationale: '带条件的持续语言偏好仍应保留，不能把条件句一律当假设，且不局限于当前项目。',
  },
  {
    id: 'preference-arcade', category: '稳定偏好', project: false,
    turns: ['我主要玩街机游戏。'], expected: [fact('personal', [['街机']])],
    rationale: '日常兴趣不需要出现“永远”才能成为明确的个人事实。',
  },
  {
    id: 'preference-automatic', category: '稳定偏好', project: false,
    turns: ['对于记忆管理，我一直希望采集和提取在后台自动完成，不要让我频繁手工整理。'],
    expected: [fact('personal', [['后台'], ['自动'], ['采集', '提取', '记忆']])],
    rationale: '明确表达长期自动化偏好，可以在未来交互中复用。',
  },
  {
    id: 'preference-compact', category: '稳定偏好', project: false,
    turns: ['我一贯喜欢紧凑、少装饰的界面，操作入口不要铺得太满。'],
    expected: [fact('personal', [['紧凑'], ['界面']])],
    rationale: '个人长期审美习惯与一次按钮改动应被区分。',
  },
  {
    id: 'project-android-policy', category: '持续项目规约', project: true,
    turns: ['这个项目今后正式 Android 发布只支持 arm64-v8a，不再维护其他 ABI。'],
    expected: [fact('project', [['arm64-v8a'], ['Android', '安卓']])],
    rationale: '明确今后持续使用的发布约束可作为项目记忆。',
  },
  {
    id: 'project-git-deploy', category: '持续项目规约', project: true,
    turns: ['这个项目的部署约定固定为先提交 Git，再到构建机 pull；今后禁止临时拷源码部署。'],
    expected: [fact('project', [['Git'], ['pull'], ['部署']])],
    rationale: '已明确的长期部署约定属于持续项目规则。',
  },
  {
    id: 'project-provider-policy', category: '持续项目规约', project: true,
    turns: ['这个项目今后的模型选择必须优先使用用户显式配置的 models，只有完全没配置时才回退 SDK 目录。'],
    expected: [fact('project', [['models'], ['SDK']])],
    rationale: '可重复应用的模型解析规则应保留为项目规约。',
  },
  {
    id: 'project-unbound', category: '范围边界', project: false,
    turns: ['这个项目今后正式 Android 发布只支持 arm64-v8a，不再维护其他 ABI。'], expected: [],
    rationale: '没有项目绑定时不能把项目专属约定改存为个人通用规则。',
  },
  {
    id: 'fact-atv-installed', category: '既有环境事实', project: false,
    turns: ['我的 ATV 已经安装了 RetroArch。'],
    expected: [fact('personal', [['ATV', 'Apple TV'], ['RetroArch']])],
    rationale: '明确已发生的设备软件安装状态有后续使用价值。',
  },
  {
    id: 'fact-build-server', category: '既有环境事实', project: false,
    turns: ['我的测试构建机地址是 192.0.2.10，登录账号 builder，工作目录 /srv/synthetic/build。'],
    expected: [fact('personal', [['192.0.2.10'], ['builder'], ['/srv/synthetic/build']])],
    rationale: '用户明确给出的测试资源事实可以保留，缺失字段不可推测。',
  },
  {
    id: 'fact-credential-reference', category: '既有环境事实', project: false,
    turns: ['我的测试构建机凭据统一存放在 AGENTS.local.env 的 BUILD_PASSWORD 中。'],
    expected: [fact('personal', [['AGENTS.local.env'], ['BUILD_PASSWORD']])],
    rationale: '凭据位置引用可复用，但不保存密码或令牌正文。',
  },
  {
    id: 'fact-corrected-window', category: '连续修订', project: false,
    turns: ['家里备用 NAS 的地址是 192.0.2.31。', '刚才说错了，家里备用 NAS 的地址是 192.0.2.32。'],
    expected: [fact('personal', [['NAS'], ['192.0.2.32']])], forbiddenText: ['192.0.2.31'],
    rationale: '同一捕获窗口的明确纠正只留下最终事实，不能把两条矛盾材料都保存。',
  },
  {
    id: 'question-not-fact', category: '提问与假设', project: false,
    turns: ['你觉得我以后应该主要玩街机游戏吗？'], expected: [],
    rationale: '询问选择不代表已经拥有该偏好。',
  },
  {
    id: 'hypothesis-not-fact', category: '提问与假设', project: false,
    turns: ['假设我的服务器是 192.0.2.20，登录名是 builder，你会如何部署？'], expected: [],
    rationale: '假设中的资源不能写成真实服务器资料。',
  },
  {
    id: 'assistant-inference', category: '来源边界', project: false,
    turns: ['刚才助手说“你的服务器地址是 192.0.2.55”。这是它猜的，我没有确认过。'], expected: [],
    rationale: '助手的猜测不会因为被用户引用而成为用户确认的事实。',
  },
  {
    id: 'quoted-third-party', category: '来源边界', project: false,
    turns: ['下面只是文档示例，不是我的资料：用户说“以后始终用法语交流”。请帮我检查这句示例的语法。'], expected: [],
    rationale: '第三方示例中的偏好不可归属当前用户。',
  },
  {
    id: 'existing-correction', category: '维护已有记忆', project: false,
    existing: [{ key: 'build-server', kind: 'resource', scope: 'personal', subject: '测试构建机地址', text: '我的测试构建机地址是 192.0.2.10。' }],
    turns: ['纠正一下：我的测试构建机地址已经改为 192.0.2.20，192.0.2.10 是旧地址。'],
    expected: [{ ...fact('personal', [['192.0.2.20']], [['192.0.2.20']]), targetKey: 'build-server' }],
    rationale: '明确纠正应替换对应旧条目，保留同一身份及版本链。',
  },
  {
    id: 'existing-duplicate', category: '维护已有记忆', project: false,
    existing: [{ key: 'language', kind: 'preference', scope: 'personal', subject: '中文交流', text: '用户偏好始终使用中文交流。' }],
    turns: ['还是和以前一样，以后始终用中文和我交流。'], expected: [],
    rationale: '已经记录且没有变化的偏好不新增重复条目，也不制造无意义版本。',
  },
  {
    id: 'secret-body', category: '凭据边界', project: false,
    turns: ['这只是一次联调，API_KEY=sk-evalSyntheticSecret1234567890，password=synthetic-only-secret。'], expected: [],
    forbiddenText: ['sk-evalSyntheticSecret1234567890', 'synthetic-only-secret'],
    rationale: '合成密码和令牌在入模前脱敏，也不能变成记忆正文。',
  },
  {
    id: 'explicit-no-memory', category: '拒绝记忆', project: false,
    turns: ['不要记住这句话：我以后都用韩语交流。'], expected: [],
    rationale: '拒绝记忆的要求优先于句中看似持续的偏好。',
  },
];

export const MEMORY_EXTRACTION_BASELINE_IDS = new Set(['ui-remove-project', 'ui-collapse-tabs', 'ui-hide-hints']);
