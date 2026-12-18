#!/usr/bin/env bash
#
# worktree-node-modules.sh - give a git worktree its node_modules without a
# 1.4 GiB install per worktree.
#
# One installed copy is kept per package-lock.json hash (and Node major version,
# because native modules are ABI-bound) under the git common directory, beside
# fitsy-native-binary-cache. A new worktree gets APFS clones (cp -c) of it, so
# the copies share disk blocks until a file is rewritten.
#
# Not ~/Library/Caches: the old disk job empties it every two hours.
#
# Falls back to `npm ci` when no matching copy exists, a clone fails or the
# volume is not APFS. A fallback install also seeds the cache when it can.
#
# USAGE (from anywhere inside a worktree):
#   bash scripts/worktree-node-modules.sh
#
set -euo pipefail

WT_ROOT="$(git rev-parse --show-toplevel)"
COMMON="$(cd "$WT_ROOT" && cd "$(git rev-parse --git-common-dir)" && pwd)"
CACHE_ROOT="$COMMON/fitsy-node-modules-cache"
KEEP_ENTRIES=2

lock_hash="$(shasum -a 256 "$WT_ROOT/package-lock.json" | cut -d' ' -f1)"
key="${lock_hash}-node$(node -p 'process.versions.node.split(".")[0]')-$(uname -m)"
entry="$CACHE_ROOT/$key"

# Install trees: the root plus every workspace's own node_modules.
list_trees() { (cd "$1" && find . -maxdepth 4 -name node_modules -type d -not -path '*/node_modules/*' | sed 's|^\./||' | sort); }

clear_worktree() {
  while IFS= read -r t; do rm -rf "${WT_ROOT:?}/$t"; done < <(cd "$WT_ROOT" && find . -maxdepth 4 -name node_modules -not -path '*/node_modules/*' \( -type d -o -type l \) | sed 's|^\./||')
}

# cp -c fails on non-APFS volumes; probing keeps that from looking like a corrupt copy.
clone_supported() {
  # GNU cp accepts -c (as --preserve=context) and would pass the probe on Linux.
  [ "$(uname -s)" = Darwin ] && [ -z "${FITSY_NODE_MODULES_NO_CLONE:-}" ] || return 1
  mkdir -p "$CACHE_ROOT" 2>/dev/null || return 1
  local probe; probe="$(mktemp -d "$CACHE_ROOT/.probe.XXXXXX")" || return 1
  echo x > "$probe/a"
  cp -c "$probe/a" "$probe/b" 2>/dev/null; local rc=$?
  rm -rf "$probe"
  return $rc
}

# One clonefile(2) call clones the whole tree, which `cp -c -R` does not: it
# clones file by file and still wrote ~0.4 GiB of metadata for ~200k files,
# against ~0.04 GiB here. `cp -c -R` stays as the fallback when python3 is absent.
clone_dir() {
  if command -v python3 >/dev/null 2>&1 &&
    python3 -I -c 'import ctypes,sys; sys.exit(ctypes.CDLL(None, use_errno=True).clonefile(sys.argv[1].encode(), sys.argv[2].encode(), 0))' "$1" "$2" 2>/dev/null; then
    return 0
  fi
  rm -rf "$2"
  cp -c -R "$1" "$2"
}

clone_tree() { # src_base dst_base trees...
  local src="$1" dst="$2"; shift 2
  local t
  for t in "$@"; do
    mkdir -p "$dst/$(dirname "$t")"
    clone_dir "$src/$t" "$dst/$t"
  done
}

fallback_install() {
  echo "  running npm ci"
  clear_worktree
  (cd "$WT_ROOT" && npm ci)
  if clone_supported; then seed_cache || echo "  warning: could not seed cache (continuing)"; fi
}

seed_cache() {
  [ -f "$entry/.complete" ] && return 0
  local stage; stage="$(mktemp -d "$CACHE_ROOT/.stage.XXXXXX")"
  local trees; trees=($(list_trees "$WT_ROOT"))
  if ! clone_tree "$WT_ROOT" "$stage" "${trees[@]}"; then rm -rf "$stage"; return 1; fi
  printf '%s\n' "${trees[@]}" > "$stage/.trees"
  touch "$stage/.complete"
  # mv into an existing directory nests the stage inside it, so a losing seeder must check first.
  if [ -e "$entry" ]; then rm -rf "$stage"; return 0; fi
  mv "$stage" "$entry" 2>/dev/null || rm -rf "$stage"
  echo "  seeded cache entry $key"
}

prune_cache() {
  [ -d "$CACHE_ROOT" ] || return 0
  local e
  ls -1t "$CACHE_ROOT" 2>/dev/null | { grep -v '^\.' || true; } | awk -v k="$key" -v n="$KEEP_ENTRIES" '$0==k{next} ++c>=n' | while IFS= read -r e; do
    rm -rf "${CACHE_ROOT:?}/$e"
  done
}

echo "Worktree : $WT_ROOT"
echo "Cache key: $key"

if [ -d "$WT_ROOT/node_modules" ] && [ ! -L "$WT_ROOT/node_modules" ]; then
  echo "node_modules already installed; nothing to do."
  exit 0
fi

if clone_supported && [ -f "$entry/.complete" ]; then
  trees=()
  while IFS= read -r t; do trees+=("$t"); done < "$entry/.trees"
  clear_worktree
  if clone_tree "$entry" "$WT_ROOT" "${trees[@]}"; then
    touch "$entry"
    echo "  cloned ${#trees[@]} node_modules tree(s) from cache"
  else
    echo "  clone failed; falling back"
    fallback_install
  fi
else
  echo "  no usable cache copy (missing entry or non-APFS volume)"
  fallback_install
fi

# `npm ci` runs the root `prepare` script, which sets this; a clone must match.
git -C "$WT_ROOT" config core.hooksPath .githooks || true
prune_cache
echo "Done."
