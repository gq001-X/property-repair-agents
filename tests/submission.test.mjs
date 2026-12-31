import { sampleRecords } from '../completion.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { intake, advance, auditReport } from '../core.mjs'
import { demo } from '../demo.mjs'
import { agentNames } from '../board.mjs'
import { NOTICE_TEMPLATE_VERSION, NOTICE_TEMPLATES } from '../skills/notice-template-validator/index.mjs'
import { PRIORITY_RULES } from '../skills/emergency-triage-matcher/index.mjs'
import { urgentCases, ordinaryCases, boundaryCases } from './case12.samples.mjs'
import { summarizeAuthors } from '../tools/verify-authors.mjs'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('九阶段草稿与模板版本同步到课件', () => {
  const doc = read('doc/住户告知话术模板.md')
  assert.ok(doc.includes('模板版本 ' + NOTICE_TEMPLATE_VERSION))
  for (const [stage, draft] of Object.entries(NOTICE_TEMPLATES)) {
    assert.ok(doc.includes('| ' + stage + ' | ' + draft + ' |'), stage)
  }
})

test('清单中的响应时限、预警样本、路由结论与程序一致', () => {
  const priority = read('doc/急修清单与响应时限表.md')
  const boundary = read('doc/边界模糊报修用例集.md')
  for (const rule of PRIORITY_RULES) {
    const row = priority.split('\n').find(x => x.startsWith('| ' + rule.id + ' |'))
    assert.ok(row?.includes('| ' + rule.level + ' | ' + rule.responseTime + ' |'), rule.id)
  }
  for (const [text, rule] of urgentCases) assert.ok(priority.includes('| ' + text + ' | ' + rule + ' | 一次 |'), text)
  for (const text of ordinaryCases) assert.ok(priority.includes('| ' + text + ' | P-NORMAL | 无 |'), text)
  for (const [text, rule, stage] of boundaryCases) assert.ok(boundary.includes([text, rule, stage].join(' | ')), text)
})

test('答辩演示的返修轨迹、版本和审计数量可重现', async () => {
  const t = await intake('三楼走廊灯坏了', demo)
  const id = t.id
  for (const feedback of ['未解决', '已解决']) {
    await advance(t, '确认派工', demo)
    await advance(t, '核验回访', demo, { records: sampleRecords(t, true, feedback) })
    await advance(t, feedback === '未解决' ? '确认返修' : '确认结单', demo)
  }
  const report = auditReport(t)
  const doc = read('doc/团队贡献与答辩.md')
  assert.equal(t.stage, '已结单')
  assert.ok(report.records.every(r => r.ticketId === id))
  assert.ok(doc.includes('结单生成 V' + report.noticeRevision))
  assert.ok(doc.includes('共 ' + report.records.length + ' 条'))
})

test('验收入口、架构节点、五个组员 PR 和组长提交可定位', () => {
  const architecture = read('doc/系统架构与流程.md')
  const team = read('doc/团队贡献与答辩.md')
  for (const name of Object.values(agentNames)) assert.ok(architecture.includes(name + ' Agent'), name)
  assert.equal(architecture.split('```mermaid').length - 1, 2)
  for (const n of [1, 2, 3, 4, 5]) assert.ok(team.includes('/property-repair-agents/pull/' + n + ')'))
  assert.match(team, /property-repair-agents\/commit\/[0-9a-f]{40}/)
  const oldName = 'gcw_tq7Umr8M'
  const history = [...team.matchAll(/^\| \[[0-9a-f]{7}\]\(https:\/\/github\.com\/gq001-X\/property-repair-agents\/commit\/([0-9a-f]{40})\)/gm)]
    .map(([, sha]) => [sha, oldName])
  assert.equal(history.length, 7)
  const summary = summarizeAuthors([...history, ['a'.repeat(40), 'GQzyy'], ['b'.repeat(40), 'TZT']])
  assert.equal(summary.complete, true)
  assert.deepEqual([...summary.counts], [['GQzyy', 8], ['TZT', 1]])
  const unknown = summarizeAuthors([...history, ['c'.repeat(40), oldName]])
  assert.equal(unknown.complete, false)
  assert.equal(unknown.counts.get(oldName), 1)
  const mismatch = summarizeAuthors([[history[0][0], 'TZT'], ...history.slice(1)])
  assert.equal(mismatch.complete, false)
  assert.equal(mismatch.counts.get('TZT'), 1)
  for (const file of ['README.md', '合作接口.md', 'doc/系统架构与流程.md', 'doc/团队贡献与答辩.md', 'doc/验收清单.md']) {
    const current = new URL('../' + file, import.meta.url)
    for (const [, path] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https?:/.test(path)) continue
      const target = new URL(path, current)
      assert.ok(existsSync(target), file + ' → ' + path)
      if (target.hash) assert.ok(readFileSync(target, 'utf8').includes('## ' + decodeURIComponent(target.hash.slice(1))), path)
    }
  }
})
