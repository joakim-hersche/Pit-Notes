// "Pit Notes.exe": starts the coach (dashboard, live goal coach, overlays if this copy has them) with the bundled Python, WITHOUT a console window:
// pythonw.exe runs it and everything it prints goes to reports\coach.log. Stop it with "Quit coach" in the Coach menu
// of the workbook (or the tray icon, when this copy has one).
// If the coach is already running it only opens the workbook window, so two coaches never share port 8765.
//
//   "Pit Notes.exe"            normal start, no console
//   "Pit Notes.exe" --console  start with a console window that prints everything (for debugging); Ctrl+C stops it
//   "Pit Notes.exe" --port N   other port than 8765 (testing; both options can be combined)
//
// Compiled as a Windows (not console) program: see build.ps1. Plain C# 5 so the csc that ships with Windows can build it.
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Threading;

class Launcher
{
    static int Port = 8765;

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBox(IntPtr hWnd, string text, string caption, uint type);

    // Every message says what happened in plain words and what to do next.
    static void Say(string text)
    {
        MessageBox(IntPtr.Zero, text, "Pit Notes", 0x30);   // MB_OK | MB_ICONWARNING
    }

    static void Info(string text)
    {
        MessageBox(IntPtr.Zero, text, "Pit Notes", 0x40);   // MB_OK | MB_ICONINFORMATION
    }

    static int Main(string[] args)
    {
        bool console = false;
        for (int k = 0; k < args.Length; k++)
        {
            if (args[k] == "--console") console = true;
            if (args[k] == "--port" && k + 1 < args.Length) Port = int.Parse(args[k + 1]);
        }
        string portArg = Port == 8765 ? "" : " --port " + Port;
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string py = Path.Combine(dir, @".venv\Scripts\python.exe");
        string pyw = Path.Combine(dir, @".venv\Scripts\pythonw.exe");
        string script = Path.Combine(dir, "ibt_coach.py");
        string log = Path.Combine(dir, @"reports\coach.log");
        if (!File.Exists(py) || !File.Exists(script))
        {
            Say("Pit Notes cannot find its program files in:\n" + dir + "\n\nWhat to do: run Setup.exe again. It repairs the installation and keeps your goals and reports.");
            return 1;
        }

        string state = CoachState();
        if (state == "coach")
        {   // already running: only open the workbook in its own app window (Chrome, else Edge)
            try
            {
                var o = new ProcessStartInfo(File.Exists(pyw) ? pyw : py, "\"" + Path.Combine(dir, "appwin.py") + "\" http://localhost:" + Port + "/index.html");
                o.UseShellExecute = false; o.CreateNoWindow = true; o.WorkingDirectory = dir;
                Process.Start(o);
            }
            catch (Exception) { Process.Start("http://localhost:" + Port + "/index.html"); }
            return 0;
        }
        if (state == "other")
        {
            Say("Pit Notes cannot start: another program is already using port " + Port + " on this PC.\n\nWhat to do: if Pit Notes is already open, switch to its window (or open http://localhost:" + Port + " in your browser). If not, restart your PC and start Pit Notes again.");
            return 1;
        }

        if (console)
        {   // visible console that stays open after the coach ends, so errors can be read
            // cmd /c "<line>": cmd strips the outer quotes, so the quoted paths inside survive
            string cmd = "/c \"title Pit Notes & \"" + py + "\" \"" + script + "\"" + portArg + " & echo. & echo Pit Notes stopped. & pause\"";
            var c = new ProcessStartInfo("cmd.exe", cmd);
            c.UseShellExecute = false; c.WorkingDirectory = dir; c.CreateNoWindow = false;
            Process.Start(c);
            return 0;
        }

        var psi = new ProcessStartInfo(File.Exists(pyw) ? pyw : py, "\"" + script + "\"" + portArg);
        psi.UseShellExecute = false;
        psi.WorkingDirectory = dir;
        psi.CreateNoWindow = true;
        Process p = Process.Start(psi);
        for (int i = 0; i < 60; i++)
        {   // up to 30 s: tell the user if the coach dies right away instead of leaving them with nothing
            if (p.HasExited)
            {
                Say("Pit Notes stopped right after starting.\n\nThe log file explains why. It opens now:\n" + log + "\n\nWhat to do: start Pit Notes again. If it stops again, run Setup.exe again. If that does not help, open an issue on the Pit Notes page and attach the log (it contains your Windows user name, so look it over first).");
                try { if (File.Exists(log)) Process.Start("notepad.exe", "\"" + log + "\""); } catch (Exception) { }
                return 1;
            }
            if (CoachState() == "coach") break;
            Thread.Sleep(500);
        }
        if (CoachState() != "coach")
            Info("Pit Notes is taking longer than usual to start. It is still running in the background.\n\nWhat to do: wait a minute; the dashboard opens by itself. If nothing opens, start \"Pit Notes (console)\" from the Start menu (folder Pit Notes): its window shows what is happening.");
        return 0;
    }

    // "coach" = our coach answers on the port, "other" = something else uses it, "none" = free
    static string CoachState()
    {
        if (!PortOpen(Port)) return "none";
        try
        {
            HttpWebRequest r = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + Port + "/api/ping");
            r.Timeout = 1500;
            r.Proxy = null;
            using (WebResponse w = r.GetResponse())
            using (StreamReader sr = new StreamReader(w.GetResponseStream()))
            {
                return sr.ReadToEnd().Contains("\"coach\"") ? "coach" : "other";
            }
        }
        catch (Exception) { return "other"; }
    }

    static bool PortOpen(int port)
    {
        try
        {
            using (var c = new TcpClient())
            {
                var r = c.BeginConnect("127.0.0.1", port, null, null);
                return r.AsyncWaitHandle.WaitOne(300) && c.Connected;
            }
        }
        catch (Exception) { return false; }
    }
}
