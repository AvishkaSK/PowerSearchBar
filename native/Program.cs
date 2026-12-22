using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace PowerSearch {
  static class Program {
    public const string Version = "1.0.0";
    [STAThread] static int Main(string[] args) {
      if (args.Length == 4 && args[0] == "--extract-pdf") return PdfHelper.Run(args[1], args[2], int.Parse(args[3]));
      if (args.Length >= 1 && args[0] == "--self-test") return NativeChecks.Run(args.Skip(1).ToArray());
      bool created;
      using (var mutex = new Mutex(true, "Local\\AVI.PowerSearch.Native", out created)) {
        if (!created) { NativeMethods.PostMessage((IntPtr)0xffff, NativeMethods.ShowMessage, IntPtr.Zero, IntPtr.Zero); return 0; }
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (sender, e) => MessageBox.Show(e.Exception.Message, "Power Search", MessageBoxButtons.OK, MessageBoxIcon.Information);
        try { Application.Run(new MainWindow(args.Contains("--background"))); return 0; }
        catch (Exception error) { MessageBox.Show("Power Search could not start.\n" + error.Message, "Power Search", MessageBoxButtons.OK, MessageBoxIcon.Error); return 1; }
      }
    }
  }
  static class NativeMethods {
    public static readonly int ShowMessage = RegisterWindowMessage("AVI.PowerSearch.Show.Native.V1");
    [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr hWnd, int id);
    [DllImport("user32.dll")] public static extern int RegisterWindowMessage(string name);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr handle, int message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr handle, int message, IntPtr wParam, string text);
  }
}
