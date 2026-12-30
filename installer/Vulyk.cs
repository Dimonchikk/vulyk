// Запускає «Вулик» без чорного вікна й тримає значок біля годинника.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Вулик")]
[assembly: AssemblyProduct("Вулик")]
[assembly: AssemblyDescription("Вулик")]

static class Program
{
    const string Url = "http://127.0.0.1:4317";
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Node = Path.Combine(Root, "node", "node.exe");
    static readonly string Data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Vulyk");
    static readonly StringBuilder Errors = new StringBuilder();
    static Process server;
    static volatile bool closing;

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "--quit") { StopAll(); return 0; }
        bool first;
        using (new Mutex(true, "Local\\VulykApp", out first))
        {
            if (!first) { OpenWindow(); return 0; }
            Application.EnableVisualStyles();
            StopServers(); // залишок, якщо минулого разу програму закрили аварійно
            Directory.CreateDirectory(Data);
            try { StartServer(args.Length > 0 && args[0] == "--updated" ? "--updated" : "--open"); }
            catch (Exception e) { Fail(e.Message); return 1; }
            var menu = new ContextMenuStrip();
            menu.Items.Add("Відкрити Вулик", null, delegate { OpenWindow(); });
            menu.Items.Add("Папка з даними", null, delegate { Process.Start("explorer.exe", "\"" + Data + "\""); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Вийти", null, delegate { Application.Exit(); });
            using (var icon = new NotifyIcon { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), Text = "Вулик", ContextMenuStrip = menu, Visible = true })
            {
                icon.MouseClick += delegate(object s, MouseEventArgs e) { if (e.Button == MouseButtons.Left) OpenWindow(); };
                Application.Run();
                closing = true;
                icon.Visible = false;
            }
            StopServers();
            return 0;
        }
    }

    static void StartServer(string mode)
    {
        var info = new ProcessStartInfo(Node, "server.js " + mode)
        {
            WorkingDirectory = Path.Combine(Root, "app"), UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        info.EnvironmentVariables["VULYK_DATA"] = Data;
        server = new Process { StartInfo = info, EnableRaisingEvents = true };
        server.OutputDataReceived += delegate { };
        server.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) lock (Errors) { if (Errors.Length < 1500) Errors.AppendLine(e.Data); } };
        server.Exited += delegate
        {
            if (closing) return;
            closing = true;
            server.WaitForExit();
            if (server.ExitCode != 0) { string text; lock (Errors) text = Errors.ToString(); Fail(text); }
            Application.Exit();
        };
        server.Start();
        server.BeginOutputReadLine();
        server.BeginErrorReadLine();
    }

    static void Fail(string text)
    {
        MessageBox.Show("Вулик зупинився.\n\n" + text, "Вулик", MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    static void OpenWindow()
    {
        try { Process.Start("msedge.exe", "--app=" + Url); }
        catch { try { Process.Start(Url); } catch { } }
    }

    static bool RunsFrom(Process p, string file)
    {
        try { return string.Equals(p.MainModule.FileName, file, StringComparison.OrdinalIgnoreCase); }
        catch { return false; }
    }

    // Зупиняє лише Node.js із папки «Вулика» разом із запущеними ним програмами.
    static void StopServers()
    {
        foreach (var p in Process.GetProcessesByName("node"))
        {
            if (!RunsFrom(p, Node)) continue;
            try
            {
                using (var kill = Process.Start(new ProcessStartInfo("taskkill", "/pid " + p.Id + " /T /F") { UseShellExecute = false, CreateNoWindow = true })) kill.WaitForExit(10000);
                p.WaitForExit(5000);
            }
            catch { }
        }
    }

    static void StopAll()
    {
        int me = Process.GetCurrentProcess().Id;
        foreach (var p in Process.GetProcessesByName("Vulyk"))
            if (p.Id != me && RunsFrom(p, Application.ExecutablePath)) try { p.Kill(); p.WaitForExit(5000); } catch { }
        StopServers();
    }
}
