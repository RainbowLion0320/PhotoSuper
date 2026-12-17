// Integration tests compile this partial class only in an isolated bundle
// with randomly generated product codes, registry paths and link targets.
using System;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using WixToolset.BootstrapperApplicationApi;

namespace PhotoSuper.Setup
{
    internal sealed partial class Setup
    {
        string scenario;
        string testPath;
        int visits;
        partial void PrepareTestWindow()
        {
            if (!Identity.Root.StartsWith("PhotoSuper-Test-", StringComparison.Ordinal)) throw new Exception();
            scenario = Environment.GetEnvironmentVariable("PHOTOSUPER_TEST_ACTION");
            testPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                Identity.Root, "Reports");
            Directory.CreateDirectory(testPath);
            if (scenario == "oneclick")
                engine.Log(LogLevel.Standard, "One-click request: " + command.Action + " " + command.CommandLine);
            window.ShowInTaskbar = false;
            window.ShowActivated = false;
            window.Opacity = 0;
        }

        partial void TestRelaunch(ref bool handled)
        {
            if (!fromEditor || scenario != "oneclick" || state.Job != Job.Update ||
                !Installation.IsEditor(Installation.Exe(state.Folder))) throw new Exception("Unexpected restart");
            File.WriteAllText(Path.Combine(testPath, "restart.txt"), SetupModel.Version);
            handled = true; // Never launch a real editor against the machine's user profile.
        }

        void Click(string name)
        {
            var button = (Button)window.FindName(name);
            if (!button.IsEnabled || !button.IsVisible) throw new Exception(name + " is unavailable");
            button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent, button));
        }

        void CheckPage(Page expected)
        {
            if (state.Page != expected)
                throw new Exception("Expected " + expected + " but have " + state.Page + ". " + state.Failure);
        }

        partial void TestProgress()
        {
            if (window == null || scenario != "abort") return;
            Click("Extra");
            CheckPage(Page.Cancelling);
            Click("Primary");
            if (!state.Cancel) throw new Exception("Cancellation not requested");
        }

        partial void OnPage()
        {
            if (window == null) return;
            dispatcher.BeginInvoke(DispatcherPriority.ContextIdle, new Action(() =>
            {
                try
                {
                    if (scenario == null || ++visits > 3) throw new InvalidOperationException("Missing scenario or unexpected loop");
                    File.AppendAllText(Path.Combine(testPath, "steps.txt"), scenario + " " + state.Page + " " +
                        state.Job + " " + state.PreviousVersion + " " + state.Failure + Environment.NewLine);
                    window.UpdateLayout();
                    var bmp = new RenderTargetBitmap((int)window.Width, (int)window.Height, 96, 96, PixelFormats.Pbgra32);
                    bmp.Render((Visual)window.Content);
                    var encoder = new PngBitmapEncoder();
                    encoder.Frames.Add(BitmapFrame.Create(bmp));
                    using (var output = File.Create(Path.Combine(testPath, scenario + "-" + state.Page + ".png")))
                        encoder.Save(output);
                    if (state.Page == Page.Done)
                    {
                        if (scenario == "abort") throw new Exception("Cancelled setup completed");
                        Exit(0);
                        return;
                    }
                    if (state.Page == Page.Newer && scenario == "older") { Exit(0); return; }
                    if (state.Page == Page.Error) throw new Exception(state.Failure);
                    switch (scenario)
                    {
                        case "blocked":
                            CheckPage(Page.Install);
                            if (visits == 1) Click("Primary");
                            else
                            {
                                if (!window.Advanced.IsVisible || !window.Notice.IsVisible)
                                    throw new Exception("Missing folder warning");
                                Exit(0);
                            }
                            break;
                        case "install":
                        case "abort":
                        case "custom":
                            CheckPage(Page.Install);
                            if (scenario == "custom")
                            {
                                Click("Options");
                                window.Shortcut.IsChecked = true;
                                state.Folder = Installation.Destination(Path.Combine(
                                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                    Identity.Root + "-Custom", "创作 工具"));
                                state.Shortcut = true;
                                window.RenderPage();
                            }
                            Click("Primary");
                            break;
                        case "update":
                            CheckPage(Page.Update);
                            Click("Primary");
                            break;
                        case "repair":
                            CheckPage(Page.Manage);
                            Click(state.HasEditor ? "RepairAction" : "Primary");
                            break;
                        case "cancel":
                            CheckPage(Page.Manage);
                            Click("RemoveAction");
                            CheckPage(Page.Confirm);
                            Click("Secondary");
                            CheckPage(Page.Manage);
                            Exit(0);
                            break;
                        case "dismiss":
                            CheckPage(Page.Confirm);
                            if (window.Primary.IsDefault || !window.Secondary.IsDefault)
                                throw new Exception("Removal should not be the default");
                            Click("Secondary");
                            break;
                        case "remove":
                            CheckPage(Page.Confirm);
                            Click("Primary");
                            break;
                        default:
                            throw new InvalidOperationException("Unrecognized test");
                    }
                }
                catch (Exception ex)
                {
                    engine.Log(LogLevel.Error, "Test failed: " + ex);
                    if (!state.Active) Exit(1603);
                }
            }));
        }
    }
}
