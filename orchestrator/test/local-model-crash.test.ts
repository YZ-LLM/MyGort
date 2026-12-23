// Yerel model sunucusu düşerse gerçek neden görünür, günlük saklanır, aynı istem ikinci kez denenmez; boş projede belge üretilmez.
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  describeLlamaCrash,
  isLocalModelCrash,
  LLAMA_LOG_KEEP_SCRIPT,
  LLAMA_LOG_PATH,
  llamaLaunchPlan,
  llamaStartScript,
  localCrashChatText,
} from "../src/local-runtime-manager.js";
import { explainBrokenStream } from "../src/local-models.js";
import { refreshDocsIfStale } from "../src/living-docs.js";
import type { MyGortConfig } from "../src/config.js";
import type { State } from "../src/types.js";

const ASSERT = "/x/src/llama-context.cpp:3571: GGML_ASSERT(id >= 0 && id < n_expert) failed";
const deps = (run: () => Promise<string>) => ({ run, llamaUrl: "http://192.168.1.172:8080", sshConfig: "" });

function broken(): Response {
  let n = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(c) {
        if (n++ === 0) c.enqueue(new TextEncoder().encode("parça"));
        else c.error(new TypeError("terminated"));
      },
    }),
  );
}

describe("çökme nedeni", () => {
  it("çökme satırı hata metnine girer", async () => {
    const m = await describeLlamaCrash("llama:gemma4-26b", deps(async () => ASSERT + "\n"));
    expect(m).toContain("GGML_ASSERT(id >= 0");
    expect(isLocalModelCrash("CLI orkestratör karar veremedi: " + m)).toBe(true);
    const chat = localCrashChatText("CLI orkestratör karar veremedi: " + m);
    expect(chat).toContain("Yerel model sunucusu çöktü (gemma4-26b)");
    expect(chat).not.toMatch(/tekrar yaz\b/);
  });
  it("sunucu ayaktaysa ya da ona ulaşılamıyorsa çökme denmez; süreç yoksa denir", async () => {
    expect(await describeLlamaCrash("llama:x", deps(async () => "running\n"))).toBeNull();
    expect(await describeLlamaCrash("llama:x", deps(async () => Promise.reject(new Error("ssh"))))).toBeNull();
    expect(await describeLlamaCrash("llama:x", deps(async () => "stopped\n"))).toContain("süreç kapanmış");
    expect(await describeLlamaCrash("claude-opus-5-6", deps(async () => "stopped\n"))).toBeNull();
  });
});

describe("yarıda kopan akış", () => {
  it("nedeni taşır; neden yoksa asıl hata kalır; durdurulan istekte sunucuya sorulmaz", async () => {
    await expect(explainBrokenStream(broken(), async () => "NEDEN").text()).rejects.toThrow("NEDEN");
    await expect(explainBrokenStream(broken(), async () => null).text()).rejects.toThrow("terminated");
    const ac = new AbortController();
    ac.abort();
    await expect(explainBrokenStream(broken(), async () => "NEDEN", ac.signal).text()).rejects.toThrow("terminated");
  });
  it("sağlam cevap durumu, başlığı ve gövdesiyle aynen geçer", async () => {
    const r = explainBrokenStream(new Response("tam", { status: 429, headers: { "x-a": "b" } }), async () => "NEDEN");
    expect([r.status, r.headers.get("x-a"), await r.text()]).toEqual([429, "b", "tam"]);
  });
});

describe("günlük saklanır", () => {
  it("başlatma betiği günlüğü sunucudan önce saklar", () => {
    const e = { id: "m", path: "./m/m.gguf", size: 1, folder: "m", stem: "m" };
    const s = llamaStartScript(e, llamaLaunchPlan(1, 32768), 8080);
    expect(s.indexOf(LLAMA_LOG_KEEP_SCRIPT)).toBeGreaterThan(-1);
    expect(s.indexOf(LLAMA_LOG_KEEP_SCRIPT)).toBeLessThan(s.indexOf("nohup"));
  });
  it("çökme günlüğü sonraki model açılışlarında silinmez", () => {
    const dir = mkdtempSync(join(tmpdir(), "gunluk-"));
    const f = join(dir, "l.log");
    const run = () => execFileSync("sh", ["-c", LLAMA_LOG_KEEP_SCRIPT.split(LLAMA_LOG_PATH).join(f)]);
    try {
      run();
      expect(existsSync(f + ".onceki")).toBe(false);
      writeFileSync(f, ASSERT);
      run();
      writeFileSync(f, "olağan kapanış");
      run();
      expect(readFileSync(f + ".onceki", "utf-8")).toBe("olağan kapanış");
      expect(readFileSync(f + ".cokme", "utf-8")).toBe(ASSERT);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("boş projede belge üretimi", () => {
  it("açılışta başlamaz, model çağrılmaz", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bos-"));
    try {
      const r = await refreshDocsIfStale({ project_root: dir, current_phase: 1 } as unknown as State, {} as MyGortConfig, { origin: "open" });
      expect(r).toBe("deferred");
      expect(existsSync(join(dir, ".mygort"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
