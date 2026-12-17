using System;
using System.ComponentModel;
using System.IO;
using System.Reflection;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Linq;

namespace PhotoSuper.Setup
{
    internal partial class SetupWindow : Window
    {
        readonly SetupModel state;
        readonly ISetupHost host;
        bool expanded, posterOn = true, fromManage;
        static readonly SolidColorBrush Coral = new SolidColorBrush(Color.FromRgb(255, 165, 142));
        static readonly Geometry Forward = Geometry.Parse("M 0,0 L 4.5,4.5 9,0");
        static readonly Geometry Reverse = Geometry.Parse("M 0,4.5 L 4.5,0 9,4.5");
        static readonly Geometry Check = Geometry.Parse("M0,5 L4,9 12,1");
        static readonly Geometry Warning = Geometry.Parse("M5,0 L5,6 M5,10 L5,10.2");

        internal SetupWindow(SetupModel state, ISetupHost host)
        {
            this.state = state;
            this.host = host;
            InitializeComponent();
            using (var icon = Application.GetResourceStream(new Uri("PhotoSuper.ico", UriKind.Relative)).Stream)
            {
                var images = new IconBitmapDecoder(icon, BitmapCreateOptions.PreservePixelFormat, BitmapCacheOption.OnLoad);
                AppMark.Source = images.Frames.OrderByDescending(frame => frame.PixelWidth).First();
            }
            var bounds = SystemParameters.WorkArea;
            var scale = Math.Min(1.0, Math.Min(bounds.Width / Width, bounds.Height / Height));
            Width = Math.Floor(Width * scale);
            Height = Math.Floor(Height * scale);
            DpiChanged += (s, e) => FitWindow();
            Release.Text = "Windows x64   ·   v" + SetupModel.Version;
            RenderPage();
        }

        void FitWindow()
        {
            var screen = System.Windows.Forms.Screen.FromHandle(new WindowInteropHelper(this).Handle);
            var scale = VisualTreeHelper.GetDpi(this);
            var factor = Math.Min(1.0, Math.Min(screen.WorkingArea.Width / (916 * scale.DpiScaleX),
                                               screen.WorkingArea.Height / (572 * scale.DpiScaleY)));
            Width = Math.Floor(factor * 916);
            Height = Math.Floor(factor * 572);
        }

        internal IntPtr Handle => new WindowInteropHelper(this).Handle;
        static Visibility ShowIf(bool enabled) => enabled ? Visibility.Visible : Visibility.Collapsed;

        internal void RenderPage()
        {
            var page = state.Page;
            bool install = page == Page.Install;
            bool options = install && expanded;
            bool confirm = page == Page.Confirm;
            bool manage = page == Page.Manage;
            bool error = page == Page.Error;
            bool success = page == Page.Done;
            bool busy = state.Active;
            bool asking = page == Page.Cancelling;
            bool cancelled = state.Cancel || state.RollingBack;
            var mint = (Brush)FindResource("Mint");
            var isAlert = confirm || error || page == Page.Runtime || page == Page.Newer;
            Title = (confirm ? "卸载" : manage ? "管理" : page == Page.Update ? "更新" :
                busy || success ? state.Verb : "安装") + " PhotoSuper";
            Mark.Visibility = ShowIf(!options);
            Heading.FontSize = install ? (options ? 26 : 39) : 29;
            StatusMark.Visibility = ShowIf(success || isAlert);
            StatusMark.Background = isAlert ? Coral : mint;
            Symbol.Data = isAlert ? Warning : Check;
            Choices.Visibility = ShowIf(install);
            Choices.Margin = new Thickness(0, options ? 10 : 34, 0, 0);
            Advanced.Visibility = ShowIf(options);
            Chevron.Data = options ? Reverse : Forward;
            OptionLabel.Text = options ? "收起选项" : "安装选项";
            AutomationProperties.SetHelpText(Options, options ? "收起安装选项" : "选择安装位置和桌面快捷方式");
            DisplayFolder();
            Shortcut.IsChecked = state.Shortcut;
            Size.Text = state.Size;
            Notice.Visibility = Visibility.Collapsed;
            Meter.Visibility = ShowIf(busy && !asking);
            Manage.Visibility = ShowIf(manage);
            ManageDivider.Visibility = RepairAction.Visibility = ShowIf(state.HasEditor);
            Actions.Visibility = ShowIf(!busy && page != Page.Loading || asking);
            Actions.Margin = new Thickness(0, install ? 0 : 36, 0, 0);
            Primary.ClearValue(BackgroundProperty);
            if (confirm) Primary.Background = Coral;
            // Even after an error, Enter must not remove the editor.
            bool destructive = confirm || asking || (error && state.Job == Job.Remove);
            Primary.IsDefault = !destructive && !busy && page != Page.Loading;
            Secondary.IsDefault = destructive;
            Secondary.Visibility = ShowIf(confirm || asking || error || page == Page.Runtime || manage && !state.HasEditor);
            Secondary.Content = asking ? "继续" + state.Verb :
                (error && !state.DirectRemoval || page == Page.Runtime) ? "返回" : "取消";
            Arrow.Visibility = ShowIf(!(confirm || asking || error || page == Page.Absent ||
                page == Page.Newer || success && (state.Job == Job.Remove || state.NeedsRestart)));
            Extra.Visibility = ShowIf((busy && !asking && !cancelled) || (error && state.Log != null));
            Extra.Content = error ? "查看安装日志" : "取消" + state.Verb;
            CloseAction.IsEnabled = !(busy && cancelled);
            License.IsEnabled = !busy;
            string title, description, call;
            switch (page)
            {
                case Page.Install:
                    title = options ? "安装选项" : "PhotoSuper";
                    description = options ? "仅为你安装，保留文件默认打开方式。" :
                        "在本机编辑照片和分层 PSD。\n无需登录，离线也能使用。";
                    call = "立即安装";
                    break;
                case Page.Update:
                    title = "更新 PhotoSuper";
                    description = "从 " + state.PreviousVersion + " 更新至 " + SetupModel.Version + "。\n沿用原安装位置，保留偏好设置和恢复记录。";
                    call = "立即更新";
                    break;
                case Page.Manage:
                    title = state.HasEditor ? "已安装 PhotoSuper" : "修复 PhotoSuper";
                    description = state.HasEditor ? "当前版本为 " + SetupModel.Version + "。\n如果程序无法正常使用，可以尝试修复安装。" :
                        "部分程序文件缺失。修复会补齐文件。\n作品、偏好设置和恢复记录都会保留。";
                    call = state.HasEditor ? "打开 PhotoSuper" : "修复安装";
                    break;
                case Page.Confirm:
                    title = "卸载 PhotoSuper？";
                    description = "将移除应用和快捷方式。\n你的作品、偏好设置和恢复记录都会保留。";
                    call = "确认卸载";
                    break;
                case Page.Cancelling:
                    title = "取消" + state.Verb + "？";
                    description = "操作仍在进行。确认取消后，将尝试还原更改。";
                    call = "确认取消";
                    break;
                case Page.Working:
                    title = state.OperationTitle;
                    description = state.Job == Job.Remove ? "正在移除应用，保留你的作品和本地设置。" :
                        state.Job == Job.Repair ? "正在检查并补齐程序文件。" : "点击海报上的眼睛图标，试试隐藏文字图层。";
                    call = "";
                    break;
                case Page.Done:
                    title = "已" + state.Verb + " PhotoSuper";
                    description = state.NeedsRestart ? "请在方便时重启电脑，完成本次" + state.Verb + "。" :
                        state.Job == Job.Remove ? "应用和快捷方式已移除。\n重装后仍可使用原来的设置和恢复记录。" :
                        "打开照片或 PSD 开始编辑。\n也可以先试试双击示例海报上的标题。";
                    call = state.Job == Job.Remove || state.NeedsRestart ? "完成" : "打开 PhotoSuper";
                    break;
                case Page.Error:
                    title = state.Verb + "未完成";
                    description = state.Failure;
                    call = "重试";
                    break;
                case Page.Runtime:
                    title = "需要 WebView2";
                    description = "请从微软下载并运行 WebView2 安装程序。\n完成后，回到这里点「重新检查」。";
                    call = "前往微软下载";
                    Secondary.Content = "重新检查";
                    break;
                case Page.Newer:
                    title = "已安装更新的版本";
                    description = "这台电脑上的 PhotoSuper 版本更高，现有安装已保留。";
                    call = "关闭";
                    break;
                case Page.Absent:
                    title = "未找到 PhotoSuper";
                    description = "当前用户没有安装此版本，无需再卸载。";
                    call = "关闭";
                    break;
                default:
                    title = "PhotoSuper";
                    description = "正在检查现有版本…";
                    call = "";
                    break;
            }
            Heading.Text = title;
            Copy.Text = description;
            Call.Text = call;
            AutomationProperties.SetName(Primary, call);
            if (destructive && IsVisible) Secondary.Focus();
            RefreshProgress();
        }

        internal void RefreshProgress()
        {
            if (state.Page != Page.Working) return;
            Heading.Text = state.OperationTitle;
            Progress.Value = state.Percent;
            Number.Text = state.Percent + "%";
            Phase.Text = state.RollingBack || state.Cancel ? "请稍候…" :
                state.Phase != null ? state.Phase :
                state.Percent < 15 ? "准备文件" : state.Percent >= 94 ? "正在完成" + state.Verb :
                state.Job == Job.Remove ? "移除程序文件" : state.Job == Job.Repair ? "修复程序文件" : "写入程序文件";
            if (state.RollingBack || state.Cancel) Extra.Visibility = Visibility.Collapsed;
        }

        internal void Message(string text)
        {
            Notice.Text = text;
            Notice.Visibility = ShowIf(!string.IsNullOrEmpty(text));
        }

        void TakePrimary(object sender, RoutedEventArgs e)
        {
            switch (state.Page)
            {
                case Page.Install:
                    state.Shortcut = Shortcut.IsChecked == true;
                    host.Begin(Job.Install);
                    break;
                case Page.Update: host.Begin(Job.Update); break;
                case Page.Manage:
                    if (!state.HasEditor) host.Begin(Job.Repair);
                    else Launch();
                    break;
                case Page.Confirm: host.Begin(Job.Remove); break;
                case Page.Runtime: host.GetRuntime(); break;
                case Page.Error: host.Retry(); break;
                case Page.Cancelling:
                    state.Cancel = true;
                    state.Page = Page.Working;
                    RenderPage();
                    break;
                case Page.Done:
                    if (state.NeedsRestart || state.Job == Job.Remove) Close();
                    else Launch();
                    break;
                case Page.Absent:
                case Page.Newer:
                    Close();
                    break;
            }
        }

        void Launch()
        {
            if (host.OpenEditor()) Close();
            else Message("暂时无法打开。请重新运行安装包并选择修复安装。");
        }

        void TakeSecondary(object sender, RoutedEventArgs e)
        {
            if (state.Page == Page.Cancelling) state.Page = Page.Working;
            else if (state.Page == Page.Runtime) { host.Retry(); return; }
            else if (state.Page == Page.Error && !state.DirectRemoval)
            {
                state.Page = state.Home;
                if (state.Page == Page.Install) expanded = true;
            }
            else if (state.Page == Page.Confirm && fromManage) state.Page = Page.Manage;
            else { Close(); return; }
            RenderPage();
        }

        void TakeExtra(object sender, RoutedEventArgs e)
        {
            if (state.Page == Page.Error) host.OpenLog();
            else AskCancel();
        }

        void AskCancel()
        {
            if (state.Page != Page.Working || state.RollingBack || state.Cancel) return;
            state.Page = Page.Cancelling;
            RenderPage();
            Secondary.Focus();
        }

        void Remove(object sender, RoutedEventArgs e)
        {
            fromManage = true;
            state.Page = Page.Confirm;
            RenderPage();
            Secondary.Focus();
        }

        void Repair(object sender, RoutedEventArgs e) => host.Begin(Job.Repair);

        void ToggleOptions(object sender, RoutedEventArgs e)
        {
            if (state.Page != Page.Install) return;
            state.Shortcut = Shortcut.IsChecked == true;
            expanded = !expanded;
            RenderPage();
        }

        void DisplayFolder()
        {
            string full = state.Folder;
            string drive = Path.GetPathRoot(full);
            string[] parts = full.Substring(drive.Length).Split('\\');
            string display = full;
            for (int i = 1; i < parts.Length && display.Length > 36; i++)
                display = drive + "…\\" + string.Join("\\", parts.Skip(i));
            Location.Text = display;
            BrowseAction.ToolTip = full;
            AutomationProperties.SetHelpText(BrowseAction, full);
            ResetFolder.Visibility = ShowIf(!Installation.SameFolder(full, SetupModel.DefaultFolder));
        }

        void RestoreFolder(object sender, RoutedEventArgs e)
        {
            state.Folder = SetupModel.DefaultFolder;
            DisplayFolder();
            Message(null);
            BrowseAction.Focus();
        }

        internal void InvalidFolder(string reason)
        {
            expanded = true;
            RenderPage();
            Message(reason);
            BrowseAction.Focus();
        }

        void Browse(object sender, RoutedEventArgs e)
        {
            try
            {
                var selection = host.PickFolder(Handle);
                if (selection == null) return;
                state.Folder = selection;
                DisplayFolder();
                Message(null);
            }
            catch (Exception) { Message("无法选择这个位置，请换一个文件夹。"); }
        }

        void TogglePoster(object sender, RoutedEventArgs e)
        {
            posterOn = !posterOn;
            double target = posterOn ? 1 : 0;
            if (SystemParameters.ClientAreaAnimation)
                Poster.BeginAnimation(OpacityProperty, new DoubleAnimation(target, TimeSpan.FromMilliseconds(170)));
            else Poster.Opacity = target;
            Off.Visibility = ShowIf(!posterOn);
            ToggleCaption.Text = posterOn ? "隐藏文字" : "显示文字";
            ToggleType.ToolTip = posterOn ? "隐藏海报中的文字" : "重新显示文字图层";
            AutomationProperties.SetName(ToggleType, ToggleCaption.Text + "图层");
        }

        void ShowLicense(object sender, RoutedEventArgs e)
        {
            if (state.Active) return;
            if (Terms.Text.Length == 0)
            {
                using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("license.txt"))
                using (var reader = new StreamReader(stream))
                    Terms.Text = "PhotoSuper\n\n" + reader.ReadToEnd().TrimEnd() + "\n\n" + Identity.Notice;
            }
            Body.Visibility = Visibility.Hidden;
            Legal.Visibility = Visibility.Visible;
            License.Visibility = Visibility.Hidden;
            Terms.ScrollToHome();
            Back.Focus();
        }

        void HideLicense(object sender, RoutedEventArgs e)
        {
            Legal.Visibility = Visibility.Collapsed;
            Body.Visibility = Visibility.Visible;
            License.Visibility = Visibility.Visible;
            License.Focus();
        }

        void KeyPressed(object sender, KeyEventArgs e)
        {
            if (e.Key != Key.Escape) return;
            e.Handled = true;
            if (Legal.IsVisible) HideLicense(sender, e);
            else if (state.Page == Page.Cancelling || (state.Page == Page.Confirm && fromManage))
                TakeSecondary(sender, e);
            else if (expanded && state.Page == Page.Install) ToggleOptions(sender, e);
            else Close();
        }

        void MoveWindow(object sender, MouseButtonEventArgs e)
        {
            if (e.ButtonState == MouseButtonState.Pressed && !e.Handled && !Legal.IsVisible)
            {
                try { DragMove(); }
                catch (InvalidOperationException) { /* Button was released before the drag. */ }
            }
        }

        void Minimize(object sender, RoutedEventArgs e) => WindowState = WindowState.Minimized;
        void CloseWindow(object sender, RoutedEventArgs e) => Close();

        void CheckClosing(object sender, CancelEventArgs e)
        {
            if (!state.Active) return;
            e.Cancel = true;
            if (state.Page == Page.Cancelling) TakeSecondary(sender, null);
            else AskCancel();
        }
    }
}
