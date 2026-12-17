using System;
using System.IO;
using System.Reflection;

namespace PhotoSuper.Setup
{
    internal enum Job { Install, Update, Repair, Remove }
    internal enum Page { Loading, Install, Update, Manage, Confirm, Working, Cancelling, Done, Error, Runtime, Newer, Absent }

    internal sealed class SetupModel
    {
        internal static string Version => Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
        internal static string DefaultFolder => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Identity.Root, "Desktop");
        internal static string InstallKey => @"Software\" + Identity.Root + @"\Install";
        internal const string RuntimeUrl = "https://developer.microsoft.com/microsoft-edge/webview2/#download-section";

        internal Page Page = Page.Loading;
        internal Job Job;
        internal bool Installed, HasEditor, Upgrading, Shortcut, DirectRemoval, NeedsRestart;
        internal volatile bool Cancel;
        internal bool RollingBack;
        internal int Percent;
        internal string Phase;
        internal string Folder = DefaultFolder, PreviousVersion, Failure, Log;
        internal string Size => "应用大小 " + ((Identity.Bytes + 1048575L) / 1048576L) + " MB";
        internal bool Active => Page == Page.Working || Page == Page.Cancelling;
        internal Page Home => Upgrading ? Page.Update : Installed ? Page.Manage : Page.Install;

        internal void Start(Job job)
        {
            Job = job;
            Cancel = RollingBack = NeedsRestart = false;
            Percent = 0;
            Failure = Phase = null;
            Page = Page.Working;
        }

        internal void Fail(string reason)
        {
            Failure = reason;
            Page = Page.Error;
        }

        internal string Verb
        {
            get
            {
                switch (Job)
                {
                    case Job.Update: return "更新";
                    case Job.Repair: return "修复";
                    case Job.Remove: return "卸载";
                    default: return "安装";
                }
            }
        }

        internal string OperationTitle
        {
            get
            {
                if (RollingBack) return "正在还原更改";
                if (Cancel) return "正在取消" + Verb;
                return "正在" + Verb;
            }
        }

        internal static string Step(string action)
        {
            // Translate only known actions. Raw MSI strings may contain user
            // paths or internal component names that do not belong on screen.
            switch (action)
            {
                case "InstallValidate": return "检查可用空间";
                case "RemoveExistingProducts": return "更新旧版本";
                case "InstallFiles": return "写入程序文件";
                case "RemoveFiles": return "移除程序文件";
                case "RemoveShortcuts": return "移除旧快捷方式";
                case "CreateShortcuts": return "创建快捷方式";
                case "WriteRegistryValues": return "添加打开方式";
                case "RemoveRegistryValues": return "移除打开方式";
                case "InstallFinalize": return "正在完成";
                default: return null;
            }
        }

        internal static string Explain(int status)
        {
            switch (status & 0xFFFF)
            {
                case 5: case 1303: case 1310: case 1925:
                    return "无法写入这个文件夹。请检查访问权限，或换一个安装位置。";
                case 32: case 33: case 1306: case 1618:
                    return "文件正被占用，或另一个安装程序正在运行。请稍后重试。";
                case 112: case 1307: case 1632:
                    return "可用空间不足。请清理磁盘空间后重试。";
                case 2: case 3: case 1612: case 1619: case 2203:
                    return "Windows 找不到安装文件。请将完整安装包下载到本机，从文件资源管理器中双击打开。";
                case 1620: case 1335:
                    return "无法读取安装文件。请从 PhotoSuper 的发布页重新下载安装包。";
                case 1625:
                    return "电脑的安装策略限制了此操作。请联系设备管理员。";
                case 1638:
                    return "电脑上已有其他版本。请用最新的安装包进行更新。";
                default:
                    return "请重试。若问题仍在，可查看安装日志。\n错误代码 0x" + unchecked((uint)status).ToString("X8");
            }
        }
    }

    internal interface ISetupHost
    {
        void Begin(Job job);
        void Retry();
        bool OpenEditor();
        void OpenLog();
        void GetRuntime();
        string PickFolder(IntPtr window);
    }
}
