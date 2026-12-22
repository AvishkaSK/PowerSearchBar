using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Xml;

namespace PowerSearch {
  [DataContract] public sealed class Preferences {
    [DataMember] public List<string> Folders = new List<string>();
    [DataMember] public bool Background = true;
    [DataMember] public bool StartAtLogin;
    [DataMember] public bool AutoUpdate = true;
    [DataMember] public bool LowMemory = true;
    [DataMember] public bool Dark = true;
    [DataMember] public bool Animations = true;
    public static Preferences Load(string file) {
      try { using (var stream = File.OpenRead(file)) { var p = (Preferences)new DataContractJsonSerializer(typeof(Preferences)).ReadObject(stream); p.Folders = p.Folders ?? new List<string>(); return p; } }
      catch { return new Preferences(); }
    }
    public void Save(string file) {
      Directory.CreateDirectory(Path.GetDirectoryName(file));
      using (var stream = File.Create(file + ".tmp")) new DataContractJsonSerializer(typeof(Preferences)).WriteObject(stream, this);
      Storage.Replace(file + ".tmp", file);
    }
  }
  [DataContract] public sealed class Passage {
    [DataMember] public int Page;
    [DataMember] public string Text;
  }
  public sealed class Entry {
    public string Path, Name, Extension;
    public long Modified, Size;
    public bool Folder;
    public List<Passage> Passages = new List<Passage>();
  }
  public sealed class Match {
    public Entry Entry;
    public int Page, Score;
    public string Snippet;
  }
  public static class Storage {
    public static void Replace(string temporary, string target) {
      if (File.Exists(target)) File.Replace(temporary, target, null);
      else File.Move(temporary, target);
    }
    public static void Save(string file, IEnumerable<Entry> entries) {
      using (var writer = XmlWriter.Create(file + ".tmp", new XmlWriterSettings { Encoding = new UTF8Encoding(false), Indent = false })) {
        writer.WriteStartElement("index");
        foreach (var e in entries) {
          writer.WriteStartElement("entry"); writer.WriteAttributeString("path", e.Path); writer.WriteAttributeString("modified", e.Modified.ToString());
          writer.WriteAttributeString("size", e.Size.ToString()); writer.WriteAttributeString("folder", e.Folder ? "1" : "0");
          foreach (var p in e.Passages) { writer.WriteStartElement("text"); writer.WriteAttributeString("page", p.Page.ToString()); writer.WriteString(XmlSafe(p.Text)); writer.WriteEndElement(); }
          writer.WriteEndElement();
        }
        writer.WriteEndElement();
      }
      Replace(file + ".tmp", file);
    }
    static string XmlSafe(string text) { return new string((text ?? "").Where(c => XmlConvert.IsXmlChar(c)).ToArray()); }
    public static List<Entry> Load(string file, IEnumerable<string> roots, bool lowMemory) {
      var result = new List<Entry>(); long budget = lowMemory ? 16 * 1024 * 1024 : 64 * 1024 * 1024;
      if (!File.Exists(file)) return result;
      using (var reader = XmlReader.Create(file, new XmlReaderSettings { DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null, MaxCharactersInDocument = 180 * 1024 * 1024 })) {
        Entry current = null;
        while (reader.Read()) {
          if (reader.NodeType == XmlNodeType.Element && reader.Name == "entry") {
            var filePath = reader.GetAttribute("path");
            current = new Entry { Path = filePath, Name = System.IO.Path.GetFileName(filePath), Extension = System.IO.Path.GetExtension(filePath).ToLowerInvariant(), Modified = long.Parse(reader.GetAttribute("modified")), Size = long.Parse(reader.GetAttribute("size")), Folder = reader.GetAttribute("folder") == "1" };
            if (!Engine.InRoots(filePath, roots)) current = null;
            if (current != null) result.Add(current);
            if (result.Count >= (lowMemory ? 25000 : 100000)) break;
          } else if (reader.NodeType == XmlNodeType.Element && reader.Name == "text") {
            var page = int.Parse(reader.GetAttribute("page"));
            using (var subtree = reader.ReadSubtree()) {
              subtree.Read(); var text = subtree.ReadElementContentAsString();
              if (current != null && budget > 0) { text = text.Substring(0, (int)Math.Min(text.Length, budget)); budget -= text.Length; current.Passages.Add(new Passage { Page = page, Text = text }); }
            }
          }
        }
      }
      return result;
    }
  }
  public sealed class Engine {
    readonly object gate = new object();
    readonly string directory;
    List<Entry> entries = new List<Entry>();
    public volatile bool Busy;
    public string LastStatus = "Choose folders to begin.";
    public readonly List<string> Issues = new List<string>();
    public Action<string> Progress;
    static readonly HashSet<string> Ignored = new HashSet<string>(new[] { "windows", "appdata", "node_modules", "$recycle.bin", "system volume information", ".git", "program files", "program files (x86)", "programdata" }, StringComparer.OrdinalIgnoreCase);
    static readonly HashSet<string> TextTypes = new HashSet<string>(new[] { ".txt", ".md", ".csv", ".json", ".log", ".js", ".ts", ".java", ".py", ".html", ".css" });
    public Engine(string directory) { this.directory = directory; Directory.CreateDirectory(directory); }
    public int Count { get { lock (gate) return entries.Count; } }
    public static bool InRoots(string file, IEnumerable<string> roots) {
      foreach (var root in roots) {
        var prefix = root.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        if (string.Equals(file.TrimEnd(Path.DirectorySeparatorChar), root.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase) || file.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return true;
      }
      return false;
    }
    public void Load(Preferences settings) { lock (gate) entries = Storage.Load(Path.Combine(directory, "index.xml"), settings.Folders, settings.LowMemory); }
    public void Clear() { if (Busy) throw new InvalidOperationException("Pause indexing first."); lock (gate) entries.Clear(); Storage.Save(Path.Combine(directory, "index.xml"), new Entry[0]); }
    void Report(string message) { LastStatus = message; if (Progress != null) Progress(message); }
    public async Task Scan(Preferences settings, CancellationToken cancel, bool rebuild = false) {
      if (Busy) return; Busy = true;
      try { await Task.Run(() => ScanCore(settings, cancel, rebuild)); }
      finally { Busy = false; }
    }
    void ScanCore(Preferences settings, CancellationToken cancel, bool rebuild) {
      Issues.Clear(); var old = new Dictionary<string, Entry>(StringComparer.OrdinalIgnoreCase);
      lock (gate) foreach (var e in entries) old[e.Path] = e;
      var output = new List<Entry>(); var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      var queue = new Queue<string>(settings.Folders); var watch = Stopwatch.StartNew();
      long budget = settings.LowMemory ? 16 * 1024 * 1024 : 64 * 1024 * 1024;
      int limit = settings.LowMemory ? 25000 : 100000; bool limited = false, interrupted = false;
      Report("Finding your files…");
      while (queue.Count > 0) {
        if (cancel.IsCancellationRequested) { interrupted = true; break; }
        string folder = queue.Dequeue();
        try {
          if ((File.GetAttributes(folder) & FileAttributes.ReparsePoint) != 0) continue;
          foreach (string file in Directory.EnumerateFileSystemEntries(folder)) {
            if (cancel.IsCancellationRequested) { interrupted = true; break; }
            if (seen.Contains(file)) continue;
            if (output.Count >= limit) { limited = true; break; }
            try {
              var info = new FileInfo(file); bool isFolder = (info.Attributes & FileAttributes.Directory) != 0;
              if ((info.Attributes & FileAttributes.ReparsePoint) != 0 || isFolder && (Ignored.Contains(info.Name) || info.Name.StartsWith("."))) continue;
              seen.Add(file); if (isFolder) queue.Enqueue(file);
              long size = isFolder ? 0 : info.Length, modified = info.LastWriteTimeUtc.Ticks; Entry e;
              if (!rebuild && old.TryGetValue(file, out e) && e.Size == size && e.Modified == modified) {
                if (e.Passages.Sum(p => (long)p.Text.Length) > budget) e = new Entry { Path = file, Name = info.Name, Extension = info.Extension.ToLowerInvariant(), Size = size, Modified = modified, Folder = isFolder };
              } else {
                e = new Entry { Path = file, Name = info.Name, Extension = info.Extension.ToLowerInvariant(), Size = size, Modified = modified, Folder = isFolder };
                if (!isFolder && budget > 0) {
                  int cap = (int)Math.Min(budget, settings.LowMemory ? 200000 : 2000000);
                  if (TextTypes.Contains(e.Extension) && size <= 1024 * 1024) { using (var reader = new StreamReader(file, Encoding.UTF8, true)) { var buffer = new char[cap]; int n = reader.ReadBlock(buffer, 0, buffer.Length); e.Passages.Add(new Passage { Page = 0, Text = new string(buffer, 0, n) }); } }
                  else if (e.Extension == ".pdf" && size <= (settings.LowMemory ? 20L : 100L) * 1024 * 1024) {
                    try { e.Passages = PdfHelper.Extract(file, cap, cancel); }
                    catch (Exception error) { AddIssue(file + ": " + error.Message); }
                  }
                }
              }
              budget -= e.Passages.Sum(p => (long)p.Text.Length); output.Add(e);
            } catch (Exception error) { if (!(error is IOException || error is UnauthorizedAccessException || error is ArgumentException)) throw; AddIssue(file + ": " + error.Message); }
            if (watch.ElapsedMilliseconds > 400) { lock (gate) entries = output.ToList(); Report("Indexing · " + output.Count.ToString("N0") + " items"); watch.Restart(); Thread.Sleep(5); }
          }
        } catch (Exception error) { if (!(error is IOException || error is UnauthorizedAccessException)) throw; AddIssue(folder + ": " + error.Message); foreach (var e in old.Values.Where(e => InRoots(e.Path, new[] { folder }))) if (seen.Add(e.Path) && output.Count < limit) output.Add(e); }
        if (limited || interrupted) break;
      }
      if (limited || interrupted) foreach (var e in old.Values) if (!seen.Contains(e.Path) && InRoots(e.Path, settings.Folders) && output.Count < limit) output.Add(e);
      if (limited) AddIssue("Index limit reached. Choose fewer folders or disable low-memory mode.");
      lock (gate) entries = output;
      Storage.Save(Path.Combine(directory, "index.xml"), output);
      Report(output.Count.ToString("N0") + " items indexed" + (interrupted ? " · Paused" : limited ? " · Limit reached" : " · Ready") + (Issues.Count > 0 ? " · Some files unavailable" : ""));
    }
    void AddIssue(string message) { if (Issues.Count < 40) Issues.Add(message); }
    public List<Match> Search(string query, string type, IEnumerable<string> roots, CancellationToken cancel) {
      Entry[] snapshot; lock (gate) snapshot = entries.ToArray();
      var words = query.Trim().Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries); var found = new List<Match>();
      foreach (var e in snapshot) {
        cancel.ThrowIfCancellationRequested(); if (!InRoots(e.Path, roots) || !TypeMatches(e, type)) continue;
        bool named = words.All(w => e.Path.IndexOf(w, StringComparison.OrdinalIgnoreCase) >= 0);
        if (named) { found.Add(new Match { Entry = e, Score = words.Length == 0 ? 1 : e.Name.IndexOf(query, StringComparison.OrdinalIgnoreCase) >= 0 ? 100 : 70, Snippet = e.Path }); continue; }
        foreach (var p in e.Passages) if (words.All(w => p.Text.IndexOf(w, StringComparison.OrdinalIgnoreCase) >= 0)) {
          int start = Math.Max(0, p.Text.IndexOf(words[0], StringComparison.OrdinalIgnoreCase) - 50);
          found.Add(new Match { Entry = e, Page = p.Page, Score = 40, Snippet = p.Text.Substring(start, Math.Min(230, p.Text.Length - start)).Replace('\r', ' ').Replace('\n', ' ') }); break;
        }
      }
      return found.OrderByDescending(m => m.Score).ThenBy(m => m.Entry.Name, StringComparer.OrdinalIgnoreCase).Take(60).ToList();
    }
    static bool TypeMatches(Entry e, string type) {
      switch (type) {
        case "Folders": return e.Folder;
        case "PDF": return e.Extension == ".pdf";
        case "Documents": return new[] { ".pdf", ".txt", ".doc", ".docx", ".odt", ".rtf", ".md" }.Contains(e.Extension);
        case "Images": return new[] { ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg" }.Contains(e.Extension);
        case "Audio": return new[] { ".mp3", ".wav", ".flac", ".aac", ".m4a", ".ogg" }.Contains(e.Extension);
        case "Video": return new[] { ".mp4", ".mkv", ".avi", ".mov", ".webm", ".wmv" }.Contains(e.Extension);
        case "Presentations": return new[] { ".ppt", ".pptx", ".odp" }.Contains(e.Extension);
        default: return true;
      }
    }
  }
  public static class PdfHelper {
    public static List<Passage> Extract(string file, int cap, CancellationToken cancel) {
      string output = Path.Combine(Path.GetTempPath(), "PowerSearch-" + Guid.NewGuid().ToString("N") + ".json");
      try {
        using (var child = Process.Start(new ProcessStartInfo(System.Windows.Forms.Application.ExecutablePath, "--extract-pdf " + Quote(file) + " " + Quote(output) + " " + cap) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true, WindowStyle = ProcessWindowStyle.Hidden })) {
          var watch = Stopwatch.StartNew();
          while (!child.WaitForExit(100)) {
            child.Refresh(); if (cancel.IsCancellationRequested || watch.ElapsedMilliseconds > 15000 || child.WorkingSet64 > 220L * 1024 * 1024) { child.Kill(); child.WaitForExit(3000); throw new IOException("PDF extraction stopped at its resource limit. Filename search is available."); }
          }
          if (child.ExitCode != 0 || !File.Exists(output)) { string error = child.StandardError.ReadToEnd(); throw new IOException("PDF could not be read. " + error.Substring(0, Math.Min(500, error.Length))); }
        }
        using (var stream = File.OpenRead(output)) return (List<Passage>)new DataContractJsonSerializer(typeof(List<Passage>)).ReadObject(stream);
      } finally { try { File.Delete(output); } catch { } }
    }
    public static int Run(string input, string output, int cap) {
      try {
        var passages = new List<Passage>();
        using (var document = UglyToad.PdfPig.PdfDocument.Open(input)) {
          for (int i = 1; i <= document.NumberOfPages && cap > 0; i++) {
            string text = UglyToad.PdfPig.DocumentLayoutAnalysis.TextExtractor.ContentOrderTextExtractor.GetText(document.GetPage(i));
            if (text.Length > cap) text = text.Substring(0, cap); cap -= text.Length;
            if (text.Length > 0) passages.Add(new Passage { Page = i, Text = text });
          }
        }
        using (var stream = File.Create(output)) new DataContractJsonSerializer(typeof(List<Passage>)).WriteObject(stream, passages);
        return 0;
      } catch (Exception error) { string message = error.GetType().Name + ": " + error.Message; Console.Error.WriteLine(message.Substring(0, Math.Min(1800, message.Length))); return 1; }
    }
    public static string Quote(string value) { return "\"" + value.Replace("\"", "\\\"") + "\""; }
  }
}
