using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Text;
using System.Web.Script.Serialization;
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
            try
            {
                if (!IsLegacyInstall(root) && !File.Exists(Path.Combine(root, "redux.local.json")))
                {
                    using (var onboarding = new TinteroOnboarding(root))
                        if (onboarding.ShowDialog() != DialogResult.OK) return;
                }
                Application.Run(new TinteroWindow(Array.IndexOf(args, "--offline") >= 0));
            }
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

    private async Task<bool> IsReady(HttpClient http)
    {
        try
        {
            using (var response = await http.GetAsync(new Uri(Home, "/health")))
            {
                if (response.StatusCode != HttpStatusCode.OK) return false;
                string payload = await response.Content.ReadAsStringAsync();
                if (IsLegacyInstall(appRoot)) return payload.Contains("\"model_label\"");
                var health = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(payload);
                var identity = Path.Combine(appRoot, "redux.local.id");
                object serviceIdentity;
                if (health == null || !health.TryGetValue("redux_installation", out serviceIdentity) ||
                    !File.Exists(identity) || !string.Equals(File.ReadAllText(identity).Trim(), serviceIdentity as string))
                    throw new InvalidOperationException("Otra aplicación está usando el puerto local 8085. Cierra su servicio para abrir esta instalación.");
                object serviceOffline;
                if (offline && (!health.TryGetValue("redux_offline", out serviceOffline) || !object.Equals(serviceOffline, true)))
                    throw new InvalidOperationException("Esta instalación ya está abierta con las integraciones habilitadas. Cierra su servicio antes de iniciarla sin conexión.");
                return health.ContainsKey("model_label");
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

internal sealed class TinteroOnboarding : Form
{
    private readonly string root;
    private readonly string python;
    private readonly bool spanish = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "es";
    private readonly ListBox choices = new ListBox { Dock = DockStyle.Fill };
    private readonly Label info = new Label { Dock = DockStyle.Fill, AutoEllipsis = true };
    private readonly Button folder = new Button { AutoSize = true };
    private readonly Button file = new Button { AutoSize = true };
    private readonly Button reuse = new Button { AutoSize = true, Enabled = false };

    private sealed class Profile
    {
        public Profile() { }
        public string path { get; set; }
        public string model { get; set; }
        public string engine { get; set; }
        public string backend { get; set; }
        public bool vision { get; set; }
        public long bytes { get; set; }
        public override string ToString() { return Path.GetFileNameWithoutExtension(path) + "  ·  " + model; }
    }

    internal TinteroOnboarding(string appRoot)
    {
        root = appRoot;
        python = Path.Combine(root, ".venv", "Scripts", "python.exe");
        Text = Translate("Configura Tintero Redux", "Set up Tintero Redux");
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(740, 410);
        MinimumSize = new Size(630, 400);
        Font = SystemFonts.MessageBoxFont;
        var grid = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(18), RowCount = 5, ColumnCount = 1 };
        grid.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        grid.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        grid.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        grid.RowStyles.Add(new RowStyle(SizeType.Absolute, 72));
        grid.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        grid.Controls.Add(new Label { AutoSize = true, Font = new Font(Font.FontFamily, 15, FontStyle.Bold),
            Margin = new Padding(0, 0, 0, 8), Text = Translate("Motor y modelo locales", "Local engine and model") }, 0, 0);
        grid.Controls.Add(new Label { AutoSize = true, Margin = new Padding(0, 0, 0, 12), Text = Translate(
            "Elige un perfil de Tintero. Redux usará los archivos que ya tienes.",
            "Choose a Tintero profile. Redux will use the files you already have.") }, 0, 1);
        grid.Controls.Add(choices, 0, 2);
        info.Margin = new Padding(0, 8, 0, 4);
        grid.Controls.Add(info, 0, 3);
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoSize = true, FlowDirection = FlowDirection.RightToLeft };
        var cancel = new Button { Text = Translate("Cancelar", "Cancel"), AutoSize = true, DialogResult = DialogResult.Cancel };
        reuse.Text = Translate("Usar este perfil", "Use this profile");
        folder.Text = Translate("Buscar en carpeta…", "Browse folder…");
        file.Text = Translate("Elegir perfil JSON…", "Choose JSON profile…");
        buttons.Controls.AddRange(new Control[] { reuse, cancel, file, folder });
        grid.Controls.Add(buttons, 0, 4);
        Controls.Add(grid);
        CancelButton = cancel;
        AcceptButton = reuse;
        choices.SelectedIndexChanged += (sender, args) => ShowSelection();
        choices.DoubleClick += (sender, args) => { if (reuse.Enabled) reuse.PerformClick(); };
        folder.Click += async (sender, args) =>
        {
            using (var dialog = new FolderBrowserDialog { ShowNewFolderButton = false })
                if (dialog.ShowDialog(this) == DialogResult.OK) await FindProfiles(new[] { dialog.SelectedPath });
        };
        file.Click += async (sender, args) =>
        {
            using (var dialog = new OpenFileDialog { Filter = "Tintero (*.json)|*.json", CheckFileExists = true })
                if (dialog.ShowDialog(this) == DialogResult.OK) await ChooseFile(dialog.FileName);
        };
        reuse.Click += async (sender, args) =>
        {
            var profile = choices.SelectedItem as Profile;
            if (profile == null) return;
            await WithProbe(async () =>
            {
                await Probe("--import-profile", profile.path, "--output", Path.Combine(root, "redux.local.json"));
                DialogResult = DialogResult.OK;
            });
        };
        Shown += async (sender, args) => await FindProfiles(Locations());
    }

    private string Translate(string es, string en) { return spanish ? es : en; }

    private void ShowSelection()
    {
        var profile = choices.SelectedItem as Profile;
        reuse.Enabled = profile != null && choices.Enabled;
        if (profile == null) return;
        info.Text = string.Format("{0}  ·  {1:N1} GiB  ·  {2}\r\n{3}\r\n{4}", profile.backend,
            profile.bytes / 1073741824d, profile.vision ? Translate("con visión", "vision enabled") :
                Translate("solo texto", "text only"), profile.path, profile.engine);
    }

    private IEnumerable<string> Locations()
    {
        string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        string documents = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        var paths = new List<string> { root, Path.GetDirectoryName(root),
            Environment.GetEnvironmentVariable("TINTERO_SETUP_SOURCE"), Path.Combine(home, "Tintero"),
            Path.Combine(home, "Downloads"), documents, Path.Combine(local, "Tintero"), Path.Combine(local, "Programs"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Tintero") };
        foreach (var location in new[] { Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.Programs })
        {
            try
            {
                string directory = Environment.GetFolderPath(location);
                if (!Directory.Exists(directory)) continue;
                var shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) continue;
                dynamic shell = Activator.CreateInstance(shellType);
                foreach (string link in Directory.EnumerateFiles(directory, "*Tintero*.lnk"))
                {
                    dynamic shortcut = shell.CreateShortcut(link);
                    string targetPath = shortcut.TargetPath;
                    foreach (string target in new[] { (string)shortcut.WorkingDirectory,
                        string.IsNullOrEmpty(targetPath) ? null : Path.GetDirectoryName(targetPath) })
                    {
                        if (string.IsNullOrEmpty(target)) continue;
                        paths.Add(target);
                        if (Path.GetFileName(target).Equals("desktop", StringComparison.OrdinalIgnoreCase))
                            paths.Add(Path.GetDirectoryName(target));
                    }
                }
            }
            catch (Exception error)
            {
                if (!(error is IOException || error is UnauthorizedAccessException || error is COMException || error is ArgumentException))
                    throw;
                Debug.WriteLine(error.Message);
            }
        }
        return paths.FindAll(path => !string.IsNullOrWhiteSpace(path));
    }

    private async Task FindProfiles(IEnumerable<string> paths)
    {
        info.Text = Translate("Buscando perfiles de Tintero…", "Looking for Tintero profiles…");
        var args = new List<string> { "--discover" };
        args.AddRange(paths);
        await WithProbe(async () =>
        {
            var profiles = new JavaScriptSerializer().Deserialize<Profile[]>(await Probe(args.ToArray()));
            if (IsDisposed) return;
            choices.Items.Clear();
            choices.Items.AddRange(profiles);
            if (profiles.Length != 0) choices.SelectedIndex = 0;
            else info.Text = Translate("No hay perfiles compatibles en esas carpetas. Elige la carpeta de Tintero o su perfil JSON.",
                "No compatible profiles were found in those folders. Choose your Tintero folder or its JSON profile.");
        });
    }

    private async Task ChooseFile(string path)
    {
        await WithProbe(async () =>
        {
            var profile = new JavaScriptSerializer().Deserialize<Profile>(await Probe("--inspect", path));
            if (IsDisposed) return;
            int index = choices.Items.Add(profile);
            choices.SelectedIndex = index;
        });
    }

    private async Task WithProbe(Func<Task> action)
    {
        choices.Enabled = folder.Enabled = file.Enabled = reuse.Enabled = false;
        try { await action(); }
        catch (Exception error) { if (!IsDisposed) info.Text = error.Message; }
        finally
        {
            if (!IsDisposed)
            {
                choices.Enabled = folder.Enabled = file.Enabled = true;
                reuse.Enabled = choices.SelectedItem != null;
            }
        }
    }

    private async Task<string> Probe(params string[] args)
    {
        if (!File.Exists(python)) throw new FileNotFoundException(Translate(
            "Falta el entorno Python. Ejecuta el instalador de Redux o prepara la carpeta portátil con la guía.",
            "The Python environment is missing. Run Redux Setup or follow the portable setup guide."));
        var quoted = Array.ConvertAll(args, arg => "\"" + arg +
            new string('\\', arg.Length - arg.TrimEnd('\\').Length) + "\"");
        using (var process = Process.Start(new ProcessStartInfo(python,
            "-B -X utf8 -m serve.redux_onboarding " + string.Join(" ", quoted))
        {
            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        }))
        {
            var output = process.StandardOutput.ReadToEndAsync();
            var errors = process.StandardError.ReadToEndAsync();
            if (!await Task.Run(() => process.WaitForExit(20000)))
            {
                if (!process.HasExited) process.Kill();
                throw new TimeoutException(Translate("La búsqueda tardó demasiado. Elige la carpeta de Tintero.",
                    "Discovery took too long. Choose your Tintero folder."));
            }
            if (process.ExitCode != 0) throw new InvalidOperationException((await errors).Trim());
            return await output;
        }
    }
}
