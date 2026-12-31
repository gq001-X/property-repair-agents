const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
async function test() {
  const { reports, notices } = await import('./recheck.samples.mjs')
  const browser=await chromium.launch({channel:'chrome', headless:true})
  try {
    console.log('Chrome',browser.version())
    for(const viewport of [{width:1440,height:900},{width:390,height:844}]) {
      const p=await browser.newPage({viewport,acceptDownloads:true})
      const errors=[]
      p.on('pageerror',e=>errors.push(e.message))
      p.setDefaultTimeout(7500)
      const url = process.argv.includes('--live') ? 'https://gq001-x.github.io/property-repair-agents/' : 'http://127.0.0.1/'
      if(url.startsWith('http://127.')) await p.route('http://127.0.0.1/**', async route=>{
        const file = new URL(route.request().url()).pathname.slice(1) || 'index.html'
        if(!/^[a-zA-Z0-9_/-]+\.(html|css|mjs)$/.test(file))return route.fulfill({status:404})
        await route.fulfill({body:await fs.readFile(file),contentType:({'mjs':'application/javascript',html:'text/html',css:'text/css'})[file.split('.').pop()]+'; charset=utf-8'})
      })
      const resp=await p.goto(url,{waitUntil:'load',timeout:24000})
      console.log(viewport.width,resp.status());assert.equal(resp.status(),200)
      const t=sel=>p.locator(sel).textContent()
      const click=name=>p.getByRole('button',{name,exact:true}).click()
      async function enter(text){
        const old=await t('#id')
        await p.locator('#desc').fill(text)
        await click('受理报修')
        await p.waitForFunction(prev=>document.querySelector('#id').textContent!==prev,old)
        return t('#id')
      }
      async function add(text){
        await p.locator('#detail').fill(text)
        await click('补充并重新研判')
        assert.equal(await t('#error'),'')
        assert.equal(await p.locator('#detail').inputValue(),'')
      }
      async function show(tag){
        const v=await t('#decision')
        console.log(tag,(await t('#stage')),v.match(/规则 ([\w-]+)/)?.[1],Boolean(await t('#alert')),await t('#facts'),v.match(/(电梯维保|门锁维修工|水暖工|电工) · /)?.[1]||'')
      }
      async function download(){
        const event=p.waitForEvent('download')
        await click('导出工单记录')
        const d=await event
        const data=JSON.parse(await fs.readFile(await d.path(),'utf8'))
        return data
      }
      const capture = async name => {
        if (process.env.CASE12_SCREENSHOTS) await p.screenshot({path:process.env.CASE12_SCREENSHOTS + '/' + name + '-' + viewport.width + '.png',fullPage:true})
      }
      await capture('start')
      const orig=await enter('三楼走廊灯坏了')
      for(const action of ['确认派工','住户反馈未解决','确认返修','确认派工','有凭据，住户确认已解决','确认结单'])await click(action)
      assert.equal(await t('#stage'),'已结单')
      assert.equal(await t('#id'),orig)
      await capture('complete')
      const audit=await download()
      assert.ok(audit.records.every((r,i)=>r.seq===i+1&&r.ticketId===audit.ticketId))
      console.log('返修结单',audit.stage,'记录',audit.records.length)
      for(const action of ['住户未回复','缺少完工凭据']){
        await enter('三楼走廊灯坏了')
        await click('确认派工')
        await click(action)
        assert.equal(await t('#stage'),'待人工核实')
      }
      await enter('家里漏水，要求赔偿')
      await click('退回修改')
      await click('编辑草稿')
      const draft=await t('#draft')
      await p.locator('#revision').fill(draft+'我们一定赔偿。')
      await click('保存修改')
      assert.ok(await t('#reviewMessage'))
      await p.locator('#revision').fill(draft+'请留意后续通知。')
      await click('保存修改')
      await click('审核通过')
      assert.match(await t('#version'),/V2 · 审核通过/)
      await enter('电梯卡住了，两个人关在里面')
      await add('三号楼')
      await show('原验收案例')

      assert.match(await t('#decision'),/P-01/)
      const split=await enter('3号楼电梯卡在五楼')
      assert.equal(await t('#alert'),'')
      await add('里面有两个人')
      assert.equal(split,await t('#id'))
      assert.match(await t('#decision'),/P-01/)
      assert.match(await t('#decision'),/电梯维保/)
      assert.ok(await t('#alert'))
      assert.match(await t('#version'),/^V2/)
      assert.equal((await download()).records.filter(r=>r.result==='模拟值班提醒').length,1)
      const facts=await t('#facts')
      await enter('3号楼电梯卡在五楼，里面有两个人')
      assert.equal(await t('#facts'),facts)
      for(const [title,desc,rule,location,trade] of [
        ['跨楼','1号楼1号电梯没人被困，2号楼1号电梯卡在五楼，里面有两个人','P-01','2号楼五楼1号电梯','电梯维保'],
        ['同号','1号楼1号电梯卡住，2号楼1号电梯正常，里面有两个人','P-NORMAL','1号楼1号电梯'],
        ['门锁','卫生间门坏了，人被困在卫生间里，影响一人','P-U-01','卫生间','门锁维修工'],
        ['内外','3号楼电梯卡住了，轿厢里还有两人，外面没人','P-01','3号楼电梯','电梯维保'],
        ['位置','三楼走廊灯坏了，四楼电梯里有两位乘客被困','P-01','四楼电梯','电梯维保']
      ]) {
        await enter(desc)
        assert.equal((await t('#decision')).match(/规则 ([\w-]+)/)?.[1],rule,title)
        assert.equal(Boolean(await t('#alert')),rule!=='P-NORMAL',title)
        assert.ok((await t('#facts')).includes(location),title)
        if(trade)assert.ok((await t('#decision')).includes(trade),title)
        if(title==='位置')assert.doesNotMatch(await t('#facts'),/三楼|走廊/)
        if(title==='门锁')assert.doesNotMatch(await t('#decision'),/电梯/)
      }
      for(const extra of [false,true]){
        await enter(extra?'1号楼1号电梯里有人被困':'1号楼1号电梯里有2人被困，2号楼2号电梯内也有3人被困')
        if(extra)await add('2号楼2号电梯内也有3人被困')
        const expected=[{location:'1号楼1号电梯',impact:extra?'人数待核实':'2人'},{location:'2号楼2号电梯',impact:'3人'}]
        for(const sel of ['#alert','#facts'])for(const l of expected)assert.ok((await t(sel)).includes(l.location+'（'+l.impact+'）'),sel)
        assert.equal(await t('#stage'),'待人工核实')
        assert.equal(await p.locator('#actions button').count(),0)
        const log=await download()
        assert.deepEqual(log.records.filter(r=>r.agent==='intake').at(-1).output.trappedLifts,expected)
        assert.equal(log.records.filter(r=>r.result==='模拟值班提醒').length,1)
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+1),false)
      }
      for(const extra of ['师傅将在15:30上门。','物业会赔偿全部损失。','维修费共200元。']) {
        await enter('三楼走廊灯坏了')
        await click('编辑草稿')
        await p.locator('#revision').fill((await t('#draft'))+extra)
        await click('保存修改')
        assert.match(await t('#reviewMessage'),/到场时间|费用|赔偿/)
        assert.match(await t('#version'),/^V1/)
        await p.locator('#revision').fill((await t('#draft'))+'今天收到您的反馈，15:30 已登记。')
        await click('保存修改')
        await click('审核通过')
        assert.match(await t('#version'),/^V2 · 审核通过/)
      }

      const choose = (name, value) => p.locator('[name="' + name + '"]').selectOption({ label: value })
      const evidence = () => p.locator('[name="evidence"]').selectOption({ index: 1 })
      const fit = async () => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      const finish = async () => {
        await click('确认派工')
        await click('有凭据，住户确认已解决')
        await click('确认结单')
        assert.equal(await t('#stage'), '已结单')
      }
      async function reset(approved) {
        p.once('dialog', dialog => approved ? dialog.accept() : dialog.dismiss())
        await click('清空本机记录')
      }

      await reset(false)
      assert.ok(Number(await t('#total')) > 0)
      await reset(true)
      assert.equal(await t('#total'), '0')
      assert.equal(await p.locator('#steps button').count(), 6)
      await p.locator('#scenarios button').first().click()
      assert.equal(await t('#stage'), '待补充')
      assert.match(await t('#decision'), /P-01/)
      assert.match(await t('#question'), /多少人/)
      await p.locator('[data-agent=priority]').click()
      assert.match(await t('#events'), /模拟值班提醒/)
      await fit()
      await capture('priority')
      await add('一共两人')
      assert.equal(await t('#stage'), '待确认派工')
      assert.equal((await download()).records.filter(r => r.result === '模拟值班提醒').length, 1)
      await enter('厨房水管漏个不停，影响两户')
      assert.match(await t('#decision'), /P-04/)
      await enter('五号楼公共洗手间灯坏了，影响多人')
      assert.match(await t('#facts'), /五号楼公共洗手间/)
      assert.match(await t('#decision'), /R-PUB-01/)
      await enter('电梯卡住了，里面没有人')
      assert.equal(await t('#alert'), '')

      for (const sentence of ['损失我们全赔。', '本次维修免费。', '请先付300元。', '师傅下午三点准时来。']) {
        await enter('三楼走廊灯坏了')
        const before = await download()
        await click('编辑草稿')
        await p.locator('#revision').fill(await t('#draft') + sentence)
        await click('保存修改')
        assert.match(await t('#reviewMessage'), /费用|赔偿|到场/)
        assert.deepEqual(await download(), before)
        await p.locator('#revision').fill(await t('#draft') + '您反馈的维修费用问题将由管家负责核实。')
        await click('保存修改')
        await click('审核通过')
        assert.equal(await t('#version'), 'V2 · 审核通过')
      }

      // 逐条对照页面和执行记录。JSON 下载由前后的返修、审核和分单场景单独验证。
      await reset(true)
      for (const [id, text, expected] of reports) {
        await enter(text)
        const urgent = expected !== '普通'
        const rule = !urgent ? 'P-NORMAL' : expected === '分单' ? 'P-01' : expected
        assert.equal((await t('#decision')).match(/规则 ([\w-]+)/)?.[1], rule, id)
        assert.equal(Boolean(await t('#alert')), urgent, id)
        const reminders = p.locator('#logs li strong').filter({hasText: '模拟值班提醒'})
        assert.equal(await reminders.count(), Number(urgent), id)
        await fit()
        if (expected === '分单') {
          assert.match(await t('#alert'), /多项险情.*一号楼电梯.*二号楼.*停电/, id)
          assert.equal(await t('#stage'), '待人工核实', id)
        }
        if (id === 'A4') assert.match(await t('#facts'), /灯坏/, id)
      }
      for (const [id, text, expected] of notices) {
        await enter('三楼走廊灯坏了')
        const before = await t('#logs')
        const original = await t('#draft')
        await click('编辑草稿')
        await p.locator('#revision').fill(original + text)
        await click('保存修改')
        if (expected === '拦截') {
          assert.match(await t('#reviewMessage'), /费用|到场时间/, id)
          assert.equal(await t('#draft'), original, id)
          assert.equal(await t('#version'), 'V1 · 待审核', id)
          assert.equal(await t('#logs'), before, id)
        } else {
          assert.equal(await t('#draft'), original + text, id)
          assert.equal(await t('#version'), 'V2 · 待审核', id)
        }
        await fit()
      }
      console.log(viewport.width, '报修与告知复核通过', reports.length + notices.length)
      await reset(true)
      const parent = await enter('三号楼电梯里有两人被困，二号楼整栋停电')
      const original = await download()
      const all = original.records[0].output.incidents
      assert.deepEqual(all.map(x => x.location), ['三号楼电梯', '二号楼'])
      assert.match(await t('#alert'), /三号楼电梯.*二号楼.*停电/)
      await evidence()
      await fit()
      await capture('review')
      await click('确认分单')
      assert.equal(await t('#stage'), '分单处理中')
      assert.equal(await t('#urgent'), '1')
      assert.equal(await t('#total'), '1')
      assert.equal(await p.locator('#history button').count(), 3)
      assert.equal(await p.locator('#links button').count(), 2)
      const childIds = (await download()).childIds
      for (const [i, trade] of ['电梯维保', '电工'].entries()) {
        await p.locator('#links button').nth(i).click()
        const child = await download()
        assert.equal(child.ticketId, childIds[i])
        assert.equal(child.parentId, original.ticketId)
        assert.ok((await t('#decision')).includes(trade))
        await finish()
        await click('返回原单')
        assert.equal(await t('#id'), parent)
        if (i === 0) assert.equal(await p.getByRole('button', { name: '确认原单结单', exact: true }).count(), 0)
      }
      await click('确认原单结单')
      assert.equal(await t('#closed'), '1')
      assert.equal(await t('#urgent'), '0')

      const manual = await enter('家里漏水，要求赔偿')
      await choose('scope', '户内')
      await evidence()
      await click('核实并重新匹配')
      await choose('trade', '水暖工')
      await evidence()
      await click('提名增援班组')
      assert.match(await t('#decision'), /模拟增援班组/)
      await click('确认派工')
      await click('住户未回复')
      await choose('proof', '仍缺失')
      await choose('feedback', '已解决')
      await evidence()
      await click('重新核验')
      assert.equal(await t('#stage'), '待人工核实')
      await choose('proof', '已补齐')
      await choose('feedback', '已解决')
      await evidence()
      await click('重新核验')
      await click('确认结单')
      assert.equal(await t('#id'), manual)
      assert.equal(await t('#closed'), '2')
      assert.match(await t('#draft'), /管家审核/)
      await p.locator('[data-agent=dispatch]').click()
      assert.match(await t('#events'), /协调增援/)
      await fit()
      await capture('backup')

      const paused = await enter('报修人张三，138-0000-0000，abc@example.com，3号楼电梯卡在五楼')
      await p.reload({ waitUntil: 'load' })
      assert.equal(await t('#id'), paused)
      await add('里面有两个人')
      assert.equal(await t('#urgent'), '1')
      assert.match(await t('#decision'), /P-01/)
      assert.doesNotMatch(await p.evaluate(() => JSON.stringify(localStorage)), /张三|138-0000|abc@/)
      await p.locator('#filter').selectOption('已结单')
      await p.locator('#search').fill('二号楼')
      assert.equal(await p.locator('#history button').count(), 2)
      await p.locator('#search').fill(original.ticketId)
      await p.locator('#history button').filter({hasNotText:'子单'}).click()
      assert.equal(await t('#id'), parent)
      assert.equal(await t('#stage'), '已结单')
      await fit()
      await reset(true)
      await p.reload({ waitUntil: 'load' })
      assert.equal(await t('#total'), '0')
      assert.ok(await p.locator('#welcome').isVisible())
      const linked = await enter('三楼走廊灯坏了')
      await click('确认派工')
      await click('模拟凭据串单')
      assert.equal(await t('#stage'), '待人工核实')
      assert.match(await t('#reason'), /工单号不符/)
      assert.match(await t('#completion'), /完工凭据工单号不符/)
      assert.match(await t('#completion'), /取回当前工单的资料/)
      assert.equal(await p.getByRole('button',{name:'确认结单',exact:true}).count(), 0)
      await fit()
      const panel = async tag => {
        if (process.env.CASE12_PANELS) await p.locator('#completion').screenshot({
          path: process.env.CASE12_PANELS + '/' + tag + '-' + viewport.width + '.png',
        })
      }
      await panel('blocked')
      await p.reload({waitUntil:'load'})
      assert.equal(await t('#id'), linked)
      assert.match(await t('#completion'), /工单号不符/)
      await choose('proof', '已补齐')
      await choose('feedback', '已解决')
      await evidence()
      await click('重新核验')
      assert.equal(await t('#stage'), '待确认结单')
      assert.match(await t('#completion'), /三项记录相符/)
      await fit()
      await panel('matched')
      await click('确认结单')
      const linkedExport = await download()
      assert.equal(linkedExport.stage, '已结单')
      assert.equal('工单 ' + linkedExport.ticketId, linked)
      const history = linkedExport.records.filter(row => row.agent === 'followup')
      assert.deepEqual(history.map(row => row.verification.code), ['WRONG_TICKET', 'MATCH'])
      assert.equal(history[0].input.records.proof.ticketId, 'DEMO-OTHER')
      assert.equal(history[1].input.records.proof.ticketId, linkedExport.ticketId)
      await reset(true)
      console.log(viewport.width,'凭据串单拦截、刷新、原单补交、确认结单和双次核验导出通过')
      assert.deepEqual(errors,[])
      console.log(viewport.width,'前两轮七项与九项复测、分单、增援、协作日志、回访、筛选、刷新恢复和 JSON 导出通过')
      await p.close()
    }
  } finally {await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
