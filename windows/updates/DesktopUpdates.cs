using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Threading;
using System.Threading.Tasks;

namespace PhotoSuper
{
    // One update per editor. The UI requests actions only, never supplies a
    // version, path or URL. A fresh check invalidates all earlier decisions.
    internal sealed class DesktopUpdates : IDisposable
    {
        readonly string profile;
        readonly ReleaseFeed feed;
        readonly Action<int> report;
        readonly Version current;
        CancellationTokenSource active;
        SignedRelease release;
        UpdateStage stage;
        bool installed, disposed;

        internal DesktopUpdates(string profile, Action<int> progress, ReleaseFeed feed = null)
        {
            this.profile = profile;
            this.feed = feed ?? new ReleaseFeed();
            report = progress;
            current = Version.Parse(typeof(DesktopUpdates).Assembly.GetName().Version.ToString(3));
        }

        internal void Cancel()
        {
            active?.Cancel();
            stage?.Dispose();
            stage = null;
        }

        internal async Task<object> Run(string step)
        {
            if (disposed) throw new UpdateProblem("窗口正在关闭。");
            if (active != null) throw new UpdateProblem("上一次检查或下载尚未结束，请稍后再试。");
            using (var source = new CancellationTokenSource())
            {
                active = source;
                UpdateStage pending = null;
                try
                {
                    stage?.Dispose();
                    stage = null;
                    if (step == "check")
                    {
                        release = null;
                        installed = UpdateStage.IsInstalled(UpdateStage.AppFolder);
                        var found = await Task.Run(() => feed.Check(source.Token));
                        source.Token.ThrowIfCancellationRequested();
                        bool available = found.Number > current;
                        if (available) release = found;
                        return new {
                            available, current = current.ToString(3), version = found.version,
                            notes = found.notes, size = (installed ? found.exe : found.zip).size,
                            platform = installed ? "installed" : "portable"
                        };
                    }
                    if (step != "download" || release == null || release.Number <= current)
                        throw new UpdateProblem("请先检查更新，确认有可用的新版本。");
                    var progress = new Progress<int>(value => {
                        if (active == source && !source.IsCancellationRequested) report(value);
                    });
                    source.CancelAfter(TimeSpan.FromMinutes(15));
                    pending = new UpdateStage(installed, profile, UpdateStage.AppFolder);
                    await Task.Run(() => pending.Prepare(feed, release, source.Token, progress));
                    source.Token.ThrowIfCancellationRequested();
                    stage = pending;
                    pending = null;
                    return true;
                }
                catch (UpdateProblem) { throw; }
                catch (Exception ex)
                {
                    if (source.IsCancellationRequested) throw new UpdateProblem("操作已取消或超时。");
                    if (ex is WebException || ex is OperationCanceledException || step == "check")
                        throw new UpdateProblem("无法连接 GitHub。请检查网络，稍后重试。");
                    if (ex is UnauthorizedAccessException)
                        throw new UpdateProblem("无法写入程序目录。请检查权限或手动下载新版。");
                    throw new UpdateProblem("未能完成下载。请检查网络和磁盘空间，或手动下载新版。");
                }
                finally
                {
                    pending?.Dispose();
                    active = null;
                }
            }
        }

        internal async Task Install()
        {
            if (disposed || stage == null || installed != UpdateStage.IsInstalled(UpdateStage.AppFolder))
                throw new UpdateProblem("更新文件已失效，请重新检查。");
            try { await Task.Run(stage.Launch); }
            catch (UpdateProblem) { throw; }
            catch (Exception) { throw new UpdateProblem("无法启动更新。请检查应用权限，或手动下载新版。"); }
            finally { Cancel(); }
        }

        internal static void OpenReleases()
        {
            using (Process.Start(new ProcessStartInfo(ReleaseFeed.Releases + "latest") { UseShellExecute = true })) { }
        }

        public void Dispose() { disposed = true; Cancel(); }
    }
}
