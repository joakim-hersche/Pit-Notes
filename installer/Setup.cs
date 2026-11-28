// Setup.exe: runs install.ps1 next to it (no admin rights needed, installs per user).
// It only starts install.ps1, a plain text file in the same folder that anyone can open in Notepad and read.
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
            Console.WriteLine("Setup cannot find its files.");
            Console.WriteLine("You probably started Setup.exe from inside the zip file.");
            Console.WriteLine("What to do: close this window, right-click the zip file, choose \"Extract All...\", click Extract,");
            Console.WriteLine("and start Setup.exe from the new folder.");
            Console.WriteLine();
            Console.WriteLine("Press Enter to close this window.");
            Console.ReadLine();
            return 1;
        }
        try
        {
            var psi = new ProcessStartInfo("powershell.exe",
                "-NoProfile -ExecutionPolicy Bypass -File \"" + ps1 + "\"");
            psi.UseShellExecute = false;
            psi.WorkingDirectory = dir;
            var p = Process.Start(psi);
            p.WaitForExit();
            return p.ExitCode;
        }
        catch (Exception e)
        {
            Console.WriteLine("Setup could not start Windows PowerShell, which it needs: " + e.Message);
            Console.WriteLine("What to do: restart your PC and try again. If it still fails, open an issue on the Pit Notes page and paste this text.");
            Console.WriteLine();
            Console.WriteLine("Press Enter to close this window.");
            Console.ReadLine();
            return 1;
        }
    }
}
