// Setup.exe: runs install.ps1 next to it (no admin rights needed, installs per user).
using System;
using System.Diagnostics;
using System.IO;

class Setup
{
    static int Main()
    {
        Console.Title = "Pit Notes - Setup";
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string ps1 = Path.Combine(dir, "install.ps1");
        if (!File.Exists(ps1))
        {
            Console.WriteLine("install.ps1 not found. Unzip the whole folder first, then run Setup.exe from it.");
            Console.WriteLine("Press Enter to close.");
            Console.ReadLine();
            return 1;
        }
        var psi = new ProcessStartInfo("powershell.exe",
            "-NoProfile -ExecutionPolicy Bypass -File \"" + ps1 + "\"");
        psi.UseShellExecute = false;
        psi.WorkingDirectory = dir;
        var p = Process.Start(psi);
        p.WaitForExit();
        return p.ExitCode;
    }
}
