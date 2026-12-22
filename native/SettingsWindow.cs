using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Windows.Forms;

namespace PowerSearch {
  public sealed class SettingsWindow : Form {
    public Preferences Value;
    public bool ClearRequested;
    readonly ListBox folders = new ListBox();
    readonly CheckBox background = new CheckBox(), login = new CheckBox(), update = new CheckBox(), memory = new CheckBox(), dark = new CheckBox(), animation = new CheckBox();
    public SettingsWindow(Preferences source, Updater updater, string[] issues, bool indexing) {
      Text = "Power Search settings"; Font = new Font("Segoe UI", 10); AutoScaleMode = AutoScaleMode.Dpi; Size = new Size(670, 650); MinimumSize = new Size(550, 500); StartPosition = FormStartPosition.CenterParent;
      Value = new Preferences();
      var tabs = new TabControl { Dock = DockStyle.Fill }; var general = new TabPage("Preferences"); var about = new TabPage("About & updates"); tabs.TabPages.Add(general); tabs.TabPages.Add(about);
      var layout = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, Padding = new Padding(18) }; general.Controls.Add(layout);
      layout.Controls.Add(new Label { Text = "Folders Power Search may access", AutoSize = true, Font = new Font(Font, FontStyle.Bold) });
      folders.Size = new Size(565, 100); folders.Items.AddRange(source.Folders.ToArray()); folders.Enabled = !indexing; layout.Controls.Add(folders);
      var buttons = new FlowLayoutPanel { AutoSize = true }; var add = Button("Add folder", (s, e) => { using (var d = new FolderBrowserDialog { Description = "Choose an accessible folder", ShowNewFolderButton = false }) { if (d.ShowDialog(this) == DialogResult.OK && !folders.Items.Contains(d.SelectedPath)) folders.Items.Add(d.SelectedPath); } });
      var remove = Button("Remove selected", (s, e) => { if (folders.SelectedIndex >= 0) folders.Items.RemoveAt(folders.SelectedIndex); });
      var all = Button("All local drives", (s, e) => { foreach (var drive in DriveInfo.GetDrives().Where(d => d.IsReady && d.DriveType == DriveType.Fixed)) if (!folders.Items.Contains(drive.RootDirectory.FullName)) folders.Items.Add(drive.RootDirectory.FullName); });
      add.Enabled = remove.Enabled = all.Enabled = !indexing; buttons.Controls.Add(add); buttons.Controls.Add(remove); buttons.Controls.Add(all); layout.Controls.Add(buttons);
      layout.Controls.Add(new Label { Text = indexing ? "Pause indexing to change locations." : "Protected, system and linked folders are skipped. Administrator access is not needed.", MaximumSize = new Size(560, 0), AutoSize = true });
      Check(layout, background, "Keep running in the tray when hidden", source.Background); Check(layout, login, "Start when I sign in to Windows", source.StartAtLogin);
      Check(layout, update, "Automatically download verified updates; install on quit", source.AutoUpdate); Check(layout, memory, "Low-memory mode (recommended for 2 GB RAM)", source.LowMemory);
      layout.Controls.Add(new Label { Text = "Low-memory mode: up to 25,000 items, 16 million text characters total, and 20 MB PDFs. Large or scanned PDFs may be searchable by name only. Rebuild after changing limits.", MaximumSize = new Size(560, 0), AutoSize = true });
      Check(layout, dark, "Dark appearance", source.Dark); Check(layout, animation, "Show PowerSearch launch animation", source.Animations);
      var clear = Button("Clear saved index", (s, e) => { if (MessageBox.Show(this, "Clear the local search index? Your original files will stay intact. Refresh will build it again.", "Clear index", MessageBoxButtons.OKCancel) == DialogResult.OK) { ClearRequested = true; ((Button)s).Text = "Index will be cleared on Save"; } }); clear.Enabled = !indexing; layout.Controls.Add(clear);
      var info = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, AutoScroll = true, Padding = new Padding(22) }; about.Controls.Add(info);
      info.Controls.Add(new Label { Text = "Power Search  " + Program.Version, Font = new Font("Segoe UI", 21, FontStyle.Bold), AutoSize = true });
      info.Controls.Add(new Label { Text = "AVI'S HOME\nNative Windows edition · x86 / x64\nWindows 7 SP1, 8/8.1, 10 and 11\nRequires .NET Framework 4.6.1 or later.\nOlder Windows versions require separate device testing.", AutoSize = true, MaximumSize = new Size(550, 0) });
      info.Controls.Add(new Label { Text = "Your file index stays on this PC, without application encryption. No telemetry. Updates contact Google Drive, which receives normal network information. You can turn updates off in Preferences.", AutoSize = true, MaximumSize = new Size(550, 0) });
      var updateText = new Label { Text = updater.Message, MaximumSize = new Size(550, 0), AutoSize = true, Margin = new Padding(3, 20, 3, 10) }; info.Controls.Add(updateText);
      info.Controls.Add(Button("Check for updates", async (s, e) => { ((Button)s).Enabled = false; await updater.Check(); updateText.Text = updater.Message; ((Button)s).Enabled = true; }));
      info.Controls.Add(new Label { Text = "Downloaded updates are checked against the publisher signature and SHA-256 before installation. Quit Power Search to install an available update.", AutoSize = true, MaximumSize = new Size(550, 0) });
      info.Controls.Add(Button("License", (s, e) => OpenDocument("LICENSE.txt"))); info.Controls.Add(Button("Third-party notices", (s, e) => OpenDocument("NATIVE-NOTICES.txt")));
      info.Controls.Add(Button("Email support", (s, e) => Process.Start("mailto:microworker0624@gmail.com?subject=Power%20Search%20support")));
      info.Controls.Add(new Label { Text = "Local data: " + Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "PowerSearch") + "\nUninstall preserves this folder. Quit, then remove it manually to remove settings and index.", AutoSize = true, MaximumSize = new Size(550, 0) });
      if (issues.Length > 0) info.Controls.Add(new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Size = new Size(550, 100), Text = string.Join(Environment.NewLine, issues) });
      var bottom = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 55, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(10) };
      bottom.Controls.Add(Button("Save", (s, e) => { Value.Folders = folders.Items.Cast<string>().ToList(); Value.Background = background.Checked; Value.StartAtLogin = login.Checked; Value.AutoUpdate = update.Checked; Value.LowMemory = memory.Checked; Value.Dark = dark.Checked; Value.Animations = animation.Checked; DialogResult = DialogResult.OK; Close(); }));
      bottom.Controls.Add(Button("Cancel", (s, e) => { DialogResult = DialogResult.Cancel; Close(); })); Controls.Add(tabs); Controls.Add(bottom);
    }
    static Button Button(string text, EventHandler click) { var button = new Button { Text = text, AutoSize = true, Padding = new Padding(8, 4, 8, 4) }; button.Click += click; return button; }
    static void Check(Control panel, CheckBox check, string text, bool value) { check.Text = text; check.Checked = value; check.AutoSize = true; check.Margin = new Padding(3, 8, 3, 4); panel.Controls.Add(check); }
    void OpenDocument(string file) { try { Process.Start(new ProcessStartInfo(Path.Combine(Application.StartupPath, file)) { UseShellExecute = true }); } catch (Exception error) { MessageBox.Show(this, error.Message, "Power Search"); } }
  }
}
