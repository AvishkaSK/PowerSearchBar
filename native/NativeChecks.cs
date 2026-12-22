using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace PowerSearch {
  public static class NativeChecks {
    public static int Run(string[] args) {
      string root = args.Length > 0 ? Path.GetFullPath(args[0]) : Path.Combine(Path.GetTempPath(), "PowerSearch-check-" + Guid.NewGuid().ToString("N"));
      Directory.CreateDirectory(root);
      try {
        string files = Path.Combine(root, "files"); Directory.CreateDirectory(files);
        File.WriteAllText(Path.Combine(files, "native-unique.txt"), "A silver comet crosses the midnight horizon.");
        var prefs = new Preferences(); prefs.Folders.Add(files); prefs.LowMemory = true;
        string profile = Path.Combine(root, "profile"); Directory.CreateDirectory(profile);
        prefs.Save(Path.Combine(profile, "prefs.json"));
        Check(Preferences.Load(Path.Combine(profile, "prefs.json")).Folders.Single() == files, "preferences roundtrip");
        var engine = new Engine(profile); var clock = Stopwatch.StartNew(); engine.Scan(prefs, CancellationToken.None).GetAwaiter().GetResult();
        Check(engine.Search("silver comet", "All types", prefs.Folders, CancellationToken.None).Single().Entry.Name == "native-unique.txt", "text content search");
        Check(engine.Search("native-unique", "PDF", prefs.Folders, CancellationToken.None).Count == 0, "file type filter");
        Check(!Engine.InRoots(files + "-outside\\secret.txt", prefs.Folders), "folder boundary");
        var restored = new Engine(profile); restored.Load(prefs); Check(restored.Count == engine.Count, "index reload");
        Check(restored.Search("midnight horizon", "All types", prefs.Folders, CancellationToken.None).Count == 1, "persisted passage text");
        File.Delete(Path.Combine(files, "native-unique.txt")); engine.Scan(prefs, CancellationToken.None).GetAwaiter().GetResult(); Check(engine.Count == 0, "deleted file removal");
        if (args.Length > 1) {
          File.Copy(args[1], Path.Combine(files, "fixture.pdf"), true); engine.Scan(prefs, CancellationToken.None).GetAwaiter().GetResult();
          Check(engine.Search("electromagnetic", "PDF", prefs.Folders, CancellationToken.None).Any(m => m.Page == 2), "PDF content and page mapping: " + string.Join("; ", engine.Issues));
          var pdfReload = new Engine(profile); pdfReload.Load(prefs); Check(pdfReload.Search("electromagnetic", "PDF", prefs.Folders, CancellationToken.None).Count > 0, "PDF passage persistence");
        }
        string checksumFile = Path.Combine(root, "checksum.bin"); File.WriteAllBytes(checksumFile, new byte[1024]); bool rejected = false;
        try { Updater.CheckFile(checksumFile, new string('0', 64), 1024); } catch (IOException) { rejected = true; }
        Check(rejected, "changed update rejected");
        File.WriteAllText(Path.Combine(root, "results.txt"), "PASS\nElapsedMs=" + clock.ElapsedMilliseconds + "\nWorkingSetMB=" + Process.GetCurrentProcess().WorkingSet64 / 1024.0 / 1024 + "\n");
        return 0;
      } catch (Exception error) { File.WriteAllText(Path.Combine(root, "results.txt"), "FAIL\n" + error); return 1; }
    }
    static void Check(bool condition, string name) { if (!condition) throw new InvalidOperationException("Failed: " + name); }
  }
}
