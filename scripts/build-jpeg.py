"""Build the isolated JPEG codec using a local, verified IJG libjpeg-turbo tarball."""

import argparse
import hashlib
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile

VERSION = "3.2.1"
SHA = "c27ad72a68da151177929aa969ae773a2da5ac2af9ce946079314fdac8cece7f"


def build(tarball, root):
    if hashlib.sha256(tarball.read_bytes()).hexdigest() != SHA:
        raise ValueError("Use the official libjpeg-turbo-3.2.1.tar.gz release asset.")
    with tempfile.TemporaryDirectory() as tmp:
        with tarfile.open(tarball) as src:
            src.extractall(tmp, filter="data")
        src = Path(tmp) / ("libjpeg-turbo-" + VERSION)
        config = {
            "JPEG_LIB_VERSION": "62",
            "VERSION": VERSION,
            "LIBJPEG_TURBO_VERSION_NUMBER": "3002001",
            "BUILD": "wasm32",
            "HIDDEN": '__attribute__((visibility("hidden")))',
            "INLINE": "inline __attribute__((always_inline))",
            "THREAD_LOCAL": "",
            "CMAKE_PROJECT_NAME": "libjpeg-turbo",
            "SIZE_T": "4",
            "SIMD_ARCHITECTURE": "NONE",
            "COPYRIGHT_YEAR": "2026",
        }
        enabled = {
            "C_ARITH_CODING_SUPPORTED",
            "D_ARITH_CODING_SUPPORTED",
            "HAVE_BUILTIN_CTZL",
        }
        for header in ["jconfig.h", "jconfigint.h", "jversion.h"]:
            text = (src / "src" / (header + ".in")).read_text(encoding="utf-8")
            text = re.sub(r"@([A-Z_0-9]+)@", lambda m: config[m[1]], text)
            text = re.sub(
                r"^#cmakedefine (\w+).*",
                lambda m: "#define " + m[1] + " 1" if m[1] in enabled else "",
                text,
                flags=re.M,
            )
            (src / header).write_text(text, encoding="utf-8", newline="\n")
        cmake = (src / "CMakeLists.txt").read_text(encoding="utf-8")
        section = cmake.split("set(JPEG_SOURCES ", 1)[1].split(")", 1)[0]
        files = [s for s in section.split() if s.endswith(".c") and s != "src/jerror.c"]
        files += ["src/jaricom.c", "src/jcarith.c", "src/jdarith.c"]
        output = root / "assets/jpeg-engine.wasm"
        subprocess.run(
            [
                sys.executable,
                "-m",
                "ziglang",
                "cc",
                "-target",
                "wasm32-wasi",
                "-mexec-model=reactor",
                "-O3",
                "-ffp-contract=off",
                "-fno-strict-aliasing",
                "-DNO_GETENV",
                "-I.",
                "-Isrc",
                "-Wl,--strip-all",
                "-Wl,--export=malloc",
                "-Wl,--max-memory=805306368",
                "-Wl,-z,stack-size=1048576",
                str(root / "scripts/jpeg-engine.c"),
                *files,
                "-o",
                str(output),
            ],
            cwd=src,
            check=True,
        )
        print(output.stat().st_size, hashlib.sha256(output.read_bytes()).hexdigest())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("tarball", type=Path)
    build(parser.parse_args().tarball.resolve(), Path(__file__).resolve().parents[1])
