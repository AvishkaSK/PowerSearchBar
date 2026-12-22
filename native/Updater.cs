using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace PowerSearch {
  public sealed class Updater {
    readonly string directory;
    readonly Dictionary<string, object> trust;
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 32768 };
    string installer, checksum; long installerSize; bool busy;
    public bool Ready { get { return installer != null; } }
    public string Message = "Update service is not enabled by the publisher yet.";
    public Action<string> Changed;
    public Updater(string directory) {
      this.directory = Path.Combine(directory, "updates");
      using (var stream = typeof(Program).Assembly.GetManifestResourceStream("PowerSearch.update-trust.json"))
      using (var reader = new StreamReader(stream)) trust = json.Deserialize<Dictionary<string, object>>(reader.ReadToEnd());
      if (!string.IsNullOrEmpty((string)trust["manifestFileId"])) Message = "Ready to check for updates.";
    }
    void Report(string message) { Message = message; if (Changed != null) Changed(message); }
    public async Task Check() {
      if (busy || Ready || string.IsNullOrEmpty((string)trust["manifestFileId"]) || string.IsNullOrEmpty((string)trust["publicKeyXml"])) return;
      busy = true;
      try { await Task.Run(() => {
        Report("Checking for updates…");
        var bytes = DownloadBytes(DriveUrl((string)trust["manifestFileId"]), 32768);
        var envelope = json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(bytes));
        var payload = (string)envelope["payload"];
        Verify(payload, (string)envelope["signature"], (string)trust["publicKeyXml"]);
        var manifest = json.Deserialize<Dictionary<string, object>>(payload);
        if ((string)manifest["product"] != "com.powersearchbar.native" || (string)manifest["platform"] != "windows-anycpu") throw new IOException("This update is for a different application.");
        var version = new Version((string)manifest["version"]);
        if (version <= new Version(Program.Version)) { Report("You have the latest version."); return; }
        string hash = (string)manifest["sha256"]; long size = Convert.ToInt64(manifest["size"]);
        if (!System.Text.RegularExpressions.Regex.IsMatch(hash, "^[a-f0-9]{64}$") || size < 1024 || size > 400L * 1024 * 1024) throw new IOException("Update manifest is invalid.");
        Directory.CreateDirectory(directory); var partial = Path.Combine(directory, "download.part");
        try {
          Report("Downloading Power Search " + version + "…");
          using (var response = Response(DriveUrl((string)manifest["installerFileId"])))
          using (var input = response.GetResponseStream())
          using (var output = File.Create(partial)) {
            var buffer = new byte[65536]; int count; long total = 0;
            while ((count = input.Read(buffer, 0, buffer.Length)) > 0) { total += count; if (total > size) throw new IOException("Update size does not match."); output.Write(buffer, 0, count); }
            if (total != size) throw new IOException("Update download is incomplete.");
          }
          CheckFile(partial, hash, size);
          string final = Path.Combine(directory, "PowerSearch-Setup-" + version + ".exe");
          if (File.Exists(final)) File.Delete(final); File.Move(partial, final);
          installer = final; checksum = hash; installerSize = size;
          Report("Version " + version + " is ready. It will install when you quit.");
        } finally { if (File.Exists(partial)) File.Delete(partial); }
      }); }
      catch (Exception error) { Report("Update unavailable: " + error.Message); }
      finally { busy = false; }
    }
    public async Task<bool> Install() {
      if (!Ready) return false;
      try {
        await Task.Run(() => CheckFile(installer, checksum, installerSize));
        Process.Start(new ProcessStartInfo(installer, "/S /UPDATE") { UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden });
        installer = null; return true;
      } catch (Exception error) { Report("Update could not start: " + error.Message); return false; }
    }
    public static void Verify(string payload, string signature, string publicKeyXml) {
      using (var rsa = new RSACryptoServiceProvider()) {
        rsa.PersistKeyInCsp = false; rsa.FromXmlString(publicKeyXml);
        if (!rsa.VerifyData(Encoding.UTF8.GetBytes(payload), CryptoConfig.MapNameToOID("SHA256"), Convert.FromBase64String(signature))) throw new IOException("Publisher signature did not match.");
      }
    }
    public static void CheckFile(string file, string expected, long size) {
      if (new FileInfo(file).Length != size) throw new IOException("Update size did not match.");
      using (var sha = SHA256.Create()) using (var input = File.OpenRead(file)) {
        string actual = BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
        if (actual != expected) throw new IOException("Update checksum did not match. Installer was not run.");
      }
    }
    static string DriveUrl(string id) {
      if (!System.Text.RegularExpressions.Regex.IsMatch(id ?? "", "^[A-Za-z0-9_-]{10,200}$")) throw new IOException("Invalid Drive file ID.");
      return "https://drive.google.com/uc?export=download&id=" + id;
    }
    static bool Allowed(Uri uri) {
      return uri.Scheme == "https" && uri.IsDefaultPort && uri.UserInfo.Length == 0 &&
        (uri.Host == "drive.google.com" || uri.Host == "drive.usercontent.google.com" || uri.Host == "docs.google.com" || uri.Host.EndsWith(".googleusercontent.com", StringComparison.OrdinalIgnoreCase));
    }
    static HttpWebResponse Response(string url) {
      ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
      Uri uri = new Uri(url);
      for (int redirects = 0; redirects < 6; redirects++) {
        if (!Allowed(uri)) throw new IOException("Unexpected update download host.");
        var request = (HttpWebRequest)WebRequest.Create(uri); request.AllowAutoRedirect = false; request.Timeout = 30000; request.ReadWriteTimeout = 30000; request.UserAgent = "PowerSearch/" + Program.Version;
        var response = (HttpWebResponse)request.GetResponse();
        int status = (int)response.StatusCode;
        if (status >= 300 && status < 400) { string next = response.Headers["Location"]; response.Dispose(); uri = new Uri(uri, next); continue; }
        if (response.ContentType.IndexOf("text/html", StringComparison.OrdinalIgnoreCase) >= 0) { response.Dispose(); throw new IOException("Drive requires sign-in or download confirmation. Contact the publisher."); }
        return response;
      }
      throw new IOException("Too many update redirects.");
    }
    static byte[] DownloadBytes(string url, int limit) {
      using (var response = Response(url)) using (var input = response.GetResponseStream()) using (var output = new MemoryStream()) {
        var buffer = new byte[4096]; int count;
        while ((count = input.Read(buffer, 0, buffer.Length)) > 0) { if (output.Length + count > limit) throw new IOException("Update manifest is too large."); output.Write(buffer, 0, count); }
        return output.ToArray();
      }
    }
  }
}
