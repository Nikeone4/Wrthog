#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Builds dist/ and puts it on the branch "package", from which devices install.
cd "$(dirname "$0")/.." || exit 1
python3 tools/release.py || exit 1
W=$(mktemp -d) && git fetch -q origin package && git worktree add -q -B package "$W" FETCH_HEAD || exit 1
(cd "$W" && git rm -rqf . && cp -r "$OLDPWD/dist/wrthog/." . && git add -A && { git diff --cached --quiet || git commit -q -m "Package $(sed -n 's/^VERSION=//p' install.sh | head -n 1), built from $(git -C "$OLDPWD" rev-parse --short main)"; } && git push -q origin package)
git worktree remove --force "$W"; git log --oneline -1 package
