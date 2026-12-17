using System;
using System.IO;
using System.Net;
using System.Net.Cache;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace PhotoSuper
{
    internal sealed class UpdateProblem : IOException
    {
        internal UpdateProblem(string message) : base(message) { }
    }

    internal sealed class ReleaseFile
    {
        public long size { get; set; }
        public string sha256 { get; set; }
        internal bool Valid => size > 0 && size <= 512 * 1024 * 1024 &&
            Regex.IsMatch(sha256 ?? "", @"\A[0-9a-f]{64}\z");

        internal void Verify(Stream stream)
        {
            stream.Position = 0;
            using (var hash = SHA256.Create())
            {
                if (stream.Length != size || BitConverter.ToString(hash.ComputeHash(stream))
                    .Replace("-", "").ToLowerInvariant() != sha256)
                    throw new UpdateProblem("下载文件校验失败，已停止更新。请重新下载。");
            }
            stream.Position = 0;
        }
    }

    internal sealed class SignedRelease
    {
        public int schema { get; set; }
        public string product { get; set; }
        public string version { get; set; }
        public string[] notes { get; set; }
        public ReleaseFile exe { get; set; }
        public ReleaseFile zip { get; set; }
        public ReleaseFile html { get; set; }
        internal Version Number => Version.Parse(version);
        internal string Envelope { get; private set; }

        class Key { public string n { get; set; } public string e { get; set; } }
        class EnvelopeData { public string payload { get; set; } public string signature { get; set; } }
        class Latest
        {
            public string tag_name { get; set; }
            public string body { get; set; }
            public bool? draft { get; set; }
            public bool? prerelease { get; set; }
        }

        // No URL, filename or executable argument comes from the feed.
        internal static SignedRelease Read(string input, bool api)
        {
            try
            {
                var json = new JavaScriptSerializer { MaxJsonLength = 131072, RecursionLimit = 12 };
                EnvelopeData data;
                string tag = null;
                if (api)
                {
                    var release = json.Deserialize<Latest>(input);
                    if (release.draft != false || release.prerelease != false || string.IsNullOrEmpty(release.tag_name))
                        throw new FormatException();
                    tag = release.tag_name;
                    var match = Regex.Match(release.body ?? "",
                        @"<!-- photosuper-update:([A-Za-z0-9+/=]+)\.([A-Za-z0-9+/=]+) -->");
                    if (!match.Success) throw new FormatException();
                    data = new EnvelopeData { payload = match.Groups[1].Value, signature = match.Groups[2].Value };
                }
                else data = json.Deserialize<EnvelopeData>(input);
                var raw = Convert.FromBase64String(data.payload);
                var signature = Convert.FromBase64String(data.signature);
                if (raw.Length > 16384 || signature.Length != 384) throw new FormatException();
                using (var reader = new StreamReader(typeof(SignedRelease).Assembly.GetManifestResourceStream("update-key.json")))
                using (var rsa = new RSACng())
                {
                    var jwk = json.Deserialize<Key>(reader.ReadToEnd());
                    rsa.ImportParameters(new RSAParameters {
                        Modulus = Convert.FromBase64String(jwk.n.Replace('-', '+').Replace('_', '/')),
                        Exponent = Convert.FromBase64String(jwk.e)
                    });
                    if (!rsa.VerifyData(raw, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
                        throw new CryptographicException();
                }
                var record = json.Deserialize<SignedRelease>(new UTF8Encoding(false, true).GetString(raw));
                if (record.schema != 1 || record.product != "PhotoSuper" ||
                    !Regex.IsMatch(record.version, @"\A[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,5}\z") ||
                    record.Number.ToString(3) != record.version || (api && tag != "v" + record.version) ||
                    !record.exe.Valid || !record.zip.Valid || !record.html.Valid ||
                    record.notes.Length == 0 || record.notes.Length > 8 ||
                    Array.Exists(record.notes, s => string.IsNullOrWhiteSpace(s) || s.Length > 180))
                    throw new FormatException();
                record.Envelope = json.Serialize(data);
                return record;
            }
            catch (Exception)
            {
                throw new UpdateProblem("无法验证新版信息。为保护你的作品，已停止更新。请稍后重试。");
            }
        }
    }

    internal class ReleaseFeed
    {
        const string Project = "/RainbowLion0320/PhotoSuper/releases/";
        const string Api = "https://api.github.com/repos" + Project + "latest";
        internal const string Releases = "https://github.com" + Project;
        internal const string Windows = "PhotoSuper-Windows-x64";
        internal const string Manifest = "PhotoSuper-Update.json";

        internal static bool Trusted(Uri uri)
        {
            if (!uri.IsAbsoluteUri || uri.Scheme != "https" || !uri.IsDefaultPort ||
                uri.UserInfo.Length != 0 || uri.Fragment.Length != 0) return false;
            switch (uri.IdnHost)
            {
                case "api.github.com": return uri.AbsoluteUri == Api;
                case "github.com": return uri.AbsolutePath.StartsWith(Project, StringComparison.Ordinal);
                case "release-assets.githubusercontent.com":
                case "objects.githubusercontent.com": return true;
                default: return false;
            }
        }

        // All requests are anonymous and limited in time, size and redirects.
        // The renderer cannot make requests, supply a URL or select a disk path.
        static void Copy(Uri address, Stream target, long limit, CancellationToken cancel, IProgress<int> progress)
        {
            for (int hop = 0; hop < 5 && Trusted(address); hop++)
            {
                cancel.ThrowIfCancellationRequested();
                var request = WebRequest.CreateHttp(address);
                request.AllowAutoRedirect = false;
                request.UserAgent = "PhotoSuper-Update";
                request.CachePolicy = new RequestCachePolicy(RequestCacheLevel.NoCacheNoStore);
                request.Timeout = request.ReadWriteTimeout = progress == null ? 9000 : 30000;
                request.MaximumResponseHeadersLength = 32;
                using (cancel.Register(request.Abort))
                using (var response = (HttpWebResponse)request.GetResponse())
                {
                    int status = (int)response.StatusCode;
                    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308)
                    {
                        address = new Uri(address, response.Headers["Location"]);
                        continue;
                    }
                    if (status != 200 || response.ContentLength > limit)
                        throw new UpdateProblem("服务器返回的文件异常。请稍后重试。");
                    using (var source = response.GetResponseStream())
                    {
                        var buffer = new byte[65536];
                        long count = 0;
                        int last = -1, read;
                        while ((read = source.Read(buffer, 0, buffer.Length)) > 0)
                        {
                            cancel.ThrowIfCancellationRequested();
                            count += read;
                            if (count > limit) throw new UpdateProblem("下载大小不符，已停止更新。");
                            target.Write(buffer, 0, read);
                            int percent = (int)(100 * count / limit);
                            if (progress != null && percent > last) progress.Report(last = percent);
                        }
                    }
                    return;
                }
            }
            throw new UpdateProblem("下载地址异常，已停止更新。");
        }

        static string Metadata(string uri, CancellationToken token)
        {
            using (var timeout = CancellationTokenSource.CreateLinkedTokenSource(token))
            using (var data = new MemoryStream())
            {
                timeout.CancelAfter(12000);
                Copy(new Uri(uri), data, 131072, timeout.Token, null);
                return Encoding.UTF8.GetString(data.ToArray());
            }
        }

        internal virtual SignedRelease Check(CancellationToken token)
        {
            string response;
            try { response = Metadata(Api, token); }
            catch (Exception e) when (e is WebException || e is OperationCanceledException || e is IOException)
            {
                token.ThrowIfCancellationRequested();
                return SignedRelease.Read(Metadata(Releases + "latest/download/" + Manifest, token), false);
            }
            return SignedRelease.Read(response, true);
        }

        internal virtual void Download(SignedRelease release, bool installed, Stream output,
            CancellationToken token, IProgress<int> progress)
        {
            var uri = new Uri(Releases + "download/v" + release.version + "/" + Windows + (installed ? ".exe" : ".zip"));
            Copy(uri, output, (installed ? release.exe : release.zip).size, token, progress);
        }
    }
}
