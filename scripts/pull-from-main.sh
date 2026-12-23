#!/usr/bin/env bash

set -euo pipefail

function print_usage() {
  cat <<'EOF'
Usage: pull-from-main.sh

Pulls main from origin/main when it is behind, then rebases the current
branch on main, or moves it there when main already has all its changes.
Refuses unless the worktree that has main checked out is clean, main has
not diverged from origin/main, and no merge, cherry-pick, or revert is in
progress.
EOF
}

for arg in "$@"; do
  case "$arg" in
    -h | --help)
      print_usage
      exit 0
      ;;
    *)
      print_usage >&2
      exit 1
      ;;
  esac
done

source "$(dirname "${BASH_SOURCE[0]}")/lib/sync-main.sh"

pull_main_from_feature_worktree

# A pull request merged by rebase leaves copies of the branch's commits on main. A rebase skips those
# it recognizes, but not ones that change a file .gitattributes marks `-diff`, like the lockfile,
# once main changed that file too: it compares the whole file, and would apply them again.
if merged_tree="$(git merge-tree --write-tree main HEAD)" &&
  [[ "$merged_tree" == "$(git rev-parse "main^{tree}")" ]]; then
  # Replays no commits, so this only moves the branch.
  git rebase --quiet --autostash --onto main HEAD
  echo "main already has everything on $current_branch; moved it to main ($(git rev-parse --short main))."
  exit 0
fi

git rebase --quiet --autostash main
echo "Rebased $current_branch on main ($(git rev-parse --short main))."
