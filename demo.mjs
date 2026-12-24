// 组员接口联调用的模拟适配器，演示时使用合成数据。
export const demo={
  ownership:({location,fault})=>/走廊|楼道|大厅|电梯/.test(location)?
    {scope:'公共',basis:'公共设施样例'}:{scope:'待核实',basis:'需核实设施边界'},
  priority:({urgent})=>({level:urgent?'急修':'普通',basis:urgent?'命中急修信号':'未发现预设急修信号'}),
  dispatch:({fault})=>/灯|停电/.test(fault)?{trade:'电工',candidate:'模拟电工 A'}:
    /电梯/.test(fault)?{trade:'电梯维保',candidate:'模拟维保 B'}:{trade:'待核实',candidate:'无人可派'},
  notice:({stage,money})=>({draft:'您的报修进度为“'+stage+'”。'+(money?'费用与赔偿事项请由管家审核。':'请留意后续联系。')}),
  followup:({proof,feedback})=>({suggestion:feedback==='未解决'?'返修':proof&&feedback==='已解决'?'结单':'补资料'})
}
