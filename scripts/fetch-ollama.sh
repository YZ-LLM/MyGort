#!/usr/bin/env bash
# scripts/fetch-ollama.sh — paketlemeden önce Ollama'yı vendor/ollama/ altına indirir (Ümit 2026-12-20: Ollama kurulumla gelir).
#
# Sürüm sabittir (OLLAMA_VERSION) ve orkestratördeki Ollama istemcisinin dayandığı belge sürümüyle aynıdır (ollama.ts başlığı).
# Dosya, sürümün sha256sum.txt listesiyle doğrulanır; tutmazsa ya da indirme başarısızsa görünür hata ile durur (kural 4).
# macOS: ollama-darwin.tgz. Linux: tam paket (ekran kartı kütüphaneleriyle; Ümit'in kararı), amd64 ya da arm64.
# vendor/ollama/.version doğru sürümü gösteriyorsa yeniden indirmez.
#
# Kullanım: scripts/fetch-ollama.sh   (tauri beforeBuildCommand bunu çağırır)

set -euo pipefail

OLLAMA_VERSION="v0.40.21"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT/vendor/ollama"
BASE="https://github.com/ollama/ollama/releases/download/$OLLAMA_VERSION"

case "$(uname -s)" in
  Darwin) ASSET="ollama-darwin.tgz" ;;
  Linux)
    case "$(uname -m)" in
      x86_64) ASSET="ollama-linux-amd64.tar.zst" ;;
      aarch64 | arm64) ASSET="ollama-linux-arm64.tar.zst" ;;
      *) echo "❌ fetch-ollama: desteklenmeyen Linux mimarisi: $(uname -m)" >&2; exit 1 ;;
    esac
    ;;
  *) echo "❌ fetch-ollama: desteklenmeyen işletim sistemi: $(uname -s) (yalnız macOS ve Linux)" >&2; exit 1 ;;
esac

if [[ -f "$DEST/.version" && "$(cat "$DEST/.version")" == "$OLLAMA_VERSION $ASSET" ]]; then
  echo "✓ Ollama $OLLAMA_VERSION zaten hazır ($DEST)"
  exit 0
fi

for tool in curl tar shasum; do
  command -v "$tool" >/dev/null 2>&1 || { echo "❌ fetch-ollama: '$tool' bulunamadı" >&2; exit 1; }
done
if [[ "$ASSET" == *.zst ]]; then
  command -v zstd >/dev/null 2>&1 || { echo "❌ fetch-ollama: '$ASSET' için 'zstd' gerekli" >&2; exit 1; }
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "⬇️  Ollama $OLLAMA_VERSION indiriliyor: $ASSET"
curl -fL --retry 3 -o "$TMP/$ASSET" "$BASE/$ASSET"
curl -fsSL --retry 3 -o "$TMP/sha256sum.txt" "$BASE/sha256sum.txt"

EXPECTED="$(awk -v f="$ASSET" '{ n=$2; sub(/^\.?\//, "", n); if (n == f) print $1 }' "$TMP/sha256sum.txt")"
[[ -n "$EXPECTED" ]] || { echo "❌ fetch-ollama: sha256sum.txt içinde $ASSET yok" >&2; exit 1; }
ACTUAL="$(shasum -a 256 "$TMP/$ASSET" | awk '{print $1}')"
[[ "$EXPECTED" == "$ACTUAL" ]] || { echo "❌ fetch-ollama: özet tutmadı ($ASSET): beklenen $EXPECTED, gelen $ACTUAL" >&2; exit 1; }

rm -rf "$DEST"
mkdir -p "$DEST"
if [[ "$ASSET" == *.zst ]]; then
  zstd -dc "$TMP/$ASSET" | tar -x -C "$DEST"
else
  tar -xzf "$TMP/$ASSET" -C "$DEST"
fi

BIN=""
for c in "$DEST/ollama" "$DEST/bin/ollama"; do
  [[ -x "$c" ]] && BIN="$c" && break
done
[[ -n "$BIN" ]] || { echo "❌ fetch-ollama: paketten çalıştırılabilir 'ollama' çıkmadı ($DEST)" >&2; exit 1; }

echo "$OLLAMA_VERSION $ASSET" > "$DEST/.version"
echo "✓ Ollama hazır: $BIN"
