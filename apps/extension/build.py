"""Build both WebExtensions and their allowlisted release archives offline."""
import json
import shutil
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

app = Path(__file__).resolve().parent
root = app.parents[1]
source = app / "src"
web = app.parent / "web" / "src"
version = (root / "VERSION").read_text().strip()
dist = app / "dist"
assets = root / ".local" / "release-assets"
assets.mkdir(exist_ok=True, parents=True)


def build(target):
    manifest = json.loads((source / "manifest.json.in").read_text())
    manifest["version"] = version
    if target == "firefox":
        manifest["background"] = {"scripts": ["worker.js"], "type": "module"}
        manifest["browser_specific_settings"] = {
            "gecko": {
                "id": "yomu@upamune.github.io",
                "strict_min_version": "142.0",
                "data_collection_permissions": {
                    "required": ["browsingActivity", "websiteContent"]
                },
            }
        }
    else:
        manifest["background"] = {"service_worker": "worker.js", "type": "module"}

    files = {
        "manifest.json": (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode(),
        "tokens.css": (web / "tokens.css").read_bytes(),
        "wordmark.svg": (web / "wordmark.svg").read_bytes(),
    }
    for name in ("browser.js", "options.html", "options.js", "popup.html", "popup.js",
                 "style.css", "theme.js", "urls.js", "worker.js", *manifest["icons"].values()):
        files[name] = (source / name).read_bytes()

    folder = dist / target
    archive = assets / f"yomu-{version}-{target}.zip"
    if folder.exists():
        shutil.rmtree(folder)
    with ZipFile(archive, "w") as bundle:
        for name, data in sorted(files.items()):
            path = folder / name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(data)
            info = ZipInfo(name)
            info.external_attr = 0o100644 << 16
            bundle.writestr(info, data, compress_type=ZIP_DEFLATED)
    print(folder.relative_to(root), archive.relative_to(root))


build("chrome")
build("firefox")
