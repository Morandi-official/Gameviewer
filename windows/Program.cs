using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.Versioning;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: TargetFramework(".NETFramework,Version=v4.7.2")]
[assembly: AssemblyTitle("Gameviewer · 斗地主")]
[assembly: AssemblyProduct("Gameviewer")]
[assembly: AssemblyVersion("1.0.0.0")]

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        bool smokeTest = Array.IndexOf(args, "--smoke-test") >= 0;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        try
        {
            using (var window = new Viewer(smokeTest))
            {
                Application.Run(window);
                return window.ExitCode;
            }
        }
        catch (Exception ex)
        {
            ShowError(smokeTest, ex);
            return 1;
        }
    }

    internal static void ShowError(bool smokeTest, Exception ex)
    {
        string message = "无法启动对局助手。请完整解压到可写文件夹，并确认已安装最新的 " +
            "Microsoft Edge WebView2 运行时。安装网址见包内使用说明。\n\n" + ex.Message;
        if (smokeTest)
            File.WriteAllText(Path.Combine(AppContext.BaseDirectory, "smoke-error.txt"), ex.ToString());
        else
            MessageBox.Show(message, "Gameviewer", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }
}

internal sealed class Viewer : Form
{
    private const string Origin = "https://gameviewer.invalid/";
    private const string Home = Origin + "index.html";
    private readonly bool smokeTest;
    internal int ExitCode { get; private set; } = 1;

    internal Viewer(bool smokeTest)
    {
        this.smokeTest = smokeTest;
        Text = "Gameviewer · 斗地主";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.FromArgb(247, 246, 239);
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.Dpi;
    }

    protected override void OnLoad(EventArgs e)
    {
        base.OnLoad(e);
        var area = Screen.FromControl(this).WorkingArea;
        int ScalePixels(int v) => (int)Math.Round(v * DeviceDpi / 96.0);
        MinimumSize = new Size(Math.Min(area.Width, ScalePixels(360)),
                               Math.Min(area.Height, ScalePixels(400)));
        var target = SizeFromClientSize(new Size(ScalePixels(1100), ScalePixels(780)));
        Size = new Size(Math.Min(target.Width, area.Width), Math.Min(target.Height, area.Height));
        Location = new Point(area.Left + (area.Width - Width) / 2, area.Top + (area.Height - Height) / 2);
    }

    protected override async void OnShown(EventArgs e)
    {
        base.OnShown(e);
        try
        {
            var start = LoadViewerAsync();
            if (await Task.WhenAny(start, Task.Delay(TimeSpan.FromSeconds(45))) != start)
                throw new TimeoutException("WebView2 启动超时，请重试。");
            await start;
            ExitCode = 0;
            if (smokeTest) Close();
        }
        catch (Exception ex)
        {
            if (IsDisposed) return;
            Program.ShowError(smokeTest, ex);
            Close();
        }
    }

    private async Task LoadViewerAsync()
    {
        var folder = AppContext.BaseDirectory;
        CoreWebView2Environment.SetLoaderDllFolderPath(folder);
        var profile = Path.Combine(folder, "Gameviewer-Data");
        var environment = await CoreWebView2Environment.CreateAsync(null, profile);
        if (IsDisposed) return;

        var view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(view);
        await view.EnsureCoreWebView2Async(environment);
        if (IsDisposed) return;
        view.AllowExternalDrop = false;
        var core = view.CoreWebView2;
        var settings = core.Settings;
        settings.AreDevToolsEnabled = false;
        settings.AreHostObjectsAllowed = false;
        settings.IsWebMessageEnabled = false;
        settings.AreDefaultContextMenusEnabled = false;
        settings.IsStatusBarEnabled = false;
        settings.IsGeneralAutofillEnabled = false;
        settings.IsPasswordAutosaveEnabled = false;
        settings.AreBrowserAcceleratorKeysEnabled = false;
        core.NewWindowRequested += (_, e) => e.Handled = true;
        core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
        core.NavigationStarting += (_, e) => e.Cancel = e.Uri != Home;
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All,
            CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += (_, e) => ServeAsset(environment, e);

        var loaded = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        core.NavigationCompleted += (_, e) =>
        {
            if (e.IsSuccess) loaded.TrySetResult(true);
            else loaded.TrySetException(new InvalidOperationException("加载失败 " + e.WebErrorStatus));
        };
        core.Navigate(Home);
        await loaded.Task;
        view.Focus();

        if (smokeTest)
        {
            string ok = await core.ExecuteScriptAsync(
                "window.gameviewerReady === true && " +
                "DDZ.suggest({hand:'44', target:'33', landlord:'me', leader:'prev', next:3, prev:4})[0].cards === '44'");
            if (ok != "true") throw new InvalidOperationException("页面初始化或出牌建议自检失败。");
        }
    }

    // A virtual HTTPS origin keeps localStorage and workers usable without a listening socket.
    // A request name can only resolve to an embedded assembly resource, never to a disk path.
    private static void ServeAsset(CoreWebView2Environment env, CoreWebView2WebResourceRequestedEventArgs e)
    {
        string request = e.Request.Uri;
        Stream content = null;
        string type = null;
        if (e.Request.Method == "GET" && request.StartsWith(Origin, StringComparison.Ordinal))
        {
            var path = new Uri(request).AbsolutePath;
            switch (Path.GetExtension(path))
            {
                case ".html": type = "text/html; charset=utf-8"; break;
                case ".css": type = "text/css; charset=utf-8"; break;
                case ".js": type = "text/javascript; charset=utf-8"; break;
                case ".svg": type = "image/svg+xml"; break;
                case ".png": type = "image/png"; break;
                case ".woff2": type = "font/woff2"; break;
                case ".json": type = "application/json"; break;
            }
            if (type != null) content = typeof(Viewer).Assembly.GetManifestResourceStream("web" + path);
        }
        if (content == null)
        {
            e.Response = env.CreateWebResourceResponse(Stream.Null, 404, "Not Found", "");
            return;
        }
        string headers = "Content-Type: " + type + "\r\nCache-Control: no-store\r\n" +
            "X-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; " +
            "script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
            "worker-src 'self' blob:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";
        e.Response = env.CreateWebResourceResponse(content, 200, "OK", headers);
    }
}
