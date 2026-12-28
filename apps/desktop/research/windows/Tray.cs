// Short-lived Windows launcher. The Rust add-on owns the desktop mutex, tray
// and every Tauri window on its event loop in the resident JS service process.
using System;
using System.IO;
using Microsoft.Win32;
using System.Threading;
using System.Diagnostics;
using System.Security.Principal;
using System.Runtime.InteropServices;
using System.Windows.Forms;
internal static class Launcher {
  [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int process);
  static bool Has(string[] args,string flag){ return Array.IndexOf(args,flag)>=0; }
  static string Quote(string s){ return "\""+s+"\""; }
  static bool Active(string prefix){
    Mutex m;
    if(!Mutex.TryOpenExisting(prefix,out m))return false;
    using(m) {
      try { if(!m.WaitOne(0))return true; }
      catch(AbandonedMutexException){}
      m.ReleaseMutex();
      return false;
    }
  }
  [STAThread] static int Main(string[] args){
    bool probe=Has(args,"--probe");
    try{
      string id=probe?Environment.GetEnvironmentVariable("WB_WINDOW_TEST"):"main";
      if(probe&&(id==null||!System.Text.RegularExpressions.Regex.IsMatch(id,@"^check-[a-zA-Z0-9-]{1,60}$")))return 5;
      string prefix=@"Local\Personal.ResearchWorkbench."+WindowsIdentity.GetCurrent().User.Value+"."+id;
      string folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"ResearchWorkbench");
      if(probe)folder=Path.Combine(folder,"checks",id);
      string cmd=Has(args,"--quit")?"exit":Has(args,"--new-window")?"new":Has(args,"--background")?"background":"open";
      using(Mutex gate=new Mutex(false,prefix+".launch")){
        try{if(!gate.WaitOne(25000))return 4;}catch(AbandonedMutexException){}
        try{
          bool running=Active(prefix);
          if(Has(args,"--status"))return running?0:3;
          if(!probe && cmd!="exit"){
            const string key=@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Uninstall\PersonalResearchWorkbench";
            string registered=Registry.GetValue(key,"InstallLocation",null) as string;
            string version=Registry.GetValue(key,"DisplayVersion",null) as string;
            if(registered!=null && (!String.Equals(Path.GetFullPath(registered).TrimEnd('\\'),Path.GetDirectoryName(Application.ExecutablePath),StringComparison.OrdinalIgnoreCase) || version!="0.9.0"))
              throw new InvalidOperationException("启动入口与当前安装版本不一致。请使用开始菜单中的科研工作台。");
          }
          if(running){
            if(cmd=="background")return 0;
            using(EventWaitHandle evt=EventWaitHandle.OpenExisting(prefix+"."+cmd)){
              try{AllowSetForegroundWindow(Int32.Parse(File.ReadAllText(Path.Combine(folder,"owner.pid"))));}catch{}
              evt.Set();return 0;
            }
          }
          if(cmd=="exit")return 0;
          Directory.CreateDirectory(folder);
          string dir=AppDomain.CurrentDomain.BaseDirectory;
          var start=new ProcessStartInfo(Path.Combine(dir,"WorkbenchHost.exe"),Quote(Path.Combine(dir,"resident.mjs"))+" "+Quote(folder)+" "+Quote(prefix)+" "+cmd+(probe?" --probe":"")){
            UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=dir
          };
          foreach(var key in new[]{"NODE_OPTIONS","NODE_PATH","CODEX_WINDOWS_REGISTERED_CORE","CODEX_THREAD_ID","CODEX_SESSION_ID","CODEX_TOOL_CALL_ID","CODEX_MCP_PARENT_PID","CODEX_MCP_PARENT_BINDING","CODEX_INTERNAL_ORIGINATOR_OVERRIDE","CODEX_APP_TOOLS_PIPE_PATH"}) start.EnvironmentVariables.Remove(key);
          using(Process p=Process.Start(start)){
            AllowSetForegroundWindow(p.Id);
            for(int i=0;i<800;i++){
              if(p.HasExited)throw new Exception("后台启动失败，请检查本机工作台配置。");
              EventWaitHandle evt;
              if(Active(prefix)&&EventWaitHandle.TryOpenExisting(prefix+".open",out evt)){
                evt.Dispose(); File.WriteAllText(Path.Combine(folder,"owner.pid"),p.Id.ToString());return 0;
              }
              Thread.Sleep(20);
            }
            throw new Exception("后台尚未就绪。");
          }
        }finally{gate.ReleaseMutex();}
      }
    }catch(Exception e){if(!probe)MessageBox.Show(e.Message,"科研工作台");return 2;}
  }
}
