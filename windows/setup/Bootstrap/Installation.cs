using Microsoft.Win32;
using System;
using System.Diagnostics;
using System.IO;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;

namespace PhotoSuper.Setup
{
    internal static class Installation
    {
        [DllImport("WebView2Loader.dll", ExactSpelling = true)]
        [DefaultDllImportSearchPaths(DllImportSearchPath.AssemblyDirectory | DllImportSearchPath.System32)]
        static extern int GetAvailableCoreWebView2BrowserVersionString(IntPtr folder, out IntPtr text);

        internal static bool HasRuntime()
        {
            IntPtr text = IntPtr.Zero;
            try
            {
                return GetAvailableCoreWebView2BrowserVersionString(IntPtr.Zero, out text) >= 0 &&
                    text != IntPtr.Zero && !string.IsNullOrWhiteSpace(Marshal.PtrToStringUni(text));
            }
            catch (DllNotFoundException) { return false; }
            catch (EntryPointNotFoundException) { return false; }
            finally { if (text != IntPtr.Zero) Marshal.FreeCoTaskMem(text); }
        }

        internal static string Exe(string directory) => Path.Combine(directory, "PhotoSuper.exe");
        internal static bool SameFolder(string a, string b) =>
            string.Equals(a.TrimEnd('\\'), b.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);

        // Only act on an install detected by Burn. A stale preference or a
        // portable copy must never be mistaken for the installed product.
        internal static void Read(SetupModel model)
        {
            if (!model.Installed && !model.Upgrading) return;
            using (var key = Registry.CurrentUser.OpenSubKey(SetupModel.InstallKey))
            {
                var existing = key?.GetValue("Directory") as string;
                if (!string.IsNullOrWhiteSpace(existing) && LocalPath(existing))
                    model.Folder = Path.GetFullPath(existing).TrimEnd('\\');
                model.Shortcut = key?.GetValue("DesktopShortcut") is int value && value == 1;
                var version = key?.GetValue("Version") as string;
                if (Version.TryParse(version, out var parsed)) model.PreviousVersion = parsed.ToString();
            }
            var exe = Exe(model.Folder);
            model.HasEditor = IsEditor(exe);
            if (model.PreviousVersion == null && model.HasEditor)
                model.PreviousVersion = FileVersionInfo.GetVersionInfo(exe).FileVersion;
            if (Version.TryParse(model.PreviousVersion, out var v) && v.Build >= 0)
                model.PreviousVersion = v.ToString(3);
        }

        internal static bool IsEditor(string exe)
        {
            try { return File.Exists(exe) && FileVersionInfo.GetVersionInfo(exe).ProductName == "PhotoSuper"; }
            catch (Exception) { return false; }
        }

        internal static bool Running(string directory)
        {
            string target = Exe(directory);
            foreach (var process in Process.GetProcessesByName("PhotoSuper"))
                using (process)
                {
                    try
                    {
                        if (string.Equals(process.MainModule.FileName, target, StringComparison.OrdinalIgnoreCase))
                            return true;
                    }
                    catch (Exception) { /* An unrelated process can exit during enumeration. */ }
                }
            return false;
        }

        // A previous uninstall may have left the user's documents in place.
        // Never mix installed binaries with other executables, DLLs or links.
        static readonly HashSet<string> Artwork = new HashSet<string>(
            (".psd .psb .psdt .pdd .tif .tiff .png .apng .gif .webp .jpeg .jpg .exr .hdr .pfm " +
             ".eps .ai .pdf .dng .cr2 .cr3 .nef .arw .orf .rw2 .raf .bmp .svg .avif .heic .heif").Split(' '),
            StringComparer.OrdinalIgnoreCase);

        static bool DocumentOnly(string entry)
        {
            const FileAttributes unsafeType = FileAttributes.ReparsePoint | FileAttributes.Directory;
            return (File.GetAttributes(entry) & unsafeType) == 0 && Artwork.Contains(Path.GetExtension(entry));
        }

        static bool LocalPath(string path) =>
            path != null && path.Length >= 3 && char.IsLetter(path[0]) && path[1] == ':' && path[2] == '\\' &&
            path.IndexOfAny(Path.GetInvalidPathChars()) < 0 && path.IndexOf(':', 2) < 0;

        internal static string Destination(string folder)
        {
            if (!LocalPath(folder)) throw new IOException();
            string path = Path.GetFullPath(folder);
            var appData = Path.GetDirectoryName(SetupModel.DefaultFolder);
            if (SameFolder(path, SetupModel.DefaultFolder) || SameFolder(path, appData) ||
                SameFolder(path, Path.GetDirectoryName(appData))) return SetupModel.DefaultFolder;
            string trimmed = path.TrimEnd('\\');
            if (string.Equals(Path.GetFileName(trimmed), Identity.Root, StringComparison.OrdinalIgnoreCase))
                return trimmed;
            return Path.Combine(path, Identity.Root);
        }

        internal static string Validate(string folder, bool fresh)
        {
            try
            {
                if (!LocalPath(folder) || !SameFolder(folder, Path.GetFullPath(folder)) ||
                    SameFolder(folder, Path.GetPathRoot(folder)))
                    return "请选择本机磁盘上的普通文件夹。";
                if (folder.Length > 200 && fresh) return "安装路径太长，请选择层级更少的文件夹。";
                var drive = new DriveInfo(Path.GetPathRoot(folder));
                if (!drive.IsReady || drive.DriveType != DriveType.Fixed)
                    return "请选择本机硬盘上的文件夹。";
                if (File.Exists(folder)) return "这里已有同名文件，请更换位置。";
                var parent = new DirectoryInfo(folder);
                for (var p = parent; p != null; p = p.Parent)
                {
                    if (!p.Exists) continue;
                    if ((p.Attributes & FileAttributes.ReparsePoint) != 0)
                        return "这个位置是重定向目录，请选择本机上的普通文件夹。";
                    if (!parent.Exists) parent = p;
                }
                if (fresh)
                {
                    var data = Path.GetDirectoryName(SetupModel.DefaultFolder);
                    if (SameFolder(folder, data) || (!SameFolder(folder, SetupModel.DefaultFolder) &&
                        folder.StartsWith(data + "\\", StringComparison.OrdinalIgnoreCase)))
                        return "请选择其他文件夹，避免与本地设置和恢复记录混在一起。";
                    if (Directory.Exists(folder) && Directory.EnumerateFileSystemEntries(folder).Any(file => !DocumentOnly(file)))
                        return "这里已有其他文件。请更换位置，避免覆盖原文件。";
                }
                if (drive.AvailableFreeSpace < Identity.Bytes + 8L * 1024 * 1024)
                    return "安装位置空间不足。请清理磁盘或更换位置。";
                if (fresh)
                {
                    var probe = Path.Combine(parent.FullName, "PhotoSuper-" + Guid.NewGuid().ToString("N") + ".tmp");
                    using (new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None,
                        4096, FileOptions.DeleteOnClose)) { }
                }
                return null;
            }
            catch (UnauthorizedAccessException) { return "没有写入权限，请换一个文件夹。"; }
            catch (Exception) { return "无法使用这个文件夹，请检查权限或选择其他位置。"; }
        }
    }
}
