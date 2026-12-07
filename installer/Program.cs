using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

// One-click installer for the DSH /commit plugin.
// Installs the embedded payload into %DSH_HOME%/plugins and wires it into every
// selected DSH profile: package.json dependency + dsh.profile.bundles entry, plus
// a copy under the profile's node_modules so the loader resolves it without pnpm.
[assembly: System.Reflection.AssemblyTitle("DSH Git commit message installer")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

internal static class Installer
{
    internal const string PackageName = "dsh-commit-tool";
    internal const string FolderName = "dsh-commit-tool";
    internal const string ResourceName = "payload.zip";
    internal const string Version = "1.0.0";

    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static readonly StringBuilder LogBuffer = new StringBuilder();

    [STAThread]
    private static int Main(string[] args)
    {
        bool silent = HasFlag(args, "/silent") || HasFlag(args, "--silent");
        try
        {
            return Run(args, silent);
        }
        catch (Exception ex)
        {
            AppendLog("致命错误: " + ex);
            if (silent) WriteSilentLog();
            return 1;
        }
    }

    private static int Run(string[] args, bool silent)
    {
        bool smoke = HasFlag(args, "/gui-smoke") || HasFlag(args, "--gui-smoke");
        string renderPath = FlagValue(args, "/render=");

        List<string> profiles;
        try
        {
            profiles = DiscoverProfiles();
        }
        catch (Exception ex)
        {
            AppendLog("读取 DSH 配置目录失败: " + ex.Message);
            if (silent) WriteSilentLog();
            return 1;
        }

        if (renderPath != null)
        {
            // Maintenance self-check: draw the layout to a PNG from an off-screen window.
            MainForm preview = new MainForm(profiles);
            preview.StartPosition = FormStartPosition.Manual;
            preview.Location = new Point(-4000, -4000);
            preview.Show();
            Application.DoEvents();
            using (Bitmap bitmap = new Bitmap(preview.Width, preview.Height))
            {
                preview.DrawToBitmap(bitmap, new Rectangle(0, 0, preview.Width, preview.Height));
                bitmap.Save(renderPath, System.Drawing.Imaging.ImageFormat.Png);
            }
            preview.Close();
            preview.Dispose();
            return 0;
        }

        if (silent)
        {
            int code = RunInstall(profiles, AppendLog);
            AppendLog(code == 0 ? "安装成功。" : "安装失败。");
            WriteSilentLog();
            return code;
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        MainForm form = new MainForm(profiles);
        if (smoke)
        {
            form.Shown += delegate
            {
                Timer timer = new Timer();
                timer.Interval = 250;
                timer.Tick += delegate
                {
                    timer.Stop();
                    form.Close();
                };
                timer.Start();
            };
        }
        Application.Run(form);
        return 0;
    }

    private static bool HasFlag(string[] args, string flag)
    {
        foreach (string arg in args)
        {
            if (string.Equals(arg, flag, StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }

    private static string FlagValue(string[] args, string prefix)
    {
        foreach (string arg in args)
        {
            if (arg.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return arg.Substring(prefix.Length);
        }
        return null;
    }

    private static void WriteSilentLog()
    {
        try
        {
            string path = Path.Combine(Path.GetTempPath(), "dsh-git-commit-install.log");
            File.WriteAllText(path, LogBuffer.ToString(), new UTF8Encoding(true));
        }
        catch
        {
            // A log write failure must not change the install result.
        }
    }

    internal static void AppendLog(string line)
    {
        string stamped = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture) + "  " + line;
        LogBuffer.AppendLine(stamped);
    }

    internal static string DshHome()
    {
        string configured = Environment.GetEnvironmentVariable("DSH_HOME");
        if (!string.IsNullOrEmpty(configured)) return configured;
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".dsh");
    }

    internal static List<string> DiscoverProfiles()
    {
        List<string> profiles = new List<string>();
        string root = Path.Combine(DshHome(), "profiles");
        if (!Directory.Exists(root)) return profiles;
        string[] dirs = Directory.GetDirectories(root);
        Array.Sort(dirs, StringComparer.OrdinalIgnoreCase);
        foreach (string dir in dirs)
        {
            if (File.Exists(Path.Combine(dir, "package.json"))) profiles.Add(dir);
        }
        return profiles;
    }

    internal static int RunInstall(List<string> profiles, Action<string> log)
    {
        string home = DshHome();
        if (profiles.Count == 0)
        {
            log("没有找到任何 DSH 配置 (需要先运行一次 DeepSeek Harness 生成 " + Path.Combine(home, "profiles") + ")。");
            return 1;
        }

        string pluginDir = Path.Combine(home, "plugins", FolderName);
        RemovePath(pluginDir);
        Directory.CreateDirectory(pluginDir);
        ExtractPayload(pluginDir);
        log("插件文件已释放到 " + pluginDir);

        int failures = 0;
        foreach (string profile in profiles)
        {
            try
            {
                InstallIntoProfile(profile, pluginDir, log);
            }
            catch (Exception ex)
            {
                failures++;
                log("安装到 " + profile + " 失败: " + ex.Message);
            }
        }
        return failures == 0 ? 0 : 1;
    }

    private static void InstallIntoProfile(string profileDir, string pluginDir, Action<string> log)
    {
        string manifestPath = Path.Combine(profileDir, "package.json");
        string original = File.ReadAllText(manifestPath, Encoding.UTF8);
        Dictionary<string, object> root = Json.Deserialize<Dictionary<string, object>>(original);
        if (root == null) throw new InvalidDataException("package.json 不是 JSON 对象");

        string spec = RelativeFileSpec(profileDir, pluginDir);
        Dictionary<string, object> dependencies = EnsureObject(root, "dependencies");
        object previous;
        if (dependencies.TryGetValue(PackageName, out previous))
        {
            string previousText = previous as string;
            if (previousText != null && previousText != spec) log("依赖声明由 " + previousText + " 更新为 " + spec);
        }
        dependencies[PackageName] = spec;

        Dictionary<string, object> dsh = EnsureObject(root, "dsh");
        Dictionary<string, object> profile = EnsureObject(dsh, "profile");
        bool added = AddToStringArray(profile, "bundles", PackageName);

        WriteManifest(manifestPath, original, root);
        InstallPackageCopy(profileDir, pluginDir);
        log((added ? "已启用 bundle: " : "bundle 已存在, 已刷新依赖: ") + profileDir);
    }

    private static void InstallPackageCopy(string profileDir, string pluginDir)
    {
        // node_modules follows the package name, so an unscoped name lands one level up from a scope dir.
        string target = Path.Combine(profileDir, "node_modules", Path.Combine(PackageName.Split('/')));
        RemovePath(target);
        Directory.CreateDirectory(Path.GetDirectoryName(target));
        CopyDirectory(pluginDir, target);
    }

    private static Dictionary<string, object> EnsureObject(Dictionary<string, object> parent, string key)
    {
        object existing;
        if (parent.TryGetValue(key, out existing))
        {
            Dictionary<string, object> typed = existing as Dictionary<string, object>;
            if (typed != null) return typed;
        }
        Dictionary<string, object> created = new Dictionary<string, object>();
        parent[key] = created;
        return created;
    }

    private static bool AddToStringArray(Dictionary<string, object> parent, string key, string value)
    {
        object existing;
        parent.TryGetValue(key, out existing);

        List<object> items = new List<object>();
        object[] array = existing as object[];
        if (array != null)
        {
            items.AddRange(array);
        }
        else
        {
            IEnumerable sequence = existing as IEnumerable;
            if (sequence != null && !(existing is string))
            {
                foreach (object item in sequence) items.Add(item);
            }
        }
        foreach (object item in items)
        {
            string text = item as string;
            if (text != null && text == value) return false;
        }
        items.Add(value);
        parent[key] = items.ToArray();
        return true;
    }

    private static string RelativeFileSpec(string profileDir, string pluginDir)
    {
        try
        {
            Uri from = new Uri(WithTrailingSeparator(profileDir));
            Uri to = new Uri(WithTrailingSeparator(pluginDir));
            string relative = Uri.UnescapeDataString(from.MakeRelativeUri(to).ToString());
            if (relative.EndsWith("/")) relative = relative.Substring(0, relative.Length - 1);
            return "file:" + relative.Replace('\\', '/');
        }
        catch
        {
            return "file:" + pluginDir.Replace('\\', '/');
        }
    }

    private static string WithTrailingSeparator(string path)
    {
        if (path.EndsWith("\\") || path.EndsWith("/")) return path;
        return path + "\\";
    }

    private static void WriteManifest(string path, string original, Dictionary<string, object> root)
    {
        string stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture);
        string backup = path + ".bak-" + stamp;
        string text = Pretty(root);
        if (original.Replace("\r\n", "\n") == text.Replace("\r\n", "\n")) return;
        File.Copy(path, backup, true);
        string temp = path + ".installing";
        File.WriteAllText(temp, text, new UTF8Encoding(false));
        if (File.Exists(path)) File.Replace(temp, path, null);
        else File.Move(temp, path);
    }

    internal static string Pretty(object value)
    {
        StringBuilder sb = new StringBuilder();
        WriteValue(sb, value, 0);
        sb.Append('\n');
        return sb.ToString();
    }

    private static void WriteValue(StringBuilder sb, object value, int indent)
    {
        if (value == null)
        {
            sb.Append("null");
            return;
        }
        string text = value as string;
        if (text != null)
        {
            sb.Append(Json.Serialize(text));
            return;
        }
        if (value is bool)
        {
            sb.Append(((bool)value) ? "true" : "false");
            return;
        }
        if (value is int || value is long || value is short || value is byte
            || value is decimal || value is double || value is float)
        {
            sb.Append(NumberText(value));
            return;
        }
        Dictionary<string, object> map = value as Dictionary<string, object>;
        if (map != null)
        {
            WriteMap(sb, map, indent);
            return;
        }
        IEnumerable sequence = value as IEnumerable;
        if (sequence != null)
        {
            WriteSequence(sb, sequence, indent);
            return;
        }
        sb.Append(Json.Serialize(value.ToString()));
    }

    private static void WriteMap(StringBuilder sb, Dictionary<string, object> map, int indent)
    {
        if (map.Count == 0)
        {
            sb.Append("{}");
            return;
        }
        sb.Append("{\n");
        bool first = true;
        foreach (KeyValuePair<string, object> pair in map)
        {
            if (!first) sb.Append(",\n");
            first = false;
            sb.Append(' ', indent + 2);
            sb.Append(Json.Serialize(pair.Key));
            sb.Append(": ");
            WriteValue(sb, pair.Value, indent + 2);
        }
        sb.Append('\n');
        sb.Append(' ', indent);
        sb.Append('}');
    }

    private static void WriteSequence(StringBuilder sb, IEnumerable sequence, int indent)
    {
        List<object> items = new List<object>();
        foreach (object item in sequence) items.Add(item);
        if (items.Count == 0)
        {
            sb.Append("[]");
            return;
        }
        sb.Append("[\n");
        for (int index = 0; index < items.Count; index++)
        {
            if (index > 0) sb.Append(",\n");
            sb.Append(' ', indent + 2);
            WriteValue(sb, items[index], indent + 2);
        }
        sb.Append('\n');
        sb.Append(' ', indent);
        sb.Append(']');
    }

    private static string NumberText(object value)
    {
        if (value is double) return ((double)value).ToString("R", CultureInfo.InvariantCulture);
        if (value is float) return ((float)value).ToString("R", CultureInfo.InvariantCulture);
        return Convert.ToString(value, CultureInfo.InvariantCulture);
    }

    private static void ExtractPayload(string targetDir)
    {
        using (Stream stream = typeof(Installer).Assembly.GetManifestResourceStream(ResourceName))
        {
            if (stream == null) throw new InvalidDataException("安装包缺少内嵌插件文件");
            using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string destination = Path.Combine(targetDir, entry.FullName.Replace('/', Path.DirectorySeparatorChar));
                    if (entry.FullName.EndsWith("/"))
                    {
                        Directory.CreateDirectory(destination);
                        continue;
                    }
                    Directory.CreateDirectory(Path.GetDirectoryName(destination));
                    entry.ExtractToFile(destination, true);
                }
            }
        }
    }

    private static void CopyDirectory(string source, string destination)
    {
        Directory.CreateDirectory(destination);
        foreach (string file in Directory.GetFiles(source))
        {
            File.Copy(file, Path.Combine(destination, Path.GetFileName(file)), true);
        }
        foreach (string dir in Directory.GetDirectories(source))
        {
            CopyDirectory(dir, Path.Combine(destination, Path.GetFileName(dir)));
        }
    }

    /// <summary>Remove a file, a real directory, or a junction/symlink without touching the link target.</summary>
    internal static void RemovePath(string path)
    {
        if (Directory.Exists(path))
        {
            FileAttributes attributes = File.GetAttributes(path);
            if ((attributes & FileAttributes.ReparsePoint) != 0)
            {
                ProcessStartInfo info = new ProcessStartInfo("cmd.exe", "/c rmdir \"" + path + "\"");
                info.CreateNoWindow = true;
                info.UseShellExecute = false;
                using (Process process = Process.Start(info))
                {
                    process.WaitForExit();
                }
                if (Directory.Exists(path)) throw new IOException("无法移除目录链接: " + path);
                return;
            }
            Directory.Delete(path, true);
            return;
        }
        if (File.Exists(path)) File.Delete(path);
    }
}

internal sealed class MainForm : Form
{
    private readonly CheckedListBox profileList;
    private readonly TextBox logBox;
    private readonly Button installButton;
    private readonly Button closeButton;

    internal MainForm(List<string> profiles)
    {
        Text = "DSH /commit 插件安装器 " + Installer.Version;
        Font = new Font("Microsoft YaHei UI", 9F, FontStyle.Regular, GraphicsUnit.Point);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        MinimizeBox = true;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(600, 460);
        try
        {
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        }
        catch
        {
            // A missing icon must not block installation.
        }

        Label title = new Label();
        title.Text = "Git 提交信息插件 (/commit)";
        title.Font = new Font(Font.FontFamily, 13F, FontStyle.Bold);
        title.Location = new Point(18, 14);
        title.AutoSize = true;
        Controls.Add(title);

        Label summary = new Label();
        summary.Text = "把 /commit 加入 DSH 的 / 菜单, 生成 Conventional Commits 提交信息 (只生成文本, 不执行 git commit)。";
        summary.Location = new Point(20, 48);
        summary.Size = new Size(564, 36);
        Controls.Add(summary);

        GroupBox group = new GroupBox();
        group.Text = "检测到的 DSH 配置 (取消勾选可跳过)";
        group.Location = new Point(20, 90);
        group.Size = new Size(560, 150);
        Controls.Add(group);

        profileList = new CheckedListBox();
        profileList.Location = new Point(12, 24);
        profileList.Size = new Size(536, 112);
        profileList.CheckOnClick = true;
        profileList.IntegralHeight = false;
        bool anyInteractive = false;
        foreach (string profile in profiles)
        {
            if (IsInteractiveProfile(profile)) anyInteractive = true;
        }
        foreach (string profile in profiles)
        {
            profileList.Items.Add(profile, !anyInteractive || IsInteractiveProfile(profile));
        }
        group.Controls.Add(profileList);

        if (profiles.Count == 0)
        {
            Label empty = new Label();
            empty.Text = "没有找到 DSH 配置, 请先启动一次 DeepSeek Harness 再运行本安装器。";
            empty.ForeColor = Color.Firebrick;
            empty.Location = new Point(20, 248);
            empty.Size = new Size(560, 20);
            Controls.Add(empty);
        }

        Label hint = new Label();
        hint.Text = "安装完成后请完全退出并重新启动 DeepSeek Harness, 再在输入框输入 /commit 使用。";
        hint.Location = new Point(20, 250);
        hint.Size = new Size(560, 20);
        hint.ForeColor = Color.DimGray;
        Controls.Add(hint);

        logBox = new TextBox();
        logBox.Location = new Point(20, 278);
        logBox.Size = new Size(560, 120);
        logBox.Multiline = true;
        logBox.ReadOnly = true;
        logBox.ScrollBars = ScrollBars.Vertical;
        logBox.BackColor = SystemColors.Window;
        Controls.Add(logBox);

        installButton = new Button();
        installButton.Text = "安装";
        installButton.Location = new Point(406, 412);
        installButton.Size = new Size(84, 30);
        installButton.Enabled = profiles.Count > 0;
        installButton.Click += delegate { Install(); };
        Controls.Add(installButton);

        closeButton = new Button();
        closeButton.Text = "关闭";
        closeButton.Location = new Point(496, 412);
        closeButton.Size = new Size(84, 30);
        closeButton.Click += delegate { Close(); };
        Controls.Add(closeButton);

        AcceptButton = installButton;
    }

    /// <summary>Profiles a person actually chats in; other profiles start unchecked.</summary>
    private static bool IsInteractiveProfile(string profileDir)
    {
        string name = Path.GetFileName(profileDir);
        return string.Equals(name, "desktop", StringComparison.OrdinalIgnoreCase)
            || string.Equals(name, "web", StringComparison.OrdinalIgnoreCase);
    }

    private void Install()
    {
        List<string> selected = new List<string>();
        foreach (object item in profileList.CheckedItems) selected.Add(item.ToString());
        if (selected.Count == 0)
        {
            MessageBox.Show(this, "请至少选择一个 DSH 配置。", Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
            return;
        }

        installButton.Enabled = false;
        closeButton.Enabled = false;
        logBox.Clear();
        int result = 1;
        try
        {
            result = Installer.RunInstall(selected, delegate (string line)
            {
                logBox.AppendText(line + Environment.NewLine);
                Application.DoEvents();
            });
        }
        catch (Exception ex)
        {
            logBox.AppendText("安装失败: " + ex.Message + Environment.NewLine);
        }
        finally
        {
            installButton.Enabled = true;
            closeButton.Enabled = true;
        }

        if (result == 0)
        {
            logBox.AppendText("完成。请重启 DeepSeek Harness 后在输入框输入 /commit。" + Environment.NewLine);
            MessageBox.Show(this, "安装完成。\n\n请完全退出并重新启动 DeepSeek Harness, 然后输入 /commit 使用。", Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        else
        {
            MessageBox.Show(this, "安装未完成, 请查看下方日志。", Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
}
