import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
// llamaLink — llama.cpp (llama-server) adresi ve model listesi için arayüz bağlantısı (Ümit 2026-12-21).
// Ayarlar bileşeni (Settings) ve ana uygulama (App) fonksiyon boyu tavanında dondurulduğu için llama.cpp durumu bu
// dosyada, bileşenlerin dışında tutulur: orkestratör olayları doğrudan dinlenir ve komutlar doğrudan gönderilir.
// Olaylar: `llama_url_value`, `llama_models`. Komutlar: `read_llama_url`, `save_llama_url`, `list_llama_models`.

import type { LlamaModelsState, OrchestratorCommand, OrchestratorEvent } from "../types/events";

export const LLAMA_ID_PREFIX = "llama:";
export const DEFAULT_LLAMA_URL_UI = "http://127.0.0.1:8080";

interface LlamaUiState {
  url: string | null;
  live: LlamaModelsState | null;
}

let state: LlamaUiState = { url: null, live: null };
const subscribers = new Set<() => void>();
let listening = false;
let requested = false;

function setState(next: Partial<LlamaUiState>): void {
  state = { ...state, ...next };
  for (const fn of subscribers) fn();
}

function windowLabel(): string {
  try {
    return getCurrentWindow().label;
  } catch {
    return "main";
  }
}

/** Orkestratöre komut gönderir (useOrchestrator.send ile aynı yol). */
export async function sendLlamaCommand(cmd: OrchestratorCommand): Promise<void> {
  const label = windowLabel();
  if (label.startsWith("mygort-")) await invoke("send_to_window", { windowLabel: label, message: cmd });
  else await invoke("send_to_orchestrator", { message: cmd });
}

function ensureListening(): void {
  if (listening) return;
  listening = true;
  const label = windowLabel();
  const eventName = label.startsWith("mygort-") ? `orchestrator-event:${label}` : "orchestrator-event";
  void listen<OrchestratorEvent>(eventName, (e) => {
    const ev = e.payload;
    if (ev.kind === "llama_url_value") setState({ url: ev.data.url });
    else if (ev.kind === "llama_models") setState({ live: ev.data });
    else if (ev.kind === "config_status" && (ev.data as { ready?: boolean }).ready && !requested) {
      // Açılışta adres ve liste bir kez istenir; seçiciler llama.cpp modellerini görsün.
      requested = true;
      void sendLlamaCommand({ kind: "read_llama_url" }).catch(() => undefined);
      void sendLlamaCommand({ kind: "list_llama_models" }).catch(() => undefined);
    }
  }).catch(() => {
    listening = false;
  });
}

/** llama.cpp adresi ve son model listesi; değişince bileşen yeniden çizilir. */
export function useLlamaLink(): LlamaUiState {
  const [, force] = useState(0);
  useEffect(() => {
    ensureListening();
    const fn = () => force((n) => n + 1);
    subscribers.add(fn);
    // Ayarlar açılıştan sonra açıldıysa ve liste hiç gelmediyse iste.
    if (state.live === null) {
      void sendLlamaCommand({ kind: "read_llama_url" }).catch(() => undefined);
      void sendLlamaCommand({ kind: "list_llama_models" }).catch(() => undefined);
    }
    return () => {
      subscribers.delete(fn);
    };
  }, []);
  return state;
}
