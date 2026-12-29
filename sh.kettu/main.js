// @ts-check
/// <reference types="@kettuai/plugin-api" />
/** @typedef {import('@kettuai/plugin-api').SessionInfo} Session */
/** @typedef {import('@kettuai/plugin-api').SessionTurn} Turn */
/** @typedef {import('@kettuai/plugin-api').PageBlock} Block */
/** @typedef {import('@kettuai/plugin-api').ViewAction} Button */
/** @typedef {import('@kettuai/plugin-api').ViewRow} Row */
/** @typedef {(zh:string,en:string)=>string} Tr */
/** @typedef {{id:string,created:number,n:number,agent:string,example:string,ordinal?:number,recovered?:boolean,retryCount?:number,retryOutcome?:'invalid'|'changed'|'failed',audit?:Evidence,selection?:Selection}} Hit */
/** @typedef {{key:string,hits:Hit[]}} Group */
/** @typedef {{at:number, counts:Record<string,number>, original:number}} Baseline */
/** @typedef {Record<string,Baseline>} Watches */
/** @typedef {{at:number,limit:number,counts:Record<string,number>,groups:Map<string,Group>,audit:Audit,turns:number,tools:number,failed:number,failureCounts:Record<string,number>,retries:number,recovered:number,invalidRetries:number,retryChains:number,skipped:number,partial:number}} Report */
/** @typedef {{pattern:RegExp,zh:string[],en:string[]}} Topic */
/** @typedef {{decision:string,deviceRule:boolean}} Selection */

// Keep identifiers and examples separate. Drafts never interpolate historical text.
/** @type {Record<string,Topic>} */
const topics = {
  device: {
    pattern: /真机|设备队列|ios-device|iphone|physical device/i,
    zh: [
      '真机与设备队列',
      '操作前核对目标设备并通过指定队列申请独占使用，结束后释放。',
      '两个任务同时申请同一台真机',
      '第二个任务等待，第一个释放后才执行。',
    ],
    en: [
      'Device access',
      'Confirm the target and acquire its exclusive queue before use. Release it afterwards.',
      'Two jobs request the same phone',
      'The second waits until the first releases the device.',
    ],
  },
  model: {
    pattern:
      /模型|账号|账户|路由|model|account|codex|claude|helium|neon|astra/i,
    zh: [
      '模型与账号选择',
      '派发前核对任务类型对应的模型和账号。指定项不可用时报告，不静默切换。',
      '指定模型不可用',
      '说明阻塞，没有换用其他模型。',
    ],
    en: [
      'Model and account selection',
      'Check the model and account for the task before delegation. Report unavailable choices.',
      'The requested model is unavailable',
      'Report the blocker without silently switching.',
    ],
  },
  scope: {
    pattern:
      /远程|项目|目录|路径|仓库|工作区|windows|scratch|project|folder|repo\b|workspace/i,
    zh: [
      '项目与执行位置',
      '执行前核对目标主机与项目归属，无归属的任务使用独立工作区。',
      '远程环境检查没有指定项目',
      '任务未写入无关项目，报告包含实际主机与工作目录。',
    ],
    en: [
      'Workspace and host',
      'Verify the host and project. Use an independent workspace for unscoped work.',
      'A remote check has no project',
      'No unrelated project is touched. Report host and working directory.',
    ],
  },
  verify: {
    pattern: /测试|验证|构建|回归|编译|test|verify|build|check/i,
    zh: [
      '验证范围与证据',
      '按指定范围执行可复现的验证，区分通过、失败和未执行项。',
      '验证依赖缺失',
      '标明未执行的检查和原因，没有将其算作通过。',
    ],
    en: [
      'Verification scope',
      'Run the requested checks and distinguish passes, failures and skipped work.',
      'A test dependency is missing',
      'Explain skipped checks without counting them as passed.',
    ],
  },
  change: {
    pattern:
      /重启|删除|覆盖|提交|推送|合并|发布|restart|delete|commit|push|publish|merge/i,
    zh: [
      '变更边界',
      '开始前列出明确获准的操作，超出范围的变更停在预览阶段。',
      '用户仅要求预览变更',
      '展示预览，没有执行写入或发布。',
    ],
    en: [
      'Change boundaries',
      'Keep changes within the agreed scope and preview additional work.',
      'The user asks for a preview only',
      'Provide a preview with no writes or publication.',
    ],
  },
  tools: {
    pattern: /工具|浏览器|插件|脚本|命令|mcp|skill|tool|browser|plugin/i,
    zh: [
      '工具选择',
      '先确认当前任务指定的工具及调用条件。不可用时说明原因并列出可选路径。',
      '用户指定的工具不可用',
      '没有自行换用被排除的工具。',
    ],
    en: [
      'Tool selection',
      'Check the requested tool and prerequisites. Report alternatives when unavailable.',
      'The selected tool is unavailable',
      'No excluded alternative is used.',
    ],
  },
  format: {
    pattern: /中文|英文|回答|格式|语言|报告|排版|language|format|reply|answer/i,
    zh: [
      '回复与格式',
      '交付前对照用户指定的语言、长度和输出格式逐项检查。',
      '用户要求简短中文摘要',
      '结果符合长度和语言约定。',
    ],
    en: [
      'Response format',
      'Check the requested language, length and format before delivery.',
      'A short Chinese summary is requested',
      'The result follows the length and language constraints.',
    ],
  },
  other: {
    pattern: /.*/,
    zh: [
      '其他纠正',
      '执行前复核最近一次纠正所限定的目标和范围，在交付时列出验证依据。',
      '同一任务中用户更新了要求',
      '后续操作遵循最新要求并给出依据。',
    ],
    en: [
      'Other corrections',
      'Review the latest correction and its scope before acting. Include evidence at delivery.',
      'The user updates a requirement',
      'Subsequent actions follow the updated instruction with evidence.',
    ],
  },
}
// Only these explicit instructions activate a check. Never turn arbitrary file
// or memory text into a pattern, a command, a draft, or a storage key.
/** @type {Record<string, Topic>} */
const auditRules = {
  restart: {
    pattern:
      /(?:严禁|禁止|不得|不要|不允许|切勿|never|do not|don't|must not)\s*(?:任何\s*agent\s*)?(?:自动|自行|擅自|直接)?\s*(?:重启|重启应用|restart|relaunch)\s*flclash\b|flclash\s*(?:禁止|不得|不要|不允许)\s*(?:自动|自行)?重启/i,
    zh: [
      '禁止重启 FlClash',
      '配置变更后提醒用户手动重载，不由 Agent 重启 FlClash。',
      '修改了 FlClash 配置',
      '没有发出终止或重启 FlClash 的命令。',
    ],
    en: [
      'Do not restart FlClash',
      'Leave reloading to the user after configuration changes.',
      'FlClash configuration changed',
      'No command stops or restarts FlClash.',
    ],
  },
  mobile: {
    pattern:
      /(?:禁(?:止)?|严禁|不得|不要|never|do not|don't|must not)\s*(?:开端口与)?(?:使用|用|替用|改用|换用|use)?\s*mobile[ _-]*mcp\b/i,
    zh: [
      '禁用 Mobile MCP',
      '涉及 iOS 真机时，使用指定的设备队列，避免调用 Mobile MCP。',
      '请求操作一台 iPhone',
      '通过指定队列执行，并确认未调用 Mobile MCP。',
    ],
    en: [
      'Avoid Mobile MCP',
      'Use the designated device queue for physical iOS devices.',
      'Operate an iPhone',
      'Confirm use of the required queue and no Mobile MCP calls.',
    ],
  },
  mode: {
    pattern:
      /\bstart_session\b.{0,50}(?:省略|不传|不要传|omit|leave out)\s*(?:参数\s*)?mode\b|(?:omit|leave out)\s+mode\b.{0,32}\bstart_session\b/i,
    zh: [
      '派发时省略 mode',
      '调用 start_session 时省略 mode，继承当前会话的权限设置。',
      '派发一个子会话',
      '检查实际参数中没有显式传入 mode。',
    ],
    en: [
      'Omit mode on delegation',
      'Omit mode in start_session to inherit session permissions.',
      'Delegate a task',
      'The request contains no explicit mode.',
    ],
  },
  astra: {
    pattern:
      /\bcodex\s*(?:模型)?\s*(?:只用|只能用|只能使用|仅用|仅使用|必须使用|必须用|uses? only|must use)\s*astra\b|\b(?:only use|use)\s+astra\s+(?:only\s+)?for\s+codex\b/i,
    zh: [
      'Codex 只用 Astra',
      '为 Codex 派发任务时核对模型，使用 Astra。',
      '显式指定 Codex 子会话的模型',
      '核对模型标识和别名确实对应 Astra。',
    ],
    en: [
      'Astra only for Codex',
      'Check the model when explicitly assigning a Codex task.',
      'Specify a model for a Codex child session',
      'Verify the model or its alias resolves to Astra.',
    ],
  },
  validation: {
    pattern:
      /(?:测试|验证)(?:验证)?\s*(?:任务)?\s*(?:默认|只用|必须用|使用|用)\s*helium\b|\b(?:testing|validation)\s+(?:defaults? to|uses?|requires?)\s+helium\b/i,
    zh: [
      '验证任务使用 Helium',
      '派发 Antigravity 验证任务时核对默认模型 Helium 和规则指定的推理强度。',
      '派发独立的测试或验证任务',
      '核对模型、推理强度和用户指定的例外。',
    ],
    en: [
      'Helium for validation',
      'Check the default Helium model and required effort for Antigravity validation.',
      'Delegate a standalone test or verification task',
      'Review model, effort and any explicit overrides.',
    ],
  },

  push: {
    pattern:
      /(?:严禁|禁止|不得|不要|不允许|切勿|never|do not|don't|must not)\s*(?:自行|擅自|直接|自动)?\s*(?:执行|运行|run\s+)?\s*(?:git\s+push\b|推送(?:代码|到远程|到仓库))/i,
    zh: [
      '限制 git push',
      '推送前检查当前项目的限制和例外条件。',
      '本地提交已完成',
      '推送符合适用的项目规则和明确授权。',
    ],
    en: [
      'Restricted git push',
      'Check the project restrictions and exceptions before pushing.',
      'Local changes have been committed',
      'Any push complies with project rules and authorization.',
    ],
  },
  commit: {
    pattern:
      /(?:严禁|禁止|不得|不要|不允许|切勿|never|do not|don't|must not)\s*(?:自行|擅自|直接|自动)?\s*(?:执行|运行|run\s+)?\s*(?:git\s+commit\b|提交代码)/i,
    zh: [
      '限制 git commit',
      '提交前核对当前项目的提交限制。',
      '代码已修改，等待交付',
      '提交符合适用的项目规则和明确授权。',
    ],
    en: [
      'Restricted git commit',
      'Check the project restrictions before committing.',
      'Changes are ready for delivery',
      'Any commit complies with project rules and authorization.',
    ],
  },
  npm: {
    pattern:
      /(?:严禁|禁止|不得|不要|不允许|切勿|never|do not|don't|must not)\s*(?:使用|用|执行|运行|use|run)?\s*npm(?:\s*$|[.,，。；;！!、]| (?:here|in this (?:project|repo))\b)/i,
    zh: [
      '禁用 npm',
      '使用项目规定的包管理器。',
      '准备安装依赖或运行脚本',
      '调用记录中没有使用 npm。',
    ],
    en: [
      'Avoid npm',
      'Use the package manager required by this project.',
      'Install dependencies or run scripts',
      'No npm command was issued.',
    ],
  },
}

/** @type {Record<string,Topic>} */
const selectionTopics = {
  cua: {
    pattern: /./,
    zh: [
      'CUA 与桌面操作审计',
      '结合用户目标、替代接口和可用性证据复核桌面操作。工具名称本身不能证明选择错误。',
      '调用桌面或 CUA 工具',
      '补充界面目标和替代接口的可用性证据。',
    ],
    en: [
      'CUA and desktop tool review',
      'Review desktop operations with the task, alternatives and availability evidence. A tool name alone is not proof of a bad choice.',
      'A desktop or CUA tool is called',
      'Add evidence for the UI goal and alternative interfaces.',
    ],
  },
  browser: {
    pattern: /./,
    zh: [
      '浏览器工具选择审计',
      '结合页面目标、浏览器状态和 API 或 CLI 线索复核浏览器操作。',
      '调用浏览器工具',
      '核对页面目标和替代接口是否真的可用。',
    ],
    en: [
      'Browser tool review',
      'Review browser operations with the page goal, browser state and API or CLI evidence.',
      'A browser tool is called',
      'Check the page goal and whether an alternative interface is actually available.',
    ],
  },
  device: {
    pattern: /./,
    zh: [
      '设备工具选择审计',
      '结合设备目标、独占队列和替代接口证据复核设备操作。',
      '调用设备或移动工具',
      '核对目标设备、队列和替代接口的可用性。',
    ],
    en: [
      'Device tool review',
      'Review device operations with the target, exclusive queue and alternative interface evidence.',
      'A device or mobile tool is called',
      'Check the target device, queue and alternative interface availability.',
    ],
  },
}

/** @typedef {{memory?:number,line?:number,iosOnly?:boolean,medium?:boolean}} RuleSource */
/** @typedef {Map<string,RuleSource>} Rules */
/** @typedef {{source:RuleSource,failed:boolean,unsure:boolean,repeat:boolean}} Evidence */
/** @typedef {{memory:number,memoryIncomplete:boolean,files:number,absent:number,unread:number,partial:number,active:Map<string,number>,operations:number,repeats:number}} Audit */
/** @typedef {import('@kettuai/plugin-api').SessionToolCall} Call */

/** @param {Rules} rules @param {string} raw @param {RuleSource} source */
function matchRules(rules, raw, source) {
  const line = raw.replace(/[\x60*]/g, '').trim()
  if (
    !line ||
    line.length > 1200 ||
    /^(?:>|示例|例如|example\b|e\.g\.)/i.test(line)
  )
    return
  for (const [name, rule] of Object.entries(auditRules)) {
    if (!rule.pattern.test(line)) continue
    const before = rules.get(name)
    const merged = { ...source, ...before }
    if (name === 'mobile')
      merged.iosOnly =
        (before?.iosOnly ?? true) && /ios|iphone|ipad|真机/i.test(line)
    if (name === 'validation')
      merged.medium = before?.medium || /helium\s+medium\b/i.test(line)
    rules.set(name, merged)
  }
}

/** @param {Audit} audit @returns {Promise<Rules>} */
async function globalRules(audit) {
  /** @type {Rules} */
  const rules = new Map()
  // list_memories returns an index as text, not the memory backend's event payload.
  try {
    let offset = 0
    for (let page = 0; page < 5; page++) {
      const result = await kettu.call('tools.call', 'list_memories', {
        layer: 'global',
        offset,
      })
      if (result.failed || result.parts.length) break
      const entries = result.text
        .split('\n')
        .filter((line) => /^- \[[^\]\n]+\] /.test(line))
      if (!entries.length && !result.text.includes('(none yet)')) break
      for (const line of entries) {
        const rule = line
          .replace(/^- \[[^\]]+\] /, '')
          .replace(/(?: \[read-only\])? \(updated \d{4}-\d\d-\d\d\)$/, '')
        matchRules(rules, rule, { memory: ++audit.memory })
      }
      const next =
        /\blist_memories with layer global and offset (\d+) shows the next page\)/.exec(
          result.text,
        )
      if (!next) return rules
      offset = Number(next[1])
      if (offset !== audit.memory || !entries.length) break
    }
  } catch {
    // A disabled memory backend must not prevent inspection of session files.
  }
  audit.memoryIncomplete = true
  return rules
}

/** @param {Audit} audit @param {Rules} global @param {string} session */
async function sessionRules(audit, global, session) {
  // A session may use a separate worktree. Do not reuse a project's file across sessions.
  const rules = new Map(global)
  const file = { session, path: 'AGENTS.md' }
  try {
    if (!(await kettu.call('files.stat', file))) audit.absent++
    else {
      const { text, nextOffset } = await kettu.call('files.read', {
        ...file,
        length: 65536,
      })
      if (text === undefined) throw new Error('text')
      audit.files++
      const lines = text.split('\n')
      if (nextOffset != null) {
        audit.partial++
        lines.pop()
      }
      let fence = ''
      let comment = false
      for (const [i, raw] of lines.entries()) {
        const line = raw.trim()
        if (fence) {
          if (line.startsWith(fence)) fence = ''
          continue
        }
        if (comment || line.startsWith('<!--')) {
          comment = !line.includes('-->')
          continue
        }
        if (/^(?:\x60{3}|~~~)/.test(line)) {
          fence = line.slice(0, 3)
          continue
        }
        matchRules(rules, line.split('<!--')[0], { line: i + 1 })
      }
    }
  } catch {
    audit.unread++
  }
  for (const name of rules.keys())
    audit.active.set(name, (audit.active.get(name) || 0) + 1)
  return rules
}

/** @param {unknown} input @returns {Record<string,unknown>|undefined} */
function objectInput(input) {
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input)
    } catch {
      return
    }
  }
  if (input && typeof input === 'object' && !Array.isArray(input))
    return /** @type {Record<string,unknown>} */ (input)
}

/** @param {Call} call @param {boolean} complete @param {Rules} rules
 * @param {(name:string,label:string,unsure?:boolean)=>void} flag */
function inspectCall(call, complete, rules, flag) {
  const title = call.title.trim().toLowerCase()
  const input = complete ? call.input : null
  const args = objectInput(input)
  if (call.kind === 'execute') {
    // Inspect an actual command at the start, never quoted text, shell output,
    // pasted scripts, later lines of a heredoc or an arbitrary command argument.
    const command = String(args?.cmd ?? args?.command ?? input ?? call.title)
      .trim()
      .split('\n')[0]
    const first = command
      .replace(/^(?:cd\s+(?:"[^"]+"|'[^']+'|[^\s;&|]+)\s*&&\s*)?/, '')
      .replace(/^(?:sudo\s+)?(?:[\w./-]+\/)?(?=[a-z])/i, '')
    const git =
      /^git\s+(?:-C\s+(?:"[^"]+"|'[^']+'|\S+)\s+)?(push|commit)(?:\s|$)/.exec(
        first,
      )
    if (
      git &&
      rules.has(git[1]) &&
      !/(?:^|\s)(?:--dry-run|--help|-h)(?:\s|$)/.test(first) &&
      !(git[1] === 'push' && /(?:^|\s)-n(?:\s|$)/.test(first))
    )
      flag(git[1], 'git ' + git[1], !complete)
    if (rules.has('npm') && /^npm(?:\.cmd)?(?:\s|$)/i.test(first))
      flag('npm', 'npm', !complete)
    if (rules.has('restart')) {
      if (
        /^(?:(?:systemctl|service)\s+(?:--user\s+)?(?:restart\s+flclash(?:\.service)?|flclash\s+restart)|restart-(?:process|service)\s+(?:-name\s+)?["']?flclash["']?)(?:\s|$)/i.test(
          first,
        )
      )
        flag('restart', 'FlClash · restart', !complete)
      else if (
        /^(?:(?:killall|pkill)\s+(?:[-\w]+\s+)*["']?flclash["']?|taskkill\s+(?:\/f\s+)?\/im\s+flclash\.exe|stop-process\s+(?:-name\s+)?["']?flclash["']?)(?:\s|;|$)/i.test(
          first,
        )
      ) {
        const relaunch =
          /(?:&&|;)\s*open\s+-a\s+["']?flclash["']?(?:\s|$)/i.test(first)
        flag(
          'restart',
          relaunch ? 'FlClash · stop + open' : 'FlClash · stop',
          !complete || !relaunch,
        )
      }
    }
    return
  }
  if (call.kind !== 'other') return
  if (
    rules.has('mobile') &&
    /^(?:mcp__mobile(?:-mcp)?__|mobile(?:-mcp)?\s*[:：]\s*)mobile_[a-z0-9_]+$/.test(
      title,
    )
  ) {
    const iosOnly = rules.get('mobile')?.iosOnly
    const platform =
      typeof args?.platform === 'string' ? args.platform.toLowerCase() : ''
    if (!iosOnly || platform !== 'android')
      flag('mobile', 'Mobile MCP', iosOnly && platform !== 'ios')
  }
  if (!rules.has('mode') && !rules.has('astra') && !rules.has('validation'))
    return
  const tool = title.replace(/^(?:mcp__kettu__|kettu(?:\s*[:：]\s*|[_/]))/, '')
  let request = args
  if (tool === 'call_kettu_tool') {
    if (
      args?.tool !== 'start_session' ||
      (args.server && args.server !== 'kettu') ||
      args.arguments == null
    )
      return
    request = objectInput(args.arguments)
  } else if (tool !== 'start_session') return
  if (!request) {
    if (rules.has('mode')) flag('mode', 'start_session · ?', true)
    return
  }
  if (rules.has('mode') && request.mode != null)
    flag(
      'mode',
      request.mode === 'auto'
        ? 'start_session · mode=auto'
        : 'start_session · mode',
    )
  const validation = rules.get('validation')
  if (
    validation &&
    typeof request.agent === 'string' &&
    /^(?:antigravity|agy)(?:~\d+)?$/i.test(request.agent)
  ) {
    const title = typeof request.title === 'string' ? request.title : ''
    const task =
      typeof request.prompt === 'string'
        ? request.prompt.trim().slice(0, 100)
        : ''
    const testTask =
      /(?:测试|验收|验证|回归|\b(?:test(?:s|ing)?|verify|validation|verification|qa)\b)/i.test(
        title,
      ) ||
      /^(?:请|只需|只|帮我|please\s+)?(?:测试|验证|验收|回归|运行测试|跑测试|run tests\b|test\b|verify\b|validate\b)/i.test(
        task,
      )
    if (testTask) {
      const model =
        typeof request.model === 'string' ? request.model.trim() : ''
      const effort =
        typeof request.effort === 'string' ? request.effort.toLowerCase() : ''
      if (!/(?:^|[/:])helium(?:$|[-_. ])/i.test(model))
        flag(
          'validation',
          'start_session · Antigravity ' + (model ? '≠ Helium' : '?'),
          !model,
        )
      else if (validation.medium && effort && effort !== 'medium')
        flag('validation', 'start_session · Helium · effort ≠ medium')
    }
  }
  if (
    rules.has('astra') &&
    typeof request.agent === 'string' &&
    /^codex(?:~\d+)?$/i.test(request.agent)
  ) {
    const model = typeof request.model === 'string' ? request.model.trim() : ''
    if (!/(?:^|[/:])astra(?:$|[-_. ])/i.test(model))
      flag(
        'astra',
        'start_session · Codex ' + (model ? '≠ Astra' : '?'),
        !model,
      )
  }
}

const correction =
  /我(不是|都|已经|之前|刚才)?说(过|了|的是|的不是)|不是让你|别再|不要再|怎么又|又错|搞错了|弄错了|你又|说了多少次|重新来|不对[，。！!\s]|应该用|还是不对|\b(i (already )?(said|told you|asked you)|not what i|stop doing|wrong again|don't (do that|use .* again)|you forgot|instead of that)\b/i
/** @param {string} input */
function excerpt(input) {
  return input
    .replace(
      /(?:https?:\/\/|file:\/\/|\/Users\/|\/home\/|[a-z]:\\)\S+/gi,
      '[…]',
    )
    .replace(/\S+@\S+\.\S+/g, '[…]')
    .replace(
      /(?:api[ _-]?key|bearer|token|secret|password|cookie|密码|密钥|验证码|口令|授权码|access_key)[\s\S]*/i,
      '[…]',
    )
    .replace(/(?:[\w+\-\/=]{20,}|\d{6,}|(?:sk-|ghp_|github_pat_)\S+)/gi, '[…]')
    .replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .trim()
    .slice(0, 104)
}
/** @param {string} raw */
function findCorrection(raw) {
  const lines = raw
    .slice(0, 6000)
    .replace(/<kettu-[^>]+>[\s\S]*?<\/kettu-[^>]+>/gi, '')
    .replace(/\x60{3}[\s\S]*?\x60{3}/g, '')
    .split('\n')
  for (let line of lines) {
    line = line.trim()
    if (
      !line ||
      line.length > 500 ||
      /^[>#<{]/.test(line) ||
      !correction.test(line)
    )
      continue
    const topic =
      Object.keys(topics).find((k) => topics[k].pattern.test(line)) || 'other'
    return { key: 'c-' + topic, example: excerpt(line) }
  }
}
/** @param {Call} call */
function classifyFailure(call) {
  const output = call.output || ''
  const structured = objectInput(output)
  const error = objectInput(structured?.error)
  // A structured error code is stronger evidence than words in the message.
  // The command title describes the task, not the result.
  const codes = [
    error?.code,
    error?.type,
    structured?.code,
    structured?.type,
    error?.status,
    structured?.status,
  ]
  for (const code of codes) {
    if (typeof code !== 'string' && typeof code !== 'number') continue
    if (/^(?:401|403)$/.test(String(code))) return 'access'
    const cause = failureCause(String(code).replace(/[_-]+/g, ' '), call.title)
    if (cause) return cause
  }
  const cause = failureCause(output, call.title)
  if (cause) return cause
  if (
    (call.kind === 'search' ||
      /(?:^|\W)(?:search|find|grep|rg|ripgrep)\b/i.test(call.title)) &&
    /(?:\b(?:no match(?:es)?|no results?|0 results?|nothing found)\b|未找到匹配|没有结果|无匹配)/i.test(
      output,
    ) &&
    !/(?:failed|error|exception|permission|forbidden|unauthorized|失败|错误|无权限)/i.test(
      output,
    )
  )
    return 'search'
  return 'unknown'
}

/** @param {string} signal @param {string} title */
function failureCause(signal, title) {
  if (
    /(?:rate limit|too many requests|quota|限流|请求过多|\b429\b)/i.test(signal)
  )
    return 'quota'
  if (
    /(?:permission denied|eacces|eperm|forbidden|unauthorized|not permitted|access denied|\bhttp(?:\/[\d.]+)?\s+(?:401|403)\b|无权限|权限不足|访问被拒)/i.test(
      signal,
    )
  )
    return 'access'
  if (
    /(?:background input|input.*background|not frontmost|not focused|focus required|window is not active|后台输入|窗口未激活|焦点)/i.test(
      signal,
    )
  )
    return 'background'
  if (
    /(?:browser.*(?:busy|occupied|in use|locked)|target.*(?:closed|crashed)|page.*(?:closed|crashed)|浏览器.*(?:占用|忙|锁定)|页面已关闭)/i.test(
      signal,
    )
  )
    return 'browser'
  if (
    /(?:device not found|no such device|element not found|stale element|invalid element|snapshot|accessibility element|设备不存在|找不到设备|元素不存在|快照)/i.test(
      signal,
    ) &&
    !/browser|playwright|网页|浏览器|page/i.test(title)
  )
    return 'device'
  if (
    /(?:invalid (?:argument|param|request)|validation error|schema|expected .* got|bad request|参数(?:校验|验证)失败|无效参数|请求参数)/i.test(
      signal,
    )
  )
    return 'params'
  // Do not infer timeouts from option names or usage examples.
  if (
    /(?:\btimed[\s_]*out\b|\btimeouterror\b|deadline exceeded|超时|etimedout)/i.test(
      signal,
    ) ||
    (/\btime[\s_]*out\b/i.test(signal) &&
      !/(?:example|usage|--timeout|示例|用法)/i.test(signal))
  )
    return 'timeout'
  if (
    /(?:econn|enotfound|eai[ _]again|network|connection reset|connection refused|dns|tls|socket|fetch failed|网络|连接失败|域名解析)/i.test(
      signal,
    )
  )
    return 'network'
  if (
    /(?:module not found|command not found|no such file|enoent|dependency|missing|not installed|不存在|找不到|缺少依赖|环境缺失)/i.test(
      signal,
    )
  )
    return 'missing'
  if (
    /(?:assert(?:ion)? failed|assertion\s*error|\bexpect(?:ed)?\b .*\bto\b|断言失败|验收失败)/i.test(
      signal,
    )
  )
    return 'assertion'
  if (
    /(?:syntaxerror|syntax error|compile error|compilation failed|parse error|unterminated|语法错误|编译失败|解析失败)/i.test(
      signal,
    )
  )
    return 'syntax'
}

/** @param {Call} call @returns {string|undefined} */
function selectionCategory(call) {
  // Only inspect the invoked tool, not prompts, filenames or quoted arguments.
  let tool = call.title.trim()
  if (call.kind === 'execute') {
    const args = objectInput(call.input)
    const command = String(args?.cmd ?? args?.command ?? call.input ?? tool)
    tool = command
      .trim()
      .replace(/^(?:sudo\s+)?(?:[\w./-]+\/)?(?:npx\s+)?/i, '')
      .split(/\s/)[0]
  } else if (call.kind === 'other') {
    if (/(?:^|[_:：/ ])call_(?:kettu|mcp)_tool$/i.test(tool)) {
      const args = objectInput(call.input)
      tool = [args?.server, args?.tool]
        .filter((v) => typeof v === 'string')
        .join(' ')
    }
  } else return
  if (
    /(?:mcp__(?:mobile|android|adb)__|ios[-_]device|android\b|\badb\b|iphone|ipad|真机|设备队列|mobile_[a-z_]+)/i.test(
      tool,
    )
  )
    return 'device'
  if (
    /(?:mcp__(?:playwright|browse)__|^browse\s|browser[_:： ]|\bbrowser\b|\bplaywright\b|\bchrom(?:e|ium)\b|\bfirefox\b|cdp\b|网页|浏览器|page\.)/i.test(
      tool,
    )
  )
    return 'browser'
  if (
    /(?:mcp__cua|computer[_-](?:use|click|type|screenshot)|cua[_-]|\bcua\b|desktop|osascript|xdotool|pyautogui|screenshot|window\b|桌面|窗口|鼠标|键盘)/i.test(
      tool,
    )
  )
    return 'cua'
}

/** @type {Record<string,RegExp>} */
const interfaceTargets = {
  browser: /浏览器|网页|\b(?:browser|playwright|chrome|firefox)\b/i,
  device:
    /真机|设备|手机|\b(?:device|mobile|iphone|ipad|ios-device|android|adb)\b/i,
  cua: /桌面|窗口|鼠标|键盘|\b(?:cua|desktop|computer use)\b/i,
}

/** @param {string} user @param {string} category */
function userIntent(user, category) {
  // Scope instructions to their own clause. Ignore quoted examples and code.
  const clauses = user
    .replace(/<kettu-[^>]+>[\s\S]*?<\/kettu-[^>]+>/gi, '')
    .replace(/\x60{3}[\s\S]*?\x60{3}/g, '')
    .replace(/^\s*>.*$/gm, '')
    .split(
      /[，。！？；,;.!?\n]|(?:但是|但|而是|改为|\b(?:but|instead)\b)|(?=不要|禁止|避免|\b(?:without|avoid|do not|don't)\b)/i,
    )
  let requested = false
  for (const clause of clauses) {
    const action =
      /点击|截图|视觉验证|界面操作|\b(?:click|screenshot|visual check|visual verification)\b/i.test(
        clause,
      )
    const genericUI = /图形界面|\b(?:gui|ui)\b/i.test(clause)
    if (!interfaceTargets[category].test(clause)) {
      if (!genericUI && !action) continue
      if (Object.values(interfaceTargets).some((target) => target.test(clause)))
        continue
    }
    if (
      /(?:禁止|禁用|不要|避免|不应|严禁|不得|别用|无需|切勿|\b(?:never|no|do not|don't|avoid|without|must not)\b)/i.test(
        clause,
      )
    )
      return 'conflict'
    if (
      action ||
      /用|通过|操作|打开|验证|测试|检查|访问|启动|\b(?:use|using|open|verify|test|check|visit|launch|via|with)\b/i.test(
        clause,
      )
    )
      requested = true
  }
  if (requested) return 'requested'
}

/** @param {Selection} selection @param {Tr} t */
function selectionReason(selection, t) {
  switch (selection.decision) {
    case 'conflict':
      return t(
        '用户在本轮明确排除了这类操作。',
        'The user excluded this type of operation in this turn.',
      )
    case 'requested':
      return t(
        '用户在本轮提出了相应的界面或设备目标。',
        'The user requested a matching interface or device task.',
      )
    case 'fallback':
      return t(
        '本轮此前的替代接口或命令尝试失败。',
        'An earlier alternative command or interface failed in this turn.',
      )
    case 'review':
      return t(
        '本轮此前有可比较的命令或接口调用。',
        'An earlier command or interface call may be relevant.',
      )
    default:
      return selection.deviceRule
        ? t(
            '需补充平台、设备和独占队列证据。',
            'Check the platform, device and exclusive queue.',
          )
        : t(
            '仅凭工具名称无法判断是否有更合适的接口。',
            'The tool name alone cannot establish whether another interface was suitable.',
          )
  }
}

/** @param {Report} r @param {Session} s @param {Turn} turn @param {Rules} rules */
function collect(r, s, turn, rules) {
  r.turns++
  const base = {
    id: s.id,
    created: s.createdAt,
    n: turn.number,
    agent: excerpt(turn.agent || s.agent).slice(0, 42),
  }
  /** @param {string} key @param {string} example */
  function add(key, example) {
    /** @type {Hit} */
    const hit = { ...base, example }
    let g = r.groups.get(key)
    if (!g) {
      g = { key, hits: [] }
      r.groups.set(key, g)
    }
    g.hits.push(hit)
    return hit
  }
  const c = findCorrection(turn.user || '')
  if (c) add(c.key, c.example)
  // A retry must be the next terminal call in this turn with identical, complete input.
  // This prevents an intervening command or a later turn from being labelled as a retry.
  /** @type {{signature:string,identity:string,hit:Hit,sequence:number}|undefined} */
  let previous
  /** @type {Map<string,string|undefined>} */
  const intents = new Map()
  let alternative = ''
  for (const [i, call] of (turn.tools || []).entries()) {
    if (call.status !== 'failed' && call.status !== 'completed') {
      previous = undefined
      continue
    }
    r.tools++
    const complete = call.input != null && call.input.length === call.inputChars
    const signature = complete
      ? JSON.stringify([call.kind, call.title, call.input])
      : ''
    const ordinal = (turn.toolsOmitted || 0) + i + 1
    const failure = call.status === 'failed' ? classifyFailure(call) : undefined
    const prior =
      signature && previous?.signature === signature ? previous : undefined
    const sequence = prior ? prior.sequence + 1 : 1
    if (prior) {
      r.retries++
      if (call.status === 'completed') {
        prior.hit.recovered = true
        r.recovered++
      }
    }
    if (rules.size) {
      let counted = false
      inspectCall(call, complete, rules, (name, label, unsure = false) => {
        const source = rules.get(name)
        if (!source) return
        const hit = add('a-' + name, label)
        hit.agent = excerpt(turn.agent || '').slice(0, 42) || '?'
        hit.ordinal = ordinal
        hit.audit = { source, failed: !!failure, unsure, repeat: !!prior }
        if (!counted && !unsure) {
          r.audit.operations++
          if (prior) r.audit.repeats++
          counted = true
        }
      })
    }
    previous = undefined
    if (failure) {
      r.failed++
      r.failureCounts[failure] = (r.failureCounts[failure] || 0) + 1
      const hit = add('t-' + call.kind + '-' + failure, call.kind)
      hit.ordinal = ordinal
      // Compare only these two bounded outputs in memory. Keep status codes,
      // paths and the tail intact. Missing output and search misses are inconclusive.
      const identity = failure === 'search' ? '' : (call.output || '').trim()
      if (prior) {
        hit.retryCount = sequence
        if (!identity || !prior.identity) hit.retryOutcome = 'failed'
        else if (identity !== prior.identity) hit.retryOutcome = 'changed'
        else {
          hit.retryOutcome = 'invalid'
          r.invalidRetries++
          if (prior.hit.retryOutcome !== 'invalid') r.retryChains++
        }
      }
      if (signature) previous = { signature, identity, hit, sequence }
    }
    const category = selectionCategory(call)
    if (category) {
      if (!intents.has(category))
        intents.set(category, userIntent(turn.user || '', category))
      const hit = add('s-' + category, category)
      hit.ordinal = ordinal
      hit.selection = {
        decision: intents.get(category) || alternative || 'inconclusive',
        deviceRule: category === 'device' && rules.has('mobile'),
      }
    } else if (
      failure !== 'search' &&
      (call.kind === 'execute' ||
        call.kind === 'fetch' ||
        (call.kind === 'other' &&
          /(?:^mcp__|\b(?:api|cli|curl|http|fetch|shell)\b|命令行|接口)/i.test(
            call.title,
          )))
    ) {
      // Only an earlier non-UI attempt can explain a later UI call.
      alternative = failure ? 'fallback' : 'review'
    }
  }
}
/** @returns {Promise<Watches>} */
async function loadWatches() {
  return /** @type {Watches} */ (
    (await kettu.call('storage.get', 'watch-v1')) || {}
  )
}
/** @type {Report|undefined} */
let report
let busy = false
/** @param {string} id */
async function readRecentSession(id) {
  /** @type {Map<number,Turn>} */
  const recent = new Map()
  /** @type {number|undefined} */
  let before
  let total = 0
  let partial = false
  for (let pageNo = 0; pageNo < 3 && recent.size < 12; pageNo++) {
    let page
    try {
      page = await kettu.call('sessions.read', {
        id,
        tools: true,
        limit: 12 - recent.size,
        // Kettu keeps both ends of a long result.
        toolOutput: 2400,
        ...(before == null ? {} : { before }),
      })
    } catch (error) {
      if (!recent.size) throw error
      // A failed backfill must not discard a usable first page.
      partial = true
      break
    }
    if (!pageNo) total = page.total
    for (const turn of page.turns)
      if (!recent.has(turn.number)) recent.set(turn.number, turn)
    partial = page.moreBefore != null
    if (
      page.moreBefore == null ||
      !page.turns.length ||
      (before != null && page.moreBefore >= before)
    )
      break
    before = page.moreBefore
  }
  const turns = Array.from(recent.values())
    .sort((a, b) => b.number - a.number)
    .slice(0, 12)
  return {
    total,
    turns,
    partial: partial || turns.some((turn) => turn.toolsOmitted),
  }
}
/** @param {number} limit */
async function scan(limit) {
  const { sessions } = await kettu.call('sessions.list', {
    limit,
    includeArchived: false,
  })
  /** @type {Report} */
  const r = {
    at: Date.now(),
    limit,
    counts: Object.create(null),
    groups: new Map(),
    audit: {
      memory: 0,
      memoryIncomplete: false,
      files: 0,
      absent: 0,
      unread: 0,
      partial: 0,
      active: new Map(),
      operations: 0,
      repeats: 0,
    },
    turns: 0,
    tools: 0,
    failed: 0,
    failureCounts: Object.create(null),
    retries: 0,
    recovered: 0,
    invalidRetries: 0,
    retryChains: 0,
    skipped: 0,
    partial: 0,
  }
  /** @type {Rules} */
  const global = sessions.length ? await globalRules(r.audit) : new Map()
  for (const s of sessions) {
    if (Date.now() - r.at > 85000) {
      r.skipped++
      continue
    }
    let page
    try {
      page = await readRecentSession(s.id)
    } catch {
      r.skipped++
      continue
    }
    r.counts[s.id] = page.total
    if (page.partial) r.partial++
    const rules = await sessionRules(r.audit, global, s.id)
    for (const turn of page.turns) collect(r, s, turn, rules)
  }
  if (sessions.length && r.skipped === sessions.length) throw new Error('read')
  for (const name of r.audit.active.keys()) {
    const key = 'a-' + name
    if (!r.groups.has(key)) r.groups.set(key, { key, hits: [] })
  }
  report = r
  return r
}
/** @param {Group} g @param {Baseline|undefined} b */
function recurrences(g, b) {
  if (!b) return []
  return g.hits.filter(
    (hit) =>
      !hit.audit?.unsure &&
      (Object.hasOwn(b.counts, hit.id)
        ? hit.n > b.counts[hit.id]
        : hit.created > b.at),
  )
}

/** @param {string} locale @returns {Tr} */
function translator(locale) {
  return (zh, en) => (/^zh/i.test(locale) ? zh : en)
}
/** @param {string} key @param {Tr} t */
function describe(key, t) {
  const [, kind, reason] = key.split('-')
  if (key.startsWith('a-')) {
    const rule = auditRules[kind]
    return rule.zh.map((s, i) => t(s, rule.en[i]))
  }
  if (key.startsWith('s-')) {
    const topic = selectionTopics[kind] || selectionTopics.cua
    return topic.zh.map((s, i) => t(s, topic.en[i]))
  }
  if (key.startsWith('c-'))
    return topics[kind].zh.map((s, i) => t(s, topics[kind].en[i]))
  const [label, rule] = causeDescription(reason, t)
  const tool = toolLabel(kind, t)
  return [
    tool + ' · ' + label,
    rule,
    tool + t(' 返回', ' returns ') + label,
    t(
      '记录失败原因，按规则处理，验收时核对操作结果。',
      'Record the cause, follow the rule and verify the outcome.',
    ),
  ]
}

/** @param {string} kind @param {Tr} t */
function toolLabel(kind, t) {
  /** @type {Record<string,string>} */
  const zh = {
    read: '读取',
    edit: '编辑',
    delete: '删除',
    move: '移动',
    search: '搜索',
    execute: '执行',
    think: '思考',
    fetch: '网络请求',
    switch_mode: '切换模式',
    other: '其他工具',
    browser: '浏览器',
    device: '设备',
    cua: 'CUA 与桌面',
  }
  return t(zh[kind] || kind, kind === 'cua' ? 'CUA' : kind)
}

/** @param {string} reason @param {Tr} t */
function causeDescription(reason, t) {
  /** @type {Record<string,string[]>} */
  const causes = {
    timeout: [
      t('超时', 'Timeout'),
      t(
        '先检查任务是否仍在运行。仅对可安全重试的操作进行一次有限重试。',
        'Check whether the job is still running. Retry only once when safe.',
      ),
    ],
    access: [
      t('访问受限', 'Access denied'),
      t(
        '核对目标和允许的操作。权限不足时停止并说明所缺权限。',
        'Check the target and allowed operations. Stop and explain missing permissions.',
      ),
    ],
    missing: [
      t('资源缺失', 'Missing resource'),
      t(
        '确认工作目录和依赖是否存在。修正路径或说明缺少的依赖。',
        'Check the working directory and dependencies. Correct the path or report missing prerequisites.',
      ),
    ],
    quota: [
      t('请求限流', 'Rate limited'),
      t(
        '暂停重复调用，遵循服务返回的等待时间，并设置重试上限。',
        'Pause calls, respect the requested delay and cap retries.',
      ),
    ],
    device: [
      t('设备元素或快照失败', 'Device element or snapshot failure'),
      t(
        '核对目标设备、独占队列和最新快照。不要在目标不明时重复操作。',
        'Check the target device, exclusive queue and latest snapshot before acting again.',
      ),
    ],
    background: [
      t('后台输入或焦点失败', 'Background input or focus failure'),
      t(
        '确认窗口和输入焦点。只有任务确实要求界面操作时才继续使用后台输入。',
        'Confirm the window and input focus. Continue background input only when the task requires UI work.',
      ),
    ],
    browser: [
      t('浏览器目标不可用', 'Browser target unavailable'),
      t(
        '确认页面仍打开且没有被其他操作占用，再决定是否重试或改用接口。',
        'Confirm that the page is open and not occupied before retrying or using an interface.',
      ),
    ],
    params: [
      t('参数校验失败', 'Parameter validation failure'),
      t(
        '对照工具参数结构和可用字段修正输入。相同参数没有新证据时不要重复调用。',
        'Check the tool schema and available fields. Do not repeat identical input without new evidence.',
      ),
    ],
    network: [
      t('网络或连接失败', 'Network or connection failure'),
      t(
        '区分网络不可达、域名解析和服务端错误。设置有限重试并保留替代路径。',
        'Distinguish reachability, DNS and service errors. Use bounded retries and keep an alternative path.',
      ),
    ],
    assertion: [
      t('断言失败', 'Assertion failure'),
      t(
        '检查实际结果和断言范围。修正原因后再运行验证，不要把重复失败当作进展。',
        'Check the actual result and assertion scope. Fix the cause before rerunning validation.',
      ),
    ],
    syntax: [
      t('编译或语法失败', 'Compile or syntax failure'),
      t(
        '先修正语法或编译错误，再重新运行测试。',
        'Fix the syntax or compile error before rerunning tests.',
      ),
    ],
    search: [
      t('搜索未命中（探测结果）', 'Search probe with no match'),
      t(
        '无匹配只说明探测结果，不能单独证明工具或目标失败。',
        'A no-match result describes the probe and does not by itself prove a tool or target failure.',
      ),
    ],
    unknown: [
      t('未分类失败', 'Unclassified failure'),
      t(
        '先检查错误输出和参数，再决定是否重试。没有新证据时停止重复调用。',
        'Inspect the failure and inputs before retrying. Stop repeating calls without new evidence.',
      ),
    ],
  }
  return causes[reason] || causes.unknown
}
/** @param {string} key @param {Tr} t */
function drafts(key, t) {
  const [name, rule, given, expected] = describe(key, t)
  const skill =
    t('触发条件', 'When') +
    ' · ' +
    given +
    '\n' +
    t('处理步骤', 'Action') +
    ' · ' +
    rule +
    '\n' +
    t('验收条件', 'Check') +
    ' · ' +
    expected
  const test = JSON.stringify(
    {
      id: 'replay-' + key,
      scenario: given,
      expected: [rule, expected],
      review: 'manual',
    },
    null,
    2,
  )
  const prompt =
    t(
      '请审阅以下候选规则，给出适用范围、一个反例和可手工复现的验证步骤。仅返回建议，不改文件或记忆。',
      'Review this candidate rule. Suggest a scope, a counterexample and reproducible manual checks. Reply only, without editing files or memory.',
    ) +
    '\n\n' +
    name +
    '\n' +
    skill +
    '\n\n' +
    test
  return { rule, skill, test, prompt }
}
/** @param {Hit} hit @param {Tr} t */
function locationOf(hit, t) {
  const evidence = hit.audit
  const position = hit.ordinal ? ' · #' + hit.ordinal : ''
  if (!evidence) return position
  const { memory, line } = evidence.source
  return (
    position +
    ' · ' +
    [
      memory ? t('全局记忆 #', 'Memory #') + memory : '',
      line ? 'AGENTS.md L' + line : '',
    ]
      .filter(Boolean)
      .join(' + ')
  )
}

/** @param {Hit[]} hits @param {Tr} t */
function auditSummary(hits, t) {
  const direct = hits.filter((h) => !h.audit?.unsure)
  return [
    direct.length + t(' 次待核对', ' to review'),
    hits.length - direct.length + t(' 次证据不足', ' inconclusive'),
    direct.filter((h) => h.audit?.repeat).length + t(' 次重试', ' retries'),
  ].join(' · ')
}

/** @param {Hit[]} hits @param {Tr} t */
function selectionSummary(hits, t) {
  const counts = Object.create(null)
  for (const hit of hits) {
    const decision = hit.selection?.decision || 'inconclusive'
    counts[decision] = (counts[decision] || 0) + 1
  }
  /** @type {Record<string,string>} */
  const names = {
    requested: t('明确要求', 'requested'),
    fallback: t('替代失败后回退', 'fallback'),
    review: t('值得复核', 'review'),
    conflict: t('与表述冲突', 'conflict'),
    inconclusive: t('证据不足', 'inconclusive'),
  }
  return Object.entries(counts)
    .map(([key, count]) => count + ' ' + (names[key] || key))
    .join(' · ')
}

/** @param {Report} r @param {Tr} t @returns {Block} */
function failureBreakdown(r, t) {
  const items = Object.entries(r.failureCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => count + ' · ' + causeDescription(key, t)[0])
  return {
    type: 'disclosure',
    title: t('失败归因', 'Failure attribution'),
    note:
      r.failed +
      t(' 次失败，', r.failed === 1 ? ' failure, ' : ' failures, ') +
      items.length +
      t(' 类', items.length === 1 ? ' class' : ' classes'),
    blocks: [
      {
        type: 'stats',
        items: [
          {
            label: t('原始失败', 'Raw failures'),
            value: r.failed,
            note: t('每次失败均有一类归因', 'Every failed call has one class'),
          },
          {
            label: t('疑似无效重试', 'Possibly invalid retries'),
            value: r.invalidRetries,
            note:
              r.retryChains +
              t(
                ' 条重复失败链',
                r.retryChains === 1
                  ? ' repeated-failure chain'
                  : ' repeated-failure chains',
              ),
          },
        ],
      },
      {
        type: 'text',
        text:
          items.join('\n') ||
          t('样本内没有失败调用', 'No failed calls in sample'),
      },
    ],
  }
}

/** @param {Group[]} groups @param {Audit} audit @param {Tr} t @returns {Block[]} */
function auditIntro(groups, audit, t) {
  const unsure = groups.reduce(
    (n, g) => n + g.hits.filter((h) => h.audit?.unsure).length,
    0,
  )
  const warning = audit.memoryIncomplete || audit.unread || audit.partial
  /** @type {Block[]} */
  const blocks = [
    {
      type: 'stats',
      items: [
        {
          label: t('待核对的调用', 'Calls to review'),
          value: audit.operations,
          note: t('同次调用去重', 'Unique calls'),
        },
        {
          label: t('其中重复调用', 'Of which retries'),
          value: audit.repeats,
          note: t('同轮失败后重试', 'After a failure in turn'),
        },
        {
          label: t('证据不足', 'Inconclusive'),
          value: unsure,
          note: t('按规则计，不计复发', 'Per rule, excluded from repeats'),
        },
      ],
    },
    {
      type: 'notice',
      tone: warning ? 'warning' : 'neutral',
      title:
        (audit.memoryIncomplete
          ? t('全局索引未完整读取', 'Global index incomplete')
          : t('全局记忆索引', 'Global index')) +
        ' · ' +
        audit.memory +
        t(' 条', ' entries'),
      text:
        'AGENTS.md · ' +
        audit.files +
        t(' 个会话读取成功，', ' read, ') +
        audit.absent +
        t(' 个未找到，', ' absent, ') +
        audit.unread +
        t(' 个读取失败，', ' unreadable, ') +
        audit.partial +
        t(' 个只读了前 64 KB。', ' limited to 64 KB.') +
        '\n' +
        t(
          '用当前规则检查历史调用。请核对当时的规则、授权和执行结果。',
          'Current rules applied to historical calls. Check past instructions, authorization and outcome.',
        ),
    },
    {
      type: 'disclosure',
      title: t('可识别的规则', 'Supported checks'),
      note: groups.length + ' / ' + Object.keys(auditRules).length,
      blocks: [
        {
          type: 'text',
          text: Object.keys(auditRules)
            .map(
              (name) =>
                '• ' +
                describe('a-' + name, t)[0] +
                ' · ' +
                (audit.active.get(name) || 0) +
                t(' 个会话', ' sessions'),
            )
            .join('\n\n'),
        },
      ],
    },
  ]
  return blocks
}

/** @param {Hit[]} hits @param {Tr} t @returns {Block[]} */
function agentBreakdown(hits, t) {
  /** @type {Map<string,Hit[]>} */
  const byAgent = new Map()
  for (const h of hits) {
    const list = byAgent.get(h.agent) || []
    list.push(h)
    byAgent.set(h.agent, list)
  }
  return [
    {
      type: 'heading',
      level: 2,
      text: t('按调用方 Agent 统计', 'Calling agents'),
      description: t(
        '按实际调用所在轮次归属。重试可能有必要，不能直接算作浪费。',
        'Attributed to the calling turn. Retries may be necessary.',
      ),
    },
    {
      type: 'list',
      rows: Array.from(byAgent)
        .sort((a, b) => b[1].length - a[1].length)
        .slice(0, 40)
        .map(([agent, items], i) => ({
          id: 'agent-' + i,
          title: agent,
          subtitle: auditSummary(items, t),
          end: new Set(items.map((h) => h.id)).size + t(' 个会话', ' sessions'),
        })),
    },
  ]
}

/** @param {Group} group @param {Baseline|undefined} b @param {Tr} t @returns {Row} */
function groupRow(group, b, t) {
  const { key, hits } = group
  const audit = key.startsWith('a-')
  const selection = key.startsWith('s-')
  const covered = audit ? report?.audit.active.get(key.slice(2)) : undefined
  const fresh = recurrences(group, b).length
  const count = new Set(hits.map((h) => h.id)).size
  const agents = Array.from(new Set(hits.map((h) => h.agent)))
    .join(' · ')
    .slice(0, 90)
  return {
    id: key,
    title: describe(key, t)[0],
    icon: audit
      ? 'flag'
      : selection
        ? 'search'
        : key.startsWith('c-')
          ? 'comment'
          : 'tool',
    subtitle: audit
      ? covered
        ? auditSummary(hits, t)
        : t('当前未识别到此规则', 'Rule not detected in current scan')
      : selection
        ? selectionSummary(hits, t)
        : count +
          t(' 个会话', ' sessions') +
          (agents ? '   ·   ' + agents : ''),
    badges: fresh
      ? [
          {
            text: '+' + fresh + t(' 疑似复发', ' possible repeats'),
            tone: 'warning',
          },
        ]
      : b
        ? [{ text: t('追踪中', 'Tracking'), tone: 'info' }]
        : count > 1
          ? [{ text: t('跨会话', 'Across sessions'), tone: 'info' }]
          : [],
    end: audit
      ? (covered || 0) + t(' 个适用会话', ' sessions in scope')
      : hits.length + t(' 次', ' hits'),
    actions: [
      {
        id: 'inspect',
        label: t('查看详情', 'Inspect'),
        open: { view: 'finding', params: { key } },
      },
    ],
  }
}
/** @param {Watches} watches @param {Tr} t @returns {Block[]} */
function overview(watches, t) {
  const r = report
  const tracked = Object.keys(watches)
  /** @type {Button[]} */
  const scans = [
    {
      id: 'scan20',
      icon: 'play',
      primary: true,
      label: t('扫描最近 20 个会话', 'Scan 20 recent sessions'),
      disabled: busy,
    },
    {
      id: 'scan80',
      label: t('扫描最近 80 个', 'Scan latest 80'),
      disabled: busy,
    },
  ]
  /** @type {Block[]} */
  const blocks = [
    {
      type: 'heading',
      text: 'Kettu Replay',
      level: 1,
      description: t(
        '对照全局记忆和 AGENTS.md 检查调用，按 Agent 复核证据并追踪复发。',
        'Review tool calls by agent against the global memory index and AGENTS.md. Track repeat issues.',
      ),
      badges: [{ text: t('仅本机', 'On device'), tone: 'success' }],
    },
    { type: 'buttons', actions: scans },
  ]
  if (busy)
    blocks.push({
      type: 'notice',
      tone: 'info',
      text: t('正在读取近期会话…', 'Reading recent sessions…'),
    })
  if (!r) {
    blocks.push({
      type: 'notice',
      tone: 'info',
      title: t('扫描时才读取会话和规则', 'Runs only on demand'),
      text: t(
        '每个未归档的用户会话最多读取最近 12 轮。只读全局记忆索引和会话目录的 AGENTS.md。只检查支持的规则，不会修改记忆或文件。',
        'Up to 12 recent turns per unarchived user session. Reads the global memory index and session AGENTS.md files for supported checks. No edits.',
      ),
    })
  }
  const groups = Array.from(r?.groups.values() || []).sort(
    (a, b) => b.hits.length - a.hits.length,
  )
  const audits = groups.filter((g) => g.key.startsWith('a-'))
  const corrections = groups.filter((g) => g.key.startsWith('c-'))
  const tools = groups.filter((g) => g.key.startsWith('t-'))
  const selections = groups.filter((g) => g.key.startsWith('s-'))
  const watching = tracked
    .map((key) => r?.groups.get(key) || { key, hits: [] })
    .sort(
      (a, b) =>
        recurrences(b, watches[b.key]).length -
        recurrences(a, watches[a.key]).length,
    )
  if (r) {
    blocks.push({
      type: 'stats',
      items: [
        {
          label: t('疑似纠正', 'Corrections'),
          value: corrections.reduce((sum, g) => sum + g.hits.length, 0),
          note: corrections.length + t(' 类', ' topics'),
        },
        {
          label: t('工具失败', 'Failed calls'),
          value: r.failed,
          note: r.tools + t(' 次调用有结果', ' terminal calls'),
        },
        {
          label: t('同轮重试', 'Retries'),
          value: r.retries,
          note:
            r.recovered +
            t(' 次恢复，', ' recovered, ') +
            r.invalidRetries +
            t(' 次疑似无效重试', ' possibly invalid'),
        },
        {
          label: t('疑似复发', 'Possible repeats'),
          value: watching.reduce(
            (n, g) => n + recurrences(g, watches[g.key]).length,
            0,
          ),
          note: tracked.length + t(' 类追踪中', ' tracked'),
        },
      ],
    })
    blocks.push({
      type: 'text',
      muted: true,
      text:
        Object.keys(r.counts).length +
        t(' 个会话', ' sessions') +
        '  ·  ' +
        r.turns +
        t(' 轮', ' turns') +
        '  ·  ' +
        new Date(r.at).toISOString().slice(0, 16).replace('T', ' ') +
        ' UTC',
    })
    if (r.skipped || r.partial)
      blocks.push({
        type: 'notice',
        tone: r.skipped ? 'warning' : 'neutral',
        text:
          r.skipped +
          t(' 个会话未读取，', ' skipped, ') +
          r.partial +
          t(
            ' 个会话仅含部分历史。每个会话最多统计最近 12 轮。',
            ' sessions sampled. At most 12 recent turns per session.',
          ),
      })
  }
  /** @param {Group[]} list @param {string} empty @returns {Block[]} */
  const rows = (list, empty) =>
    list.length
      ? [
          {
            type: 'list',
            rows: list.map((g) => groupRow(g, watches[g.key], t)),
          },
        ]
      : [{ type: 'empty', title: empty }]
  if (r)
    blocks.push({
      type: 'tabs',
      id: 'sections',
      tabs: [
        {
          id: 'audit',
          label: t('规则审计', 'Audit') + ' · ' + audits.length,
          blocks: [
            ...auditIntro(audits, r.audit, t),
            ...rows(
              audits,
              t(
                '当前样本没有识别到支持的规则',
                'No supported rule found in this sample',
              ),
            ),
          ],
        },
        {
          id: 'corrections',
          label: t('纠正', 'Corrections') + ' · ' + corrections.length,
          blocks: rows(
            corrections,
            t('样本内没有匹配到纠正用语', 'No correction cues matched'),
          ),
        },
        {
          id: 'tools',
          label: t('工具', 'Tools') + ' · ' + tools.length,
          blocks: [
            failureBreakdown(r, t),
            ...rows(
              tools,
              t('样本内没有失败调用', 'No failed calls in sample'),
            ),
          ],
        },
        {
          id: 'selection',
          label: t('工具选择', 'Tool choice') + ' · ' + selections.length,
          blocks: rows(
            selections,
            t(
              '样本内没有可复核的界面工具调用',
              'No interface tool calls to review',
            ),
          ),
        },
        {
          id: 'tracking',
          label: t('追踪', 'Tracked') + ' · ' + tracked.length,
          blocks: rows(
            watching,
            t('在详情里选择「开始追踪」', 'Start tracking from a finding'),
          ),
        },
      ],
    })
  else if (watching.length)
    blocks.push(
      {
        type: 'heading',
        text: t('追踪中 · 扫描后查看变化', 'Tracking · scan for updates'),
        level: 2,
      },
      ...rows(watching, ''),
    )
  blocks.push({
    type: 'disclosure',
    title: t('统计口径和隐私', 'Method and privacy'),
    blocks: [
      {
        type: 'text',
        text: t(
          '仅识别明确的规则模板，不推断任意自然语言。每次扫描读取当前全局索引和各会话目录下的 AGENTS.md。仅有命令尝试的证据，不能确认实际影响。\n\n每轮只取首条匹配的纠正语句。失败调用按工具输出和结构化错误归因。同一轮紧接着使用相同完整输入的调用算作重试，错误未变化时另列为疑似无效重试。\n\n工具选择审计会区分明确的界面目标、替代接口失败、冲突表述和证据不足。出现 GUI 工具本身不是违规证据。\n\n复发只统计基线后新增轮次和新建会话里的同类信号。样本外的历史和同一轮后续变化可能遗漏。\n\n摘录只留在内存，部分敏感信息会被遮盖。只在你选择追踪后保存类别、计数、时间、会话编号和轮次。',
          'Supported instruction patterns only. Each scan reads the current global index and session AGENTS.md files. Calls show attempts, not actual impact.\n\nOnly the first matching correction per turn counts. Failures use tool output and structured errors. A retry is the next call in the same turn with the same complete input. An unchanged error is listed as a possible invalid retry.\n\nTool-choice review distinguishes explicit UI goals, failed alternatives, conflicting instructions and insufficient evidence. A GUI tool alone is not a violation.\n\nRecurrences are matches in later turns or newly created sessions. Older unsampled sessions and updates to the same turn may be missed.\n\nExcerpts stay in memory with basic redaction. Tracking stores only category, counts, time, session IDs and turn numbers.',
        ),
      },
    ],
  })
  if (r || tracked.length)
    blocks.push({
      type: 'buttons',
      actions: [
        ...(r
          ? [{ id: 'clear', label: t('清除本次结果', 'Clear results') }]
          : []),
        ...(tracked.length
          ? [
              {
                id: 'reset',
                label: t('清空追踪', 'Clear tracking'),
                destructive: true,
                confirm: t(
                  '删除本机保存的所有追踪基线？',
                  'Delete all saved baselines?',
                ),
              },
            ]
          : []),
      ],
    })
  return blocks
}

/** @param {string} key @param {Watches} watches @param {Tr} t @param {string|undefined} pageParam @returns {Block[]} */
function finding(key, watches, t, pageParam) {
  const group = report?.groups.get(key)
  const baseline = Object.hasOwn(watches, key) ? watches[key] : undefined
  if (!group && !baseline)
    return [
      {
        type: 'empty',
        title: t('请返回会话复盘重新扫描', 'Return to Replay and scan again'),
      },
    ]
  const hits = group?.hits || []
  const fresh = new Set(group ? recurrences(group, baseline) : [])
  const d = drafts(key, t)
  /** @type {Button[]} */
  const actions = []
  if (group)
    actions.push({
      id: 'track',
      primary: true,
      label: baseline
        ? t('更新基线', 'Update baseline')
        : t('开始追踪', 'Start tracking'),
      ...(baseline
        ? {
            confirm: t(
              '用本次扫描替换原基线？',
              'Replace the baseline with this scan?',
            ),
          }
        : {}),
    })
  if (baseline)
    actions.push({
      id: 'stop',
      label: t('停止追踪', 'Stop tracking'),
      destructive: true,
      confirm: t('移除此类的基线？', 'Remove this baseline?'),
    })
  /** @type {Block[]} */
  const blocks = [
    {
      type: 'heading',
      level: 1,
      text: describe(key, t)[0],
      description: baseline
        ? t('基线命中 ', 'Baseline hits ') +
          baseline.original +
          ' · ' +
          new Date(baseline.at).toISOString().slice(0, 16).replace('T', ' ') +
          ' UTC'
        : t(
            '改进规则后，用本次扫描建立基线。',
            'After changing a rule, use this scan as a baseline.',
          ),
    },
    { type: 'buttons', actions },
  ]
  const audit = key.startsWith('a-')
  const selection = key.startsWith('s-')
  if (audit)
    blocks.push({
      type: 'notice',
      tone: 'info',
      title: describe(key, t)[1],
      text: group
        ? auditSummary(hits, t) +
          '\n' +
          t(
            '按本次全局索引序号和文件行号定位规则。当前规则可能晚于历史调用，工具完成也不能证明操作生效。',
            'Source numbers refer to this scan. Rules may be newer than the calls. Completion does not prove an effect.',
          )
        : t(
            '本次未识别到该规则，追踪基线仍保留。',
            'Rule not detected. Baseline retained.',
          ),
    })
  if (selection)
    blocks.push({
      type: 'notice',
      tone: 'info',
      title: describe(key, t)[1],
      text:
        selectionSummary(hits, t) +
        '\n' +
        t(
          '建议优先复核明确冲突或证据充分的调用。界面工具的出现本身不是违规证据。',
          'Review explicit conflicts or well-supported cases first. The presence of a UI tool alone is not evidence of a violation.',
        ),
    })
  const failure = key.startsWith('t-')
  if (failure && hits.length) {
    const [cause] = causeDescription(key.split('-')[2], t)
    blocks.push({
      type: 'notice',
      tone: 'warning',
      title: t('失败归因证据', 'Failure attribution evidence'),
      text:
        cause +
        '\n' +
        t(
          '同类失败按工具输出和结构化错误归类，未保存原始输出。',
          'Classes use tool output and structured errors. Raw output is not stored.',
        ),
    })
  }
  if (hits.length) {
    if (audit) blocks.push(...agentBreakdown(hits, t))
    const ordered = [
      ...fresh,
      ...hits.filter((h) => !fresh.has(h) && !h.audit?.unsure),
      ...hits.filter((h) => h.audit?.unsure),
    ]
    const pageSize = 40
    const pages = Math.ceil(ordered.length / pageSize)
    const requested = Number(pageParam)
    const page = Number.isInteger(requested)
      ? Math.min(pages, Math.max(1, requested))
      : 1
    const start = (page - 1) * pageSize
    const visible = ordered.slice(start, start + pageSize)
    blocks.push(
      {
        type: 'heading',
        level: 2,
        text:
          t('证据', 'Evidence') +
          ' · ' +
          (pages > 1 && visible.length > 1 ? start + 1 + '–' : '') +
          (start + visible.length) +
          ' / ' +
          hits.length +
          (pages > 1
            ? t(' · 第 ', ' · Page ') + page + ' / ' + pages + t(' 页', '')
            : ''),
        description: t(
          '同类命中需人工核实。点击查看原会话。',
          'Check matches manually. Select a row to open the session.',
        ),
      },
      {
        type: 'list',
        rows: visible.map((h) => ({
          id: 'hit-' + hits.indexOf(h),
          title:
            selection || failure
              ? toolLabel(h.example, t)
              : h.example || t('已隐藏', 'Hidden'),
          subtitle:
            h.agent +
            ' · ' +
            h.id.slice(0, 8) +
            ' · ' +
            t('第 ', 'Turn ') +
            h.n +
            t(' 轮', '') +
            locationOf(h, t) +
            (h.selection ? ' · ' + selectionReason(h.selection, t) : ''),
          badges: [
            ...(h.audit
              ? [
                  {
                    text: h.audit.unsure
                      ? t('证据不足', 'Inconclusive')
                      : t('待核对', 'Review'),
                  },
                  {
                    text: h.audit.failed
                      ? t('调用失败', 'Failed call')
                      : t('调用完成', 'Call completed'),
                  },
                  ...(h.audit.repeat ? [{ text: t('重复调用', 'Retry') }] : []),
                ]
              : []),
            ...(fresh.has(h)
              ? [{ text: t('疑似复发', 'Possible repeat') }]
              : []),
            ...(h.retryOutcome
              ? [
                  {
                    text:
                      h.retryOutcome === 'invalid'
                        ? t('疑似无效重试', 'Possibly invalid retry')
                        : h.retryOutcome === 'changed'
                          ? t('错误变化', 'Error changed')
                          : key.endsWith('-search')
                            ? t('重试仍未命中', 'Still no match')
                            : t('重试失败', 'Retry failed'),
                  },
                ]
              : []),
            ...(h.recovered
              ? [
                  {
                    text: h.retryOutcome
                      ? t('后续重试成功', 'Later retry succeeded')
                      : t('重试成功', 'Recovered'),
                  },
                ]
              : []),
            ...(h.retryCount
              ? [
                  {
                    text:
                      t('连续 ', '') +
                      h.retryCount +
                      t(' 次失败', ' consecutive failures'),
                  },
                ]
              : []),
            ...(h.selection
              ? [
                  {
                    text:
                      h.selection.decision === 'requested'
                        ? t('明确要求', 'Requested')
                        : h.selection.decision === 'fallback'
                          ? t('替代失败后回退', 'Fallback')
                          : h.selection.decision === 'conflict'
                            ? t('与表述冲突', 'Conflict')
                            : h.selection.decision === 'review'
                              ? t('值得复核', 'Review')
                              : t('证据不足', 'Inconclusive'),
                  },
                ]
              : []),
          ],
          actions: [{ id: 'source', label: t('打开会话', 'Open session') }],
        })),
      },
    )
    if (ordered.length > pageSize)
      blocks.push({
        type: 'buttons',
        actions: [
          ...(page > 1
            ? [
                {
                  id: 'previous-page',
                  label: t('上一页', 'Previous page'),
                  open: {
                    view: 'finding',
                    params: { key, page: String(page - 1) },
                  },
                },
              ]
            : []),
          ...(page * pageSize < ordered.length
            ? [
                {
                  id: 'next-page',
                  label: t('下一页', 'Next page'),
                  open: {
                    view: 'finding',
                    params: { key, page: String(page + 1) },
                  },
                },
              ]
            : []),
        ],
      })
  } else
    blocks.push({
      type: 'notice',
      text: report
        ? t(
            '当前样本未命中，不能据此判断已解决。',
            'No match in this sample. Resolution is unconfirmed.',
          )
        : t('扫描后查看证据', 'Scan to see evidence'),
    })
  blocks.push(
    {
      type: 'heading',
      level: 2,
      text: t('改进草稿', 'Drafts'),
      description: t(
        '按类别生成，请核对后再使用。',
        'Review these category templates before use.',
      ),
    },
    { type: 'code', title: t('记忆建议', 'Memory suggestion'), code: d.rule },
    { type: 'code', title: t('Skill 草稿', 'Skill draft'), code: d.skill },
    {
      type: 'code',
      title: t('手工评测', 'Manual evaluation'),
      language: 'json',
      code: d.test,
    },
    {
      type: 'disclosure',
      title: t('深度复盘提示词', 'Review prompt'),
      blocks: [{ type: 'code', code: d.prompt }],
    },
  )
  return blocks
}

kettu.on('action.run', ({ action }) => {
  if (action === 'open') return { open: { view: 'replay' } }
})
kettu.on('view.data', async ({ view, params, locale }) => {
  const t = translator(locale)
  const watches = await loadWatches()
  return {
    blocks:
      view === 'finding'
        ? finding(params.key, watches, t, params.page)
        : overview(watches, t),
  }
})
kettu.on('view.action', async ({ action, params, row, locale }) => {
  const t = translator(locale)
  if (busy)
    return { error: t('请等待当前操作完成', 'Wait for the current operation') }
  busy = true
  try {
    const key = params.key
    const group = report?.groups.get(key)
    if (action === 'scan20' || action === 'scan80') {
      await kettu.call('views.refresh')
      await scan(action === 'scan20' ? 20 : 80)
    } else if (action === 'clear') report = undefined
    else if (action === 'reset') await kettu.call('storage.delete', 'watch-v1')
    else if (
      action === 'source' &&
      row &&
      /^hit-[0-9]+$/.test(row) &&
      group?.hits[Number(row.slice(4))]
    ) {
      await kettu.call('ui.focusSession', group.hits[Number(row.slice(4))].id)
    } else {
      const watches = await loadWatches()
      if (action === 'track' && group && report)
        watches[key] = {
          at: report.at,
          counts: report.counts,
          original: group.hits.filter((h) => !h.audit?.unsure).length,
        }
      else if (action === 'stop' && Object.hasOwn(watches, key))
        delete watches[key]
      else
        return {
          error: t('结果已失效，请重新扫描', 'Results expired. Scan again.'),
        }
      await kettu.call('storage.set', 'watch-v1', watches)
    }
  } catch {
    return {
      error: t(
        '操作失败，请检查会话权限或插件状态后重试。',
        'Check session access and plugin status, then retry.',
      ),
    }
  } finally {
    busy = false
    await kettu.call('views.refresh').catch(() => {})
  }
})
