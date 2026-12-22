#!/usr/bin/env python3
"""Stage a FlowTU Studio 0.9 handoff for macOS arm64 without building or starting it.

    python3 scripts/package-0.9.py --dist /path/to/fresh-vite-output --output /path/to/new-folder

The build and the pinned R2 archive are inputs. Only the two frozen runtime
trees and their manifests come from R2. Add release notes to the completed
folder before archiving it with a ZIP tool that preserves Unix symlinks.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
R2 = 'FlowTU-Studio-20261220-R2-macOS-arm64'
R2_SHA = 'dcce37c51b0eb25813b88efbae68a837fce68b3b361e5ecf83bc25d85d3951fa'
ENV = dict(PATH='/usr/bin:/bin:/usr/sbin:/sbin', LANG='en_US.UTF-8', COPYFILE_DISABLE='1')
START = '打开 Studio.command'
ANALYSIS = 'Runtime/home/.config/flowtu-workbench/analysis'
COMPONENTS = ('beat-calibrate', 'chord-analysis', 'dettato')
FROZEN = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
          'patches/keep-shared-sample.patch', 'patches/region-equal-power.patch',
          'patches/tempo-map-bypass.patch',
          *(f'analysis-local/{n}/requirements.txt' for n in COMPONENTS)]
ENTRIES = {'index.html': 'main', 'community.html': 'community',
           'source.html': 'source', 'overlay-preview.html': 'overlay-preview'}
FILES = [*ENTRIES, *("""
    LICENSE CHANGELOG.md AGENT.md WORKBENCH.md STUDIO-AUDIT.md LYRIA.md
    MUREKA.md ROOMS.md SUNO.md FX-CANDIDATES.md .eslintrc.cjs .gitignore
    package.upstream.json flowtu.vite.config.ts vite.config.ts vitest.config.ts
    tsconfig.json tsconfig.flowtu.json scripts/package-0.9.py
""".split())]
# The source tree is not a git checkout. Select code and reviewed fixture formats
# explicitly. Personal launchers, recordings, QA logs and backup trees stay out.
CODE = {
    'src': 'ts mts tsx js mjs sass css glsl json md txt',
    'server': 'mjs swift',
    'engine': 'mjs py wasm patch md txt',
    'analysis-local': 'mjs py md txt',
    'packages': 'ts tsx cjs json md sass',
    'tests-flowtu': 'mjs ts',
    'scripts': 'mjs',
}
FIXTURES = {'src/flowtu/brand/flowtu-icon.png', 'src/flowtu/brand/flowtu-wordmark.png',
            'tests-flowtu/media-fixtures/last-train.mp4', 'tests-flowtu/media-fixtures/platform.jpg'}
PUBLIC = set("""
    .htaccess _headers _redirects auth-callback.html become_a_patron_button.png
    build-info.json cover.png empty.svg favicon-live.svg favicon.svg flowtu-icon-live.png
    flowtu-icon.png flowtu-icon.svg flowtu-isolation.js flowtu-record-v1.js flowtu-wordmark.png
    grid16.svg logo.png manifesto.md night-ferry.html night-producer.html popout.html
    robots.txt sitemap.xml tone3000-callback.html wclap-frame.html wclap-sw.js
    studio-vocals/LICENSE studio-vocals/NOTICE studio-vocals/SOURCES.md
    studio-vocals/audio_bundle.js studio-vocals/detect.js studio-vocals/yamnet.tflite
    studio-vocals/wasm/audio_wasm_internal.js studio-vocals/wasm/audio_wasm_internal.wasm
    tubular/index.json wasm-engine/airwindows-LICENSE.txt wasm-engine/offline-worker.js
""".split())
PUBLIC_ASSET = re.compile(
    r'fonts/[\w-]+\.(?:woff2|ttf|txt)|images/[\w-]+\.(?:webp|png|jpg|svg)|'
    r'instruments/[\w-]+\.(?:sf2|txt)|tubular/cartridges/[\w-]+\.syx|'
    r'wasm-engine/wasm/(?:plugins/)?[\w-]+\.wasm|'
    r'flowtu-simple/(?:bass|chords|drums|lead|night-[\w-]+)\.mp3|'
    r'flowtu-simple/night-producer-(?:before|after|global|excerpt)\.wav')
VITE_ASSET = re.compile(r'[\w.-]+-[\w-]{8}\.(?:js|css|wasm|ttf|woff2|png|webp|jpg|svg)')
PRIVATE = re.compile(
    re.escape(os.fsencode(Path.home())) + rb'/|'
    rb'https?://[\w-]+\.trycloudflare\.com|sk-[a-zA-Z0-9_-]{28,}|'
    rb'AIza[a-zA-Z0-9_-]{35}|AQ\.[a-zA-Z0-9_-]{30,}|\bop_[a-z0-9]{28,}\b|'
    rb'\b(?:ghp_|github_pat_)[A-Za-z0-9_]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----')
JUNK = re.compile(r'^(?:\.DS_Store|\.env(?:\..*)?|\.git|\.cache|\.vite(?:-temp)?|__pycache__|'
                  r'coverage|node_modules|\.npmrc|\.pnpm-workspace-state-v1\.json)$|'
                  r'(?:~|\.(?:log|bak|orig|tmp|temp|old|key|pyc|sqlite|p12|pem|zip|gz|tar|tgz))$', re.I)

LAUNCHER = r"""#!/bin/bash
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
fail() { printf 'FlowTU Studio 0.9 启动失败。%s\n' "$1" >&2; exit 1; }
trap 'fail "请完整解压到可写目录，确认保留了文件权限和符号链接。"' ERR
cd "$(dirname "$0")"
ROOT="$(pwd -P)"
if [[ "$(uname -sm)" != 'Darwin arm64' ]]; then
    fail '启动器需要 Apple 芯片 Mac。请使用原生终端，其他平台可在 Studio 目录自行构建。'
fi
PORT=4195
case "$*" in
    --prepare|'') ;;
    --verify) PORT=4197 ;;
    *) fail '可选参数为 --prepare 或 --verify。' ;;
esac
RUNTIME="$ROOT/Runtime"
LOCAL="$RUNTIME/home"
ANALYSIS="$LOCAL/.config/flowtu-workbench/analysis"
[[ -x "$RUNTIME/node" && -x "$RUNTIME/python/bin/python3.12" ]] || fail '缺少随包提供的 Node 或 Python，或文件不可执行。'
[[ -f Studio/dist/index.html && -f Studio/dist/community.html && -f Studio/node_modules/vite/bin/vite.js ]] || fail '预构建网页或依赖不完整。'
[[ -w "$ANALYSIS" && -w Studio/public && -w Studio/node_modules ]] || fail '请将文件夹移到可写磁盘再启动。'
# Regenerate absolute Python paths only on the receiving machine, including after a move.
for component in beat-calibrate chord-analysis; do
    venv="$ANALYSIS/$component/macos-local"
    [[ -d "$venv/lib/python3.12/site-packages" ]] || fail "缺少本机分析依赖 $component。"
    mkdir -p "$venv/bin"
    ln -sfn "$RUNTIME/python/bin/python3.12" "$venv/bin/python3.12"
    ln -sfn python3.12 "$venv/bin/python3"
    ln -sfn python3.12 "$venv/bin/python"
    printf 'home = %s\ninclude-system-site-packages = false\nversion = 3.12.16\n' "$RUNTIME/python/bin" > "$venv/pyvenv.cfg"
done
for component in beat-calibrate chord-analysis dettato; do
    [[ -x "$ANALYSIS/$component/venv/bin/python" ]] || fail "分析组件 $component 的符号链接缺失，请重新解压。"
done
if [[ "$*" == --prepare ]]; then exit 0; fi
cd "$ROOT/Studio"
ADDR="http://127.0.0.1:$PORT"
URL="$ADDR/?example=night&score=arrange"
if /usr/sbin/lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    fail "端口 $PORT 已占用。请先关闭此前启动的本机预览，或回到已打开的窗口。"
fi
printf 'FlowTU Studio 0.9 · 本机工作台\n%s\n请保留此窗口，按 Control + C 可停止。\n' "$URL"
if [[ "$PORT" == 4195 ]]; then
    owner=$$
    (
        for n in {1..60}; do
            kill -0 "$owner" 2>/dev/null || exit 0
            if curl -q --noproxy '*' -fsS --max-time 1 "$ADDR/api/flowtu/analysis/status" 2>/dev/null | grep -q '"chord-analysis"'; then
                open "$URL" || echo "请手动打开 $URL"
                exit 0
            fi
            sleep 0.5
        done
        echo "启动时间较长，请稍后手动打开 $URL"
    ) &
fi
# Do not pass the launch shell's credentials, profile, Node options or proxy settings.
exec /usr/bin/env -i HOME="$LOCAL" PATH="$RUNTIME:$RUNTIME/python/bin:$PATH" LANG=en_US.UTF-8 \
    PYTHONDONTWRITEBYTECODE=1 "$RUNTIME/node" node_modules/vite/bin/vite.js preview \
    --config flowtu.vite.config.ts --host 127.0.0.1 --port "$PORT" --strictPort
"""


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def sha(path):
    digest = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def plain(path):
    require(path.is_file() and not path.is_symlink(), f'Missing or linked input: {path}')
    return path


def selected(folder):
    require(folder.is_dir() and not folder.is_symlink(), f'Missing or linked folder: {folder}')
    for item in sorted(folder.iterdir()):
        if JUNK.search(item.name) or (item.name.startswith('.') and item.name not in {'.htaccess', '.eslintrc.cjs'}):
            continue
        require(not item.is_symlink(), f'Unexpected source link: {item}')
        if item.is_dir():
            yield from selected(item)
        else:
            yield plain(item)


def validate_text(path):
    if path.suffix.lower() not in {'.sf2', '.wasm', '.syx', '.mp3', '.wav', '.mp4', '.png', '.jpg',
                                  '.webp', '.ttf', '.woff2', '.tflite'}:
        require(not PRIVATE.search(path.read_bytes()), f'Check sensitive content in {path.name}')


def copy(src, dest):
    plain(src)
    dest.parent.mkdir(parents=True, exist_ok=True)
    require(not os.path.lexists(dest), f'Duplicate output: {dest}')
    shutil.copyfile(src, dest)
    validate_text(dest)


def copy_sources(bundle):
    studio = bundle / 'Studio'
    for name in FILES:
        copy(ROOT / name, studio / name)
    for folder, formats in CODE.items():
        allowed = set(formats.split())
        for src in selected(ROOT / folder):
            rel = src.relative_to(ROOT)
            if rel.as_posix() in FROZEN or rel.as_posix() == 'scripts/package-0.9.py':
                continue
            if (src.suffix[1:] in allowed or rel.as_posix() in FIXTURES or
                    src.name in ('NOTICE', 'LICENSE') or src.name.endswith('-LICENSE')):
                copy(src, studio / rel)
    docs = ROOT / 'release-0.9' / 'docs'
    for src in selected(docs):
        if src.suffix.lower() in ('.md', '.txt', '.json', '.csv', '.svg', '.png', '.jpg', '.webp'):
            copy(src, bundle / 'docs' / src.relative_to(docs))
    require((bundle / 'docs').is_dir(), 'No 0.9 release documentation found')
    guide = studio / 'WORKBENCH.md'
    text = guide.read_text().replace('打开 FlowTU Studio.command', START).replace('4189', '4195')
    text = re.sub(r'查看\[本机试听包\]\(音乐工作台试听/README.md\)[^\n]+',
                  '保留原轨，分别在选区末尾前后试听几秒。', text)
    text = re.sub(r'(?m)^跨设备时，先启动这台 Mac 已配置的公网网关.*$',
                  '本包默认仅支持同机测试。跨设备协作需另行部署服务，详见[协作与部署说明](ROOMS.md)。', text)
    guide.write_text(text)


def check_dist(dist):
    require(dist.is_dir() and (dist / 'assets').is_dir() and not (dist / 'assets').is_symlink(),
            'Provide the fresh Vite output directory with --dist')
    for name, prefix in ENTRIES.items():
        html = plain(dist / name).read_text()
        entry = re.compile(re.escape(prefix) + r'-[\w-]{8}\.js')
        names = [p.name for p in (dist / 'assets').iterdir() if entry.fullmatch(p.name)]
        require(len(names) == 1 and '/assets/' + names[0] in html, f'Missing or stale build for {name}')
        for asset in re.findall(r'(?:src|href)="/assets/([^"]+)"', html):
            require(VITE_ASSET.fullmatch(asset) and plain(dist / 'assets' / asset),
                    f'Unexpected asset in {name}')


def copy_site(studio, dist):
    site = studio / 'dist'
    for name in ENTRIES:
        copy(dist / name, site / name)
    for src in selected(dist / 'assets'):
        require(src.parent == dist / 'assets' and VITE_ASSET.fullmatch(src.name),
                f'Unexpected Vite asset: {src.name}')
        copy(src, site / 'assets' / src.name)
    # Vite updates the build timestamp on subsequent dev/preview runs. Keep the
    # timestamp from the supplied build, and require exact parity for other assets.
    for path in selected(ROOT / 'public'):
        name = path.relative_to(ROOT / 'public').as_posix()
        if name not in PUBLIC and not PUBLIC_ASSET.fullmatch(name):
            continue
        built = plain(dist / name)
        require(built.resolve().is_relative_to(dist), f'External asset: {name}')
        if name != 'build-info.json':
            require(sha(path) == sha(built), f'Stale prebuilt asset: {name}')
        copy(built, site / name)
        copy(built, studio / 'public' / name)
    for name in PUBLIC:
        plain(site / name)
    # The local handoff contains matching sources beside dist. Do not ship a
    # recursively nested archive or point the local license page at a missing file.
    for page in (studio / 'source.html', site / 'source.html'):
        html, count = re.subn(r'<a href="/flowtu-source\.tar\.gz"[^>]*>.*?</a>',
                              'Matching source and build files are included in the Studio folder of this package.',
                              page.read_text())
        require(count == 1, 'Review the local source download link')
        page.write_text(html)


def extract_frozen(bundle, archive):
    require(sha(plain(archive)) == R2_SHA, 'Frozen R2 archive checksum mismatch')
    keep = ['Runtime/node', 'Runtime/python', 'Studio/node_modules', 'Models.sha256',
            *(f'{ANALYSIS}/{n}' for n in COMPONENTS), *('Studio/' + name for name in FROZEN)]
    subprocess.run(['/usr/bin/tar', '-xzf', archive, '--strip-components', '1', '--no-mac-metadata',
                    '--no-acls', '--no-xattrs', '--exclude', '*.zip', '--exclude', '*.tar.gz',
                    '--exclude', 'coverage', '--exclude', '.claude', '--exclude', '.playwright-mcp',
                    '-C', bundle, *(R2 + '/' + n for n in keep)], check=True, env=ENV)
    for name in FROZEN:
        require(sha(plain(ROOT / name)) == sha(plain(bundle / 'Studio' / name)),
                f'Frozen dependencies changed, refresh the runtime before packaging: {name}')
    for name in ('Runtime/node', 'Runtime/python/bin/python3.12'):
        binary = plain(bundle / name)
        require(os.access(binary, os.X_OK), f'Lost execution permission on {name}')
        subprocess.run(['/usr/bin/lipo', binary, '-verify_arch', 'arm64'], check=True, env=ENV)


def check_frozen(bundle):
    for root in (bundle / 'Runtime', bundle / 'Studio/node_modules'):
        for current, dirs, files in os.walk(root):
            for name in dirs + files:
                path = Path(current) / name
                if path.is_symlink():
                    require(not os.path.isabs(os.readlink(path)) and path.resolve(strict=True).is_relative_to(bundle),
                            f'Non-portable link: {path.relative_to(bundle)}')
                elif name.endswith('.pem'):
                    # Python's ssl.py and certifi ship public CA lists only.
                    require(name in ('cacert.pem', 'codex-rejected-cas.pem'), f'Unexpected certificate: {name}')
                    validate_text(path)
                elif name.endswith('.gz') and root.name == 'Runtime':
                    # Pinned Python and Tcl ship compressed datasets and suffix tables.
                    require(not name.endswith('.tar.gz'), f'Found nested archive: {name}')
                elif name != 'node_modules':
                    require(not JUNK.search(name), f'Unwanted runtime entry: {path.relative_to(bundle)}')
    for name in ('vite/bin/vite.js', 'typescript/bin/tsc', '@opendaw/studio-core-wasm/dist/wasm-processor.js.map',
                 '@opendaw/studio-core-wasm/dist/wasm-offline-worker.js.map'):
        plain(bundle / 'Studio/node_modules' / name)


def write_models(bundle):
    inventory = bundle / 'Models.sha256'
    previous = inventory.read_text().splitlines()
    require(len(previous) == 75, 'Unexpected frozen model inventory')
    engine = 'Studio/engine/engine.wasm'
    current = sha(plain(bundle / engine))
    models = {}
    for row in previous:
        digest, name = row.split('  ', 1)
        if name in (engine, 'Studio/public/wasm-engine/wasm/engine.wasm'):
            digest = current
        require(sha(plain(bundle / name)) == digest, f'Missing or changed model: {name}')
        models[name] = digest
    tubular = bundle / 'Studio/public/tubular'
    for item in json.loads((tubular / 'index.json').read_text())['cartridges']:
        require(re.fullmatch(r'[\w-]+\.syx', item['file']), 'Invalid Tubular cartridge name')
        plain(tubular / 'cartridges' / item['file'])
    for path in (bundle / 'Studio/public').rglob('*'):
        if path.suffix in ('.wasm', '.sf2', '.tflite', '.syx'):
            name = path.relative_to(bundle).as_posix()
            digest = sha(path)
            counterpart = bundle / 'Studio/dist' / path.relative_to(bundle / 'Studio/public')
            require(sha(plain(counterpart)) == digest, f'Prebuilt model mismatch: {name}')
            models[name] = digest
    inventory.write_text(''.join(f'{digest}  {name}\n' for name, digest in sorted(models.items())))
    print(f'Checked {len(models)} model, instrument and engine files', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dist', type=Path, required=True, help='Clean, already built Vite output')
    parser.add_argument('--output', type=Path, required=True, help='New, non-existing handoff folder')
    parser.add_argument('--runtime-archive', type=Path, default=ROOT.parent / (R2 + '.tar.gz'))
    args = parser.parse_args()
    os.umask(0o077)
    require((platform.system(), platform.machine()) == ('Darwin', 'arm64'), 'Apple Silicon macOS required')
    dist = args.dist.resolve(strict=True)
    output = args.output.absolute()
    require(not os.path.lexists(output) and output.parent.is_dir(), 'Use a new folder in an existing directory')
    require(not output.resolve().is_relative_to(dist) and not output.resolve().is_relative_to(ROOT / 'release-0.9/docs'),
            'Choose an output outside the build and documentation folders')
    check_dist(dist)
    require(shutil.disk_usage(output.parent).free >= 4 * 1024**3, 'At least 4 GiB free is needed to stage Studio')
    with tempfile.TemporaryDirectory(dir=output.parent, prefix='.studio-09-') as tmp:
        bundle = Path(tmp).resolve() / 'handoff'
        bundle.mkdir()
        print('Checking and extracting pinned Apple Silicon dependencies', flush=True)
        extract_frozen(bundle, args.runtime_archive.resolve(strict=True))
        print('Copying source, docs and the clean Vite build', flush=True)
        copy_sources(bundle)
        copy_site(bundle / 'Studio', dist)
        check_frozen(bundle)
        write_models(bundle)
        launcher = bundle / START
        launcher.write_text(LAUNCHER)
        launcher.chmod(0o755)
        subprocess.run(['/bin/bash', '-n', launcher], env=ENV, check=True)
        require(not os.path.lexists(output), 'Output folder was created by another process')
        bundle.rename(output)
    print(f'FlowTU Studio 0.9 staged in {output}', flush=True)


if __name__ == '__main__':
    main()
