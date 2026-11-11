#!/usr/bin/env bash
# install-source-guard.test.sh — runs the real install.sh with fake mise,
# chezmoi and df-setup against throwaway git repos, proving the source sync
# refuses to reset over local work unless CONFIG_DISCARD_SOURCE_CHANGES=1.
#
# PATH is preserved (shims are prepended, never truncate it). HOME is isolated
# so session logs and the BWS token chmod cannot touch the real machine; the
# fake chezmoi means no real init or apply ever runs.
set -uo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
SB=$(mktemp -d)
trap 'rm -rf "$SB"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
FAILED=0

g() { git -c user.name=t -c user.email=t@example.invalid "$@"; }

check() {
  local name=$1
  shift
  if "$@"; then return 0; fi
  printf 'FAIL: %s\n' "$name"
  sed 's/^/    | /' "$SB/out"
  FAILED=1
}

rc_is() { [ "$(cat "$SB/rc")" = "$1" ]; }
said() { grep -q -- "$1" "$SB/out"; }
applied() { [ -e "$SB/applied" ]; }
not_applied() { [ ! -e "$SB/applied" ]; }
head_is_origin() { [ "$(g -C "$SB/src" rev-parse HEAD)" = "$(g -C "$SB/src" rev-parse origin/main)" ]; }

mkdir -p "$SB/bin" "$SB/home"

cat > "$SB/bin/mise" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
cat > "$SB/bin/chezmoi" <<'EOF'
#!/usr/bin/env bash
case "${1:-}" in
  source-path) printf '%s\n' "$SRC" ;;
  apply) : > "$APPLIED" ;;
  *) : ;;
esac
exit 0
EOF
cat > "$SB/bin/df-setup" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF
chmod +x "$SB/bin/mise" "$SB/bin/chezmoi" "$SB/bin/df-setup"

g init -q --bare -b main "$SB/origin.git"
g init -q -b main "$SB/seed"
printf 'tracked\n' > "$SB/seed/tracked.txt"
g -C "$SB/seed" add -A
g -C "$SB/seed" commit -q -m seed
g -C "$SB/seed" remote add origin "$SB/origin.git"
g -C "$SB/seed" push -q -u origin main
g clone -q -b main "$SB/origin.git" "$SB/src"

run_install() {
  ( cd "$SB" && env HOME="$SB/home" PATH="$SB/bin:$PATH" \
      SRC="$SB/src" APPLIED="$SB/applied" BASH_LOGGING_ACTIVE=1 BASH_LOGGING_FILE="$SB/session.log" \
      "$@" bash "$ROOT/install.sh" >"$SB/out" 2>&1 )
  echo $? >"$SB/rc"
}

run_install_piped() {
  ( cd "$SB" && env HOME="$SB/home" PATH="$SB/bin:$PATH" \
      SRC="$SB/src" APPLIED="$SB/applied" \
      bash -s < "$ROOT/install.sh" >"$SB/out" 2>&1 )
  echo $? >"$SB/rc"
}

reset_src() {
  g -C "$SB/src" fetch -q origin main
  g -C "$SB/src" reset -q --hard origin/main
  rm -f "$SB/applied"
}

reset_src
run_install
check "clean tree proceeds" rc_is 0
check "clean tree applies" applied

reset_src
printf 'dirty\n' >> "$SB/src/tracked.txt"
run_install
check "dirty tree halts" rc_is 1
check "dirty tree names the guard" said "Refusing to reset dotfiles source"
check "dirty tree names the override" said "CONFIG_DISCARD_SOURCE_CHANGES=1"
check "dirty tree does not apply" not_applied

reset_src
printf 'local\n' >> "$SB/src/tracked.txt"
g -C "$SB/src" commit -q -am local
run_install
check "ahead halts" rc_is 1
check "ahead reports count" said "Commits not on origin/main: 1"
check "ahead does not apply" not_applied

run_install CONFIG_DISCARD_SOURCE_CHANGES=1
check "override proceeds" rc_is 0
check "override applies" applied
check "override discarded the commit" head_is_origin

reset_src
printf 'untracked\n' > "$SB/src/untracked.txt"
run_install
check "untracked file proceeds" rc_is 0
check "untracked file survives" test -e "$SB/src/untracked.txt"

reset_src
run_install_piped
check "piped clean proceeds" rc_is 0
check "piped clean applies" applied

reset_src
printf 'dirty\n' >> "$SB/src/tracked.txt"
run_install_piped
check "piped dirty halts" rc_is 1
check "piped dirty names the guard" said "Refusing to reset dotfiles source"
check "piped dirty does not apply" not_applied

if [ "$FAILED" -ne 0 ]; then
  printf '\ninstall-source-guard: FAILED\n'
  exit 1
fi
printf 'install-source-guard: ok\n'
