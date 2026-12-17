using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows;
using System.Windows.Threading;
using System.Windows.Interop;
using WixToolset.BootstrapperApplicationApi;

namespace PhotoSuper.Setup
{
    internal sealed partial class Setup : BootstrapperApplication, ISetupHost
    {
        readonly SetupModel state = new SetupModel();
        IBootstrapperCommand command;
        Dispatcher dispatcher;
        SetupWindow window;
        IntPtr owner;
        bool registered, prior, newer, interrupted, detected, fromEditor;
        volatile bool rollback, busyFiles;
        volatile int failure;
        int result = 1602;
        string previous;
        bool Interactive => command.Display == Display.Full && command.Relation != RelationType.Upgrade;

        // Burn initializes COM on the entry thread. Only the UI thread is STA.
        static int Main()
        {
            ManagedBootstrapperApplication.Run(new Setup());
            return 0;
        }

        protected override void OnCreate(CreateEventArgs e)
        {
            base.OnCreate(e);
            command = e.Command;
        }

        protected override void Run()
        {
            // The engine owns its callback thread. Marshal each state transition
            // to the application dispatcher and never wait on it from Burn.
            if (Thread.CurrentThread.GetApartmentState() == ApartmentState.STA) RunUI();
            else
            {
                var worker = new Thread(RunUI);
                worker.SetApartmentState(ApartmentState.STA);
                worker.Start();
                worker.Join();
            }
            engine.Quit(result);
        }

        void RunUI()
        {
            try
            {
                dispatcher = Dispatcher.CurrentDispatcher;
                Wire();
                state.DirectRemoval = command.Action == LaunchAction.Uninstall || command.Action == LaunchAction.UnsafeUninstall;
                state.Job = state.DirectRemoval ? Job.Remove : command.Action == LaunchAction.Repair ? Job.Repair : Job.Install;
                state.Log = engine.ContainsVariable("WixBundleLog") ? engine.GetVariableString("WixBundleLog") : null;
                if (Interactive)
                {
                    var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
                    window = new SetupWindow(state, this);
                    app.MainWindow = window;
                    PrepareTestWindow();
                    window.ContentRendered += FirstFrame;
                    app.Run(window);
                }
                else
                {
                    // Burn requires a real HWND for Apply, including the old
                    // bundle it starts silently to retire an earlier version.
                    var parameters = new HwndSourceParameters("PhotoSuper") {
                        WindowStyle = 0, Width = 0, Height = 0
                    };
                    using (var hidden = new HwndSource(parameters))
                    {
                        owner = hidden.Handle;
                        engine.Detect(owner);
                        Dispatcher.Run();
                    }
                }
            }
            catch (Exception ex)
            {
                engine.Log(LogLevel.Error, "PhotoSuper setup stopped: " + ex);
                result = 1603;
            }
        }

        void FirstFrame(object sender, EventArgs e)
        {
            window.ContentRendered -= FirstFrame;
            engine.CloseSplashScreen();
            owner = window.Handle;
            engine.Detect(owner);
        }

        void Post(Action action)
        {
            if (dispatcher.HasShutdownStarted) return;
            dispatcher.BeginInvoke(new Action(() =>
            {
                if (dispatcher.HasShutdownStarted) return;
                try { action(); }
                catch (Exception e)
                {
                    engine.Log(LogLevel.Error, "PhotoSuper setup action failed: " + e);
                    Fail(1603);
                }
            }));
        }

        void Wire()
        {
            DetectBegin += (_, e) =>
            {
                registered = e.RegistrationType == RegistrationType.Full;
                interrupted = e.RegistrationType == RegistrationType.InProgress;
                prior = newer = false;
                previous = null;
            };
            DetectRelatedMsiPackage += (_, e) =>
            {
                if (e.PackageId != "Editor" || e.PerMachine) return;
                if (e.Operation == RelatedOperation.Downgrade) newer = true;
                if (e.Operation != RelatedOperation.MajorUpgrade) return;
                prior = true;
                previous = e.Version;
            };
            DetectRelatedBundle += (_, e) =>
            {
                if (e.RelationType != RelationType.Upgrade || e.PerMachine) return;
                int order = engine.CompareVersions(e.Version, SetupModel.Version);
                if (order > 0) newer = true;
                else if (order < 0) { prior = true; previous = e.Version; }
            };
            DetectPackageComplete += (_, e) =>
            {
                if (e.PackageId == "Editor" && e.State == PackageState.Superseded) newer = true;
            };
            DetectComplete += (_, e) => Post(() => Detected(e.Status));
            PlanComplete += (_, e) => Post(() =>
            {
                if (e.Status < 0) Fail(e.Status);
                else engine.Apply(owner);
            });
            CacheAcquireProgress += (_, e) => e.Cancel |= state.Cancel;
            CacheVerifyProgress += (_, e) => e.Cancel |= state.Cancel;
            CachePayloadExtractProgress += (_, e) => e.Cancel |= state.Cancel;
            ExecutePackageBegin += (_, e) =>
            {
                rollback = !e.ShouldExecute;
                if (!rollback) e.Cancel |= state.Cancel;
                else Post(() =>
                {
                    state.RollingBack = true;
                    state.Page = Page.Working;
                    window?.RenderPage();
                });
            };
            ExecuteMsiMessage += (_, e) =>
            {
                if (e.MessageType != InstallMessage.ActionStart || e.Data == null || e.Data.Count == 0) return;
                var step = SetupModel.Step(e.Data[0]);
                if (step == null) return;
                Post(() =>
                {
                    if (!state.Active || state.Cancel || state.RollingBack) return;
                    state.Phase = step;
                    window?.RefreshProgress();
                });
            };
            ExecuteProgress += (_, e) => e.Cancel |= state.Cancel && !rollback;
            Progress += (_, e) =>
            {
                e.Cancel |= state.Cancel && !rollback;
                int percent = Math.Min(99, Math.Max(0, e.OverallPercentage));
                Post(() =>
                {
                    if (!state.Active || state.Percent >= percent) return;
                    state.Percent = percent;
                    window?.RefreshProgress();
                });
            };
            ExecuteFilesInUse += (_, e) =>
            {
                busyFiles = true;
                e.Result = Result.Cancel;
            };
            Error += (_, e) =>
            {
                failure = e.ErrorCode;
                engine.Log(LogLevel.Error, "PhotoSuper installer error " + e.ErrorCode + " " + e.ErrorMessage);
            };
            ApplyComplete += (_, e) =>
            {
                e.Action = BOOTSTRAPPER_APPLYCOMPLETE_ACTION.None;
                Post(() => Completed(e.Status, e.Restart != ApplyRestart.None));
            };
        }

        void Detected(int status)
        {
            if (status < 0) { detected = false; Fail(status); return; }
            detected = true;
            state.Installed = registered;
            state.Upgrading = !registered && prior;
            state.PreviousVersion = previous;
            Installation.Read(state);
            if (state.DirectRemoval)
            {
                if (!registered && !interrupted) ExitOrShow(Page.Absent, 0);
                else if (Interactive) Show(Page.Confirm);
                else Begin(Job.Remove);
                return;
            }
            if (newer) { ExitOrShow(Page.Newer, 1638); return; }
            if (command.Action == LaunchAction.Help || command.Action == LaunchAction.Layout)
            {
                if (!Interactive) { Exit(87); return; }
            }
            // An editor-initiated update may only upgrade a detected install.
            // Never silently create an installation, repair it or downgrade it.
            if (Interactive && command.Action == LaunchAction.Install &&
                Array.Exists((command.CommandLine ?? "").Split(' '), part => part.Trim('"') == "-photosuper-update"))
            {
                if (!state.Upgrading || !state.HasEditor)
                {
                    ExitOrShow(Page.Absent, 1605);
                    return;
                }
                fromEditor = true;
                StartEditorUpdate();
                return;
            }
            if (Interactive && command.Action != LaunchAction.Repair)
            {
                if (registered) result = 0;
                Show(state.Home);
                return;
            }
            if (command.Action == LaunchAction.Repair && !registered)
            {
                ExitOrShow(Page.Absent, 1605);
                return;
            }
            if (command.Action == LaunchAction.Install && registered && state.HasEditor)
            {
                Exit(0);
                return;
            }
            Begin(registered ? Job.Repair : prior ? Job.Update : Job.Install);
        }

        async void StartEditorUpdate()
        {
            // Allow the old editor to finish closing and release its files.
            for (int i = 0; i < 80 && Installation.Running(state.Folder); i++)
                await System.Threading.Tasks.Task.Delay(125);
            if (!dispatcher.HasShutdownStarted && window.IsVisible) Begin(Job.Update);
        }

        void Show(Page page)
        {
            state.Page = page;
            window?.RenderPage();
            OnPage();
        }

        partial void OnPage();
        partial void PrepareTestWindow();
        partial void TestProgress();

        void Exit(int code)
        {
            result = code;
            if (window == null) dispatcher.BeginInvokeShutdown(DispatcherPriority.Background);
            else window.Close();
        }

        void ExitOrShow(Page page, int code)
        {
            result = code;
            if (!Interactive) Exit(code);
            else Show(page);
        }

        public void Begin(Job job)
        {
            if (state.Active || !detected) return;
            state.Job = job;
            if (job != Job.Remove)
            {
                if (!Environment.Is64BitOperatingSystem || Environment.OSVersion.Version.Major < 10)
                {
                    Fail(1633, "请使用 64 位 Windows 10 或更高版本。");
                    return;
                }
                if (!Installation.HasRuntime()) { ExitOrShow(Page.Runtime, 1603); return; }
                var reason = Installation.Validate(state.Folder, job == Job.Install);
                if (reason != null)
                {
                    if (Interactive && job == Job.Install)
                    {
                        state.Page = Page.Install;
                        window.InvalidFolder(reason);
                        OnPage();
                    }
                    else Fail(1603, reason);
                    return;
                }
            }
            if (command.Relation != RelationType.Upgrade && Installation.Running(state.Folder))
            {
                Fail(1603, "请先保存作品并关闭 PhotoSuper，然后点「重试」。");
                return;
            }
            result = 1602;
            rollback = busyFiles = false;
            failure = 0;
            state.Start(job);
            window?.RenderPage();
            TestProgress();
            try
            {
                engine.SetVariableString("EditorFolder", state.Folder, false);
                engine.SetVariableNumeric("CreateDesktopLink", state.Shortcut ? 1 : 0);
                engine.Plan(job == Job.Remove ? LaunchAction.Uninstall :
                    job == Job.Repair ? LaunchAction.Repair : LaunchAction.Install);
            }
            catch (Exception ex)
            {
                engine.Log(LogLevel.Error, "Cannot start installation: " + ex);
                Fail(1603);
            }
        }

        void Completed(int status, bool restart)
        {
            if (status < 0)
            {
                if (busyFiles) Fail(status, "文件正在使用。请保存作品并关闭 PhotoSuper，然后点「重试」。");
                else if (state.Cancel && (status & 0xFFFF) == 1602)
                {
                    state.Page = state.Home;
                    Exit(1602);
                }
                else Fail(status);
                return;
            }
            state.NeedsRestart = restart;
            state.Percent = 100;
            state.Installed = state.Job != Job.Remove;
            if (state.Installed && !restart && !Installation.IsEditor(Installation.Exe(state.Folder)))
            {
                Fail(1603, "没有找到安装好的程序。请检查文件夹权限或重新运行安装包。");
                return;
            }
            state.Page = Page.Done;
            if (fromEditor && state.Job == Job.Update && !restart && OpenEditor())
            {
                Exit(0);
                return;
            }
            ExitOrShow(Page.Done, restart ? 3010 : 0);
        }

        void Fail(int status, string text = null)
        {
            state.Fail(text ?? SetupModel.Explain(failure == 0 ? status : failure));
            engine.Log(LogLevel.Error, "PhotoSuper " + state.Job + " (" + status + "): " + state.Failure);
            ExitOrShow(Page.Error, status);
        }

        public void Retry()
        {
            failure = 0;
            if (!detected)
            {
                Show(Page.Loading);
                engine.Detect(owner);
            }
            else Begin(state.Job);
        }

        partial void TestRelaunch(ref bool handled);

        public bool OpenEditor()
        {
            bool handled = false;
            TestRelaunch(ref handled);
            if (handled) return true;
            string file = Installation.Exe(state.Folder);
            try
            {
                if (!Installation.IsEditor(file)) return false;
                using (var p = Process.Start(new ProcessStartInfo(file) {
                    WorkingDirectory = state.Folder, UseShellExecute = false
                }))
                {
                    if (p == null) return false;
                    result = 0;
                    return true;
                }
            }
            catch (Exception) { return false; }
        }

        public string PickFolder(IntPtr windowHandle) => FolderPicker.Pick(windowHandle);

        public void GetRuntime()
        {
            try { Process.Start(new ProcessStartInfo(SetupModel.RuntimeUrl) { UseShellExecute = true })?.Dispose(); }
            catch (Exception) { window.Message("请在浏览器中打开微软 WebView2 下载页。"); }
        }

        public void OpenLog()
        {
            try
            {
                if (string.IsNullOrEmpty(state.Log) || !File.Exists(state.Log) || state.Log.Contains("\""))
                    throw new IOException();
                Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "notepad.exe"),
                    "\"" + state.Log + "\"") { UseShellExecute = false })?.Dispose();
            }
            catch (Exception) { window.Message("暂时无法读取安装日志。"); }
        }
    }
}
