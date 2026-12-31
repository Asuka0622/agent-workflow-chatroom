using System;
using System.Linq;
using System.Text.RegularExpressions;
using System.Diagnostics;
using System.Threading;
using System.Windows.Automation;

// Compatible chat clients only. Never invoke a global shortcut or change desktops.
partial class DoubaoRelay {
    static bool Matches(AutomationElement e,string pattern) {
        return Regex.IsMatch(e.Current.Name.Trim(),pattern,RegexOptions.IgnoreCase);
    }
    static string[] ClientTurns(AutomationElement w,string role) {
        return Find(w,ControlType.Group).Concat(Find(w,ControlType.Custom))
            .Where(e=>Regex.IsMatch(e.Current.AutomationId+" "+e.Current.ClassName,
                @"\b("+role+@"-message|message-"+role+@"|conversation-turn-"+role+@")\b"))
            .Select(e=>String.Join("\n",Lines(e)).Trim()).ToArray();
    }
    static void GuardClient(IntPtr h) {
        if(!IsWindowVisible(h)||Desktop(h)!="other"||GetForegroundWindow()==h||IsIconic(h))
            throw new Exception("请在另一虚拟桌面保持客户端展开");
    }
    static void Client(string[] args) {
        string app=args[1];
        if(!new[]{"ChatGPT","Claude","WorkBuddy","Kimi"}.Contains(app))throw new Exception("仅支持手动转发");
        var candidates=Process.GetProcessesByName(app).AsEnumerable();
        if(app=="WorkBuddy")candidates=candidates.Concat(Process.GetProcessesByName("WorkBuddy-app"));
        var windows=candidates.Where(p=>p.MainWindowHandle!=IntPtr.Zero && IsWindowVisible(p.MainWindowHandle)).ToArray();
        if(windows.Length!=1)throw new Exception(windows.Length==0?"未找到已打开的窗口":"请只保留一个客户端窗口");
        var proc=windows[0];
        var h=proc.MainWindowHandle;
        string key=proc.Id+"-"+h.ToInt64()+"-"+proc.StartTime.Ticks;
        if(args[0]=="--client-prepare" && app=="WorkBuddy"){
            if(GetForegroundWindow()==h)throw new Exception("请先切回聊天室，避免移动正在使用的窗口");
            if(Desktop(h)=="current")MoveBackgroundWindow(h,IsIconic(h),()=>!proc.HasExited && proc.MainWindowHandle==h,app);
            if(Desktop(h)!="other"||GetForegroundWindow()==h)throw new Exception("未确认另一桌面，未还原窗口");
            if(IsIconic(h))ShowWindowAsync(h,4);
            return;
        }
        GuardClient(h);
        var w=AutomationElement.FromHandle(h);
        var buttons=Find(w,ControlType.Button);
        var fields=Find(w,ControlType.Edit).Where(e=>e.Current.IsEnabled && !e.Current.IsPassword &&
           (e.Current.ClassName.Contains("ProseMirror")||e.Current.AutomationId=="prompt-textarea"||
            Matches(e,@"^(Message (ChatGPT|Claude|Kimi|WorkBuddy)|发送消息|输入消息|输入你的问题)$"))).ToArray();
        object pattern;
        if(fields.Length!=1 || !fields[0].TryGetCurrentPattern(ValuePattern.Pattern,out pattern) ||
           ((ValuePattern)pattern).Current.IsReadOnly || Find(w,ControlType.Document).Length>1)
            throw new Exception("无法唯一确认聊天输入框");
        var field=(ValuePattern)pattern;
        if(field.Current.Value.Length!=0)throw new Exception("有草稿，已保留");
        const string stop=@"^(停止|停止生成|停止回答|stop|stop generating|stop response)$";
        if(buttons.Any(e=>Matches(e,stop)))throw new Exception("客户端正在生成");
        var user=ClientTurns(w,"user");
        var bot=ClientTurns(w,"assistant");
        var models=buttons.Where(e=>Regex.IsMatch(e.Current.AutomationId,@"^(model-selector|model-switcher|model-picker)(-button)?$"))
           .Select(e=>e.Current.Name.Trim()).Where(n=>Regex.IsMatch(n,@"^[\p{L}\p{N} ._+():-]{1,60}$")).Distinct().ToArray();
        string model=models.Length==1?models[0]:"";
        var binding=key+"|"+model;
        var marker=Find(w,ControlType.Text).Any(e=>Matches(e,@"^(What can I help with|Where should we begin|How can I help you today|有什么可以帮忙的|今天有什么计划|我们先从哪里开始|有什么我能帮你的吗)[？?]?$"));
        bool empty=marker && user.Length==0 && bot.Length==0 &&
          !buttons.Any(e=>Matches(e,@"^(复制回复|复制消息|copy response|copy message|重新生成|regenerate)$"));
        if(args[0]=="--client-check"){
            if(!empty)throw new Exception("请打开空白新对话后再检测");
            Console.WriteLine(binding);
            return;
        }
        var expected=Console.ReadLine();
        var previous=Console.ReadLine();
        var prompt=Console.In.ReadToEnd();
        if(binding!=expected || prompt.Length==0 || prompt.Length>6000)throw new Exception("窗口或模型已变化，请重新检测");
        if(!empty && (previous=="" || user.Length!=bot.Length || user.Length==0 ||
          Digest(user.Last()+"\n"+bot.Last())!=previous))throw new Exception("当前对话已变化，请打开空白新对话");
        GuardClient(h);
        if(field.Current.Value.Length!=0)throw new Exception("发现草稿，未发送");
        field.SetValue(prompt);
        Thread.Sleep(400);
        var now=ClientTurns(w,"user");
        if(!user.SequenceEqual(now) || !bot.SequenceEqual(ClientTurns(w,"assistant")))
            throw new Exception("对话已变化，已保留输入，未提交");
        var send=Find(w,ControlType.Button).Where(e=>e.Current.IsEnabled &&
            Matches(e,@"^(发送|发送消息|发送提示|Send|Send message|Send prompt)$")).ToArray();
        if(send.Length!=1 || !send[0].TryGetCurrentPattern(InvokePattern.Pattern,out pattern) ||
           field.Current.Value.Replace("\r\n","\n")!=prompt)
           throw new Exception("未确认内容或发送按钮，已保留输入，未提交");
        GuardClient(h);
        ((InvokePattern)pattern).Invoke();
        string last="";
        int stable=0;
        for(int i=0;i<145;i++){
            Thread.Sleep(700);
            var users=ClientTurns(w,"user");
            var replies=ClientTurns(w,"assistant");
            if(users.Length!=user.Length+1 || users.Last()!=prompt || replies.Length!=bot.Length+1 ||
               replies.Last()=="" || Find(w,ControlType.Button).Any(e=>Matches(e,stop))){stable=0;continue;}
            if(replies.Last()!=last){last=replies.Last();stable=0;continue;}
            if(++stable>=4){
                Console.WriteLine(Digest(prompt+"\n"+last));
                Console.Write(last);
                return;
            }
        }
        throw new Exception("未能确认本次回复，请查看客户端，未重发");
    }
    static string Digest(string text) {
        using(var sha=System.Security.Cryptography.SHA256.Create())
            return Convert.ToBase64String(sha.ComputeHash(System.Text.Encoding.UTF8.GetBytes(text)));
    }
}
