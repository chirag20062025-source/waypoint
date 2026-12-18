using System;
using System.Drawing;
using System.Windows.Forms;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class WaypointBrowser : Form {
    readonly string ShellPage = new Uri(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"ui","index.html")).AbsoluteUri;
    const string Cloud = "http://127.0.0.1:8747";
    readonly WebView2 shell = new WebView2();
    readonly Dictionary<int,WebView2> pages = new Dictionary<int,WebView2>();
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength=16*1024*1024 };
    readonly HttpClient api = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false });
    CoreWebView2Environment env;
    int next, active;
    Rectangle viewport;
    string owner = "";
    string provider="waypoint";
    System.Diagnostics.Process runner;
    bool runningProject;
    void DisconnectProjects(){
        var old=runner; runner=null;
        if(old!=null){try{old.StandardInput.Close();}catch(InvalidOperationException){} old.Dispose();}
    }
    async Task ConnectProjects(){
        if(runningProject)return;
        if(runner!=null){DisconnectProjects();Emit(new {type="projects",connected=false});return;}
        using(var picker=new FolderBrowserDialog()){
            picker.Description="Save generated websites in this folder and automatically run their local previews.";
            if(picker.ShowDialog(this)!=DialogResult.OK)return;
            var node=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs","node.exe");
            if(!File.Exists(node))throw new Exception("Install Node.js 22 or newer for Windows to run generated websites.");
            var script=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"local-projects.mjs");
            var info=new System.Diagnostics.ProcessStartInfo(node,"\""+script+"\" --desktop"){
                WorkingDirectory=picker.SelectedPath,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,StandardOutputEncoding=Encoding.UTF8};
            runner=System.Diagnostics.Process.Start(info);
            if(await runner.StandardOutput.ReadLineAsync()!="{\"ready\":true}"){DisconnectProjects();throw new Exception("The local preview service did not start.");}
            Emit(new {type="projects",connected=true});
        }
    }
    async Task RunProject(string reply){
        if(runner==null || runningProject)return;
        runningProject=true;
        try{
            var bytes=Encoding.UTF8.GetBytes(json.Serialize(new {reply})+"\n");
            await runner.StandardInput.BaseStream.WriteAsync(bytes,0,bytes.Length);
            await runner.StandardInput.BaseStream.FlushAsync();
            var line=await runner.StandardOutput.ReadLineAsync();
            if(line==null){DisconnectProjects();Emit(new {type="projects",connected=false});throw new Exception("The local preview service stopped.");}
            var result=json.Deserialize<Dictionary<string,object>>(line);
            if(result.ContainsKey("error"))throw new Exception(Value(result,"error"));
            var url=Value(result,"url");
            if(!System.Text.RegularExpressions.Regex.IsMatch(url,@"^http://127[.]0[.]0[.]1:[0-9]{1,5}/project/[a-f0-9-]{36}/$"))throw new Exception("Invalid preview URL.");
            await NewTab(url);
            Emit(new {type="projectReady",folder=Value(result,"folder"),url});
        }finally{runningProject=false;}
    }
    readonly HashSet<string> freeIds=new HashSet<string>();
    readonly bool smoke;
    readonly string profile;
    public WaypointBrowser(bool test) {
        smoke = test;
        profile = test ? Path.Combine(Path.GetTempPath(),"waypoint-test-"+Guid.NewGuid()) :
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Waypoint","BrowserProfile");
        Text = "Waypoint Browser"; Size = new Size(1200,820); MinimumSize = new Size(700,480);
        StartPosition = FormStartPosition.CenterScreen;
        FormClosed+=(s,e)=>DisconnectProjects();
        Controls.Add(shell); shell.Dock = DockStyle.Fill;
        Shown += async delegate { try { await Start(); } catch(Exception e) { if(test){Trace(e.ToString());Close();return;} MessageBox.Show(e.Message,"Waypoint startup"); Close(); } };
    }
    void Trace(string msg){if(smoke) File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"smoke-trace.txt"),msg+Environment.NewLine);}
    async Task Start() {
        Trace("Starting"); if(smoke){var timer=new Timer();timer.Interval=45000;timer.Tick+=(s,e)=>{timer.Stop();Trace("Smoke timeout");Close();};timer.Start();}
        env = await CoreWebView2Environment.CreateAsync(null,profile);
        await shell.EnsureCoreWebView2Async(env); Trace("Shell initialized");
        var core = shell.CoreWebView2;

        core.Settings.AreDevToolsEnabled = false; core.Settings.AreDefaultContextMenusEnabled = false;
        core.NavigationStarting += (s,e) => { Trace("Shell navigation "+e.Uri+" expected "+ShellPage); if(!String.Equals(e.Uri,ShellPage,StringComparison.OrdinalIgnoreCase)) e.Cancel=true; };
        core.ProcessFailed+=(s,e)=>{Trace("Process failed "+e.ProcessFailedKind+" "+e.Reason);if(!smoke && e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited){MessageBox.Show("The Windows WebView2 renderer stopped. Close Waypoint and check that the Microsoft Edge WebView2 Runtime can start on this PC.","Waypoint Browser");Close();}}; core.NewWindowRequested += (s,e) => { e.Handled=true; };
        core.WebMessageReceived += async (s,e) => {
            if(!String.Equals(e.Source,ShellPage,StringComparison.OrdinalIgnoreCase)) return;
            try { await Command(json.Deserialize<Dictionary<string,object>>(e.WebMessageAsJson)); }
            catch(Exception ex) { Emit(new { type="error", message=ex is HttpRequestException ? "The cloud service could not be reached." : ex.Message }); }
        };
        core.NavigationCompleted+=(s,e)=>Trace("UI navigation "+e.IsSuccess+" "+e.WebErrorStatus);
        core.Navigate(ShellPage);
    }
    void Emit(object payload) { if(!IsDisposed && shell.CoreWebView2!=null) shell.CoreWebView2.PostWebMessageAsJson(json.Serialize(payload)); }
    static string Value(Dictionary<string,object> d,string k) { return d.ContainsKey(k) ? Convert.ToString(d[k]) : ""; }
    static bool PublicScheme(string text) { Uri u; return Uri.TryCreate(text,UriKind.Absolute,out u) && (u.Scheme=="https" || u.Scheme=="http") && u.UserInfo==""; }
    void LayoutPage() {
        foreach(var item in pages) {
            var show = item.Key==active && viewport.Width>50 && viewport.Height>50 && item.Value.Source!=null && item.Value.Source.AbsoluteUri!="about:blank";
            item.Value.Visible=show;
            if(show) { item.Value.Bounds=Rectangle.Intersect(ClientRectangle,viewport); item.Value.BringToFront(); }
        }
    }
    void Publish() {
        var tabs=pages.Select(x=>new { id=x.Key, title=x.Value.CoreWebView2==null || String.IsNullOrEmpty(x.Value.CoreWebView2.DocumentTitle)?"New tab":x.Value.CoreWebView2.DocumentTitle,
            url=x.Value.Source==null || x.Value.Source.AbsoluteUri=="about:blank"?"":x.Value.Source.AbsoluteUri }).ToArray();
        Emit(new {type="tabs",active,tabs}); LayoutPage();
    }
    async Task NewTab(string url) {
        var page=new WebView2(); int id=++next; active=id; pages.Add(id,page);
        page.Bounds=new Rectangle(0,0,1,1); Controls.Add(page);
        try { await page.EnsureCoreWebView2Async(env); }
        catch { pages.Remove(id); page.Dispose(); throw; }
        Trace("Tab initialized"); var c=page.CoreWebView2;
        c.Settings.IsWebMessageEnabled=false; c.Settings.AreHostObjectsAllowed=false;
        c.NavigationStarting+=(s,e)=>{ if(!PublicScheme(e.Uri) && e.Uri!="about:blank") e.Cancel=true; };
        c.NewWindowRequested+=async(s,e)=>{e.Handled=true; if(e.IsUserInitiated && PublicScheme(e.Uri)) await NewTab(e.Uri);};
        c.DocumentTitleChanged+=(s,e)=>Publish(); c.SourceChanged+=(s,e)=>Publish();
        c.NavigationCompleted+=(s,e)=>{Publish();};
        page.KeyDown+=(s,e)=>{ if(e.Control && e.KeyCode==Keys.L){shell.Focus(); Emit(new {type="address"});e.Handled=true;} };
        if(PublicScheme(url)) c.Navigate(url);
        Publish();
    }
    async Task Command(Dictionary<string,object> d) {
        string op=Value(d,"op"); WebView2 page; pages.TryGetValue(active,out page);
        switch(op) {
          case "projects": await ConnectProjects();break;
          case "runProject": await RunProject(Value(d,"reply"));break;
          case "ready": Trace("Shell ready"); await NewTab(""); if(smoke) await Smoke(); break;
          case "bounds":
            double scale=DeviceDpiScale();
            viewport=new Rectangle((int)(Convert.ToDouble(d["x"])*scale),(int)(Convert.ToDouble(d["y"])*scale),(int)(Convert.ToDouble(d["w"])*scale),(int)(Convert.ToDouble(d["h"])*scale)); LayoutPage(); break;
          case "new": await NewTab("");break;
          case "choose": {int tab=Convert.ToInt32(d["id"]);if(pages.ContainsKey(tab)){active=tab;Publish();}break;}
          case "close": { int tab=Convert.ToInt32(d["id"]); WebView2 old;
            if(pages.TryGetValue(tab,out old)){pages.Remove(tab); old.Dispose();if(active==tab)active=pages.Keys.LastOrDefault();if(pages.Count==0)await NewTab("");else Publish();}break;}
          case "navigate": {string url=Value(d,"url");if(page!=null && PublicScheme(url))page.CoreWebView2.Navigate(url);break;}
          case "back": if(page!=null && page.CanGoBack)page.GoBack();break;
          case "forward": if(page!=null && page.CanGoForward)page.GoForward();break;
          case "reload": if(page!=null && page.Source!=null)page.Reload();break;
          case "home": if(page!=null){int oldId=active;await NewTab("");pages.Remove(oldId);page.Dispose();Publish();}break;
          case "models": case "chat":
            if(op=="models") {owner=Value(d,"key").Trim();provider=Value(d,"provider");freeIds.Clear();}
            if(provider=="openrouter" || provider=="groq") await FreeModels(op,d);
            else using(var msg=new HttpRequestMessage(op=="models"?HttpMethod.Get:HttpMethod.Post,Cloud+(op=="models"?"/api/models":"/api/chat"))){
                msg.Headers.Authorization=new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",owner);
                if(op=="chat")msg.Content=new StringContent(json.Serialize(d["body"]),Encoding.UTF8,"application/json");
                using(var res=await api.SendAsync(msg)){
                    if(!res.IsSuccessStatusCode)throw new Exception(res.StatusCode==HttpStatusCode.Unauthorized?"Check your Waypoint access key.":"Cloud request failed ("+(int)res.StatusCode+"). Try again or choose another model.");
                    Emit(new {type=op,data=json.DeserializeObject(await res.Content.ReadAsStringAsync())});
                }
            }break;
        }
    }
    async Task FreeModels(string op,Dictionary<string,object> d) {
        bool groq=provider=="groq";
        string endpoint=groq?"https://api.groq.com/openai/v1/":"https://openrouter.ai/api/v1/";
        if(op=="models") {
            if(!groq){
                using(var check=new HttpRequestMessage(HttpMethod.Get,endpoint+"key")){
                    check.Headers.Authorization=new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",owner);
                    using(var result=await api.SendAsync(check))if(!result.IsSuccessStatusCode)throw new Exception("OpenRouter could not verify this API key.");
                }
            }
            Dictionary<string,object> listing;
            using(var get=new HttpRequestMessage(HttpMethod.Get,endpoint+"models")){
                if(groq)get.Headers.Authorization=new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",owner);
                using(var result=await api.SendAsync(get)){
                    if(!result.IsSuccessStatusCode)throw new Exception("The provider could not load models. Check your API key.");
                    listing=json.Deserialize<Dictionary<string,object>>(await result.Content.ReadAsStringAsync());
                }
            }
            var options=new List<object>();
            foreach(var item in (System.Collections.IEnumerable)listing["data"]){
                var m=(Dictionary<string,object>)item;
                string id=Value(m,"id");
                if(groq){
                    if(id!="openai/gpt-oss-20b" && id!="openai/gpt-oss-120b" && id!="qwen/qwen3.8-27b")continue;
                    freeIds.Add(id);options.Add(new {id,name=id,status="Configured"});continue;
                }
                var price=(Dictionary<string,object>)m["pricing"];
                if(!id.EndsWith(":free",StringComparison.Ordinal) || Value(price,"prompt")!="0" || Value(price,"completion")!="0")continue;
                freeIds.Add(id);options.Add(new {id,name=Value(m,"name"),status="Configured"});
            }
            Emit(new {type="models",data=options});return;
        }
        var body=(Dictionary<string,object>)d["body"];
        if(!freeIds.Contains(Value(body,"model")))throw new Exception("Choose a free model from the current catalog.");
        using(var msg=new HttpRequestMessage(HttpMethod.Post,endpoint+"chat/completions")){
            msg.Headers.Authorization=new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",owner);
            msg.Content=new StringContent(json.Serialize(new {model=body["model"],messages=body["messages"],max_tokens=2048}),Encoding.UTF8,"application/json");
            using(var res=await api.SendAsync(msg)){
                if(!res.IsSuccessStatusCode)throw new Exception((groq?"Groq":"OpenRouter")+" returned "+(int)res.StatusCode+". Try another free model.");
                var data=json.Deserialize<Dictionary<string,object>>(await res.Content.ReadAsStringAsync());
                var choice=((System.Collections.IEnumerable)data["choices"]).Cast<Dictionary<string,object>>().First();
                string reply=Value((Dictionary<string,object>)choice["message"],"content");
                if(String.IsNullOrWhiteSpace(reply))throw new Exception("The provider returned an empty reply.");
                Emit(new {type="chat",data=new {reply}});
            }
        }
    }
    double DeviceDpiScale(){ using(var g=CreateGraphics()) return g.DpiX/96.0; }
    async Task Smoke(){
        try {
            await NewTab("https://example.com");var p=pages[active];
            for(int i=0;i<100 && !p.CoreWebView2.DocumentTitle.Contains("Example Domain");i++)await Task.Delay(150);
            if(!p.CoreWebView2.DocumentTitle.Contains("Example Domain"))throw new Exception("external navigation failed");
            string result=await shell.ExecuteScriptAsync("document.querySelector('#ai').click(); !!document.querySelector('#model') && !document.querySelector('#assistant').hidden && destination('blue skies').includes('blue%20skies')");
            if(result!="true" || pages.Count!=2)throw new Exception("shell, search or tabs failed");
            File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"smoke-result.txt"),"PASS native navigation, tabs, search URL and chat panel");
        }catch(Exception e){File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"smoke-result.txt"),"FAIL "+e.Message);}
        Close();
    }
    [STAThread] static void Main(string[] args){ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;Application.EnableVisualStyles();Application.Run(new WaypointBrowser(args.Contains("--smoke")));}
}






