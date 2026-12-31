import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

// 与报告附录 A、团队贡献表中的 7 条原始提交对应。新出现的同名记录须另行核实。
const legacy = 'gcw_tq7Umr8M'
const confirmed = new Set([
  'acbd6014f9fff4568729b2ec557d2972c7e54c03',
  '841af6b4855a3708fdf2909cce93f132a04d8dc1',
  '6c9a5a5bbd565cc2ce2daf22c0bbe832c3b75c49',
  '82d5110b9921db02a9f981189c4eff7790a1dad3',
  '71e7c5179a0ba3c0458aee2b6ded4ad9de144797',
  '375322d8b816b1a640175c0814f2a033d3723cac',
  '960e9eb68283ee5413b16e4c58140021e12a0d46',
])

export function summarizeAuthors(records) {
  const counts = new Map()
  const matched = new Set()
  for (const [sha, author] of records) {
    const known = confirmed.has(sha) && author === legacy
    if (known) matched.add(sha)
    const name = known ? 'GQzyy' : author
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return { counts, matched, complete: matched.size === confirmed.size && !counts.has(legacy) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const git = (...args) => execFileSync('git', args, { cwd: new URL('../', import.meta.url), encoding: 'utf8' }).trim()
  if (git('rev-parse', '--is-shallow-repository') === 'true') {
    console.error('当前仓库缺少部分历史。请完整克隆主分支后再核对。')
    process.exitCode = 1
  } else {
    const log = git('log', '--no-use-mailmap', '--format=%H%x09%an', 'HEAD')
    const result = summarizeAuthors(log.split(/\r?\n/).map(row => row.split('\t')))
    console.log(`郭庆（gq001-X）  ${legacy} → GQzyy  匹配 ${result.matched.size}/${confirmed.size} 条`)
    console.log([...result.matched].map(id => id.slice(0, 7)).join('  '))
    console.log('当前分支按署名汇总（含合并记录）')
    for (const [name, count] of result.counts) console.log(`${name}\t${count}`)
    if (!result.complete) {
      console.error('历史提交缺失、署名不符或存在未核实的同名提交，请逐条核对。')
      process.exitCode = 1
    }
  }
}
