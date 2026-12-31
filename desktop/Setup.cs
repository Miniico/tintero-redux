using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("Tintero Redux Setup")]
[assembly: AssemblyProduct("Tintero Redux")]

internal static class Setup
{
    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            if (args.Length == 2 && args[0] == "--extract-only")
            {
                Extract(Path.GetFullPath(args[1]));
                return 0;
            }
            if (args.Length != 0) throw new ArgumentException("Unsupported installer options.");
            Application.EnableVisualStyles();
            var destination = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs", "Tintero Redux");
            if (MessageBox.Show("Install Tintero Redux for this Windows account?\n\n"
                + "Requires Python 3.10+ and the Microsoft Edge WebView2 Runtime. Setup downloads Python dependencies from PyPI. "
                + "You can reuse an existing Tintero engine and model.", "Tintero Redux Setup",
                MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return 0;
            if (Directory.Exists(destination)) throw new IOException("An installation already exists at " + destination
                + ". Use the portable ZIP in a separate folder for this version.");
            string python = FindPython();
            string configuration = SelectConfiguration();
            Extract(destination);
            File.AppendAllText(Path.Combine(destination, "Setup.log"), "Installing the Python environment.\r\n");
            string flags = Path.GetFileName(python).Equals("py.exe", StringComparison.OrdinalIgnoreCase) ? "-3 " : "";
            Run(python, flags + "-m venv .venv", destination);
            Run(Path.Combine(destination, ".venv", "Scripts", "python.exe"),
                "-m pip install --disable-pip-version-check --index-url https://pypi.org/simple -r requirements-redux.txt", destination);
            if (configuration != null) SetConfiguration(configuration, destination);
            CreateShortcut(destination);
            MessageBox.Show(configuration != null ? "Tintero Redux is ready. Open its desktop shortcut."
                : "Tintero Redux is installed. Follow the setup guide to select a Tintero engine and model.",
                "Tintero Redux Setup", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "Tintero Redux Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static void Extract(string destination)
    {
        if (Directory.Exists(destination)) throw new IOException("The destination already exists.");
        Directory.CreateDirectory(Path.GetDirectoryName(destination));
        string temporary = destination + "-" + Guid.NewGuid().ToString("N");
        Directory.CreateDirectory(temporary);
        try
        {
            using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("Payload.zip"))
            using (var archive = new ZipArchive(payload, ZipArchiveMode.Read))
                archive.ExtractToDirectory(temporary);
            Directory.Move(temporary, destination);
        }
        finally
        {
            if (Directory.Exists(temporary)) Directory.Delete(temporary, true);
        }
    }

    private static string FindPython()
    {
        foreach (string folder in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
            foreach (string name in new[] {"py.exe", "python.exe"})
            {
                if (string.IsNullOrWhiteSpace(folder) || folder.IndexOf("WindowsApps", StringComparison.OrdinalIgnoreCase) >= 0)
                    continue;
                string path = Path.Combine(folder.Trim('"'), name);
                if (File.Exists(path)) return path;
            }
        string windowsLauncher = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "py.exe");
        if (File.Exists(windowsLauncher)) return windowsLauncher;
        throw new FileNotFoundException("Install Python 3.10 or later from python.org and make it available in PATH.");
    }

    private static string SelectConfiguration()
    {
        if (MessageBox.Show("Do you want to reuse an existing Tintero engine profile (JSON)?",
            "Tintero Redux Setup", MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return null;
        using (var dialog = new OpenFileDialog {Filter = "Tintero profile (*.json)|*.json", CheckFileExists = true})
            return dialog.ShowDialog() == DialogResult.OK ? dialog.FileName : null;
    }

    private static void SetConfiguration(string profile, string destination)
    {
        var serializer = new JavaScriptSerializer {MaxJsonLength = 1000000};
        var data = serializer.Deserialize<Dictionary<string, object>>(File.ReadAllText(profile));
        string directory = Path.GetDirectoryName(profile);
        object cwd;
        data.TryGetValue("cwd", out cwd);
        data["cwd"] = Path.GetFullPath(Path.Combine(directory, Convert.ToString(cwd)));
        data.Remove("mcp_servers");
        data.Remove("mcpServers");
        data.Remove("api_key");
        File.WriteAllText(Path.Combine(destination, "redux.local.json"), serializer.Serialize(data));
    }

    private static void Run(string executable, string arguments, string directory)
    {
        var info = new ProcessStartInfo(executable, arguments) { WorkingDirectory = directory,
            UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden,
            RedirectStandardOutput = true, RedirectStandardError = true };
        using (var process = Process.Start(info))
        {
            var output = process.StandardOutput.ReadToEndAsync();
            var errors = process.StandardError.ReadToEndAsync();
            if (!process.WaitForExit(360000))
            {
                process.Kill();
                throw new TimeoutException("Python setup did not finish in six minutes.");
            }
            File.AppendAllText(Path.Combine(directory, "Setup.log"), output.Result + errors.Result);
            if (process.ExitCode != 0) throw new InvalidOperationException("Python setup failed. See " + Path.Combine(directory, "Setup.log"));
        }
    }

    private static void CreateShortcut(string destination)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic shortcut = shell.CreateShortcut(Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.Desktop), "Tintero Redux.lnk"));
        shortcut.TargetPath = Path.Combine(destination, "desktop", "TinteroRedux.exe");
        shortcut.WorkingDirectory = Path.Combine(destination, "desktop");
        shortcut.IconLocation = Path.Combine(destination, "desktop", "TinteroRedux.ico") + ",0";
        shortcut.Description = "Tintero Redux";
        shortcut.Save();
    }
}
