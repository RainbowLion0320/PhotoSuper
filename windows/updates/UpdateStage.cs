using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace PhotoSuper
{
    // A portable update is handed to the new, verified editor in a private
    // child directory. Only these distribution files can ever be replaced.
    internal sealed class UpdateStage : IDisposable
    {
        internal const string Apply = "--photosuper-apply";
        const string EditorName = "PhotoSuper.exe";
        const string Archive = ReleaseFeed.Windows + ".zip";
        const string Installer = ReleaseFeed.Windows + ".exe";
        const string Prefix = ".PhotoSuper-Update-";
        const string Complete = "applied";
        const string Marker = "PhotoSuper.stage";
        static readonly string[] Files = {
            "PhotoSuper.exe.config", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll",
            "WebView2Loader.dll", "WebView2-LICENSE.txt", "WebView2-NOTICE.txt", "LICENSE.txt",
            "THIRD_PARTY_NOTICES.txt", "README.txt", EditorName
        };
        static readonly Regex StageName = new Regex(@"\A\.PhotoSuper-Update-[0-9a-f]{32}\z");
        readonly List<FileStream> locks = new List<FileStream>();
        readonly string folder;
        readonly bool installed;
        bool started;
        internal static string AppFolder => Path.GetDirectoryName(typeof(UpdateStage).Assembly.Location);

        internal static bool IsInstalled(string folder)
        {
            using (var key = Registry.CurrentUser.OpenSubKey(@"Software\PhotoSuper\Install"))
            {
                string path = key?.GetValue("Directory") as string;
                return !string.IsNullOrWhiteSpace(path) && Same(Path.GetFullPath(path), folder);
            }
        }

        static bool Same(string a, string b) =>
            string.Equals(a.TrimEnd('\\'), b.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);

        static void CheckDirectory(string dir)
        {
            if (new DriveInfo(Path.GetPathRoot(dir)).DriveType == DriveType.Network)
                throw new UpdateProblem("无法在网络共享目录中自动更新。请下载新版到本机。");
            for (var parent = new DirectoryInfo(dir); parent != null; parent = parent.Parent)
                if (parent.Exists && (parent.Attributes & FileAttributes.ReparsePoint) != 0)
                    throw new UpdateProblem("更新目录包含重定向路径。请手动下载新版。");
        }

        static string Root(bool installed, string profile, string app) =>
            installed ? Path.Combine(profile, "Updates") : app;

        internal UpdateStage(bool installed, string profile, string app)
        {
            this.installed = installed;
            folder = Path.Combine(Root(installed, profile, app), Prefix + Guid.NewGuid().ToString("N"));
            CheckDirectory(folder);
            Directory.CreateDirectory(folder);
            File.WriteAllText(Path.Combine(folder, Marker), "PhotoSuper " + (installed ? "setup" : "portable"));
        }

        internal void Prepare(ReleaseFeed feed, SignedRelease release, CancellationToken token, IProgress<int> progress)
        {
            var package = installed ? release.exe : release.zip;
            var path = Path.Combine(folder, installed ? Installer : Archive);
            using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                feed.Download(release, installed, output, token, progress);
            token.ThrowIfCancellationRequested();
            var file = File.OpenRead(path);
            locks.Add(file);
            package.Verify(file);
            if (installed)
            {
                if (FileVersionInfo.GetVersionInfo(path).ProductVersion != release.version)
                    throw new UpdateProblem("安装包版本与发布信息不符，已停止更新。");
                return;
            }
            using (var writer = new StreamWriter(new FileStream(Path.Combine(folder, ReleaseFeed.Manifest),
                FileMode.CreateNew, FileAccess.Write, FileShare.None))) writer.Write(release.Envelope);
            // Extract exactly the allowlist, never a path supplied by the ZIP.
            using (var zip = new ZipArchive(file, ZipArchiveMode.Read, true))
            {
                if (zip.Entries.Count != Files.Length) throw new InvalidDataException();
                foreach (string name in Files)
                {
                    token.ThrowIfCancellationRequested();
                    var entry = zip.GetEntry("PhotoSuper/" + name);
                    if (entry == null || entry.Length > 512L * 1024 * 1024) throw new InvalidDataException();
                    var dest = Path.Combine(folder, name);
                    using (var input = entry.Open())
                    using (var output = new FileStream(dest, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                        input.CopyTo(output);
                    locks.Add(File.OpenRead(dest));
                    var current = Path.Combine(Path.GetDirectoryName(folder), name);
                    if (Directory.Exists(current) || (File.Exists(current) && (File.GetAttributes(current) &
                        (FileAttributes.ReparsePoint | FileAttributes.ReadOnly)) != 0))
                        throw new UpdateProblem("无法替换免安装版文件，请检查文件是否只读。");
                }
            }
            if (AssemblyName.GetAssemblyName(Path.Combine(folder, EditorName)).Version.ToString(3) != release.version)
                throw new UpdateProblem("免安装包版本与发布信息不符，已停止更新。");
        }

        static Process Start(string location, string args = "") =>
            Process.Start(new ProcessStartInfo(location, args) {
                WorkingDirectory = Path.GetDirectoryName(location), UseShellExecute = false
            }) ?? throw new IOException("无法启动新版程序。");

        static string ReadyEvent(string dir) => @"Local\PhotoSuperReady-" + Path.GetFileName(dir);
        internal void Launch()
        {
            if (installed)
            {
                using (Start(Path.Combine(folder, Installer), "-photosuper-update -norestart")) started = true;
                return;
            }
            // Do not close the editor unless the new copy has successfully
            // opened the signed archive and identified our running process.
            using (var ready = new EventWaitHandle(false, EventResetMode.ManualReset, ReadyEvent(folder), out bool created))
            using (var accept = new EventWaitHandle(false, EventResetMode.ManualReset, ReadyEvent(folder) + "-accept", out bool owner))
            {
                if (!created || !owner) throw new IOException();
                using (var parent = Process.GetCurrentProcess())
                using (var child = Start(Path.Combine(folder, EditorName), Apply + " " + parent.Id))
                {
                    for (int attempt = 0; attempt < 150; attempt++)
                    {
                        if (ready.WaitOne(100)) { accept.Set(); started = true; return; }
                        if (child.HasExited) break;
                    }
                    throw new UpdateProblem("无法启动新版。当前版本已保留，请重试或手动下载。");
                }
            }
        }

        // Only the parent can signal consent by starting this verified helper
        // and exiting. There is no caller-provided destination or command.
        internal static void ApplyPortable(string[] args)
        {
            string stage = AppFolder;
            if (args.Length != 2 || !int.TryParse(args[1], out int pid) ||
                !StageName.IsMatch(Path.GetFileName(stage))) return;
            string target = Path.GetDirectoryName(stage);
            string editor = Path.Combine(target, EditorName);
            bool committed = false;
            try
            {
                CheckDirectory(stage);
                using (var prior = Process.GetProcessById(pid))
                using (var ready = EventWaitHandle.OpenExisting(ReadyEvent(stage)))
                using (var accept = EventWaitHandle.OpenExisting(ReadyEvent(stage) + "-accept"))
                using (var file = File.OpenRead(Path.Combine(stage, Archive)))
                {
                    if (!Same(prior.MainModule.FileName, editor) || IsInstalled(target) ||
                        FileVersionInfo.GetVersionInfo(editor).ProductName != "PhotoSuper" ||
                        File.ReadAllText(Path.Combine(stage, Marker)) != "PhotoSuper portable") return;
                    var release = SignedRelease.Read(File.ReadAllText(Path.Combine(stage, ReleaseFeed.Manifest)), false);
                    if (release.Number <= Version.Parse(AssemblyName.GetAssemblyName(editor).Version.ToString(3)) ||
                        release.version != typeof(UpdateStage).Assembly.GetName().Version.ToString(3)) return;
                    release.zip.Verify(file);
                    using (var zip = new ZipArchive(file, ZipArchiveMode.Read, true))
                    {
                        // Re-extract from the locked, reverified stream, using
                        // sibling files so replacement and rollback stay local.
                        foreach (string name in Files)
                        {
                            using (var input = zip.GetEntry("PhotoSuper/" + name).Open())
                            using (var output = new FileStream(Path.Combine(stage, name + ".new"),
                                FileMode.CreateNew, FileAccess.Write, FileShare.None)) input.CopyTo(output);
                        }
                    }
                    ready.Set();
                    if (!accept.WaitOne(5000) || !prior.WaitForExit(30000) || IsInstalled(target)) return;
                    committed = true;
                    ReplaceFiles(stage, target);
                    File.WriteAllText(Path.Combine(stage, Complete), release.version);
                }
                using (Start(editor)) { }
            }
            catch (Exception)
            {
                if (committed)
                    MessageBox.Show("免安装版更新未能完成。请检查程序目录，或重新解压新版 ZIP。作品文件没有被替换。",
                        "PhotoSuper", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        internal static void ReplaceFiles(string stage, string target)
        {
            var changed = new Stack<string>();
            try
            {
                foreach (string name in Files)
                {
                    string dest = Path.Combine(target, name);
                    string source = Path.Combine(stage, name + ".new");
                    if (File.Exists(dest))
                    {
                        if ((File.GetAttributes(dest) & FileAttributes.ReparsePoint) != 0) throw new IOException();
                        File.Replace(source, dest, Path.Combine(stage, name + ".old"));
                    }
                    else File.Move(source, dest);
                    changed.Push(name);
                }
            }
            catch
            {
                foreach (string name in changed)
                {
                    string backup = Path.Combine(stage, name + ".old");
                    string dest = Path.Combine(target, name);
                    if (File.Exists(backup)) File.Replace(backup, dest, null);
                    else File.Move(dest, Path.Combine(stage, name + ".new"));
                }
                throw;
            }
        }

        static void DeleteStage(string dir, bool installed, bool applied)
        {
            try
            {
                if (!StageName.IsMatch(Path.GetFileName(dir)) || !Directory.Exists(dir)) return;
                CheckDirectory(dir);
                File.Delete(Path.Combine(dir, installed ? Installer : Archive));
                if (!installed)
                {
                    File.Delete(Path.Combine(dir, ReleaseFeed.Manifest));
                    foreach (string name in Files)
                    {
                        File.Delete(Path.Combine(dir, name));
                        File.Delete(Path.Combine(dir, name + ".new"));
                        if (applied) File.Delete(Path.Combine(dir, name + ".old"));
                    }
                    File.Delete(Path.Combine(dir, Complete));
                }
                File.Delete(Path.Combine(dir, Marker));
                Directory.Delete(dir, false);
            }
            catch (Exception) { /* Locked or unknown files stay in place. */ }
        }

        internal static async Task CleanLater(string profile)
        {
            await Task.Delay(6000).ConfigureAwait(false);
            try
            {
                bool installed = IsInstalled(AppFolder);
                string root = Root(installed, profile, AppFolder);
                if (!Directory.Exists(root)) return;
                foreach (var dir in Directory.EnumerateDirectories(root, Prefix + "*"))
                {
                    if (!StageName.IsMatch(Path.GetFileName(dir))) continue;
                    CheckDirectory(dir);
                    var marker = Path.Combine(dir, Marker);
                    if (!File.Exists(marker) || File.ReadAllText(marker) != "PhotoSuper " + (installed ? "setup" : "portable")) continue;
                    // Recover abandoned transfers after an interrupted shutdown, never touch rollback copies.
                    if (File.GetLastWriteTimeUtc(marker) < DateTime.UtcNow.AddDays(-1) &&
                        (installed || !Directory.EnumerateFiles(dir, "*.old").Any()))
                    {
                        DeleteStage(dir, installed, false);
                        continue;
                    }
                    if (installed)
                    {
                        string file = Path.Combine(dir, Installer);
                        if (!File.Exists(file) || !Version.TryParse(FileVersionInfo.GetVersionInfo(file).ProductVersion, out var version) ||
                            version > typeof(UpdateStage).Assembly.GetName().Version) continue;
                    }
                    else if (!File.Exists(Path.Combine(dir, Complete))) continue;
                    DeleteStage(dir, installed, true);
                }
            }
            catch (Exception) { /* Cleanup must not block an editing session. */ }
        }

        public void Dispose()
        {
            foreach (var file in locks) file.Dispose();
            locks.Clear();
            if (!started) DeleteStage(folder, installed, false);
        }
    }
}
