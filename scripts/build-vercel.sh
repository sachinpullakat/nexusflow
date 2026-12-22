#!/usr/bin/env bash
set -euo pipefail

# Vercel static builds may have no Go toolchain. Keep the compiler outside
# the published directory and verify the official Linux archive before use.
export GOTOOLCHAIN=local
version=$(awk '$1 == "go" {print $2; exit}' go.mod)
if ! command -v go >/dev/null || [[ "$(go env GOVERSION)" != "go$version" ]]; then
  [[ "$version" == 1.27.5 && "$(uname -sm)" == "Linux x86_64" ]] || {
    echo "Install Go $version or update the pinned Linux compiler and checksum."
    exit 1
  }
  tmp=$(mktemp -d)
  trap 'rm -rf -- "$tmp"' EXIT
  curl -fsSL --retry 3 "https://dl.google.com/go/go$version.linux-amd64.tar.gz" -o "$tmp/go.tar.gz"
  echo "174b28eaedab04ef98bf14ee72d24122d14f66fcde618c76028b61d9f88fff91  $tmp/go.tar.gz" | sha256sum -c -
  tar -xzf "$tmp/go.tar.gz" -C "$tmp"
  export GOROOT="$tmp/go" PATH="$tmp/go/bin:$PATH"
fi

node scripts/build-browser.mjs
export STANDALONE_DASHBOARD=1 NEXT_PUBLIC_API_ORIGIN=""
npm --prefix web run build
node scripts/check-export.mjs
