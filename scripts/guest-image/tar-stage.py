# SPDX-License-Identifier: BSD-0-style permissive intent (repository convention)
# Deterministic tar packer for scripts/build-guest-image.mjs. Roles mirrored
# from unkernel's guest/tools/mktree.py: parents before children, numeric
# owners (root:root everywhere, 1000:1000 for /home/user), hard links kept
# as hard links, symlinks as symlinks, GNU format so mkfs.erofs --tar=f
# reads owners, modes and mtimes from the stream.
import os
import sys
import tarfile

stage, out = sys.argv[1], sys.argv[2]
epoch = int(sys.argv[3])


def owner(rel):
    if rel == "home/user" or rel.startswith("home/user/"):
        return 1000, 1000
    return 0, 0


paths = []
for root, dirs, files in os.walk(stage):
    for name in dirs:
        paths.append(os.path.join(root, name))
    for name in files:
        paths.append(os.path.join(root, name))
paths.sort()

first_link = {}
with tarfile.open(out, "w", format=tarfile.GNU_FORMAT) as tf:
    for path in paths:
        rel = os.path.relpath(path, stage)
        uid, gid = owner(rel)
        if os.path.islink(path):
            ti = tarfile.TarInfo(rel)
            ti.type = tarfile.SYMTYPE
            ti.linkname = os.readlink(path)
            ti.size = 0
            ti.mode = 0o777
            ti.mtime = epoch
            ti.uid, ti.gid = uid, gid
            ti.uname = ti.gname = ""
            tf.addfile(ti)
            continue
        if os.path.isdir(path):
            ti = tarfile.TarInfo(rel + "/")
            ti.type = tarfile.DIRTYPE
            ti.size = 0
            # Preserve the staged directory's real mode (setuid/setgid/sticky
            # included), so minirootfs layouts like /tmp 01777 survive; the
            # builder stages home/user at 0700, which is kept as-is.
            ti.mode = os.lstat(path).st_mode & 0o7777
            ti.mtime = epoch
            ti.uid, ti.gid = uid, gid
            ti.uname = ti.gname = ""
            tf.addfile(ti)
            continue
        st = os.lstat(path)
        key = (st.st_dev, st.st_ino)
        if st.st_nlink > 1 and key in first_link:
            ti = tarfile.TarInfo(rel)
            ti.type = tarfile.LNKTYPE
            ti.linkname = first_link[key]
            ti.size = 0
            ti.mode = st.st_mode & 0o7777
            ti.mtime = int(st.st_mtime)
            ti.uid, ti.gid = uid, gid
            ti.uname = ti.gname = ""
            tf.addfile(ti)
            continue
        if st.st_nlink > 1:
            first_link[key] = rel
        with open(path, "rb") as f:
            ti = tf.gettarinfo(path, rel)
        ti.uid, ti.gid = uid, gid
        ti.uname = ti.gname = ""
        ti.mtime = int(st.st_mtime)
        with open(path, "rb") as f:
            tf.addfile(ti, f)
