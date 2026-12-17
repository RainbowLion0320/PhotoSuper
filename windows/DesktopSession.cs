using Microsoft.Win32.SafeHandles;
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace PhotoSuper
{
    // Explorer can start a process per selected file. Keep one owner of the
    // editing session per user, logon session and installed copy of the app.
    internal sealed class DesktopSession : IDisposable
    {
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetNamedPipeClientProcessId(SafePipeHandle pipe, out int pid);
        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetNamedPipeServerProcessId(SafePipeHandle pipe, out int pid);
        [DllImport("user32.dll")]
        private static extern bool AllowSetForegroundWindow(int pid);

        private const int MaxBytes = 512 * 1024;
        private const int TimeoutMs = 12000;
        private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        private readonly string name, executable;
        private readonly int session;
        private readonly Mutex owner;
        private readonly PipeSecurity access = new PipeSecurity();
        private readonly object gate = new object();
        private NamedPipeServerStream listener;
        private bool disposed;
        internal bool Primary { get; }

        internal DesktopSession()
        {
            using (var process = Process.GetCurrentProcess())
            {
                executable = process.MainModule.FileName;
                session = process.SessionId;
            }
            using (var identity = WindowsIdentity.GetCurrent())
            using (var hash = SHA256.Create())
            {
                var sid = identity.User;
                var key = sid.Value + "\n" + session + "\n" + executable.ToUpperInvariant();
                name = "PhotoSuper." + BitConverter.ToString(hash.ComputeHash(Utf8.GetBytes(key))).Replace("-", "");
                access.SetAccessRuleProtection(true, false);
                access.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null),
                    PipeAccessRights.FullControl, AccessControlType.Deny));
                access.AddAccessRule(new PipeAccessRule(sid, PipeAccessRights.FullControl, AccessControlType.Allow));
            }
            owner = new Mutex(false, @"Local\" + name);
            try { Primary = owner.WaitOne(0); }
            catch (AbandonedMutexException) { Primary = true; }
        }

        private int VerifyPeer(PipeStream stream, bool client)
        {
            int pid;
            if (client ? !GetNamedPipeClientProcessId(stream.SafePipeHandle, out pid)
                       : !GetNamedPipeServerProcessId(stream.SafePipeHandle, out pid))
                throw new IOException("无法确认打开请求的来源。");
            using (var peer = Process.GetProcessById(pid))
                if (peer.SessionId != session ||
                    !string.Equals(executable, peer.MainModule.FileName, StringComparison.OrdinalIgnoreCase))
                    throw new IOException("无法确认另一窗口的位置。");
            return pid;
        }

        // Resolve relative names in the launching process, never in the
        // editor's current directory. A launch has no verb or script payload.
        internal static string[] Files(string[] args)
        {
            if (args.Length > 512) throw new IOException("一次最多打开 512 个文件。");
            return args.Select(arg => {
                if (string.IsNullOrWhiteSpace(arg) || arg.Any(char.IsControl))
                    throw new IOException("打开请求包含无效文件名。");
                string path = Path.GetFullPath(arg);
                if (path.StartsWith(@"\\.\") || path.StartsWith(@"\\?\") ||
                    path.IndexOf(':', 2) >= 0 || string.IsNullOrEmpty(Path.GetFileName(path)))
                    throw new IOException("请选择普通文件。");
                return path;
            }).ToArray();
        }

        private static async Task<byte[]> Read(PipeStream stream, int length)
        {
            if (length < 0 || length > MaxBytes) throw new IOException("打开请求过长。");
            var bytes = new byte[length];
            for (int i = 0; i < length;)
            {
                int read = await stream.ReadAsync(bytes, i, length - i).ConfigureAwait(false);
                if (read == 0) throw new EndOfStreamException();
                i += read;
            }
            return bytes;
        }

        internal async Task Forward(string[] args)
        {
            if (Primary) throw new InvalidOperationException();
            var data = Utf8.GetBytes(string.Join("\n", Files(args)));
            if (data.Length > MaxBytes) throw new IOException("一次打开的文件太多，请分批打开。");
            using (var pipe = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous,
                TokenImpersonationLevel.Identification))
            {
                await pipe.ConnectAsync(TimeoutMs).ConfigureAwait(false);
                AllowSetForegroundWindow(VerifyPeer(pipe, false));
                using (var timeout = new CancellationTokenSource(TimeoutMs))
                using (timeout.Token.Register(pipe.Dispose))
                {
                    await pipe.WriteAsync(BitConverter.GetBytes(data.Length), 0, 4).ConfigureAwait(false);
                    if (data.Length > 0) await pipe.WriteAsync(data, 0, data.Length).ConfigureAwait(false);
                    if ((await Read(pipe, 1).ConfigureAwait(false))[0] != 1)
                        throw new IOException("窗口即将关闭或打开列表已满，请稍后重试。");
                    await pipe.WriteAsync(new byte[] { 1 }, 0, 1).ConfigureAwait(false);
                }
            }
        }

        private NamedPipeServerStream CreateListener() =>
            new NamedPipeServerStream(name, PipeDirection.InOut, 1, PipeTransmissionMode.Byte,
                PipeOptions.Asynchronous, 4096, 4096, access);

        internal void Listen(Func<string[], bool> receive)
        {
            if (!Primary || disposed || listener != null) throw new InvalidOperationException();
            listener = CreateListener();
            _ = Serve(receive);
        }

        private async Task Serve(Func<string[], bool> receive)
        {
            while (true)
            {
                var pipe = listener;
                try
                {
                    await pipe.WaitForConnectionAsync().ConfigureAwait(false);
                    using (var timeout = new CancellationTokenSource(TimeoutMs))
                    using (timeout.Token.Register(pipe.Dispose))
                    {
                        VerifyPeer(pipe, true);
                        var length = BitConverter.ToInt32(await Read(pipe, 4).ConfigureAwait(false), 0);
                        var data = Utf8.GetString(await Read(pipe, length).ConfigureAwait(false));
                        var paths = data.Length == 0 ? Array.Empty<string>() : Files(data.Split('\n'));
                        byte accepted = receive(paths) ? (byte)1 : (byte)0;
                        await pipe.WriteAsync(new[] { accepted }, 0, 1).ConfigureAwait(false);
                        // DisconnectNamedPipe discards unread data. Wait for the
                        // launcher to confirm receipt before recycling this pipe.
                        if (accepted == 1) await Read(pipe, 1).ConfigureAwait(false);
                    }
                    pipe.Disconnect();
                    continue;
                }
                catch (Exception)
                {
                    // A short frame, untrusted peer or client exit affects only
                    // that connection. Recreate the listener before accepting more.
                    lock (gate)
                    {
                        pipe.Dispose();
                        if (disposed) return;
                        listener = CreateListener();
                    }
                }
            }
        }

        public void Dispose()
        {
            lock (gate)
            {
                if (disposed) return;
                disposed = true;
                listener?.Dispose();
                if (Primary) owner.ReleaseMutex();
                owner.Dispose();
            }
        }
    }
}
