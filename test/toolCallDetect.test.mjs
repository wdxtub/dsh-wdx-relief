import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_CONFIG,
  buildArgumentRecoveryMessage,
  buildCorrectionMessage,
  buildDenyReason,
  mergeConfig,
  scanArgumentFailure,
  scanAssistantText,
  scanToolArguments,
  scanToolResult,
} from '../src/toolCallDetect.js'

// Fixture builders keep the samples readable; these are ordinary strings here.
const invoke = '<invoke name="write">'
const invokeEnd = '</invoke>'
const param = '<parameter name="content">'
const paramEnd = '</parameter>'
const toolCall = '<tool_call>'
const toolCallEnd = '</tool_call>'
const functionOpen = '<function=read>'
const functionEnd = '</function>'
const parameterShort = '<parameter=path>'
const parameterShortEnd = '</parameter>'

const NO_CALLS = { hasToolCalls: false, toolCallCount: 0 }

function codes(scan) {
  return scan.findings.map((finding) => finding.code)
}

test('mergeConfig keeps defaults and accepts only valid values', () => {
  const base = mergeConfig(undefined)
  assert.equal(base.enabled, DEFAULT_CONFIG.enabled)
  assert.equal(base.maxLines, DEFAULT_CONFIG.maxLines)
  assert.equal(base.lang, 'zh')

  const merged = mergeConfig({ maxLines: 40, lang: 'en', endSequenceRepeats: 0, unknown: 1 })
  assert.equal(merged.maxLines, 40)
  assert.equal(merged.lang, 'en')
  // M8's switch is a plain boolean: absent keeps the default, false turns it off.
  assert.equal(base.recoverArguments, true)
  assert.equal(mergeConfig({ recoverArguments: false }).recoverArguments, false)
  assert.equal(mergeConfig({ recoverArguments: 'no' }).recoverArguments, true)
  // 0 is below the numeric minimum and must fall back to the default.
  assert.equal(merged.endSequenceRepeats, DEFAULT_CONFIG.endSequenceRepeats)
  assert.equal('unknown' in merged, false)
})

test('detects the strata <tool_call> leak that ends the turn silently', () => {
  const text = `已完成，用时1分18秒\n${toolCall} ${functionOpen} ${parameterShort} src/sync.js ${parameterShortEnd} ${functionEnd} ${toolCallEnd}`
  const scan = scanAssistantText(text, mergeConfig({}), NO_CALLS)
  assert.equal(scan.damaged, true)
  assert.equal(scan.silentFailure, true)
  assert.ok(codes(scan).includes('MARKUP_LEAKED_AS_TEXT'))
})

test('detects a JSON-bodied <tool_call> envelope', () => {
  const text = `好的，我来读文件。\n${toolCall}{"name":"read","arguments":{"path":"src/sync.js"}}${toolCallEnd}`
  const scan = scanAssistantText(text, mergeConfig({}), NO_CALLS)
  assert.equal(scan.damaged, true)
  assert.equal(scan.silentFailure, true)
})

test('a leaked canonical envelope with prose is damaged, without prose still flagged at head', () => {
  const prose = `已经写好了，下面是参数。\n${invoke}\n${param}<div class="banner">正文</div>${paramEnd}\n${invokeEnd}\n以上。`
  const proseScan = scanAssistantText(prose, mergeConfig({}), NO_CALLS)
  assert.equal(proseScan.damaged, true)
  assert.ok(codes(proseScan).includes('MARKUP_LEAKED_AS_TEXT'))

  const bare = `${invoke}${param}x${paramEnd}${invokeEnd}`
  const bareScan = scanAssistantText(bare, mergeConfig({}), NO_CALLS)
  assert.equal(bareScan.damaged, true)
})

test('healthy long content and ordinary HTML stay undamaged', () => {
  const cases = [
    '已经完成，用时 1 分 18 秒。下面我继续处理下一个文件。',
    '这里演示一下 HTML：<div class="a"><p>hi</p></div>，然后结束。',
    'const x = 1\n'.repeat(120),
    '| a | b |\n| --- | --- |\n| 1 | 2 |',
    `<html>\n${'<div class="x">内容</div>'}\n</html>`,
  ]
  for (const text of cases) {
    const scan = scanAssistantText(text, mergeConfig({}), NO_CALLS)
    assert.equal(scan.damaged, false, text.slice(0, 40))
    assert.equal(scan.silentFailure, false)
  }
})

test('damage with a real tool call in the same step is not a silent failure', () => {
  const message = {
    role: 'assistant',
    content: [
      { type: 'text', text: `已完成，用时1分18秒\n${toolCall}${functionOpen}${parameterShort} src/sync.js ${parameterShortEnd}${functionEnd}${toolCallEnd}` },
      { type: 'tool-call', id: 'call-1', name: 'read', arguments: { path: 'src/sync.js' } },
    ],
  }
  let text = ''
  let toolCallCount = 0
  for (const block of message.content) {
    if (block.type === 'text') text += block.text
    else if (block.type === 'tool-call') toolCallCount += 1
  }
  const scan = scanAssistantText(text, mergeConfig({}), { hasToolCalls: toolCallCount > 0, toolCallCount })
  assert.equal(scan.damaged, true)
  assert.equal(scan.silentFailure, false)
})

test('scanToolArguments denies only large structurally damaged leaves', () => {
  const long = `${invoke}${param}${'x'.repeat(2500)}${paramEnd}${invokeEnd}${invokeEnd}`
  const denied = scanToolArguments('write', { content: long }, mergeConfig({}))
  assert.equal(denied.action, 'deny')
  assert.ok(denied.reason.includes('未执行'))

  const short = `${invoke}${param}x${paramEnd}${invokeEnd}${invokeEnd}`
  const flagged = scanToolArguments('write', { content: short }, mergeConfig({}))
  assert.notEqual(flagged.action, 'deny')

  const healthy = scanToolArguments('write', { content: 'x'.repeat(500) }, mergeConfig({}))
  assert.equal(healthy.action, 'ok')
})

test('scanToolResult reports explicit no-op evidence for write-like tools only', () => {
  const config = mergeConfig({})
  const suspicious = scanToolResult('write_file', { path: 'a.txt', content: 'x'.repeat(40) }, { isError: false, value: { written: 0 } }, config)
  assert.equal(suspicious.suspicious, true)
  assert.ok(suspicious.reason.length > 0)

  const reader = scanToolResult('read', { path: 'a.txt' }, { isError: false, value: { written: 0 } }, config)
  assert.equal(reader.suspicious, false)

  const error = scanToolResult('write_file', { content: 'x'.repeat(40) }, { isError: true, value: { written: 0 } }, config)
  assert.equal(error.suspicious, false)
})

test('correction and deny text switch language', () => {
  const findings = [{ code: 'MARKUP_LEAKED_AS_TEXT', severity: 'error' }]
  assert.ok(buildCorrectionMessage(findings, mergeConfig({ lang: 'zh' })).length > 0)
  const en = buildCorrectionMessage(findings, mergeConfig({ lang: 'en' }))
  assert.match(en, /Structure check failed/)
  const zhDeny = buildDenyReason(findings, mergeConfig({ lang: 'zh' }))
  assert.match(zhDeny, /本次未执行/)
})

/* ------------------------------------------------------------------ */
/* M8 — malformed tool-argument JSON                                  */
/* ------------------------------------------------------------------ */

function malformedArgumentFailure(tool = 'bash') {
  return {
    code: 'MALFORMED_RESPONSE',
    message:
      `Tool call "${tool}": Unterminated string in JSON at position 593 (line 1 column 594)\n\n` +
      'Received arguments:\n{"description":"Replace reading view","command":"cd /Users/a; python3 - <<\'EOF\'\\np=\'Home.base\'"}',
  }
}

test('M8 recognises only the tool-argument malformed-response shape', () => {
  const scan = scanArgumentFailure(malformedArgumentFailure())
  assert.equal(scan.damaged, true)
  assert.equal(scan.toolName, 'bash')
  assert.match(scan.detail, /Unterminated string in JSON/)
  // The raw argument payload must never travel into the correction.
  assert.equal(scan.detail.includes('Received arguments'), false)
  assert.equal(scan.detail.includes('python3'), false)

  // Transport / framing failures keep their own recovery policy.
  assert.equal(scanArgumentFailure({ code: 'MALFORMED_RESPONSE', message: 'DeepSeek Messages SSE contains invalid JSON' }).damaged, false)
  assert.equal(scanArgumentFailure({ code: 'RATE_LIMIT', message: 'Tool call "bash": bad JSON' }).damaged, false)
  // A tool-call failure without a JSON parser detail is not this shape either.
  assert.equal(scanArgumentFailure({ code: 'MALFORMED_RESPONSE', message: 'Tool call "bash": upstream timeout' }).damaged, false)
  assert.equal(scanArgumentFailure(null).damaged, false)
  assert.equal(scanArgumentFailure(undefined).damaged, false)
  assert.equal(scanArgumentFailure({}).damaged, false)
})

test('M8 never throws on hostile failure payloads', () => {
  const hostile = {
    code: 'MALFORMED_RESPONSE',
    get message() {
      throw new Error('boom')
    },
  }
  assert.deepEqual(scanArgumentFailure(hostile), { damaged: false, toolName: '', detail: '' })
  const big = {
    code: 'MALFORMED_RESPONSE',
    message: 'Tool call "' + 'x'.repeat(100) + '": Unexpected token in JSON at position 1',
  }
  assert.equal(scanArgumentFailure(big).detail.length <= 200, true)
})

test('M8 correction names the tool and escalates on a second attempt', () => {
  const first = buildArgumentRecoveryMessage(malformedArgumentFailure(), mergeConfig({}), 1)
  assert.match(first, /自动重发/)
  assert.match(first, /bash/)
  assert.match(first, /不是合法 JSON/)
  assert.match(first, /≤ 40 行/)
  assert.equal(first.includes('Received arguments'), false)

  const second = buildArgumentRecoveryMessage(malformedArgumentFailure(), mergeConfig({ lang: 'en' }), 2)
  assert.match(second, /second failure/)
  assert.match(second, /<= 20 lines/)

  assert.equal(buildArgumentRecoveryMessage(malformedArgumentFailure(), mergeConfig({}), 1).length > 0, true)
  assert.equal(buildArgumentRecoveryMessage({ code: 'RATE_LIMIT', message: 'x' }, mergeConfig({}), 1), '')
})
