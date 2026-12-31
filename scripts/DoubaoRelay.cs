using System;
using System.Linq;
using System.Text;
using System.Diagnostics;
using System.Threading;
using System.Windows.Automation;
using System.Runtime.InteropServices;

[ComImport, Guid("a5cd92ff-29be-454c-8d04-d82879fb3f1b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDesktopManager {
    [PreserveSig] int IsWindowOnCurrentVirtualDesktop(IntPtr hwnd, [MarshalAs(UnmanagedType.Bool)] out bool active);
    [PreserveSig] int GetWindowDesktopId(IntPtr hwnd,out Guid id);
    [PreserveSig] int MoveWindowToDesktop(IntPtr hwnd,ref Guid id);

}
// Shell interfaces are versioned. Query this exact ABI only. Unused slots are never called.
[ComImport,Guid("6D5140C1-7436-11CE-8034-00AA006009FA"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellServices {
    [PreserveSig] int QueryService(ref Guid service,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out object result);
}
[ComImport,Guid("1841C6D7-4F9D-42C0-AF41-8747538F10E5"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IWindowViews {
    void Slot0(); void Slot1(); void Slot2();
    [PreserveSig] int GetViewForHwnd(IntPtr hwnd,out IntPtr view);
}
[ComImport,Guid("53F5CA0B-158F-4124-900C-057158060B27"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellDesktops {
    void Slot0();
    [PreserveSig] int MoveViewToDesktop(IntPtr view,IntPtr desktop);
    void Slot2(); void Slot3(); void Slot4(); void Slot5(); [PreserveSig] int SwitchDesktop(IntPtr desktop);
    void Slot7(); void Slot8(); void Slot9();
    [PreserveSig] int FindDesktop(ref Guid id,out IntPtr desktop);
}
partial class DoubaoRelay {
    static int MoveView(IntPtr hwnd,Guid target){
        var shell=(IShellServices)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("C2F03A33-21F5-47FA-B4BB-156362A2F239")));
        var service=new Guid("C5E0CDCA-7B6E-41B2-9FC4-D93975CC467B");
        Guid desks=typeof(IShellDesktops).GUID, views=typeof(IWindowViews).GUID;
        object d,v;
        Marshal.ThrowExceptionForHR(shell.QueryService(ref service,ref desks,out d));
        Marshal.ThrowExceptionForHR(shell.QueryService(ref views,ref views,out v));
        IntPtr view=IntPtr.Zero,desk=IntPtr.Zero;
        try{
            Marshal.ThrowExceptionForHR(((IShellDesktops)d).FindDesktop(ref target,out desk));
            Marshal.ThrowExceptionForHR(((IWindowViews)v).GetViewForHwnd(hwnd,out view));
            if(view==IntPtr.Zero||desk==IntPtr.Zero||GetForegroundWindow()==hwnd||Desktop(hwnd)!="current")
                throw new Exception("窗口状态已变化，请重新检查");
            return ((IShellDesktops)d).MoveViewToDesktop(view,desk);
        }finally{
            if(view!=IntPtr.Zero)Marshal.Release(view);
            if(desk!=IntPtr.Zero)Marshal.Release(desk);
        }
    }
    const string DeskKey=@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\VirtualDesktops";
    static Guid[] Desks(){
        var bytes=Microsoft.Win32.Registry.GetValue(DeskKey,"VirtualDesktopIDs",null) as byte[];
        if(bytes==null||bytes.Length%16!=0)return new Guid[0];
        return Enumerable.Range(0,bytes.Length/16).Select(i=>new Guid(bytes.Skip(i*16).Take(16).ToArray())).ToArray();
    }
    static IDesktopManager Manager(){
        return (IDesktopManager)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("aa509086-5ca9-4c25-8f95-589d3c07b48a")));
    }
    static int Number(IntPtr h){
        try{
            Guid id;
            if(Manager().GetWindowDesktopId(h,out id)==0)return Array.IndexOf(Desks(),id)+1;
        }catch(Exception){}
        return 0;
    }
    static void MoveOther(IntPtr h){
        if(Desktop(h)=="other")return;
        if(GetForegroundWindow()==h)throw new Exception("请先切回聊天室再移动豆包");
        bool minimized=IsIconic(h);
        var win=AutomationElement.FromHandle(h);
        var mode=Mode(Editor(win));
        if((mode!="work" && mode!="chat" && !(minimized && mode=="none")) || Find(win,ControlType.Button).Any(e=>e.Current.Name.StartsWith("停止生成")))
            throw new Exception("豆包有草稿或正在使用，请处理后再移动");
        MoveBackgroundWindow(h,minimized,()=>Window()==h,"豆包");
    }
    static void MoveBackgroundWindow(IntPtr h,bool minimized,Func<bool> valid,string app){
        var desks=Desks();
        var current=Microsoft.Win32.Registry.GetValue(DeskKey,"CurrentVirtualDesktop",null) as byte[];
        Guid id;
        var manager=Manager();
        if(current==null || current.Length!=16 || manager.GetWindowDesktopId(h,out id)!=0 ||
            id!=new Guid(current)||!desks.Contains(id)||Desktop(h)!="current")
            throw new Exception("无法确认"+app+"所在桌面，请检查是否设置了在所有桌面显示");
        if(desks.Length<2)throw new Exception("请先用 Win + Tab 新建桌面，再重试");
        var target=desks[1]==id?desks[0]:desks[1];
        if(GetForegroundWindow()==h || !valid() || minimized!=IsIconic(h))throw new Exception(app+"窗口状态已变化");
        int code=manager.MoveWindowToDesktop(h,ref target);
        if(code==unchecked((int)0x80070005))code=MoveView(h,target);
        if(code!=0)throw new Exception("Windows 未允许移动"+app+" "+code.ToString("X"));
        for(int i=0;i<20;i++){
            Thread.Sleep(100);
            if(manager.GetWindowDesktopId(h,out id)==0 && id==target && Desktop(h)=="other")return;
        }
        throw new Exception("未确认"+app+"已移到另一桌面，请用 Win + Tab 检查");
    }

    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback each,IntPtr arg);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int size);
    delegate bool EnumCallback(IntPtr hwnd,IntPtr arg);

    static string Desktop(IntPtr hwnd) {
        try {
            var manager = (IDesktopManager)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("aa509086-5ca9-4c25-8f95-589d3c07b48a")));
            bool active;
            if(manager.IsWindowOnCurrentVirtualDesktop(hwnd,out active)==0) return active?"current":"other";
        } catch(COMException) {}
        return "unknown";
    }
    static AutomationElement[] Find(AutomationElement e,ControlType type) {
        return e.FindAll(TreeScope.Descendants,new PropertyCondition(AutomationElement.ControlTypeProperty,type)).Cast<AutomationElement>().ToArray();
    }
    static string[] Lines(AutomationElement e) {
        return Find(e,ControlType.Text).Select(n=>n.Current.Name.Trim()).Where(t=>t.Length>0).ToArray();
    }
    static AutomationElement Editor(AutomationElement win) {
        return Find(win,ControlType.Group).SingleOrDefault(e=>e.Current.IsKeyboardFocusable && e.Current.ClassName.Contains("ProseMirror"));
    }
    static string Class(IntPtr hwnd) {
        var s=new StringBuilder(128); GetClassName(hwnd,s,s.Capacity);return s.ToString();
    }
    // A window on a different virtual desktop can be cloaked and absent
    // from UIA's desktop children. Bind only a unique Doubao composer HWND.
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hwnd,int command);
    static IntPtr Window() {
        var ids=Process.GetProcessesByName("Doubao").Select(p=>p.Id).ToArray();
        var list=new System.Collections.Generic.List<IntPtr>();
        EnumWindows((h,p)=>{
            int pid; GetWindowThreadProcessId(h,out pid);
            if(!ids.Contains(pid)||!IsWindowVisible(h)||Class(h)!="Chrome_WidgetWin_1")return true;
            try {
                var el=AutomationElement.FromHandle(h);
                if(el.Current.Name.Contains("豆包") && (IsIconic(h) || WorkMenu(el)!=null || Find(el,ControlType.Group).Count(e=>e.Current.ClassName.Contains("input-content-container"))==1))list.Add(h);
            }catch(ElementNotAvailableException){}
            return true;
        },IntPtr.Zero);
        if(list.Count!=1)throw new Exception("需打开唯一的豆包桌面主窗口，当前识别到 "+list.Count+" 个");
        return list[0];
    }
    static string Mode(AutomationElement input) {
        if(input==null)return "none";
        var texts=Find(input,ControlType.Text).Where(t=>!t.Current.ClassName.Contains("ProseMirror-trailingBreak")).Select(t=>t.Current.Name).ToArray();
        if(texts.Length==1 && texts[0]=="发消息或按住空格说话...")return "chat";
        if(texts.Length==1 && texts[0]=="发消息或创建任务... / 使用技能 @ 添加资料")return "work";
        return "draft";
    }
    [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
    static void EnsureTarget(IntPtr hwnd,AutomationElement win,AutomationElement editor) {
        Guard(hwnd);
        int pid;
        if(GetWindowThreadProcessId(hwnd,out pid)==0 || win.Current.ProcessId!=pid || Class(hwnd)!="Chrome_WidgetWin_1" ||
           !Automation.Compare(editor,Editor(win)) || !editor.Current.HasKeyboardFocus)
          throw new Exception("豆包输入框未选中，未向其他窗口发送");
    }
    static string Draft(AutomationElement editor){
        return String.Concat(Find(editor,ControlType.Text).Where(e=>!e.Current.ClassName.Contains("ProseMirror-trailingBreak")).Select(e=>e.Current.Name));
    }
    static AutomationElement[] Scopes(AutomationElement win){
        return Find(win,ControlType.Group).Where(e=>e.Current.ClassName.Contains("replyPresentationScope")).ToArray();
    }
    static AutomationElement ConfirmDraft(IntPtr hwnd,AutomationElement win,string prompt,string desired) {
        // Chromium can replace its editor after a model change. Only re-read
        // the editor, never replay keystrokes or retry the Enter event.
        for(int i=0;i<16;i++){
            Guard(hwnd);
            try{
                var editor=Editor(win);
                if(editor!=null && editor.Current.HasKeyboardFocus && Draft(editor)==prompt){
                    EnsureTarget(hwnd,win,editor);
                    VerifyModel(win,desired);
                    if(Scopes(win).Length!=0 || Draft(editor)!=prompt)throw new Exception("草稿不匹配，未发送");
                    return editor;
                }
            }catch(ElementNotAvailableException){}
            Thread.Sleep(160);
        }
        throw new Exception("豆包未完整接收文字，已保留输入框，未提交");
    }
    static void Submit(IntPtr hwnd,AutomationElement win,string prompt,string desired) {
        ConfirmDraft(hwnd,win,prompt,desired);
        Guard(hwnd);
        if(!PostMessage(hwnd,0x100,(IntPtr)13,(IntPtr)0x001c0001))throw new Exception("豆包不接受后台提交");
        PostMessage(hwnd,0x101,(IntPtr)13,(IntPtr)unchecked((int)0xc01c0001));
        Console.Error.WriteLine("已请求提交，等待页面回执");
    }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X,Y; }
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr hwnd,ref Point point);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    // Dispatch to the app client area only. Do not touch the hardware cursor.
    static void Post(IntPtr hwnd,uint kind,int value,int data){
        if(!PostMessage(hwnd,kind,(IntPtr)value,(IntPtr)data))throw new Exception("豆包未接受后台操作");
    }
    static void NewConversation(IntPtr hwnd,AutomationElement win,string target) {
        Guard(hwnd);

        string label=target=="work"?"新工作任务 Ctrl":"新对话 Ctrl";
        var controls=Find(win,ControlType.Button).Where(e=>e.Current.Name.StartsWith(label) && e.Current.ClassName.Contains("sidebar")).ToArray();
        if(controls.Length!=1)throw new Exception("请展开豆包侧栏，显示新对话和新工作任务");
        var rect=controls[0].Current.BoundingRectangle;
        if(rect.IsEmpty||rect.Width<20||rect.Height<12)throw new Exception("未找到完整的新对话按钮");
        var pt=new Point{X=(int)(rect.X+rect.Width/2),Y=(int)(rect.Y+rect.Height/2)};
        if(!ScreenToClient(hwnd,ref pt)||pt.X<0||pt.Y<0||pt.X>32767||pt.Y>32767)throw new Exception("新对话位置无效");
        int pid;GetWindowThreadProcessId(hwnd,out pid);
        if(pid!=win.Current.ProcessId||Class(hwnd)!="Chrome_WidgetWin_1")throw new Exception("豆包窗口已经改变");
        int coords=(pt.Y<<16)|pt.X;
        Post(hwnd,0x201,1,coords);
        Post(hwnd,0x202,0,coords);
    }
    static AutomationElement Prepare(IntPtr hwnd, AutomationElement win, string target){
        var mode=Mode(Editor(win));
        if(mode!="chat"&&mode!="work")throw new Exception("豆包输入框不可用或已有草稿，未发送");
        if(Find(win,ControlType.Button).Any(e=>e.Current.Name.StartsWith("停止生成")))throw new Exception("豆包正在生成，未打断");
        var existing=Editor(win);
        if(mode==target && Scopes(win).Length==0 && existing!=null && existing.Current.HasKeyboardFocus)return existing;
        NewConversation(hwnd,win,target);
        Thread.Sleep(1000);
        for(int i=0;i<12;i++){
            try{
                var input=Editor(win);
                if(Mode(input)==target && Scopes(win).Length==0 && input.Current.HasKeyboardFocus)return input;
            }catch(ElementNotAvailableException){}
            Thread.Sleep(350);
        }
        throw new Exception("豆包未就绪，请打开对应的空白对话或工作任务并选中输入框");
    }
    static bool otherOnly;
    static void Guard(IntPtr hwnd) {
        if(IsIconic(hwnd))throw new Exception("豆包窗口已最小化，请还原后重新发送");
        if(otherOnly && Desktop(hwnd)!="other")
            throw new Exception("已开启跨桌面限制，请把豆包移到另一虚拟桌面并返回聊天室");
        if(GetForegroundWindow()==hwnd)throw new Exception("豆包正在前台，已暂停后台输入");
    }
    // WM_CHAR goes only to the verified Doubao window, never the system input queue.
    static void Fill(IntPtr hwnd,AutomationElement win,AutomationElement input,string prompt,string mode) {
        EnsureTarget(hwnd,win,input);
        if(Mode(input)!=mode || Scopes(win).Length!=0)throw new Exception("输入框不是空白任务，已暂停");
        // The accessibility focus flag can survive minimize/restore while the
        // Chromium editor no longer receives text. Re-target only its empty area.
        var area=input.Current.BoundingRectangle;
        if(area.IsEmpty||area.Width<20||area.Height<10)throw new Exception("豆包输入框未展开，未提交");
        var pt=new Point{X=(int)(area.X+area.Width/2),Y=(int)(area.Y+Math.Min(14,area.Height/2))};
        if(!ScreenToClient(hwnd,ref pt)||pt.X<0||pt.Y<0||pt.X>32767||pt.Y>32767)throw new Exception("输入框位置无效，未提交");
        int xy=(pt.Y<<16)|pt.X;
        EnsureTarget(hwnd,win,input);
        Post(hwnd,0x201,1,xy);
        Post(hwnd,0x202,0,xy);
        Thread.Sleep(300);
        EnsureTarget(hwnd,win,input);
        if(Mode(input)!=mode || Scopes(win).Length!=0)throw new Exception("豆包输入框已变化，未提交");
        for(int i=0;i<prompt.Length;){
            EnsureTarget(hwnd,win,input);
            int end=Math.Min(i+96,prompt.Length);
            if(end<prompt.Length&&char.IsHighSurrogate(prompt[end-1]))end++;
            for(;i<end;i++)Post(hwnd,0x102,prompt[i],1);
            Thread.Sleep(60);
        }
        for(int i=0;i<20;i++){
            Thread.Sleep(250);
            try{
                var current=Editor(win);
                if(current!=null && current.Current.HasKeyboardFocus && Draft(current)==prompt)return;
            }catch(ElementNotAvailableException){}
        }
        if(Mode(Editor(win))==mode)throw new Exception("豆包输入框仍为空，未提交。请在豆包中点一下输入框后切回聊天室");
        throw new Exception("豆包未完整接收文字，已保留输入框，未提交");
    }
    static string Response(AutomationElement[] scopes,string prompt,bool work){
        if(scopes.Length<1)return null;
        if(scopes.Length>2)throw new Exception("会话已变动，未回传其他消息");
        // Some Doubao builds group both messages in one scope. Never accept
        // text preceding the submitted prompt or suggested follow-up chips.
        var lines=scopes.Select(scope=>Find(scope,ControlType.Text)
             .Where(e=>{
                var parent=TreeWalker.ControlViewWalker.GetParent(e);
                if(parent==null)return false;
                var cls=parent.Current.ClassName??"";
                if(cls.Contains("suggest-list-item"))return false;
                // Work tool cards describe progress, never a final answer.
                if(work && (cls.Split(' ').Contains("col-start-1") || cls.StartsWith("trigger-") ||
                    parent.Current.ControlType==ControlType.Button))return false;
                // Work mode appends memory badges outside the reply body.
                return !(cls.StartsWith("container-") &&
                    System.Text.RegularExpressions.Regex.IsMatch(e.Current.Name??"", @"^记忆\s*\d+$"));
            })
            .Select(e=>e.Current.Name).Where(t=>!String.IsNullOrWhiteSpace(t)).ToArray()).ToArray();
        if(lines[0].Length==0)return null;
        if(scopes.Length==2 && String.Concat(lines[0])==prompt)
            return String.Join("\n",lines[1]).Trim();
        if(scopes.Length==1 && lines[0][0]==prompt)
            return String.Join("\n",lines[0].Skip(1)).Trim();
        return null;
    }
    static string ReadReply(AutomationElement win,string prompt,bool work){
        string last="";
        int stable=0;
        bool acknowledged=false;
        for(int i=0;i<135;i++){
            Thread.Sleep(800);
            try{
                string answer=Response(Scopes(win),prompt,work);
                if(work && answer!=null && System.Text.RegularExpressions.Regex.IsMatch(answer,@"^(正在工作中|正在思考|继续处理任务中|正在生成|正在处理)[.…。]*$")){
                    stable=0;
                    continue;
                }
                if(answer==null){
                    stable=0;
                    if(i>=20 && !acknowledged)throw new Exception("未确认是本条回复，未自动重发");
                    continue;
                }
                if(!acknowledged)Console.Error.WriteLine("已确认发送，正在等待豆包回复");
                acknowledged=true;
                if(answer.Length>0 && last==answer && !Find(win,ControlType.Button).Any(e=>e.Current.Name.StartsWith("停止生成")))stable++;else stable=0;
                last=answer;
                if(stable>=6)return answer;
            }catch(ElementNotAvailableException){stable=0;}
        }
        throw new Exception("未确认完整回复，未自动重发");
    }
    static AutomationElement ModelButton(AutomationElement win) {
        var input=Find(win,ControlType.Group).SingleOrDefault(e=>e.Current.ClassName.Contains("input-content-container"));
        if(input==null)return null;
        return Find(input,ControlType.Button).LastOrDefault(e=>
            e.Current.ClassName.Contains("dbd-button--type-l ") &&
            e.Current.ClassName.Contains("dbd-button--ghost-label") &&
            e.Current.Name.Trim().Length>0 && e.Current.Name!="本地电脑" &&
            TreeWalker.ControlViewWalker.GetParent(e).Current.ClassName=="relative");
    }
    // Radix hides the composer from accessibility while this menu is expanded.
    static AutomationElement WorkMenu(AutomationElement win) {
        return Find(win,ControlType.Menu).FirstOrDefault(menu=>{
            if(!SafeLabel(menu.Current.Name) || menu.Current.IsOffscreen)return false;
            var items=Find(menu,ControlType.MenuItem);
            return items.Length>=3 && items.Length<=65 &&
                items.Any(e=>e.Current.Name.StartsWith("推理强度") || e.Current.Name.Contains("小额免费")) &&
                items.Any(e=>MatchesModel(menu.Current.Name.Trim(),OptionName(e)));
        });
    }
    static string CurrentModel(AutomationElement win) {
        var button=ModelButton(win);
        var source=button ?? WorkMenu(win);
        return source==null?"":source.Current.Name.Trim();
    }
    static void ClickModel(IntPtr hwnd,AutomationElement win,AutomationElement button){
        Guard(hwnd);
        int pid;GetWindowThreadProcessId(hwnd,out pid);
        if(pid!=win.Current.ProcessId || Class(hwnd)!="Chrome_WidgetWin_1" || button==null)throw new Exception("未确认豆包模型菜单");
        var rect=button.Current.BoundingRectangle;
        if(rect.IsEmpty||rect.Width<10||rect.Height<10)throw new Exception("模型选项不可见");
        var pt=new Point{X=(int)(rect.X+rect.Width/2),Y=(int)(rect.Y+rect.Height/2)};
        if(!ScreenToClient(hwnd,ref pt)||pt.X<0||pt.Y<0||pt.X>32767||pt.Y>32767)throw new Exception("模型选项位置无效");
        int coords=(pt.Y<<16)|pt.X;
        Post(hwnd,0x201,1,coords);
        Post(hwnd,0x202,0,coords);
    }
    static bool SafeLabel(string label){
        return !String.IsNullOrWhiteSpace(label)&&label.Length<=80&&!label.Any(char.IsControl);
    }
    static string BaseLabel(string label){
        return System.Text.RegularExpressions.Regex.Replace(label.Trim(),@"\s+(高|中|低|极高|标准|自动)$","");
    }
    static bool MatchesModel(string label,string desired){
        return String.Equals(label,desired,StringComparison.OrdinalIgnoreCase) ||
            String.Equals(BaseLabel(label),desired,StringComparison.OrdinalIgnoreCase);
    }
    // Model menu labels include temporary badges, a release date and a billing multiplier.
    static string OptionName(AutomationElement item) {
        var label=item.Current.Name.Trim();
        if(!SafeLabel(label)||label.StartsWith("推理强度")||label.StartsWith("思考强度"))return "";
        return System.Text.RegularExpressions.Regex.Replace(label,@"(?:\s+(?:小额免费|更新|限时优惠|即将下线|新上线|限时免费|免费|\d{4}|\d+(?:\.\d+)?[xX]))+$","");
    }
    static AutomationElement[] ModelItems(AutomationElement win){
        var button=ModelButton(win);
        var workMenu=WorkMenu(win);
        if(workMenu!=null)return Find(workMenu,ControlType.MenuItem).Where(e=>SafeLabel(OptionName(e))).ToArray();
        if(button==null)return new AutomationElement[0];
        var current=button.Current.Name.Trim();
        // Only consider an accessible model picker containing the current choice.
        var menus=Find(win,ControlType.Menu).Concat(Find(win,ControlType.List))
          .Concat(Find(win,ControlType.Group).Where(e=>{
              var c=e.Current.ClassName.ToLowerInvariant();
              return c.Contains("model-menu")||c.Contains("model-list")||c.Contains("model-selector")||c.Contains("model-picker");
          }));
        foreach(var menu in menus){
            if(menu.Current.IsOffscreen || menu.Current.BoundingRectangle.IsEmpty)continue;
            var items=menu.FindAll(TreeScope.Descendants,Condition.TrueCondition).Cast<AutomationElement>()
              .Where(e=>{
                  var t=e.Current.ControlType;
                  return (t==ControlType.MenuItem||t==ControlType.ListItem||t==ControlType.Button||t==ControlType.RadioButton)
                    && (t==ControlType.MenuItem || !e.Current.IsOffscreen) && SafeLabel(OptionName(e)) && !Automation.Compare(e,button);
              }).ToArray();
            if(items.Length>=2 && items.Length<=64 && items.Any(e=>MatchesModel(current,OptionName(e))))return items;
        }
        return new AutomationElement[0];
    }
    static void VerifyModel(AutomationElement win,string desired){
        if(desired.Length>0 && !MatchesModel(CurrentModel(win),desired))
            throw new Exception("未确认已切换到「"+desired+"」，未发送。请核对桌面模型菜单");
    }
    static void SelectModel(IntPtr hwnd,AutomationElement win,string desired){
        if(desired.Length==0 || MatchesModel(CurrentModel(win),desired))return;
        if(!SafeLabel(desired))throw new Exception("桌面模型名称无效");
        var items=ModelItems(win);
        bool opened=items.Length==0;
        if(opened){
            ClickModel(hwnd,win,ModelButton(win));
            Thread.Sleep(550);
            items=ModelItems(win);
        }
        var options=items.Where(e=>String.Equals(OptionName(e),desired,StringComparison.OrdinalIgnoreCase)).ToArray();
        if(options.Length!=1){
            if(opened && items.Length>0)DismissPicker(hwnd,win,CurrentModel(win));
            throw new Exception("桌面菜单中未识别到唯一的「"+desired+"」，未发送");
        }
        object scroll;
        if(options[0].Current.IsOffscreen && options[0].TryGetCurrentPattern(ScrollItemPattern.Pattern,out scroll)){
            Guard(hwnd);
            ((ScrollItemPattern)scroll).ScrollIntoView();
            Thread.Sleep(250);
        }
        if(options[0].Current.IsOffscreen || !options[0].Current.IsEnabled)
            throw new Exception("模型选项不可见或不可用，未发送");
        ClickModel(hwnd,win,options[0]);
        for(int i=0;i<10;i++){
            Thread.Sleep(250);
            if(MatchesModel(CurrentModel(win),desired))return;
        }
        VerifyModel(win,desired);
    }
    // Dismiss only a confirmed background model picker, never the active application.
    static void DismissPicker(IntPtr hwnd,AutomationElement win,string current){
        Guard(hwnd);
        var menu=WorkMenu(win);
        if(menu==null || menu.Current.Name.Trim()!=current)return;
        Post(hwnd,0x100,0x1B,0x00010001);
        Post(hwnd,0x101,0x1B,unchecked((int)0xC0010001));
    }
    static string[] ReadOptions(IntPtr hwnd, AutomationElement win, string mode, bool refresh) {
        var existing=ModelItems(win);
        if(!refresh || existing.Length>0)return existing.Select(OptionName).Distinct().ToArray();
        Guard(hwnd);
        if((mode!="chat" && mode!="work") || Mode(Editor(win))!=mode)
            throw new Exception("请保持豆包输入框空白后再同步");
        var current=CurrentModel(win);
        if(!SafeLabel(current) || Find(win,ControlType.Menu).Any(m=>!m.Current.IsOffscreen) ||
           Find(win,ControlType.Button).Any(b=>b.Current.Name.StartsWith("停止生成")))
            throw new Exception("豆包正在工作或菜单不可用，暂未同步");
        var foreground=GetForegroundWindow();
        ClickModel(hwnd,win,ModelButton(win));
        for(int i=0;i<5;i++){
            Thread.Sleep(i==0?550:180);
            var labels=ModelItems(win).Select(OptionName).Distinct().ToArray();
            if(labels.Length<2)continue;
            if((Mode(Editor(win))!=mode && !(mode=="work" && WorkMenu(win)!=null)) || CurrentModel(win)!=current)
                throw new Exception("豆包页面已变化，暂未同步");
            if(GetForegroundWindow()==foreground && ModelItems(win).Length>0){
                if(WorkMenu(win)!=null)DismissPicker(hwnd,win,current);
                else if(ModelButton(win)!=null)ClickModel(hwnd,win,ModelButton(win));
            }
            return labels;
        }
        throw new Exception("未读取到模型列表，请展开豆包模型菜单后重试");
    }
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);

    // Only the explicit View command may change the user's active desktop.
    static void ViewWindow(IntPtr hwnd) {
        const string fallback="未能切到豆包，请用 Win + Tab 查看";
        if(Desktop(hwnd)=="other"){
            Guid target;
            if(Manager().GetWindowDesktopId(hwnd,out target)!=0 || !Desks().Contains(target))
                throw new Exception(fallback);
            var shell=(IShellServices)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("C2F03A33-21F5-47FA-B4BB-156362A2F239")));
            Guid service=new Guid("C5E0CDCA-7B6E-41B2-9FC4-D93975CC467B"), iid=typeof(IShellDesktops).GUID;
            object obj;
            IntPtr desk=IntPtr.Zero;
            try{
                if(shell.QueryService(ref service,ref iid,out obj)!=0)throw new Exception(fallback);
                var desktops=(IShellDesktops)obj;
                if(desktops.FindDesktop(ref target,out desk)!=0 || desk==IntPtr.Zero ||
                   Window()!=hwnd || desktops.SwitchDesktop(desk)!=0)throw new Exception(fallback);
            }finally{if(desk!=IntPtr.Zero)Marshal.Release(desk);}
            for(int i=0;i<30 && Desktop(hwnd)!="current";i++)Thread.Sleep(50);
        }
        if(Desktop(hwnd)!="current" || Window()!=hwnd)throw new Exception(fallback);
        if(IsIconic(hwnd))ShowWindowAsync(hwnd,9);
        for(int i=0;i<20 && IsIconic(hwnd);i++)Thread.Sleep(50);
        if(Desktop(hwnd)!="current" || IsIconic(hwnd))throw new Exception(fallback);
        SetForegroundWindow(hwnd);
        for(int i=0;i<12 && GetForegroundWindow()!=hwnd;i++)Thread.Sleep(50);
        if(GetForegroundWindow()!=hwnd)throw new Exception("已到豆包所在桌面，请点击任务栏中的豆包");
    }
    static int Main(string[] args) {
        SetProcessDPIAware();
        Console.OutputEncoding=new UTF8Encoding(false);
        Console.InputEncoding=new UTF8Encoding(false);
        try {
            if(args.Length==2 && ((args[0]=="--client-prepare" && args[1]=="WorkBuddy") || args[0]=="--client-check" || args[0]=="--client-send")){Client(args);return 0;}
            if(args.Contains("--probe") && Process.GetProcessesByName("Doubao").Length==0){
                Console.WriteLine("unknown closed");
                return 0;
            }
            var hwnd=Window();
            if(args.Contains("--view")){ ViewWindow(hwnd); return 0; }
            if(args.Contains("--move-other")){ MoveOther(hwnd); return 0; }
            if(args.Contains("--restore")){
                // SW_SHOWNOACTIVATE still covers other apps on the same desktop.
                if(Desktop(hwnd)!="other" || GetForegroundWindow()==hwnd)
                    throw new Exception("未确认豆包在另一桌面，已阻止还原");
                if(IsIconic(hwnd) && !ShowWindowAsync(hwnd,4))throw new Exception("还原窗口失败，请手动还原豆包");
                return 0;
            }
            var win=AutomationElement.FromHandle(hwnd);
            var location=Desktop(hwnd);
            otherOnly=args.Contains("--other-only");
            if(args.Contains("--probe")){
                Console.WriteLine(location+(args.Contains("--number")?" "+Number(hwnd):"")+" "+(IsIconic(hwnd)?"minimized":GetForegroundWindow()==hwnd?"foreground":Mode(Editor(win))));
                var source=WorkMenu(win)!=null?"work":Mode(Editor(win));
                Console.WriteLine(source);
                var current=CurrentModel(win);
                Console.WriteLine(SafeLabel(current)?current:"");
                foreach(var option in ReadOptions(hwnd,win,source,args.Contains("--models"))) Console.WriteLine(option);
                return 0;
            }
            var prompt=Console.In.ReadToEnd().Trim();
            if(prompt.Length==0||prompt.Length>6000||prompt.Any(char.IsControl))throw new Exception("仅支持纯文本消息");
            var mode=args.Contains("--chat")?"chat":"work";
            var foreground=GetForegroundWindow();
            Console.Error.WriteLine(location=="other"?"豆包位于另一虚拟桌面":location=="current"?"豆包在当前桌面后台":"未确认虚拟桌面归属");
            Guard(hwnd);
            AutomationElement editor;
            try{editor=Prepare(hwnd,win,mode);}
            catch(ElementNotAvailableException){
                // Only observe the transition. Never click New or Submit again.
                Thread.Sleep(800);
                Guard(hwnd);
                win=AutomationElement.FromHandle(hwnd);
                editor=Editor(win);
                if(Mode(editor)!=mode || Scopes(win).Length!=0 || !editor.Current.HasKeyboardFocus)
                    throw new Exception("豆包窗口切换尚未完成，未发送");
            }
            var arg=args.SingleOrDefault(a=>a.StartsWith("--model="));
            var desired=arg==null?"":arg.Substring(8).Trim();
            SelectModel(hwnd,win,desired);
            editor=Editor(win);
            VerifyModel(win,desired);
            if(desired.Length>0)Console.Error.WriteLine("已确认桌面模型 "+CurrentModel(win));
            try{Fill(hwnd,win,editor,prompt,mode);}
            catch(ElementNotAvailableException){
                // Only proceed when the complete original draft is still present.
                Guard(hwnd);
                win=AutomationElement.FromHandle(hwnd);
            }
            Submit(hwnd,win,prompt,desired);
            var answer=ReadReply(win,prompt,mode=="work");
            if(GetForegroundWindow()==foreground)Console.Error.WriteLine("提交前后前台窗口一致");
            Console.Write(answer);
            return 0;
        }catch(ElementNotAvailableException){Console.Error.WriteLine("豆包窗口正在切换，未自动重发");return 1;}
         catch(Exception err){Console.Error.WriteLine(String.IsNullOrEmpty(err.Message)?"豆包窗口不可用":err.Message);return 1;}
    }
}
