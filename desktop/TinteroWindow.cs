using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Tintero Redux")]
[assembly: AssemblyProduct("Tintero Redux")]

internal sealed class TinteroWindow : Form
{
    private static readonly Uri Home = new Uri("http://127.0.0.1:8085/#company");
    private readonly string appRoot = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".."));
    private readonly bool offline;
    private bool updateRequested;
    private const int UseImmersiveDarkMode = 20;

    private static bool IsLegacyInstall(string root)
    {
        return File.Exists(Path.Combine(root, "launch-integrations.py")) &&
            File.Exists(Path.Combine(root, "coding-vision.json"));
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int enabled, int size);
    private readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill, Visible = false };
    private readonly Label status = new Label
    {
        Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter,
        Text = "Iniciando Tintero Redux y cargando el modelo local…", ForeColor = Color.Gainsboro
    };

    [STAThread]
    private static void Main(string[] args)
    {
        var root = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, ".."));
        var update = Path.Combine(root, ".redux-update");
        if (File.Exists(Path.Combine(update, "pending.json")))
        {
            var worker = Path.Combine(update, "worker.py");
            if (!File.Exists(worker))
            {
                MessageBox.Show("Falta el recuperador de una actualización pendiente.", "Tintero Redux");
                return;
            }
            Process.Start(new ProcessStartInfo
            {
                FileName = Path.Combine(root, ".venv", "Scripts", "python.exe"),
                Arguments = string.Format("-B {0}{1}{0} --recover {0}{2}{0} {3}", (char)34, worker, root, Process.GetCurrentProcess().Id),
                WorkingDirectory = root,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            });
            return;
        }
        using (var single = new Mutex(false, IsLegacyInstall(root) ? "TinteroCodingDesktop" : "TinteroReduxDesktop"))
        {
            try { if (!single.WaitOne(0)) return; }
            catch (AbandonedMutexException) { }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try { Application.Run(new TinteroWindow(Array.IndexOf(args, "--offline") >= 0)); }
            finally { single.ReleaseMutex(); }
        }
    }

    private TinteroWindow(bool offline)
    {
        this.offline = offline;
        Text = "Tintero Redux";
        Width = 1250;
        Height = 860;
        MinimumSize = new Size(640, 480);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(16, 14, 26);
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Controls.Add(web);
        Controls.Add(status);
        Shown += async (sender, args) => await OpenTintero();
    }

    protected override void OnHandleCreated(EventArgs args)
    {
        base.OnHandleCreated(args);
        int enabled = 1;
        DwmSetWindowAttribute(Handle, UseImmersiveDarkMode, ref enabled, sizeof(int));
    }

    private async Task OpenTintero()
    {
        try
        {
            var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                IsLegacyInstall(appRoot) ? "Tintero" : "Tintero Redux", "DesktopProfile");
            var environment = await CoreWebView2Environment.CreateAsync(null, data);
            await web.EnsureCoreWebView2Async(environment);
            await web.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(
                "Object.defineProperty(window, 'reduxNativeUpdater', {value: true});");
            web.CoreWebView2.WebMessageReceived += OnWebMessage;
            web.CoreWebView2.NavigationStarting += (sender, args) =>
            {
                var target = new Uri(args.Uri);
                args.Cancel = !IsLocal(target);
            };
            web.CoreWebView2.NewWindowRequested += (sender, args) => { args.Handled = true; };
            web.CoreWebView2.Settings.AreDevToolsEnabled = false;
            web.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            web.CoreWebView2.NavigationCompleted += (sender, args) =>
            {
                if (!args.IsSuccess)
                {
                    status.Text = "No se pudo abrir la interfaz local de Tintero Redux.";
                    return;
                }
                status.Visible = false;
                web.Visible = true;
                web.Focus();
            };
            await WaitForServer();
            if (!IsDisposed) web.Source = Home;
        }
        catch (Exception error)
        {
            if (!IsDisposed) status.Text = "Tintero Redux no pudo iniciarse.\r\n" + error.Message;
        }
    }

    private static bool IsLocal(Uri uri)
    {
        return uri.Scheme == Home.Scheme && uri.Host == Home.Host && uri.Port == Home.Port;
    }

    private async void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        Uri origin;
        if (!Uri.TryCreate(args.Source, UriKind.Absolute, out origin) || !IsLocal(origin) || origin.AbsolutePath != "/")
            return;
        string message;
        try { message = args.TryGetWebMessageAsString(); }
        catch (ArgumentException) { return; }
        if (message == "redux:start-update" && !updateRequested)
        {
            updateRequested = true;
            await web.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new CustomEvent('redux-native-update',{detail:" +
                Process.GetCurrentProcess().Id + "}));");
        }
        else if (message == "redux:update-rejected")
        {
            updateRequested = false;
        }
        else if (message == "redux:close-for-update" && updateRequested &&
                 File.Exists(Path.Combine(appRoot, ".redux-update", "pending.json")))
        {
            Close();
        }
    }

    private static async Task<bool> IsReady(HttpClient http)
    {
        try
        {
            using (var response = await http.GetAsync(new Uri(Home, "/health")))
            {
                return response.StatusCode == HttpStatusCode.OK &&
                    (await response.Content.ReadAsStringAsync()).Contains("\"model_label\"");
            }
        }
        catch (HttpRequestException) { return false; }
        catch (TaskCanceledException) { return false; }
    }

    private async Task WaitForServer()
    {
        using (var http = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false }))
        {
            http.Timeout = TimeSpan.FromSeconds(2);
            if (await IsReady(http)) return;
            using (var service = Process.Start(new ProcessStartInfo
            {
                FileName = Path.Combine(appRoot, ".venv", "Scripts", "python.exe"),
                Arguments = (IsLegacyInstall(appRoot) ? "-B launch-integrations.py --vision" : "-B redux.py") +
                    (offline ? " --offline" : ""),
                WorkingDirectory = appRoot,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden
            }))
            {
                for (int attempt = 0; attempt < 120 && !IsDisposed; ++attempt)
                {
                    if (await IsReady(http)) return;
                    if (service.HasExited) break;
                    await Task.Delay(1000);
                }
                if (!IsDisposed)
                    throw new InvalidOperationException("El servicio local no respondió en el puerto 8085.");
            }
        }
    }
}
