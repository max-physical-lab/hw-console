# pyright: basic
"""A shipped release crosses the wire as the files its host does not have yet (deploy-ship.sh). The host keeps every file it was sent in
<deploys>/.store/<sha256>; a release is laid out from there.

shipstore.py pack <tree> <have>          writes <tree>/release.sha256, then to stdout a tar.gz of the manifest, this script and the files
                                         whose sha256 is not a line of <have> (the host's `ls <store>`)
shipstore.py assemble <incoming> <store> on the host, <incoming>/.ship holding that tar: files join the store, <incoming> becomes the tree

Stdlib only, and old Python: the host runs it with its system python3."""

import hashlib
import io
import json
import os
import shutil
import sys
import tarfile
import time

KEEP_S = 86400.0  # a file no release names is kept this long: another deploy may have just counted on it


def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def walk(tree):
    files, links = {}, {}
    for root, dirs, names in os.walk(tree):
        for name in names + [d for d in dirs if os.path.islink(os.path.join(root, d))]:
            path = os.path.join(root, name)
            rel = os.path.relpath(path, tree)
            if os.path.islink(path):
                links[rel] = os.readlink(path)
            elif rel != "release.sha256":
                files[rel] = [digest(path), os.stat(path).st_mode & 0o777]
    return files, links


def pack(tree, have):
    files, links = walk(tree)
    sums = os.path.join(tree, "release.sha256")
    with open(sums, "w") as f:
        f.writelines("%s  ./%s\n" % (files[rel][0], rel) for rel in sorted(files))
    files["release.sha256"] = [digest(sums), 0o644]
    with open(have) as f:
        held = set(f.read().split())
    send = {sha: rel for rel, (sha, _) in files.items() if sha not in held}
    manifest = json.dumps({"files": files, "links": links}).encode()
    with tarfile.open(fileobj=sys.stdout.buffer, mode="w|gz", compresslevel=1) as tar:
        info = tarfile.TarInfo("manifest.json")
        info.size = len(manifest)
        tar.addfile(info, io.BytesIO(manifest))
        tar.add(__file__, "shipstore.py")
        for sha, rel in send.items():
            tar.add(os.path.join(tree, rel), "blobs/" + sha)
    sizes = sum(os.path.getsize(os.path.join(tree, rel)) for rel in send.values())
    print("deploy: sending %d of %d files, %.1f MB before compression" % (len(send), len(files), sizes / 1e6), file=sys.stderr)


def assemble(incoming, store):
    ship = os.path.join(incoming, ".ship")
    blobs = os.path.join(ship, "blobs")
    for sha in os.listdir(blobs) if os.path.isdir(blobs) else []:
        if digest(os.path.join(blobs, sha)) != sha:
            raise SystemExit("deploy: a file did not arrive whole: " + sha)
        os.replace(os.path.join(blobs, sha), os.path.join(store, sha))
    with open(os.path.join(ship, "manifest.json")) as f:
        manifest = json.load(f)
    for rel, (sha, mode) in manifest["files"].items():
        path = os.path.join(incoming, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        os.utime(os.path.join(store, sha))
        shutil.copyfile(os.path.join(store, sha), path)
        os.chmod(path, mode)
    for rel, target in manifest["links"].items():
        path = os.path.join(incoming, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        os.symlink(target, path)
    shutil.rmtree(ship)
    prune(os.path.dirname(os.path.abspath(store)), store, {sha for sha, _ in manifest["files"].values()})


def prune(deploys, store, keep):
    """Drop from the store what no release under `deploys` names."""
    for name in os.listdir(deploys):
        sums = os.path.join(deploys, name, "release.sha256")
        if os.path.isfile(sums):
            keep.add(digest(sums))
            with open(sums) as f:
                keep.update(line.split()[0] for line in f)
    for sha in os.listdir(store):
        path = os.path.join(store, sha)
        if sha not in keep and time.time() - os.stat(path).st_mtime > KEEP_S:
            os.remove(path)


if __name__ == "__main__":
    {"pack": pack, "assemble": assemble}[sys.argv[1]](sys.argv[2], sys.argv[3])
