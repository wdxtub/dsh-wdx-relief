import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createRecapHistory } from '../src/recapHistory.js'

function store() {
  const dir = mkdtempSync(join(tmpdir(), 'wdx-recap-'))
  return { dir, history: createRecapHistory({ file: join(dir, 'recaps.json') }) }
}

test('history keeps one entry per session and seq, newest first', () => {
  const { dir, history } = store()
  assert.equal(history.append({ sessionId: 's1', seq: 1, summary: '第一条', user: 'a', kind: 'answered' }), true)
  assert.equal(history.append({ sessionId: 's1', seq: 1, summary: '重复', user: 'a' }), false)
  assert.equal(history.append({ sessionId: 's1', seq: 2, summary: '第二条' }), true)
  assert.equal(history.append({ sessionId: 's2', seq: 1, summary: '别的会话' }), true)

  const items = history.list('s1')
  assert.deepEqual(items.map((item) => item.summary), ['第二条', '第一条'])
  assert.equal(history.list('s2').length, 1)
  assert.deepEqual(history.list('missing'), [])

  const saved = JSON.parse(readFileSync(join(dir, 'recaps.json'), 'utf8'))
  assert.equal(saved.version, 2)
  assert.equal(saved.entries.length, 3)
})

test('history skips a repeated summary for the same session', () => {
  const { history } = store()
  assert.equal(history.append({ sessionId: 's1', seq: 1, summary: '同一行' }), true)
  assert.equal(history.append({ sessionId: 's1', seq: 2, summary: '同一行' }), false)
  assert.equal(history.append({ sessionId: 's1', seq: 3, summary: '换了一行' }), true)
  assert.equal(history.list('s1').length, 2)
})

test('history survives a reload and caps its size', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wdx-recap-'))
  const file = join(dir, 'recaps.json')
  const first = createRecapHistory({ file, maxEntries: 3 })
  for (let seq = 1; seq <= 5; seq += 1) first.append({ sessionId: 's1', seq, summary: `第 ${seq} 条` })

  const reopened = createRecapHistory({ file, maxEntries: 3 })
  assert.deepEqual(reopened.list('s1').map((item) => item.summary), ['第 5 条', '第 4 条', '第 3 条'])
})

test('history rejects malformed entries and keeps sessions separate', () => {
  const { history } = store()
  assert.equal(history.append(null), false)
  assert.equal(history.append({ summary: '没有会话' }), false)
  history.append({ sessionId: 's1', seq: 1, summary: '要保留' })
  history.append({ sessionId: 's2', seq: 1, summary: '也保留' })
  assert.equal(history.list('s1').length, 1)
  assert.equal(history.list('s2').length, 1)
  assert.deepEqual(history.list('missing'), [])
})

test('progress entries dedupe by turn and bucket and coexist with summaries', () => {
  const { dir, history } = store()
  assert.equal(history.append({ sessionId: 's1', seq: 1, summary: '第一条', kind: 'answered' }), true)
  assert.equal(history.append({
    sessionId: 's1', seq: 1, kind: 'progress', turn: 2, bucket: 1, status: 'stalled',
    summary: '第 2 轮 · 运行 job_output · 等待 10 分', activity: '运行 job_output…',
    elapsedMs: 700000, silenceMs: 600000, steps: 2,
  }), true)
  assert.equal(history.append({
    sessionId: 's1', seq: 1, kind: 'progress', turn: 2, bucket: 1,
    summary: '重复的 10 分钟', elapsedMs: 1, silenceMs: 1, steps: 0,
  }), false)
  assert.equal(history.append({
    sessionId: 's1', seq: 1, kind: 'progress', turn: 2, bucket: 2,
    summary: '第 2 轮 · 运行 job_output · 等待 20 分', elapsedMs: 1300000, silenceMs: 1200000, steps: 2,
  }), true)
  // 进度记录和摘要共用 seq 编号，但不会互相挡住。
  assert.equal(history.append({ sessionId: 's1', seq: 2, summary: '同一轮的摘要', kind: 'answered' }), true)

  const items = history.list('s1')
  assert.deepEqual(items.map((item) => item.summary), ['同一轮的摘要', '第 2 轮 · 运行 job_output · 等待 20 分', '第 2 轮 · 运行 job_output · 等待 10 分', '第一条'])
  const progress = items.filter((item) => item.kind === 'progress')
  assert.equal(progress.length, 2)
  assert.equal(progress[0].bucket, 2)
  assert.equal(progress[0].status, 'stalled')
  assert.equal(progress[0].silenceMs, 1200000)
  assert.equal(progress[0].steps, 2)

  const reopened = createRecapHistory({ file: join(dir, 'recaps.json') })
  assert.equal(reopened.list('s1').filter((item) => item.kind === 'progress').length, 2)
})

test('a Host fallback progress entry keeps its source flag and stays off the model', () => {
  const { history } = store()
  assert.equal(history.append({
    sessionId: 's1', seq: 1, kind: 'progress', turn: 2, bucket: 3, anchor: 1700000000000,
    summary: '还在推进：跑命令', generated: false, host: true,
  }), true)
  const item = history.list('s1')[0]
  assert.equal(item.host, true)
  assert.equal(item.generated, false)
  assert.equal(item.bucket, 3)
  assert.equal(item.anchor, 1700000000000)
})

test('progress entries require a turn, bucket and summary', () => {
  const { history } = store()
  assert.equal(history.append({ sessionId: 's1', kind: 'progress', bucket: 1, summary: 'x' }), false)
  assert.equal(history.append({ sessionId: 's1', kind: 'progress', turn: 2, summary: 'x' }), false)
  assert.equal(history.append({ sessionId: 's1', kind: 'progress', turn: 2, bucket: 1, summary: '   ' }), false)
})

test('progress entries in a later silence episode are kept', () => {
  const { history } = store()
  const base = { sessionId: 's1', kind: 'progress', turn: 2, bucket: 1, summary: '第 2 轮 · 等待 10 分' }
  assert.equal(history.append({ ...base, anchor: 1000 }), true)
  assert.equal(history.append({ ...base, anchor: 1000 }), false)
  assert.equal(history.append({ ...base, anchor: 5000 }), true)
  assert.equal(history.list('s1').length, 2)
  assert.deepEqual(history.list('s1').map((item) => item.anchor).sort(), [1000, 5000])
})

test('list returns every stored entry for a session, not a hidden 80-entry slice', () => {
  const { history } = store()
  for (let turn = 1; turn <= 90; turn += 1) {
    assert.equal(history.append({ sessionId: 's1', seq: turn, turn, summary: `第 ${turn} 条` }), true)
  }
  assert.equal(history.list('s1').length, 90)
  assert.equal(history.list('s1')[0].turn, 90)
})

test('a local fallback summary is stored and replaced by a later real summary', () => {
  const { history } = store()
  assert.equal(history.append({ sessionId: 's1', seq: 1, turn: 1, kind: 'waiting', summary: '本地兜底', degraded: true }), true)
  assert.equal(history.list('s1').length, 1)
  assert.equal(history.list('s1')[0].degraded, true)

  // 模型恢复后，同轮的真摘要替换本地兜底，而不是被「每轮一条」规则挡住。
  assert.equal(history.append({ sessionId: 's1', seq: 2, turn: 1, kind: 'answered', summary: '模型摘要', degraded: false }), true)
  assert.equal(history.list('s1').length, 1)
  assert.equal(history.list('s1')[0].summary, '模型摘要')
  assert.equal(history.list('s1')[0].degraded, false)

  // 真摘要已经有了一条，后面的兜底不能反过来覆盖它。
  assert.equal(history.append({ sessionId: 's1', seq: 3, turn: 1, summary: '再一次兜底', degraded: true }), false)
})

test('compression-miscounted turns are repaired to stay increasing over time', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wdx-recap-'))
  const file = join(dir, 'recaps.json')
  const first = createRecapHistory({ file })
  first.append({ sessionId: 's1', seq: 1, turn: 44, kind: 'answered', summary: '第 44 轮', at: 1000 })
  // 上下文压缩后 countUserTurns 从 44 掉到 13，摘要被记成第 13 轮。
  first.append({ sessionId: 's1', seq: 2, turn: 13, kind: 'answered', summary: '压缩后的摘要', at: 2000 })
  first.append({ sessionId: 's1', seq: 3, kind: 'progress', turn: 46, bucket: 1, anchor: 900, summary: '第 46 轮进度', at: 3000 })
  // 延迟到达的进度条目不改标签：它的 turn 来自事件，是可信的。
  first.append({ sessionId: 's1', seq: 4, kind: 'progress', turn: 44, bucket: 2, anchor: 900, summary: '延迟的进度', at: 4000 })

  const reopened = createRecapHistory({ file })
  const items = reopened.list('s1')
  const summary = items.find((item) => item.summary === '压缩后的摘要')
  assert.equal(summary.turn, 45)
  // 时间上更早的 44 和更晚的 46 保持不变。
  assert.equal(items.find((item) => item.summary === '第 44 轮').turn, 44)
  assert.equal(items.find((item) => item.summary === '第 46 轮进度').turn, 46)
  assert.equal(items.find((item) => item.summary === '延迟的进度').turn, 44)
})

test('legacy job progress spanning turns is regrouped under the first turn', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wdx-recap-'))
  const file = join(dir, 'recaps.json')
  const first = createRecapHistory({ file })
  const anchor = 1795479188145
  // 0.9.3 的任务进度没有 jobId，只留下 activity 文案和任务起点。
  first.append({ sessionId: 's1', seq: 1, kind: 'progress', turn: 44, bucket: 1, anchor, summary: '第一条', activity: '后台任务 1 个运行中', at: 1000 })
  first.append({ sessionId: 's1', seq: 2, kind: 'progress', turn: 46, bucket: 2, anchor, summary: '第二条', activity: '后台任务 1 个运行中', at: 2000 })
  first.append({ sessionId: 's1', seq: 3, kind: 'progress', turn: 47, bucket: 3, anchor, summary: '第三条', activity: '后台任务 1 个运行中', at: 3000 })

  const reopened = createRecapHistory({ file })
  const items = reopened.list('s1')
  assert.deepEqual([...items.map((item) => item.turn)], [44, 44, 44])
  assert.equal(items.every((item) => item.jobGrouped === true), true)
  // 合成稳定的 jobId，客户端据此把旧条目和新条目放进同一个「后台任务」组。
  assert.equal(items.every((item) => item.jobId === 'legacy-1795479188145'), true)
})

test('jobTurnFor reuses the first turn and keeps the original goal', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wdx-recap-'))
  const history = createRecapHistory({ file: join(dir, 'recaps.json') })
  const anchor = 1795479188145
  assert.equal(history.append({
    sessionId: 's1', seq: 1, kind: 'progress', turn: 44, bucket: 1, anchor, jobId: 'bash-1',
    jobName: 'bash 任务', jobGoal: '把两个人群补齐', summary: '起点', activity: '后台任务 1 个运行中', at: 1000,
  }), true)
  assert.equal(history.append({
    sessionId: 's1', seq: 2, kind: 'progress', turn: 50, bucket: 2, anchor, jobId: 'bash-1',
    jobName: 'bash 任务', jobGoal: '后来的一轮要求', summary: '后来', activity: '后台任务 1 个运行中', at: 2000,
  }), true)

  assert.equal(history.jobTurnFor('s1', anchor), 44)
  assert.equal(history.jobGoalFor('s1', anchor), '把两个人群补齐')
  // 真实 jobId 到来后，旧条目统一改名，同一个任务只留一组。
  assert.equal(history.jobTurnFor('s1', anchor, 'bash-real-1'), 44)
  assert.deepEqual([...new Set(history.list('s1').map((item) => item.jobId))], ['bash-real-1'])
  // 两个条目都收拢到 44，后续刷新不会再按 50 分到另一组。
  assert.deepEqual([...history.list('s1').map((item) => item.turn)], [44, 44])
})

test('history keeps at most one summary per turn, even when the text repeats', () => {
  const { history } = store()
  assert.equal(history.append({ sessionId: 's1', seq: 1, turn: 1, summary: '同一行' }), true)
  assert.equal(history.append({ sessionId: 's1', seq: 1, turn: 1, summary: '同一行重写' }), false)
  assert.equal(history.append({ sessionId: 's1', seq: 2, turn: 2, summary: '同一行' }), true)
  assert.equal(history.append({ sessionId: 's1', seq: 3, turn: 3, summary: '换一行' }), true)
  assert.deepEqual([...history.list('s1').map((item) => item.turn)], [3, 2, 1])
})

test('event-sourced turn numbers are not renumbered by later writes', () => {
  const { dir, history } = store()
  // 第 2 轮的摘要先写完，第 1 轮的慢请求后到：两个轮次都来自事件，是可靠编号。
  assert.equal(history.append({ sessionId: 's1', seq: 10, turn: 2, kind: 'answered', summary: '第 2 轮', turnSource: 'event', at: 1000 }), true)
  assert.equal(history.append({ sessionId: 's1', seq: 20, turn: 1, kind: 'answered', summary: '第 1 轮慢回来', turnSource: 'event', at: 2000 }), true)
  const reopened = createRecapHistory({ file: join(dir, 'recaps.json') })
  const late = reopened.list('s1').find((item) => item.summary === '第 1 轮慢回来')
  assert.equal(late.turn, 1)
})

test('legacy inflated turn numbers are repaired from the session log', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wdx-recap-'))
  const file = join(dir, 'recaps.json')
  const first = createRecapHistory({ file })
  // 旧版本把摘要记成了 196/194/192，真实会话只有 3 轮（seq 落在 108/207/476）。
  first.append({ sessionId: 's1', seq: 108, turn: 192, kind: 'answered', summary: '第一轮', at: 1000 })
  first.append({ sessionId: 's1', seq: 207, turn: 194, kind: 'answered', summary: '第二轮', at: 2000 })
  first.append({ sessionId: 's1', seq: 476, turn: 196, kind: 'answered', summary: '第三轮', at: 3000 })
  // 一个任务起点轮次故意挂旧编号，不能被改。
  first.append({
    sessionId: 's1', seq: 476, kind: 'progress', turn: 196, bucket: 1, anchor: 900,
    jobId: 'bash-1', summary: '任务进度', at: 3500,
  })

  const turns = { 108: 1, 207: 2, 476: 3 }
  const reopened = createRecapHistory({ file, turnAtSeq: (sessionId, seq) => (sessionId === 's1' ? (turns[seq] || 0) : 0) })
  const items = reopened.list('s1')
  assert.deepEqual(
    [...items.filter((item) => item.kind !== 'progress').map((item) => item.turn)].sort((a, b) => a - b),
    [1, 2, 3],
  )
  // 任务条目保持任务起点的轮次。
  assert.equal(items.find((item) => item.jobId === 'bash-1').turn, 196)

  // 修正结果已经落盘，下一次不带日志也能看到真实轮次。
  const plain = createRecapHistory({ file })
  assert.deepEqual(
    [...plain.list('s1').filter((item) => item.kind !== 'progress').map((item) => item.turn)].sort((a, b) => a - b),
    [1, 2, 3],
  )
})

test('turn repair only lowers numbers, never raises them', () => {
  const { dir, history } = store()
  history.append({ sessionId: 's1', seq: 2, turn: 1, kind: 'answered', summary: '压缩后的低编号', at: 1000 })
  const reopened = createRecapHistory({ file: join(dir, 'recaps.json'), turnAtSeq: () => 3 })
  assert.equal(reopened.list('s1')[0].turn, 1)
})

test('a turn jump in another session no longer inflates this session', () => {
  const { dir, history } = store()
  // s2 里留着旧版本的大编号 196。
  history.append({ sessionId: 's2', seq: 1, turn: 196, kind: 'answered', summary: '旧会话', at: 1000 })
  // s1 的真实轮次只有 1、2；读取时不能因为 s2 的 196 被顶到 197。
  history.append({ sessionId: 's1', seq: 1, turn: 1, kind: 'answered', summary: '第一轮', at: 2000 })
  history.append({ sessionId: 's1', seq: 2, turn: 2, kind: 'answered', summary: '第二轮', at: 3000 })

  const reopened = createRecapHistory({ file: join(dir, 'recaps.json') })
  assert.deepEqual([...reopened.list('s1').map((item) => item.turn)], [2, 1])
})

test('a model progress entry replaces a Host local entry for the same bucket', () => {
  const history = createRecapHistory({ file: join(mkdtempSync(join(tmpdir(), 'wdx-history-')), 'recaps.json') })
  const base = {
    sessionId: 's1', seq: 2, kind: 'progress', turn: 4, bucket: 2, anchor: 900,
    status: 'stalled', summary: 'Host 本地摘要', activity: '读文件',
    elapsedMs: 600000, silenceMs: 1200000, steps: 2, windowMs: 600000,
    windowFromMs: 1200000, windowToMs: 1800000, turnStartedAt: 900,
    generated: false, host: true, at: 1500000,
  }
  assert.equal(history.append(base), true)
  const upgraded = { ...base, summary: '模型写出的进展', generated: true, host: false, at: 1600000 }
  assert.equal(history.append(upgraded), true)
  const items = history.list('s1')
  assert.equal(items.length, 1, 'same bucket keeps exactly one entry')
  assert.equal(items[0].summary, '模型写出的进展')
  assert.equal(items[0].generated, true)
  assert.equal(items[0].host, false)
  // A later Host local retry must not downgrade the model version.
  assert.equal(history.append(base), false)
  assert.equal(history.list('s1')[0].summary, '模型写出的进展')
})

test('an unreadable history is preserved before a new one is written', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wdx-recap-corrupt-'))
  const file = join(dir, 'recaps.json')
  writeFileSync(file, '{"version":2,"entries":[', 'utf8')
  const history = createRecapHistory({ file })
  assert.deepEqual(history.list('s1'), [])
  const backups = readdirSync(dir).filter((name) => name.startsWith('recaps.json.corrupt-'))
  assert.equal(backups.length, 1)
  assert.match(readFileSync(join(dir, backups[0]), 'utf8'), /entries/)
  assert.equal(history.append({ sessionId: 's1', seq: 3, turn: 1, kind: 'answered', summary: '新的摘要', at: 1 }), true)
  const now = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(now.entries.length, 1)
})

test('append reports failure when the history cannot be written', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wdx-recap-ro-'))
  const file = join(dir, 'recaps.json')
  const history = createRecapHistory({ file })
  assert.equal(history.append({ sessionId: 's1', seq: 1, turn: 1, kind: 'answered', summary: '第一轮', at: 1 }), true)
  chmodSync(dir, 0o555)
  try {
    assert.equal(history.append({ sessionId: 's1', seq: 2, turn: 2, kind: 'answered', summary: '第二轮', at: 2 }), false)
  } finally {
    chmodSync(dir, 0o755)
  }
  // 失败不改变内存里的旧快照。
  assert.deepEqual(history.list('s1').map((item) => item.summary), ['第一轮'])
})

test('per-session and degraded retention keep recent real entries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wdx-recap-cap-'))
  const file = join(dir, 'recaps.json')
  const history = createRecapHistory({ file, maxEntries: 10, maxPerSession: 2 })
  assert.equal(history.append({ sessionId: 's1', seq: 1, turn: 1, kind: 'answered', summary: '一', at: 1 }), true)
  assert.equal(history.append({ sessionId: 's1', seq: 2, turn: 2, kind: 'answered', summary: '二', at: 2 }), true)
  assert.equal(history.append({ sessionId: 's1', seq: 3, turn: 3, kind: 'answered', summary: '三', at: 3 }), true)
  assert.deepEqual(history.list('s1').map((item) => item.summary), ['三', '二'])

  const degraded = createRecapHistory({ file: join(dir, 'degraded.json'), maxEntries: 2, maxPerSession: 10 })
  degraded.append({ sessionId: 's1', seq: 1, turn: 1, kind: 'answered', summary: '真一', at: 1 })
  degraded.append({ sessionId: 's1', seq: 2, turn: 2, kind: 'answered', summary: '本地兜底', degraded: true, at: 2 })
  degraded.append({ sessionId: 's1', seq: 3, turn: 3, kind: 'answered', summary: '真三', at: 3 })
  assert.deepEqual(degraded.list('s1').map((item) => item.summary), ['真三', '真一'])
})

test('a stale instance merges disk entries instead of overwriting them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'wdx-recap-merge-'))
  const file = join(dir, 'recaps.json')
  const first = createRecapHistory({ file })
  assert.equal(first.append({ sessionId: 's1', seq: 1, turn: 1, kind: 'answered', summary: '一', at: 1 }), true)
  // 另一个实例/进程写下第二轮。
  const disk = JSON.parse(readFileSync(file, 'utf8'))
  disk.entries.push({ sessionId: 's1', seq: 2, turn: 2, kind: 'answered', summary: '外来二', at: 2 })
  writeFileSync(file, JSON.stringify(disk))
  // 这个实例只知道第一轮；append 后不能让外来的第二轮消失。
  assert.equal(first.append({ sessionId: 's1', seq: 3, turn: 3, kind: 'answered', summary: '三', at: 3 }), true)
  const reopened = createRecapHistory({ file })
  assert.deepEqual(reopened.list('s1').map((item) => item.summary), ['三', '外来二', '一'])
  first.dispose()
  assert.equal(first.append({ sessionId: 's1', seq: 4, turn: 4, kind: 'answered', summary: '四', at: 4 }), false)
})
