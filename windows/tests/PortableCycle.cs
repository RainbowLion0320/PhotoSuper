// Process-level test of a portable update. The two throwaway editor shells
// use the production updater sources, an ephemeral key and a private directory.
using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Threading.Tasks;

namespace PhotoSuper
{
    internal sealed class PortableCycle : ReleaseFeed
    {
        static string root = UpdateStage.AppFolder;
        internal override SignedRelease Check(CancellationToken token)
        {
            return SignedRelease.Read(File.ReadAllText(Path.Combine(root, "fixture.json")), false);
        }

        internal override void Download(SignedRelease release, bool installed, Stream output,
            CancellationToken token, IProgress<int> progress)
        {
            if (installed) throw new Exception("Unexpected installed app");
            using (var input = File.OpenRead(Path.Combine(root, "fixture.zip"))) input.CopyTo(output);
            progress.Report(100);
        }

        static int Main(string[] args)
        {
            if (args.Length == 2 && args[0] == UpdateStage.Apply)
            {
                UpdateStage.ApplyPortable(args);
                return 0;
            }
            if (args.Length == 0)
            {
                File.WriteAllText(Path.Combine(root, "restarted.txt"), typeof(PortableCycle).Assembly.GetName().Version.ToString(3));
                return 0;
            }
            try { Exercise().GetAwaiter().GetResult(); return 0; }
            catch (Exception error) { Console.Error.WriteLine(error); return 1; }
        }

        static async Task Exercise()
        {
            using (var updates = new DesktopUpdates(Path.Combine(root, "local"), n => { }, new PortableCycle()))
            {
                await updates.Run("check");
                await updates.Run("download");
                await updates.Install();
                Console.WriteLine("Verified child process accepted handoff");
            }
        }
    }
}
