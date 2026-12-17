// Compiled exclusively into a separate test binary, never shipped.
using System;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace PhotoSuper.Setup
{
    internal sealed class Preview : ISetupHost
    {
        SetupWindow window;
        readonly SetupModel state = new SetupModel();
        public void Begin(Job job) { state.Start(job); window.RenderPage(); }
        public void Retry() { Begin(state.Job); }
        public bool OpenEditor() { return false; }
        public void OpenLog() { }
        public void GetRuntime() { }
        public string PickFolder(IntPtr id) { return @"D:\工具与设计\PhotoSuper"; }
        static void Assert(bool ok, string message) { if (!ok) throw new Exception(message); }
        void Click(string name)
        {
            var button = (Button)window.FindName(name);
            Assert(button.Visibility == Visibility.Visible && button.IsEnabled, name + " unavailable");
            button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent, button));
        }
        void Capture(string root, string name, int scale = 1)
        {
            var element = window.Surface;
            element.Measure(new Size(880, 536));
            element.Arrange(new Rect(0, 0, 880, 536));
            element.UpdateLayout();
            var corner = window.Body.TranslatePoint(new Point(), element);
            Assert(corner.Y >= 40 && corner.Y + window.Body.ActualHeight < 482, name + " out of bounds " + corner.Y + "/" + window.Body.ActualHeight);
            var bmp = new RenderTargetBitmap(880 * scale, 536 * scale, 96 * scale, 96 * scale, PixelFormats.Pbgra32);
            bmp.Render(element);
            var encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(bmp));
            using (var file = File.Create(Path.Combine(root, name + ".png"))) encoder.Save(file);
        }
        void Exercise(string root)
        {
            window = new SetupWindow(state, this);
            state.Page = Page.Install;
            window.RenderPage();
            Capture(root, "install");
            Capture(root, "install-2x", 2);
            Assert(window.Primary.IsDefault && !state.Shortcut, "one-click defaults");
            Click("ToggleType");
            Assert(window.Off.Visibility == Visibility.Visible, "poster not hidden");
            Click("ToggleType");
            Assert(window.Off.Visibility == Visibility.Collapsed, "poster not restored");
            Click("Options");
            Click("BrowseAction");
            window.Shortcut.IsChecked = true;
            Capture(root, "options");
            window.InvalidFolder("这里已有其他文件。请更换位置，避免覆盖原文件。");
            Capture(root, "folder-error");
            Click("ResetFolder");
            Assert(state.Folder == SetupModel.DefaultFolder && window.Notice.Visibility == Visibility.Collapsed &&
                window.ResetFolder.Visibility == Visibility.Collapsed, "folder reset");
            Click("BrowseAction");
            window.Shortcut.IsChecked = true;
            Click("Options");
            Assert(state.Shortcut && state.Folder == PickFolder(IntPtr.Zero), "options lost");
            Click("License");
            Capture(root, "license");
            Click("Back");
            Click("Primary");
            Assert(state.Job == Job.Install && state.Active, "install");
            state.Percent = 56;
            window.RefreshProgress();
            Capture(root, "progress");
            state.Phase = SetupModel.Step("CreateShortcuts");
            window.RefreshProgress();
            Assert(window.Phase.Text == "创建快捷方式", "progress label");
            Click("Extra");
            Capture(root, "cancel");
            Click("Secondary");
            Assert(!state.Cancel && state.Active, "continue");
            state.RollingBack = true;
            window.RenderPage();
            Capture(root, "rollback");
            state.RollingBack = false;
            state.Page = Page.Done;
            window.RenderPage();
            Capture(root, "complete");
            state.HasEditor = state.Installed = true;
            state.PreviousVersion = "0.1.0";
            state.Page = Page.Update;
            window.RenderPage();
            Capture(root, "update");
            state.Page = Page.Manage;
            window.RenderPage();
            Capture(root, "manage");
            Click("RemoveAction");
            Assert(!window.Primary.IsDefault && window.Secondary.IsDefault, "Enter removes without intent");
            Capture(root, "uninstall");
            Click("Secondary");
            Assert(state.Page == Page.Manage, "cancel from maintenance");
            state.HasEditor = false;
            window.RenderPage();
            Capture(root, "missing");
            Click("Primary");
            Assert(state.Job == Job.Repair, "repair missing editor");
            state.Page = Page.Manage;
            state.HasEditor = true;
            window.RenderPage();
            Click("RemoveAction");
            Click("Primary");
            Assert(state.Job == Job.Remove && state.Active, "remove");
            state.Page = Page.Done;
            window.RenderPage();
            Capture(root, "removed");
            state.Fail(SetupModel.Explain(1618));
            state.Log = "test.log";
            window.RenderPage();
            Capture(root, "error");
            Assert(!window.Primary.IsDefault && window.Secondary.IsDefault, "Enter retries removal");
            foreach (var page in new[] { Page.Runtime, Page.Newer, Page.Absent, Page.Loading })
            {
                state.Page = page;
                window.RenderPage();
                Capture(root, page.ToString().ToLowerInvariant());
            }
            window.Close();
        }
        [STAThread]
        static int Main(string[] args)
        {
            var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            var root = Path.GetFullPath(args[0]);
            Directory.CreateDirectory(root);
            try
            {
                new Preview().Exercise(root);
                return 0;
            }
            catch (Exception ex)
            {
                File.WriteAllText(Path.Combine(root, "failure.txt"), ex.ToString());
                return 1;
            }
            finally { app.Shutdown(); }
        }
    }
}
