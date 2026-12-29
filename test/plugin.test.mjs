import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { loadPlugin } from '@kettuai/plugin-api/testing'

const session = (id, state) => ({
  id,
  title: `Session ${id}`,
  project: '/project',
  agent: 'claude',
  state,
  doing: null,
  parentId: null,
  createdAt: 0,
  updatedAt: 0,
  archived: false,
})

const make = (turns = {}, extra = {}) => {
  const p = loadPlugin(path.resolve(import.meta.dirname, '..'), {
    sessions: [session('a', 'ready'), session('b', 'ready')],
    turns,
    ...extra,
  })
  const req = (key, locale = 'zh-CN', page) => ({
    locale,
    view: key ? 'finding' : 'replay',
    params: key ? { key, ...(page == null ? {} : { page: String(page) }) } : {},
  })
  return {
    p,
    view: async (key, locale, page) =>
      (await p.hook('view.data', req(key, locale, page))).blocks,
    act: (action, key, row) =>
      p.hook('view.action', { ...req(key), action, row }),
  }
}
const stats = (blocks) =>
  blocks.find((b) => b.type === 'stats').items.map((i) => i.value)
const turn = (number, user = '我说过应该用指定模型', tools = []) => ({
  number,
  user,
  agent: 'codex',
  assistant: '',
  tools,
})
test('opening is passive and search opens the pane', async () => {
  let reads = 0
  const { p, view, act } = make(
    {},
    {
      sessionsRead: () => {
        reads++
        throw Error()
      },
    },
  )
  assert.equal(
    (await p.hook('action.run', { action: 'open', locale: 'en' })).open.view,
    'replay',
  )
  await view()
  assert.equal(reads, 0)
  assert.ok((await act('scan20')).error)
  assert.equal(reads, 2)
})
test('track across sessions, rescan, rebase, clear and stop', async () => {
  const turns = { a: [turn(1)], b: [turn(1)] }
  const { act, view } = make(turns)
  const key = 'c-model'
  await act('scan20')
  assert.deepEqual(stats(await view()), [2, 0, 0, 0])
  await act('track', key)
  await act('scan80')
  assert.equal(stats(await view())[3], 0)
  turns.a.push(turn(2))
  await act('scan20')
  assert.equal(stats(await view())[3], 1)
  await act('track', key)
  assert.equal(stats(await view())[3], 0)
  await act('clear')
  assert.match(JSON.stringify(await view(key)), /基线命中/)
  await act('stop', key)
  assert.equal((await view(key))[0].type, 'empty')
})
test('retry requires complete matching input and same turn', async () => {
  const fail = {
    kind: 'execute',
    title: 'run',
    input: 'abc',
    inputChars: 3,
    status: 'failed',
    output: 'timeout',
  }
  const ok = { ...fail, status: 'completed' }
  const { act, view } = make({
    a: [
      turn(1, '', [fail, fail, ok, { ...fail, inputChars: 4 }, ok, fail]),
      turn(2, '', [ok]),
    ],
  })
  await act('scan20')
  assert.deepEqual(stats(await view()), [0, 4, 2, 0])
  assert.match(JSON.stringify(await view('t-execute-timeout')), /重试成功/)
})
test('redact excerpts, ignore quotes and keep drafts generic', async () => {
  const { act, view } = make({
    a: [
      turn(1, '我说过模型用 Bluebird token=private'),
      turn(2, '> 我说过模型'),
    ],
  })
  await act('scan20')
  assert.equal(stats(await view())[0], 1)
  const detail = await view('c-model')
  assert.doesNotMatch(JSON.stringify(detail), /private/)
  assert.doesNotMatch(
    JSON.stringify(detail.filter((b) => b.type === 'code')),
    /Bluebird/,
  )
  assert.equal(
    JSON.parse(detail.find((b) => b.language === 'json').code).review,
    'manual',
  )
  assert.ok(!(await act('source', 'c-model', 'hit-0'))?.error)
})

const call = (title, args, overrides = {}) => {
  const input = typeof args === 'string' ? args : JSON.stringify(args)
  return {
    title,
    kind: 'other',
    input,
    inputChars: input.length,
    status: 'completed',
    output: '',
    ...overrides,
  }
}
const shell = (cmd, overrides) =>
  call(cmd, cmd, { kind: 'execute', ...overrides })
const section = (blocks, id) =>
  blocks.find((b) => b.type === 'tabs').tabs.find((tab) => tab.id === id).blocks
const audit = (blocks) => section(blocks, 'audit')
const rowsOf = (blocks) => blocks.find((b) => b.type === 'list')?.rows || []
const evidence = (blocks) =>
  blocks.filter((b) => b.type === 'list').at(-1)?.rows || []
const memory = (lines) => ({
  text: [
    'Global memory (about the user):',
    ...lines.map(
      (line, i) => '- [rule' + i + '] ' + line + ' (updated 2026-01-01)',
    ),
  ].join('\n'),
})
const local = (a, b) => ({
  sessions: { a: { 'AGENTS.md': a }, b: b ? { 'AGENTS.md': b } : {} },
})

test('audit pages through the global index, counts each operation once and attributes callers', async () => {
  const args = {
    agent: 'codex~2',
    model: 'SomethingElse',
    mode: 'auto',
    prompt: 'private-prompt',
  }
  const fail = call('kettu：start_session', args, { status: 'failed' })
  const { p, act, view } = make(
    {
      a: [
        {
          ...turn(1, '', [fail, { ...fail, status: 'completed' }]),
          agent: 'controller-a',
          toolsOmitted: 5,
        },
      ],
      b: [
        {
          ...turn(1, '', [
            call('mcp__kettu__call_kettu_tool', {
              tool: 'start_session',
              arguments: JSON.stringify(args),
            }),
          ]),
          agent: 'controller-b',
        },
      ],
    },
    {
      toolsCall: ({ input }) =>
        input.offset === 0
          ? {
              text:
                memory(['派发要求: start_session 默认省略 mode']).text +
                '\n(1 more; list_memories with layer global and offset 1 shows the next page)',
            }
          : memory(['模型路由: Codex 只用 Astra，其他模型另行指定']),
      files: local('## 约束\n- start_session 必须省略 mode'),
    },
  )
  await view()
  assert.equal(p.toolCalls.length, 0)
  assert.ok(!(await act('scan20'))?.error)
  assert.deepEqual(
    p.toolCalls.map((c) => [c.name, c.input.layer, c.input.offset]),
    [
      ['list_memories', 'global', 0],
      ['list_memories', 'global', 1],
    ],
  )
  const page = audit(await view())
  assert.deepEqual(stats(page), [3, 1, 0])
  assert.deepEqual(
    rowsOf(page)
      .map((r) => r.id)
      .sort(),
    ['a-astra', 'a-mode'],
  )
  const detail = await view('a-mode')
  assert.deepEqual(
    rowsOf(detail).map((r) => r.title),
    ['controller-a', 'controller-b'],
  )
  assert.match(rowsOf(detail)[0].subtitle, /2 次待核对.*1 次重试/)
  assert.equal(evidence(detail).length, 3)
  assert.match(evidence(detail)[0].subtitle, /#6.*全局记忆 #1 \+ AGENTS.md L2/)
  assert.match(JSON.stringify(detail), /调用失败/)
  assert.ok(!(await act('source', 'a-mode', 'hit-0'))?.error)
  assert.doesNotMatch(
    JSON.stringify([page, detail, await view('a-astra')]),
    /private-prompt|SomethingElse|其他模型另行指定/,
  )
})

test('per-session rules do not cross worktrees and ignore quotes, examples, dry runs and pending calls', async () => {
  const commands = [
    shell('git push'),
    shell('git commit -m private'),
    shell('npm run test'),
    shell('git push --dry-run'),
    shell('echo "git push"'),
    shell('git push', { status: 'pending' }),
    shell("cat <<'EOF'\ngit push\nEOF"),
  ]
  const { act, view } = make(
    { a: [turn(1, 'git push', commands)], b: [turn(1, '', commands)] },
    {
      files: local(
        'Do not run git push.\n> Never git commit\n~~~\n禁止使用 npm\n~~~',
        '禁止执行 git commit。\n<!-- 禁止 git push -->\n禁止使用 npm。',
      ),
      toolsCall: () => ({
        text: 'Global memory (about the user):\n(none yet)',
      }),
    },
  )
  await act('scan20')
  assert.deepEqual(stats(audit(await view())), [3, 0, 0])
  for (const [key, id, line] of [
    ['push', 'a', 1],
    ['commit', 'b', 1],
    ['npm', 'b', 3],
  ]) {
    const hits = evidence(await view('a-' + key))
    assert.equal(hits.length, 1)
    assert.match(
      hits[0].subtitle,
      new RegExp('· ' + id + ' · .*AGENTS.md L' + line),
    )
  }
})

test('unsupported, compliant, quoted, gateway help and unrelated calls produce no direct hits', async () => {
  const { act, view } = make(
    {
      a: [
        turn(1, '不要再执行 git push', [
          call('start_session', {
            agent: 'codex',
            model: 'provider/astra-v1',
            prompt: 'mode=auto',
          }),
          call('kettu: call_kettu_tool', { tool: 'start_session' }),
          call('call_kettu_tool', {
            tool: 'start_session',
            server: 'other',
            arguments: { mode: 'auto' },
          }),
          call('not_kettu: start_session', { mode: 'auto' }),
          call('read', { command: 'git push', mode: 'auto' }, { kind: 'read' }),
          shell('git push'),
          shell('echo restart FlClash'),
        ]),
      ],
    },
    {
      toolsCall: () =>
        memory([
          'Codex 只用 Astra',
          'start_session 省略 mode',
          '禁止任何 Agent 重启 FlClash',
        ]),
      files: local('可以使用 git push'),
    },
  )
  await act('scan20')
  const page = audit(await view())
  assert.deepEqual(stats(page), [0, 0, 0])
  assert.equal(rowsOf(page).length, 3)
  assert.equal((await view('a-push'))[0].type, 'empty')
})

test('uncertain evidence stays out of tracking, and a zero-hit rule can have a baseline', async () => {
  const turns = { a: [turn(1, '', [call('start_session', {})])] }
  const { act, view, p } = make(turns, {
    toolsCall: () => memory(['start_session 必须省略 mode']),
    files: local('禁止任何 Agent 重启 FlClash。'),
  })
  await act('scan20')
  await act('track', 'a-mode')
  turns.a.push(
    turn(2, '', [
      call('start_session', { mode: 'auto' }, { inputChars: 999 }),
      shell('killall FlClash'),
    ]),
  )
  await act('scan80')
  assert.deepEqual(stats(audit(await view())), [0, 0, 2])
  assert.equal(stats(await view())[3], 0)
  turns.a.push(
    turn(3, '', [
      call('kettu/start_session', {
        mode: 'auto',
        prompt: 'do not store this',
      }),
      shell('systemctl --user restart flclash.service'),
    ]),
  )
  await act('scan20')
  assert.deepEqual(stats(audit(await view())), [2, 0, 2])
  assert.equal(stats(await view())[3], 1)
  assert.match(JSON.stringify(await view('a-mode')), /证据不足/)
  await act('track', 'a-mode')
  assert.equal(p.storage.get('watch-v1')['a-mode'].original, 1)
  assert.doesNotMatch(
    JSON.stringify([...p.storage]),
    /mode=auto|prompt|store this|FlClash|agent|AGENTS/,
  )
  await act('clear')
  assert.equal(evidence(await view('a-mode')).length, 0)
  await act('reset')
  assert.equal(p.storage.size, 0)
})

test('disabled memory and inaccessible files warn without discarding local checks', async () => {
  const { act, view, p } = make(
    { a: [turn(1, '', [shell('cd root && git -C app push')])] },
    {
      files: {
        sessions: {
          a: { 'AGENTS.md': 'Never git push\n' + 'x'.repeat(66000) },
        },
      },
      toolsCall: () => ({ failed: true, text: 'sensitive backend details' }),
    },
  )
  await act('scan20')
  const page = audit(await view())
  assert.deepEqual(stats(page), [1, 0, 0])
  assert.match(JSON.stringify(page), /索引未完整读取.*1 个读取失败.*1 个只读/)
  const english = (
    await p.hook('view.data', { view: 'replay', params: {}, locale: 'en' })
  ).blocks
  assert.match(JSON.stringify(english), /Global index incomplete/)
  assert.doesNotMatch(
    JSON.stringify(english),
    /sensitive backend details|x{20}/,
  )
})

test('unknown instructions and an unavailable memory index never activate built-in rules', async () => {
  const { act, view } = make(
    {
      a: [
        turn(1, '', [
          shell('npm install'),
          call('start_session', { mode: 'auto' }),
        ]),
      ],
    },
    {
      files: local('Use any package manager.'),
      toolsCall: () => {
        throw Error('unavailable')
      },
    },
  )
  await act('scan20')
  const page = audit(await view())
  assert.equal(rowsOf(page).length, 0)
  assert.match(JSON.stringify(page), /没有识别到支持的规则/)
})

test('validation routes require an explicit agent and a test task, not passing references', async () => {
  const delegate = (params) =>
    call('kettu：start_session', {
      agent: 'antigravity',
      prompt: '验证结果',
      ...params,
    })
  const { act, view } = make(
    {
      a: [
        turn(1, '', [
          delegate({ model: 'Neon', title: 'Windows 回归测试' }),
          delegate({ model: 'Helium', effort: 'high' }),
          delegate({ model: 'helium', effort: 'medium' }),
          delegate({ model: 'Neon', prompt: '写一个测试框架' }),
          delegate({ model: 'Neon', agent: 'codex' }),
          delegate({}),
          delegate({ model: 'neon', prompt: 'Private unrelated prompt' }),
        ]),
      ],
    },
    {
      toolsCall: () =>
        memory([
          'Antigravity 常规用 Neon medium，Windows 和其他测试验证默认 Helium medium',
        ]),
      files: local(''),
    },
  )
  await act('scan20')
  assert.deepEqual(stats(audit(await view())), [2, 0, 1])
  const rows = evidence(await view('a-validation'))
  assert.equal(rows.length, 3)
  assert.doesNotMatch(JSON.stringify(rows), /Private|Neon|Windows|验证结果/)
})
test('iOS-specific Mobile MCP restriction distinguishes Android and unknown devices', async () => {
  const mobile = (platform) =>
    call('mcp__mobile__mobile_list_elements_on_screen', { platform })
  const { act, view } = make(
    { a: [turn(1, '', [mobile('android'), mobile('ios'), mobile(undefined)])] },
    {
      files: local('iOS 真机经私有队列，禁开端口与替用 Mobile MCP。'),
      toolsCall: () => memory(['无关规则']),
    },
  )
  await act('scan20')
  assert.deepEqual(stats(audit(await view())), [1, 0, 1])
})
test('stop alone is inconclusive and command examples are not executed actions', async () => {
  const { act, view } = make(
    {
      a: [
        turn(1, '', [
          shell('killall FlClash; open -a FlClash'),
          shell('pkill FlClash'),
          shell('echo "systemctl restart FlClash"'),
          shell('git push -n'),
        ]),
      ],
    },
    {
      toolsCall: () => memory(['严禁重启 FlClash']),
      files: local('禁止 git push'),
    },
  )
  await act('scan20')
  assert.deepEqual(stats(audit(await view())), [1, 0, 1])
})

test('failure attribution uses structured errors, output tails and probe distinctions', async () => {
  const failed = (title, output, kind = 'execute') =>
    call(title, title, { kind, status: 'failed', output })
  const { act, view } = make({
    a: [
      turn(1, '', [
        failed('timeout example', 'usage: tool --timeout=5'),
        failed(
          'network request',
          '{"error":{"code":"ECONNREFUSED","message":"connection refused"}}',
        ),
        failed(
          'mcp__cua_driver__browser_click',
          'Element not found in snapshot',
        ),
        failed('rg query', 'No matches found', 'search'),
        failed('test assertion', 'AssertionError: expected 1 to equal 2'),
        failed('compile source', 'SyntaxError: unexpected token'),
        failed('permission command', 'Permission denied'),
        failed('service request', 'HTTP 429 too many requests'),
        failed('browser action', 'Browser target is busy'),
        failed('bad parameters', 'Invalid argument: expected string'),
        failed('missing command', 'command not found'),
        failed('real timeout', 'request timed out after 5 seconds'),
      ]),
    ],
  })
  await act('scan20')
  const page = await view()
  assert.equal(stats(page)[1], 12)
  assert.match(JSON.stringify(page), /失败归因/)
  assert.match(JSON.stringify(page), /网络或连接失败/)
  assert.match(JSON.stringify(page), /搜索未命中（探测结果）/)
  assert.match(JSON.stringify(page), /原始失败/)
  assert.match(JSON.stringify(await view('t-search-search')), /探测结果/)
  assert.doesNotMatch(
    JSON.stringify(await view('t-execute-timeout')),
    /timeout example/,
  )
})

test('invalid retries require adjacent complete input and unchanged error', async () => {
  const failed = (input, output, extra = {}) =>
    call('run-check', input, {
      kind: 'execute',
      status: 'failed',
      output,
      ...extra,
    })
  const same = failed('same', 'same error')
  const { act, view } = make({
    a: [
      turn(1, '', [
        same,
        { ...same },
        { ...same },
        { ...same, status: 'completed' },
        failed('changed', 'first error'),
        failed('other', 'intervention'),
        failed('changed', 'second error'),
        failed('truncated', 'same error', { inputChars: 99 }),
        failed('cancelled', 'same error'),
        { ...failed('cancelled', 'same error'), status: 'cancelled' },
        failed('cancelled', 'same error'),
        failed('empty-output', ''),
        failed('empty-output', ''),
      ]),
    ],
  })
  await act('scan20')
  const page = await view()
  assert.match(JSON.stringify(page), /无效重试/)
  assert.match(JSON.stringify(page), /重复失败链/)
  const failurePanel = page
    .find((block) => block.type === 'tabs')
    .tabs.find((tab) => tab.id === 'tools').blocks[0]
  assert.equal(
    failurePanel.blocks.find((block) => block.type === 'stats').items[1].value,
    2,
  )
  assert.match(JSON.stringify(await view('t-execute-unknown')), /连续 3 次/)
  assert.match(JSON.stringify(await view('t-execute-unknown')), /重试成功/)
})

test('tool choice audit separates requested UI, fallback and insufficient evidence', async () => {
  const { act, view } = make({
    a: [
      turn(1, '请点击浏览器页面完成视觉验证', [
        call('mcp__playwright__browser_click', { ref: 'button' }),
      ]),
      turn(2, '', [
        call(
          'curl API',
          {},
          { status: 'failed', kind: 'execute', output: 'connection refused' },
        ),
        call('mcp__cua_driver__click', { x: 10, y: 20 }),
      ]),
      turn(3, '', [call('mcp__cua_driver__click', { x: 1, y: 2 })]),
      turn(4, '不要用浏览器，优先 API', [
        call('mcp__playwright__browser_click', { ref: 'button' }),
      ]),
    ],
  })
  await act('scan20')
  const page = await view()
  const selectionTab = page
    .find((block) => block.type === 'tabs')
    .tabs.find((tab) => tab.id === 'selection')
  assert.ok(selectionTab)
  assert.equal(
    selectionTab.blocks.find((block) => block.type === 'list').rows.length,
    2,
  )
  assert.match(JSON.stringify(selectionTab), /工具选择审计/)
  assert.match(JSON.stringify(await view('s-cua')), /替代失败后回退/)
  assert.match(JSON.stringify(await view('s-browser')), /与表述冲突/)
  assert.match(JSON.stringify(page), /证据不足/)
})

const failed = (output, title = 'run', kind = 'execute') =>
  call(title, 'fixture-input', {
    kind,
    status: 'failed',
    output,
    outputChars: output.length,
  })
const badgeTexts = (row) => row.badges.map((b) => b.text)
const buttons = (blocks) =>
  blocks.filter((b) => b.type === 'buttons').flatMap((b) => b.actions)

test('all 13 causes reconcile with raw failures, without inventing tool kinds or leaking evidence', async () => {
  const cases = [
    [
      'other',
      'timeout',
      '{"error":{"code":"ETIMEDOUT","message":"network timeout"}}',
    ],
    ['read', 'access', 'Permission denied'],
    ['other', 'missing', '{"code":"ENOENT"}'],
    [
      'fetch',
      'quota',
      '{"error":{"code":429,"message":"network unavailable"}}',
    ],
    ['other', 'device', 'Element not found in snapshot'],
    ['other', 'background', 'Window is not active'],
    ['other', 'browser', 'Target closed'],
    ['execute', 'params', '{"error":{"code":"INVALID_ARGUMENT"}}'],
    ['fetch', 'network', 'fixture-output'.repeat(160) + ' ECONNRESET'],
    ['execute', 'assertion', 'AssertionError: values differ'],
    ['execute', 'syntax', 'SyntaxError: unexpected token'],
    ['search', 'search', 'No results'],
    ['search', 'unknown', '10 results'],
  ]
  const { act, view, p } = make({
    a: [
      turn(
        1,
        '',
        cases.map(([kind, , output]) => failed(output, 'fixture-title', kind)),
      ),
    ],
  })
  assert.equal(await act('scan20'), undefined)
  for (const locale of ['zh-CN', 'en']) {
    const home = await view(null, locale)
    const tools = section(home, 'tools')
    const panel = tools[0].blocks
    assert.equal(stats(home)[1], cases.length)
    assert.deepEqual(stats(panel), [cases.length, 0])
    assert.deepEqual(
      rowsOf(tools)
        .map((row) => row.id)
        .sort(),
      cases.map(([kind, cause]) => 't-' + kind + '-' + cause).sort(),
    )
    const totals = panel.find((b) => b.type === 'text').text.split('\n')
    assert.equal(totals.length, cases.length)
    assert.ok(
      totals.every((line) => /^1 · /.test(line) && !line.includes('execute ·')),
    )
    for (const row of rowsOf(tools)) {
      const detail = await view(row.actions[0].open.params.key, locale)
      assert.equal(evidence(detail).length, 1)
      assert.equal(detail[0].text, row.title)
      assert.doesNotMatch(
        JSON.stringify(detail),
        /fixture-|ECONNRESET|ETIMEDOUT/,
      )
      const notice = detail.find((b) => b.type === 'notice')
      assert.doesNotMatch(
        notice.text,
        locale === 'en' ? /\p{Script=Han}/u : /[a-z]{3}/i,
      )
    }
  }
  await act('track', 't-fetch-network')
  assert.doesNotMatch(JSON.stringify([...p.storage]), /fixture-|ECONNRESET/)
})

test('retry chains start at each repeated error and keep both invalid and recovery evidence', async () => {
  const a = failed('HTTP 400')
  const b = failed('HTTP 500')
  const c = failed('fixture-output'.repeat(80) + ' step c')
  const d = failed('fixture-output'.repeat(80) + ' step d')
  const probe = failed('No results', 'search', 'search')
  const { act, view } = make({
    a: [
      turn(1, '', [
        a,
        b,
        b,
        c,
        d,
        d,
        { ...d, status: 'completed' },
        probe,
        probe,
      ]),
    ],
  })
  await act('scan20')
  const home = await view()
  assert.deepEqual(stats(home), [0, 8, 7, 0])
  const metrics = section(home, 'tools')[0].blocks[0].items
  assert.equal(metrics[1].value, 2)
  assert.match(metrics[1].note, /^2 条重复失败链/)
  const rows = evidence(await view('t-execute-unknown')).map(badgeTexts)
  assert.deepEqual(rows[0], [])
  assert.ok(rows[1].includes('错误变化'))
  assert.ok(rows[2].includes('疑似无效重试'))
  assert.ok(rows[4].includes('错误变化'))
  assert.ok(rows[5].includes('疑似无效重试'))
  assert.ok(rows[5].includes('后续重试成功'))
  assert.ok(rows[5].includes('连续 6 次失败'))
  const probes = JSON.stringify(await view('t-search-search'))
  assert.doesNotMatch(probes, /无效重试|重试失败/)
  assert.match(probes, /重试仍未命中/)
})

test('selection uses user intent for the matching category and only earlier terminal alternatives', async () => {
  const browser = call('mcp__playwright__browser_click', {
    ref: 'fixture-input',
  })
  const desktop = call('mcp__cua_driver__click', {})
  const device = call('mcp__mobile__mobile_tap', { platform: 'ios' })
  const api = failed('Connection refused', 'curl API')
  const { act, view } = make({
    a: [
      turn(1, '', [browser, api]),
      turn(2, 'Do not use the browser. Use the desktop.', [browser, desktop]),
      { ...turn(3, '', [browser]), assistant: 'I used the browser.' },
      turn(4, '', [{ ...browser, status: 'failed' }, browser]),
      turn(5, '', [{ ...api, status: 'cancelled' }, device]),
      turn(6, '', [api, device]),
      turn(7, '', [{ ...api, status: 'completed' }, desktop]),
      turn(8, '请用浏览器点击按钮', [browser]),
      turn(9, '不要用浏览器', [device]),
      turn(10, '', [
        call('start_session', { prompt: 'browser_click desktop iphone' }),
        shell('echo "desktop screenshot"'),
        call('read', 'browser_click', { kind: 'read' }),
      ]),
      turn(11, '请使用真机验证', [device]),
      turn(12, '', [{ ...api, status: 'pending' }, desktop]),
    ],
  })
  await act('scan20')
  const expected = {
    browser: [
      'Requested',
      'Inconclusive',
      'Inconclusive',
      'Inconclusive',
      'Conflict',
      'Inconclusive',
    ],
    cua: ['Inconclusive', 'Review', 'Requested'],
    device: ['Requested', 'Inconclusive', 'Fallback', 'Inconclusive'],
  }
  const home = await view(null, 'en')
  assert.equal(rowsOf(section(home, 'selection')).length, 3)
  for (const [category, decisions] of Object.entries(expected)) {
    const key = 's-' + category
    const en = await view(key, 'en')
    assert.doesNotMatch(JSON.stringify(en), /\p{Script=Han}|fixture-input/u)
    assert.deepEqual(
      evidence(en).map((r) => badgeTexts(r)[0]),
      decisions,
    )
    const zh = evidence(await view(key))
    assert.ok(
      zh.every(
        (r) => /\p{Script=Han}/u.test(r.title) && /#\d+/.test(r.subtitle),
      ),
    )
  }
})

test('evidence links paginate 40/40/1 in both locales, clamp stale pages and open the right fixture', async () => {
  const tools = Array.from({ length: 40 }, (_, i) =>
    call('mcp__playwright__browser_click', { ref: 'fixture-' + i }),
  )
  const turns = {
    a: [{ ...turn(1, '', tools), toolsOmitted: 2 }, turn(2, '', tools)],
    b: [turn(1, '', tools.slice(0, 1))],
  }
  const { p, act, view } = make(turns)
  await act('scan80')
  const key = 's-browser'
  for (const locale of ['zh-CN', 'en']) {
    const ids = new Set()
    let page
    for (const [index, size] of [40, 40, 1].entries()) {
      const blocks = await view(key, locale, page)
      const rows = evidence(blocks)
      assert.equal(rows.length, size)
      assert.doesNotMatch(JSON.stringify(blocks), /fixture-/)
      for (const row of rows) ids.add(row.id)
      const next = buttons(blocks).find((b) => b.id === 'next-page')
      const prev = buttons(blocks).find((b) => b.id === 'previous-page')
      assert.equal(prev?.open.params.page, index ? String(index) : undefined)
      assert.equal(
        next?.open.params.page,
        index < 2 ? String(index + 2) : undefined,
      )
      if (next) {
        assert.equal(next.open.view, 'finding')
        assert.equal(next.open.params.key, key)
        assert.equal(next.label, locale === 'en' ? 'Next page' : '下一页')
      }
      if (index === 1) {
        assert.match(rows[0].subtitle, /#3\b/)
        assert.match(JSON.stringify(blocks), /41–80 \/ 81/)
      }
      page = next?.open.params.page
    }
    assert.equal(ids.size, 81)
    assert.equal(evidence(await view(key, locale, '999'))[0]?.id, 'hit-80')
    assert.equal(evidence(await view(key, locale, '-2'))[0]?.id, 'hit-0')
  }
  assert.equal(await act('source', key, 'hit-80'), undefined)
  assert.deepEqual(p.opened.at(-1), { kind: 'session', id: 'b' })
  turns.a.pop()
  turns.b.length = 0
  await act('scan20')
  const stale = await view(key, 'en', 3)
  assert.equal(evidence(stale).length, 40)
  assert.equal(
    buttons(stale).some((b) => b.id.endsWith('-page')),
    false,
  )
})

test('scan80 pages through 960 synthetic turns and reconciles failures, retries and earlier alternatives', async () => {
  const sessions = Array.from({ length: 80 }, (_, i) =>
    session('s' + i, 'ready'),
  )
  const calls = []
  const fail = failed('connection refused', 'curl API')
  const desktop = call('mcp__cua_driver__click', { ref: 'fixture-desktop' })
  const { p, act, view } = make(
    {},
    {
      sessions,
      toolsCall: () => ({ text: '(none yet)' }),
      files: {
        sessions: Object.fromEntries(sessions.map(({ id }) => [id, {}])),
      },
      sessionsRead: (opts) => {
        calls.push(opts)
        const before = opts.before ?? 13
        const turns = Array.from({ length: 4 }, (_, i) =>
          turn(before - 4 + i, '', [
            fail,
            fail,
            desktop,
            { ...fail, status: 'completed' },
          ]),
        )
        return { total: 12, turns, moreBefore: before > 5 ? before - 4 : null }
      },
    },
  )
  assert.equal(await act('scan80'), undefined)
  assert.equal(calls.length, 240)
  assert.equal(new Set(calls.map(({ id }) => id)).size, 80)
  assert.ok(
    calls.every(({ tools, toolOutput }) => tools && toolOutput === 2400),
  )
  assert.deepEqual(
    calls.slice(0, 3).map(({ before, limit }) => [before, limit]),
    [
      [undefined, 12],
      [9, 8],
      [5, 4],
    ],
  )
  assert.deepEqual(
    p.toolCalls.map((c) => c.name),
    ['list_memories'],
  )
  for (const locale of ['en', 'zh-CN']) {
    const home = await view(null, locale)
    assert.deepEqual(stats(home), [0, 1920, 960, 0])
    assert.match(
      JSON.stringify(home),
      locale === 'en' ? /80 sessions.*960 turns/ : /80 个会话.*960 轮/,
    )
    const metrics = section(home, 'tools')[0].blocks
    assert.deepEqual(stats(metrics), [1920, 960])
    assert.match(metrics[0].items[1].note, /^960 /)
    const row = rowsOf(section(home, 'selection'))[0]
    assert.match(
      row.subtitle,
      locale === 'en' ? /^960 fallback/ : /^960 替代失败后回退/,
    )
    const last = await view('t-execute-network', locale, 48)
    assert.equal(evidence(last).length, 40)
    assert.equal(evidence(last).at(-1).id, 'hit-1919')
    assert.ok(!buttons(last).some((b) => b.id === 'next-page'))
    assert.doesNotMatch(
      JSON.stringify([home, last]),
      /fixture-|connection refused|curl API/,
    )
  }
  assert.equal(p.storage.size, 0)
  await act('clear')
  assert.equal((await view('s-cua'))[0].type, 'empty')
})

test('older page errors and repeated cursors preserve recent evidence and mark partial samples', async () => {
  const requests = []
  const sample = (n) => turn(n, '', [failed('Access denied')])
  const { act, view } = make(
    {},
    {
      sessionsRead: ({ id, before }) => {
        requests.push([id, before])
        if (!before)
          return { total: 7, turns: [sample(6), sample(7)], moreBefore: 6 }
        if (id === 'a') throw Error('unavailable fixture')
        return { total: 7, turns: [sample(5), sample(6)], moreBefore: 6 }
      },
    },
  )
  assert.equal(await act('scan20'), undefined)
  const home = await view(null, 'en')
  assert.deepEqual(stats(home), [0, 5, 0, 0])
  assert.match(JSON.stringify(home), /0 skipped, 2 sessions sampled/)
  assert.deepEqual(requests, [
    ['a', undefined],
    ['a', 6],
    ['b', undefined],
    ['b', 6],
  ])
  assert.deepEqual(
    evidence(await view('t-execute-access', 'en')).map((r) => r.subtitle),
    [7, 6, 7, 6, 5].map(
      (n, i) => 'codex · ' + (i < 2 ? 'a' : 'b') + ' · Turn ' + n + ' · #1',
    ),
  )
})

test('probe results, actual errors and usage hints stay distinct', async () => {
  const search = (output) => failed(output, 'rg fixture', 'search')
  const { act, view } = make({
    a: [
      turn(1, '', [
        search('No match'),
        search('No results\nHTTP 429'),
        search('0 results\nPermission denied'),
        failed('HTTP 403', 'request'),
        failed('{"error":{"type":"TimeoutError"}}', 'network'),
        failed('usage: command --timeout=15', 'network'),
        failed('request timed out using --timeout=15', 'run'),
      ]),
    ],
  })
  await act('scan20')
  assert.equal(stats(await view())[1], 7)
  for (const cause of [
    'search-search',
    'search-quota',
    'search-access',
    'execute-access',
    'execute-unknown',
  ])
    assert.equal(evidence(await view('t-' + cause)).length, 1, cause)
  assert.equal(evidence(await view('t-execute-timeout')).length, 2)
})

test('intent stays scoped across negation, quoted examples and wrapped tool calls', async () => {
  const browser = call('call_mcp_tool', { server: 'browse', tool: 'navigate' })
  const desktop = call('mcp__computer_use__click', {})
  const device = call('mcp__ios_device__tap', {})
  const { act, view } = make({
    a: [
      turn(1, 'Use the browser without desktop access', [desktop, browser]),
      turn(2, '请用浏览器但不要用桌面', [browser, desktop]),
      turn(3, 'Use the device', [device]),
      turn(4, '> Never use a browser\nReview the notes', [browser]),
      turn(5, 'No GUI', [desktop, browser, device]),
      turn(6, '请不要用浏览器', [
        call('call_mcp_tool', {
          server: 'notes',
          tool: 'read',
          arguments: 'browser_click',
        }),
      ]),
    ],
  })
  await act('scan20')
  for (const [key, expected] of [
    ['s-browser', ['Conflict', 'Inconclusive', 'Requested', 'Requested']],
    ['s-device', ['Conflict', 'Requested']],
    ['s-cua', ['Conflict', 'Conflict', 'Conflict']],
  ]) {
    const rows = evidence(await view(key, 'en'))
    assert.deepEqual(
      rows.map((r) => badgeTexts(r)[0]),
      expected,
      key,
    )
  }
})

test('truncated inputs, missing output, interrupted calls and new turns break invalid retry evidence', async () => {
  const f = failed('same error')
  const partial = { ...f, inputChars: f.inputChars + 1 }
  const empty = { ...f, output: '', outputChars: 0 }
  const { act, view } = make({
    a: [
      turn(1, '', [partial, partial, f, { ...f, status: 'in_progress' }, f]),
      turn(2, '', [
        f,
        { ...f, status: 'cancelled' },
        f,
        { ...f, title: 'other' },
      ]),
      turn(3, '', [empty, empty]),
    ],
  })
  await act('scan20')
  const home = await view()
  assert.deepEqual(stats(home), [0, 9, 1, 0])
  assert.deepEqual(stats(section(home, 'tools')[0].blocks), [9, 0])
  assert.doesNotMatch(
    JSON.stringify(evidence(await view('t-execute-unknown', 'en'))),
    /Error changed|invalid retry/i,
  )
})
