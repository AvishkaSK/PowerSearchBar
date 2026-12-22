using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace PowerSearch {
  public sealed class MainWindow : Form {
    readonly string data = Environment.GetEnvironmentVariable("POWER_SEARCH_TEST_DATA") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "PowerSearch");
    Preferences preferences;
    readonly Engine engine;
    readonly TextBox query = new TextBox();
    readonly ComboBox filter = new ComboBox();
    readonly ListView results = new ListView();
    readonly Label status = new Label(), heading = new Label(), scope = new Label();
    readonly Button foldersButton = new Button(), settingsButton = new Button(), refreshButton = new Button(), pauseButton = new Button();
    readonly NotifyIcon tray;
    readonly System.Windows.Forms.Timer debounce = new System.Windows.Forms.Timer { Interval = 170 };
    readonly System.Windows.Forms.Timer rescanTimer = new System.Windows.Forms.Timer { Interval = 300000 };
    readonly System.Windows.Forms.Timer updateTimer = new System.Windows.Forms.Timer { Interval = 6 * 60 * 60 * 1000 };
    readonly Updater updater;
    CancellationTokenSource scanCancel = new CancellationTokenSource(), searchCancel = new CancellationTokenSource();
    List<Match> matches = new List<Match>(); bool exiting, loaded, updateExit;
    Panel splash; System.Windows.Forms.Timer splashTimer;
    public MainWindow(bool background) {
      Directory.CreateDirectory(data); preferences = Preferences.Load(Path.Combine(data, "preferences.json"));
      if (!File.Exists(Path.Combine(data, "preferences.json"))) ImportLocations();
      engine = new Engine(data); updater = new Updater(data); updater.Changed += message => Ui(() => { if (!engine.Busy) status.Text = message; });
      Text = "Power Search"; Font = new Font("Segoe UI", 10); AutoScaleMode = AutoScaleMode.Dpi;
      Size = new Size(820, 570); MinimumSize = new Size(600, 390); StartPosition = FormStartPosition.CenterScreen;
      using (var stream = typeof(Program).Assembly.GetManifestResourceStream("PowerSearch.icon.ico")) Icon = new Icon(stream);
      BuildUI(); ApplyTheme();
      tray = new NotifyIcon { Icon = Icon, Text = "Power Search · Ctrl+Space", Visible = true };
      var menu = new ContextMenuStrip(); menu.Items.Add("Open Power Search", null, (s, e) => ShowSearch());
      menu.Items.Add("Settings", null, (s, e) => { ShowSearch(); OpenSettings(); }); menu.Items.Add("Quit", null, (s, e) => Quit());
      tray.ContextMenuStrip = menu; tray.DoubleClick += (s, e) => ShowSearch();
      engine.Progress = message => Ui(() => { status.Text = message; pauseButton.Enabled = engine.Busy; if (loaded && !string.IsNullOrWhiteSpace(query.Text)) QueueSearch(); });
      debounce.Tick += async (s, e) => { debounce.Stop(); await Search(); };
      rescanTimer.Tick += async (s, e) => { if (!engine.Busy) await Scan(); };
      updateTimer.Tick += async (s, e) => { if (preferences.AutoUpdate) await updater.Check(); };
      Shown += async (s, e) => {
        NativeMethods.SendMessage(query.Handle, 0x1501, IntPtr.Zero, "Search file names or words inside a PDF…");
        if (!NativeMethods.RegisterHotKey(Handle, 1, 0x4002, 0x20)) status.Text = "Ctrl+Space is already used by another app. Open Power Search from its tray icon.";
        if (background && preferences.Background) Hide(); else if (preferences.Animations && !SystemInformation.HighContrast) ShowSplash();
        try { await Task.Run(() => engine.Load(preferences)); } catch { status.Text = "Saved index could not be read. Refresh to rebuild it."; }
        loaded = true; UpdateScope(); await Search(); await Scan(); rescanTimer.Start(); updateTimer.Start();
        if (preferences.AutoUpdate) await updater.Check();
      };
      FormClosing += async (s, e) => {
        if (!exiting && preferences.Background && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); return; }
        if (engine.Busy && !updateExit) { e.Cancel = true; scanCancel.Cancel(); status.Text = "Finishing the current file before closing…"; while (engine.Busy) await Task.Delay(100); exiting = true; Close(); return; }
        if (!updateExit && updater.Ready && preferences.AutoUpdate) { e.Cancel = true; exiting = true; if (await updater.Install()) { updateExit = true; Close(); } else { updateExit = true; Close(); } }
      };
      FormClosed += (s, e) => { scanCancel.Cancel(); searchCancel.Cancel(); NativeMethods.UnregisterHotKey(Handle, 1); tray.Visible = false; tray.Dispose(); debounce.Dispose(); rescanTimer.Dispose(); updateTimer.Dispose(); if (splashTimer != null) splashTimer.Dispose(); };
    }
    protected override void WndProc(ref Message m) { if (m.Msg == 0x0312 || m.Msg == NativeMethods.ShowMessage) { if (Visible && ContainsFocus && m.Msg == 0x0312) HideOrQuit(); else ShowSearch(); } base.WndProc(ref m); }
    void BuildUI() {
      var layout = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(24, 18, 24, 14), ColumnCount = 1, RowCount = 6 };
      layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 45)); layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 52)); layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 43)); layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 32)); layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 32));
      var title = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2 }; title.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); title.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 104));
      heading.Text = "Power Search"; heading.Font = new Font("Segoe UI", 20, FontStyle.Bold); heading.Dock = DockStyle.Fill; heading.AccessibleName = "Power Search";
      settingsButton.Text = "Settings"; settingsButton.Dock = DockStyle.Fill; settingsButton.Click += (s, e) => OpenSettings(); title.Controls.Add(heading, 0, 0); title.Controls.Add(settingsButton, 1, 0); layout.Controls.Add(title, 0, 0);
      var search = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, Padding = new Padding(0, 6, 0, 6) }; search.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); search.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 137));
      query.Font = new Font("Segoe UI", 16); query.Dock = DockStyle.Fill; query.AccessibleName = "Search files and PDF text"; query.TextChanged += (s, e) => QueueSearch();
      filter.DropDownStyle = ComboBoxStyle.DropDownList; filter.Items.AddRange(new object[] { "All types", "Documents", "PDF", "Images", "Audio", "Video", "Presentations", "Folders" }); filter.SelectedIndex = 0; filter.Dock = DockStyle.Fill; filter.AccessibleName = "File type"; filter.SelectedIndexChanged += (s, e) => QueueSearch();
      search.Controls.Add(query, 0, 0); search.Controls.Add(filter, 1, 0); layout.Controls.Add(search, 0, 1);
      var locations = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 4 }; locations.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 165)); locations.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); locations.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 105)); locations.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 95));
      foldersButton.Text = "Choose folders…"; foldersButton.Dock = DockStyle.Fill; foldersButton.Click += async (s, e) => await ChooseFolder();
      scope.Dock = DockStyle.Fill; scope.TextAlign = ContentAlignment.MiddleLeft; scope.AutoEllipsis = true;
      refreshButton.Text = "Refresh"; refreshButton.Dock = DockStyle.Fill; refreshButton.Click += async (s, e) => await Scan();
      pauseButton.Text = "Pause"; pauseButton.Enabled = false; pauseButton.Dock = DockStyle.Fill; pauseButton.Click += (s, e) => { scanCancel.Cancel(); status.Text = "Pausing…"; };
      locations.Controls.Add(foldersButton, 0, 0); locations.Controls.Add(scope, 1, 0); locations.Controls.Add(refreshButton, 2, 0); locations.Controls.Add(pauseButton, 3, 0); layout.Controls.Add(locations, 0, 2);
      results.Dock = DockStyle.Fill; results.View = View.Details; results.FullRowSelect = true; results.MultiSelect = false; results.HideSelection = false; results.BorderStyle = BorderStyle.None; results.AccessibleName = "Search results"; results.Columns.Add("Name", 230); results.Columns.Add("Location or matching text", 420); results.Columns.Add("Page", 55);
      results.DoubleClick += (s, e) => OpenResult(false); results.KeyDown += (s, e) => { if (e.KeyCode == Keys.Enter) { OpenResult(false); e.Handled = true; } };
      var context = new ContextMenuStrip(); context.Items.Add("Open", null, (s, e) => OpenResult(false)); context.Items.Add("Show in folder", null, (s, e) => OpenResult(true)); results.ContextMenuStrip = context;
      layout.Controls.Add(results, 0, 3); status.Dock = DockStyle.Fill; status.TextAlign = ContentAlignment.MiddleLeft; status.AutoEllipsis = true; status.AccessibleName = "Indexing status"; layout.Controls.Add(status, 0, 4);
      var hint = new Label { Dock = DockStyle.Fill, Text = "Ctrl+Space  open / hide     Enter  open result     Esc  hide     AVI'S HOME", TextAlign = ContentAlignment.MiddleLeft, Font = new Font("Segoe UI", 9) }; layout.Controls.Add(hint, 0, 5); Controls.Add(layout);
      KeyPreview = true; KeyDown += (s, e) => { if (e.KeyCode == Keys.Escape) HideOrQuit(); if (e.Control && e.KeyCode == Keys.Oemcomma) OpenSettings(); if (e.Control && e.KeyCode == Keys.Q) Quit(); };
      query.KeyDown += (s, e) => { if (e.KeyCode == Keys.Down && results.Items.Count > 0) { results.Focus(); results.Items[0].Selected = true; e.Handled = true; } if (e.KeyCode == Keys.Enter && results.Items.Count > 0) { results.Items[0].Selected = true; OpenResult(false); e.SuppressKeyPress = true; } };
    }
    void Ui(Action action) { if (!IsDisposed && IsHandleCreated) { try { BeginInvoke(action); } catch (InvalidOperationException) { } } }
    void UpdateScope() { scope.Text = preferences.Folders.Count == 0 ? "No folders selected · Add a folder to begin" : preferences.Folders.Count + " selected folder(s)"; }
    void QueueSearch() { if (!loaded) return; searchCancel.Cancel(); debounce.Stop(); debounce.Start(); }
    async Task Search() {
      searchCancel.Cancel(); searchCancel = new CancellationTokenSource(); var token = searchCancel.Token;
      string text = query.Text, type = (string)filter.SelectedItem; var roots = preferences.Folders.ToArray();
      try {
        var found = await Task.Run(() => engine.Search(text, type, roots, token)); if (token.IsCancellationRequested) return;
        matches = found; results.BeginUpdate(); results.Items.Clear();
        foreach (var m in found) { var row = new ListViewItem((m.Entry.Folder ? "[Folder] " : "") + m.Entry.Name); row.SubItems.Add(m.Snippet); row.SubItems.Add(m.Page > 0 ? m.Page.ToString() : ""); row.ToolTipText = m.Entry.Path; results.Items.Add(row); }
        results.EndUpdate(); if (!engine.Busy) status.Text = engine.Count == 0 ? "Choose folders to start searching. Your files stay on this computer." : found.Count + " result(s) · " + engine.Count.ToString("N0") + " items indexed";
      } catch (OperationCanceledException) { }
    }
    async Task Scan(bool rebuild = false) {
      if (engine.Busy || preferences.Folders.Count == 0) return;
      scanCancel.Dispose(); scanCancel = new CancellationTokenSource(); foldersButton.Enabled = false; refreshButton.Enabled = false; pauseButton.Enabled = true;
      try { await engine.Scan(preferences, scanCancel.Token, rebuild); }
      catch (Exception error) { status.Text = "Indexing stopped: " + error.Message; }
      finally { foldersButton.Enabled = true; refreshButton.Enabled = true; pauseButton.Enabled = false; }
      await Search();
    }
    async Task ChooseFolder() {
      if (engine.Busy) { status.Text = "Pause indexing before changing folders."; return; }
      using (var dialog = new FolderBrowserDialog { Description = "Choose a folder Power Search may search", ShowNewFolderButton = false }) {
        if (dialog.ShowDialog(this) != DialogResult.OK) return;
        if (!preferences.Folders.Contains(dialog.SelectedPath, StringComparer.OrdinalIgnoreCase)) preferences.Folders.Add(dialog.SelectedPath);
      }
      SavePreferences(); UpdateScope(); await Scan();
    }
    void SavePreferences() { preferences.Save(Path.Combine(data, "preferences.json")); }
    void ImportLocations() {
      try {
        var legacy = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "power-search-bar", "settings.json");
        if (!File.Exists(legacy) || new FileInfo(legacy).Length > 1024 * 1024) return;
        var json = new System.Web.Script.Serialization.JavaScriptSerializer();
        var old = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(legacy)); object value;
        string roots = old.ContainsKey("searchScope") && (string)old["searchScope"] == "pc" ? "pcRoots" : "roots";
        if (old.TryGetValue(roots, out value)) {
          var disabled = old.ContainsKey("disabledRoots") ? ((System.Collections.IEnumerable)old["disabledRoots"]).Cast<string>().ToArray() : new string[0];
          preferences.Folders = ((System.Collections.IEnumerable)value).Cast<string>().Where(p => Directory.Exists(p) && !disabled.Contains(p, StringComparer.OrdinalIgnoreCase)).ToList();
        }
        SavePreferences();
      } catch { }
    }
    void OpenSettings() {
      using (var dialog = new SettingsWindow(preferences, updater, engine.Issues.ToArray(), engine.Busy)) {
        if (dialog.ShowDialog(this) == DialogResult.OK) {
          preferences = dialog.Value; SavePreferences(); ApplyLogin(); ApplyTheme(); UpdateScope();
          if (dialog.ClearRequested) { try { engine.Clear(); status.Text = "Saved index cleared. Refresh when you want to index again."; } catch (Exception error) { status.Text = error.Message; } }
          QueueSearch();
        }
      }
    }
    void ApplyLogin() {
      try { using (var key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run")) { if (preferences.StartAtLogin) key.SetValue("PowerSearch", PdfHelper.Quote(Application.ExecutablePath) + " --background"); else key.DeleteValue("PowerSearch", false); } }
      catch (Exception error) { preferences.StartAtLogin = false; SavePreferences(); status.Text = "Windows could not enable startup: " + error.Message; }
    }
    void ApplyTheme() {
      if (SystemInformation.HighContrast) { BackColor = SystemColors.Window; ForeColor = SystemColors.WindowText; return; }
      Color bg = preferences.Dark ? Color.FromArgb(19, 29, 35) : Color.FromArgb(246, 249, 248), fg = preferences.Dark ? Color.FromArgb(231, 242, 238) : Color.FromArgb(28, 44, 39), panel = preferences.Dark ? Color.FromArgb(29, 43, 48) : Color.White;
      BackColor = bg; ForeColor = fg;
      Action<Control> color = null; color = control => { foreach (Control child in control.Controls) { child.ForeColor = fg; child.BackColor = child is TextBox || child is ListView || child is ComboBox || child is Button ? panel : bg; if (child is Button) { var b = (Button)child; b.FlatStyle = FlatStyle.Flat; b.FlatAppearance.BorderColor = preferences.Dark ? Color.FromArgb(55, 79, 72) : Color.FromArgb(201, 218, 211); } color(child); } }; color(this);
      heading.ForeColor = preferences.Dark ? Color.FromArgb(146, 226, 190) : Color.FromArgb(24, 108, 73);
    }
    void ShowSplash() {
      splash = new Panel { Dock = DockStyle.Fill, BackColor = BackColor };
      var label = new Label { Text = "P", Font = new Font("Segoe UI", 30, FontStyle.Bold), Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, ForeColor = heading.ForeColor };
      var bar = new ProgressBar { Dock = DockStyle.Bottom, Style = ProgressBarStyle.Marquee, Height = 4, MarqueeAnimationSpeed = 24 }; splash.Controls.Add(label); splash.Controls.Add(bar); Controls.Add(splash); splash.BringToFront();
      int frame = 0; splashTimer = new System.Windows.Forms.Timer { Interval = 55 }; splashTimer.Tick += (s, e) => { frame++; label.Text = "PowerSearch".Substring(0, Math.Min(11, frame + 1)); if (frame >= 14) { splashTimer.Stop(); splash.Dispose(); query.Focus(); } }; splashTimer.Start();
    }
    void OpenResult(bool reveal) {
      if (results.SelectedIndices.Count == 0) return; var match = matches[results.SelectedIndices[0]]; string file = match.Entry.Path;
      try {
        if (!Engine.InRoots(file, preferences.Folders)) throw new IOException("This file is outside the selected folders.");
        for (var parent = new DirectoryInfo(match.Entry.Folder ? file : Path.GetDirectoryName(file)); parent != null; parent = parent.Parent)
          if ((parent.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException("This location is now a linked folder. Refresh and choose its real location.");
        if (!File.Exists(file) && !Directory.Exists(file)) throw new IOException("This file moved or was deleted. Refresh the index.");
        if (reveal) { Process.Start("explorer.exe", "/select," + PdfHelper.Quote(file)); return; }
        string ext = Path.GetExtension(file).ToLowerInvariant();
        if (new[] { ".exe", ".com", ".bat", ".cmd", ".ps1", ".vbs", ".js", ".msi", ".scr", ".lnk", ".url", ".reg", ".cpl", ".hta", ".jar", ".py", ".application", ".msc", ".wsf", ".jse", ".pif" }.Contains(ext)) throw new IOException("Use Show in folder to inspect executable files and shortcuts.");
        Process.Start(new ProcessStartInfo(file) { UseShellExecute = true });
      } catch (Exception error) { status.Text = error.Message; }
    }
    void ShowSearch() { Show(); WindowState = FormWindowState.Normal; Activate(); query.Focus(); query.SelectAll(); }
    void HideOrQuit() { if (preferences.Background) Hide(); else Quit(); }
    void Quit() { exiting = true; Close(); }
  }
}
