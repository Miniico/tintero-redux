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
    private const int UseImmersiveDarkMode = 20;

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
        using (var single = new Mutex(false, "TinteroReduxDesktop"))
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
                "Tintero Redux", "DesktopProfile");
            var environment = await CoreWebView2Environment.CreateAsync(null, data);
            await web.EnsureCoreWebView2Async(environment);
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
                Arguments = offline ? "redux.py --offline" : "redux.py",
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
