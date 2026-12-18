using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace PhotoSuper
{
    // The host never sends a stored key back to script. Both credentials and
    // network destinations are isolated from document operations and actions.
    internal sealed class ImageEdits : IDisposable
    {
        const string Official = "https://api.openai.com/v1/images/edits";
        const int MaxPart = 6 * 1024 * 1024;
        const int MaxResponse = 24 * 1024 * 1024;
        readonly string root;
        static readonly byte[] Context = Encoding.UTF8.GetBytes("PhotoSuper/ImageEdits/1");

        sealed class Request : IDisposable
        {
            internal string Id;
            internal readonly MemoryStream Image = new MemoryStream();
            internal readonly MemoryStream Mask = new MemoryStream();
            internal readonly CancellationTokenSource Cancel = new CancellationTokenSource();
            internal bool Sent;
            internal string Reply;
            public void Dispose()
            {
                Cancel.Cancel();
                Cancel.Dispose();
                Image.Dispose();
                Mask.Dispose();
                Reply = null;
            }
        }
        Request current;
        internal ImageEdits(string profile) { root = profile; }

        static string Field(Dictionary<string, object> message, string key, int limit)
        {
            if (!message.TryGetValue(key, out object v) || !(v is string s) || s.Length > limit || s.IndexOf('\0') >= 0)
                throw new IOException("图像编辑参数无效。");
            return s;
        }
        static string Endpoint(string url, string provider)
        {
            if (provider == "openai" && url != Official) throw new IOException("OpenAI 服务地址不符。");
            if (!Uri.TryCreate(url, UriKind.Absolute, out Uri uri) ||
                !(uri.Scheme == "https" || (uri.Scheme == "http" &&
                  (uri.Host == "localhost" || uri.Host == "127.0.0.1" || uri.Host == "[::1]"))) ||
                uri.UserInfo != "" || uri.Query != "" || uri.Fragment != "" ||
                !uri.AbsolutePath.EndsWith("/images/edits", StringComparison.Ordinal) ||
                url.IndexOfAny(new[] {'\\','%', '@', '?', '#'}) >= 0 || uri.AbsoluteUri != url)
                throw new IOException("请使用完整的 HTTPS 编辑地址或本机服务。");
            return uri.AbsoluteUri;
        }
        string SettingsPath(string provider)
        {
            if (provider != "openai" && provider != "compatible") throw new IOException("未知的图像服务。");
            return Path.Combine(root, "ImageEdit-" + provider + ".dat");
        }
        string[] Load(string provider)
        {
            var path = SettingsPath(provider);
            if (!File.Exists(path)) return null;
            try
            {
                if (new FileInfo(path).Length > 16384) throw new InvalidDataException();
                byte[] plain = ProtectedData.Unprotect(File.ReadAllBytes(path), Context, DataProtectionScope.CurrentUser);
                try
                {
                    var parts = Encoding.UTF8.GetString(plain).Split('\0');
                    if (parts.Length != 3) throw new InvalidDataException();
                    Endpoint(parts[0], provider);
                    return parts;
                }
                finally { Array.Clear(plain, 0, plain.Length); }
            }
            catch { throw new IOException("无法读取此账户的服务配置，请清除后重新填写。"); }
        }
        void Save(string path, string url, string model, string key)
        {
            Directory.CreateDirectory(root);
            var clear = Encoding.UTF8.GetBytes(url + "\0" + model + "\0" + key);
            var temp = path + "." + Guid.NewGuid().ToString("N");
            try
            {
                var data = ProtectedData.Protect(clear, Context, DataProtectionScope.CurrentUser);
                using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    output.Write(data, 0, data.Length);
                if (File.Exists(path)) File.Replace(temp, path, null);
                else File.Move(temp, path);
            }
            catch { throw new IOException("保存服务配置失败，请取消记住密钥后重试。"); }
            finally
            {
                Array.Clear(clear, 0, clear.Length);
                if (File.Exists(temp)) File.Delete(temp);
            }
        }

        internal object Dispatch(Dictionary<string, object> msg)
        {
            string step = Field(msg, "step", 20);
            if (step == "settings" || step == "forget")
            {
                var provider = Field(msg, "provider", 20);
                var path = SettingsPath(provider);
                if (step == "forget") { File.Delete(path); return true; }
                var profile = Load(provider);
                return profile == null ? null : new { endpoint = profile[0], model = profile[1], hasKey = profile[2].Length > 0 };
            }
            string id = Field(msg, "job", 80);
            if (id.Length < 8) throw new IOException("无效的图像任务。");
            if (step == "begin")
            {
                if (current != null) throw new IOException("正在处理另一幅图像。");
                current = new Request { Id = id };
                return true;
            }
            var request = current;
            if (request == null || id != request.Id)
            {
                if (step == "cancel") return false;
                throw new IOException("图像编辑已结束。");
            }
            switch (step)
            {
                case "cancel": Dispose(); return true;
                case "append":
                    var part = Field(msg, "part", 12);
                    var stream = part == "image" ? request.Image : part == "mask" ? request.Mask : null;
                    if (request.Sent || stream == null) throw new IOException("无效的图像分片。");
                    byte[] bytes = Convert.FromBase64String(Field(msg, "data", 1048576));
                    if (stream.Length + bytes.Length > MaxPart) throw new IOException("裁切图片过大。");
                    stream.Write(bytes, 0, bytes.Length);
                    return true;
                case "generate":
                    if (request.Sent) throw new IOException("请求已提交，请勿重复发送。");
                    request.Sent = true;
                    return Generate(request, msg);
                case "read":
                    int offset = Convert.ToInt32(msg["offset"]);
                    if (request.Reply == null || offset < 0 || offset >= request.Reply.Length)
                        throw new IOException("图像回复不完整。");
                    return request.Reply.Substring(offset, Math.Min(120000, request.Reply.Length - offset));
                default: throw new IOException("未知的局部重绘操作。");
            }
        }
        static ByteArrayContent Png(MemoryStream stream)
        {
            var b = stream.ToArray();
            if (b.Length < 33 || b[0] != 137 || b[1] != 80 || b[2] != 78 || b[3] != 71 ||
                BitConverter.ToUInt32(b, 16) != 0x40000 || BitConverter.ToUInt32(b, 20) != 0x40000 || b[24] != 8)
                throw new IOException("仅发送标准 1024 像素裁切图与蒙版。");
            var content = new ByteArrayContent(b);
            content.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            return content;
        }
        async Task<object> Generate(Request request, Dictionary<string, object> msg)
        {
            var provider = Field(msg, "provider", 20);
            var path = SettingsPath(provider);
            var url = Endpoint(Field(msg, "endpoint", 512), provider);
            var prompt = Field(msg, "prompt", 4000);
            var model = Field(msg, "model", 120);
            var quality = Field(msg, "quality", 10);
            var key = Field(msg, "key", 2048);
            bool remember = msg.TryGetValue("remember", out object keep) && keep is bool k && k;
            if (string.IsNullOrWhiteSpace(prompt) || !Regex.IsMatch(model, @"\A[a-zA-Z0-9._:/-]+\z") ||
                (quality != "low" && quality != "medium" && quality != "high"))
                throw new IOException("请核对模型、画质和描述。");
            if (key.Length == 0 && msg.TryGetValue("saved", out object saved) && saved is bool s && s)
            {
                var profile = Load(provider);
                if (profile == null || profile[0] != url) throw new IOException("服务已变化，请重新填写对应密钥。");
                key = profile[2];
            }
            if ((key.Length == 0 && url.StartsWith("https:", StringComparison.Ordinal)) ||
                (key.Length != 0 && !Regex.IsMatch(key, @"\A[!-~]+\z")))
                throw new IOException("请填写此服务的 API 密钥。");
            using (var form = new MultipartFormDataContent())
            using (var client = new HttpClient(new HttpClientHandler {
                AllowAutoRedirect = false, UseCookies = false, UseDefaultCredentials = false }))
            {
                form.Add(Png(request.Image), "image", "image.png");
                form.Add(Png(request.Mask), "mask", "mask.png");
                foreach (var field in new[] { "model", "prompt", "quality" })
                    form.Add(new StringContent((string)msg[field], Encoding.UTF8), field);
                form.Add(new StringContent("1"), "n");
                form.Add(new StringContent("1024x1024"), "size");
                form.Add(new StringContent("png"), "output_format");
                if (key.Length > 0) client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", key);
                if (remember) Save(path, url, model, key);
                var token = request.Cancel.Token;
                request.Cancel.CancelAfter(TimeSpan.FromMinutes(3));
                client.Timeout = Timeout.InfiniteTimeSpan;
                try
                {
                    using (var message = new HttpRequestMessage(HttpMethod.Post, url) { Content = form })
                    using (var response = await client.SendAsync(message, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false))
                    {
                        if (!response.IsSuccessStatusCode) return new { status = (int)response.StatusCode, length = 0 };
                        if (response.Content.Headers.ContentLength > MaxResponse) throw new InvalidDataException();
                        using (token.Register(response.Dispose))
                        using (var stream = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                        using (var reply = new MemoryStream())
                        {
                            var part = new byte[65536];
                            int n;
                            while ((n = await stream.ReadAsync(part, 0, part.Length, token).ConfigureAwait(false)) != 0)
                            {
                                if (reply.Length + n > MaxResponse) throw new InvalidDataException();
                                reply.Write(part, 0, n);
                            }
                            token.ThrowIfCancellationRequested();
                            request.Reply = Encoding.UTF8.GetString(reply.GetBuffer(), 0, (int)reply.Length);
                            return new { status = 200, length = request.Reply.Length };
                        }
                    }
                }
                catch
                {
                    throw new IOException("服务未返回完整图片或请求已停止，未自动重试。请先核对服务用量。");
                }
            }
        }
        public void Dispose()
        {
            var old = current;
            current = null;
            old?.Dispose();
        }
    }
}
