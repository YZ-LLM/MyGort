
// Ümit 2026-12-20: Ollama başka bilgisayardaysa LLM önerisi o bilgisayarın donanımını SSH ile okur; SSH yoksa bu bilgisayara döner.
// Sahte SSH ve sahte ~/.ssh/config; ağ ya da gerçek SSH kullanılmaz.
import { describe, expect, it } from "vitest";
import {
  parseRemoteProbe,
  readAdvisorResources,
  remoteOllamaHost,
  remoteResourcesOf,
  sshTargetFor,
} from "../src/llm-advisor/remote-resources.js";
import type { SystemResources } from "../src/llm-advisor/resources.js";
import { maximizeMachine, type MaximizeDeps } from "../src/llm-advisor/maximize.js";

const GB = 1073741824;
const MAC: SystemResources = { os: "darwin", machine: "Apple M3, 16 GB", totalMemoryBytes: 16 * GB, modelMemoryBytes: 11.2 * GB, accelerator: "apple-gpu", estimated: true };
const CONFIG = [
  "# Windows gelistirme makinesi",
  "#Host linux-ev",
  "#    HostName 10.0.0.9",
  "Host nag",
  "    HostName 100.78.68.85      # Tailscale",
  "",
  "Host linux-ev",
  "    HostName 192.168.1.172",
  "    User ali",
  "",
  "Host *",
  "    HostName 192.168.1.200",
].join("\n");

const LINUX_CPU = ["os=Linux", "host=ali-ThinkBook-14-G6-IRL", "ncpu=20", "mem=33144487936", "cpu=13th Gen Intel(R) Core(TM) i7-13700H", ""].join("\n");
const LINUX_GPU = ["os=Linux", "host=gpu-box", "ncpu=32", "mem=" + 64 * GB, "cpu=AMD Ryzen 9", "gpu=NVIDIA GeForce RTX 4090, 24564", ""].join("\n");

describe("uzak Ollama: adres ve SSH hedefi", () => {
  it("yerel adresler uzak sayılmaz", () => {
    for (const u of ["http://127.0.0.1:11434", "http://localhost:11434", "http://[::1]:11434", "http://0.0.0.0:11434", "http://127.0.0.5:11434", "", undefined])
      expect(remoteOllamaHost(u)).toBeNull();
  });
  it("uzak adresten sunucu alınır", () => {
    expect(remoteOllamaHost("http://192.168.1.172:11434")).toBe("192.168.1.172");
    expect(remoteOllamaHost("http://Linux-Ev:11434/")).toBe("linux-ev");
  });
  it("~/.ssh/config: HostName eşleşen takma ad; # satırları ve Host * yok sayılır", () => {
    expect(sshTargetFor("192.168.1.172", CONFIG)).toBe("linux-ev");
    expect(sshTargetFor("100.78.68.85", CONFIG)).toBe("nag");
    expect(sshTargetFor("10.0.0.9", CONFIG)).toBe("10.0.0.9");
    expect(sshTargetFor("192.168.1.200", CONFIG)).toBe("192.168.1.200");
  });
  it("takma ad yoksa adresin kendisi", () => {
    expect(sshTargetFor("192.168.1.50", CONFIG)).toBe("192.168.1.50");
    expect(sshTargetFor("192.168.1.172", "")).toBe("192.168.1.172");
  });
});

describe("uzak Ollama: donanım", () => {
  it("yerel adres SSH çağırmaz, bu bilgisayarın donanımı", async () => {
    let sshCalls = 0;
    const r = await readAdvisorResources({
      ollamaUrl: "http://127.0.0.1:11434",
      ssh: async () => { sshCalls++; return LINUX_CPU; },
      readSshConfig: async () => CONFIG,
      readLocal: async () => MAC,
    });
    expect(sshCalls).toBe(0);
    expect(r.machine).toBe(MAC.machine);
    expect(r.remoteOllama).toBe(false);
  });
  it("uzak Linux, yalnız işlemci: linux-ev ile okunur", async () => {
    const targets: string[] = [];
    const r = await readAdvisorResources({
      ollamaUrl: "http://192.168.1.172:11434",
      ssh: async (t) => { targets.push(t); return LINUX_CPU; },
      readSshConfig: async () => CONFIG,
      readLocal: async () => { throw new Error("yerel okunmamalı"); },
    });
    expect(targets).toEqual(["linux-ev"]);
    expect(r).toMatchObject({ os: "linux", accelerator: "cpu", totalMemoryBytes: 33144487936, remoteOllama: true, remoteRead: true });
    expect(r.modelMemoryBytes).toBe(Math.floor(33144487936 * 0.8));
    expect(r.machine).toBe("ali-ThinkBook-14-G6-IRL (Linux): 13th Gen Intel(R) Core(TM) i7-13700H, 20 iş parçacığı, yalnız işlemci, 31 GB bellek");
  });
  it("uzak Linux, NVIDIA ekran kartı", async () => {
    const r = await readAdvisorResources({
      ollamaUrl: "http://192.168.1.60:11434",
      ssh: async (t) => { expect(t).toBe("192.168.1.60"); return LINUX_GPU; },
      readSshConfig: async () => CONFIG,
      readLocal: async () => MAC,
    });
    expect(r).toMatchObject({ os: "linux", accelerator: "nvidia-gpu", modelMemoryBytes: 24564 * 1048576, remoteRead: true });
    expect(r.machine).toContain("RTX 4090");
  });
  it("uzak makine çözümlenemezse de bu bilgisayara dönülür", () => {
    expect(() => remoteResourcesOf(parseRemoteProbe("os=Linux\nmem=\n"), "x")).toThrow(/belleği okunamadı/);
  });
  for (const [name, err] of [
    ["ulaşılamadı", Object.assign(new Error("Command failed"), { stderr: "ssh: connect to host 192.168.1.172 port 22: Connection refused" })],
    ["izin yok", Object.assign(new Error("Command failed"), { stderr: "ali@192.168.1.172: Permission denied (publickey,password)." })],
    ["ssh yok", Object.assign(new Error("spawn ssh ENOENT"), { code: "ENOENT" })],
    ["zaman aşımı", Object.assign(new Error("timed out"), { killed: true })],
  ] as const) {
    it(`uzak adres + SSH başarısız (${name}) → bu bilgisayarın donanımı, görünür not`, async () => {
      const r = await readAdvisorResources({
        ollamaUrl: "http://192.168.1.172:11434",
        ssh: async () => { throw err; },
        readSshConfig: async () => CONFIG,
        readLocal: async () => MAC,
      });
      expect(r).toMatchObject({ ...MAC, remoteOllama: true, remoteRead: false });
      expect(r.note).toMatch(/SSH \(linux-ev\) ile donanımı okunamadı/);
      expect(r.note).toMatch(/bu bilgisayarın donanımı kullanılıyor/);
    });
  }
  it("bozuk SSH çıktısı → bu bilgisayarın donanımı", async () => {
    const r = await readAdvisorResources({ ollamaUrl: "http://192.168.1.172:11434", ssh: async () => "garbage", readSshConfig: async () => CONFIG, readLocal: async () => MAC });
    expect(r.machine).toBe(MAC.machine);
    expect(r.remoteRead).toBe(false);
  });
});

describe("uzak Ollama: en yüksek ayarlar", () => {
  it("uzak Ollama'da bu Mac'in GPU sınırı yükseltilmez ve yerel Ollama durum dosyası okunmaz", async () => {
    const calls: string[] = [];
    const d: MaximizeDeps = {
      readResources: async () => { calls.push("read"); return MAC; },
      raiseGpuLimit: async () => { calls.push("gpu"); return ""; },
      readState: async () => { calls.push("state"); return { owned: true, kv_cache_type: "q8_0" }; },
      currentContext: () => 16384,
      saveContext: async () => {},
      requestRestart: () => {},
      sleep: async () => {},
      progress: (m) => calls.push(m),
      remoteOllama: true,
    };
    const linux: SystemResources = { os: "linux", machine: "L", totalMemoryBytes: 30 * GB, modelMemoryBytes: 18 * GB, accelerator: "cpu", estimated: true };
    const r = await maximizeMachine(linux, d);
    expect(r.resources).toBe(linux);
    expect(r.context).toEqual({ tokens: 16384, kvBytes: 2 });
    expect(r.applyContext).toBeUndefined();
    expect(calls.filter((c) => ["read", "gpu", "state"].includes(c))).toEqual([]);
  });
});

describe("uzak Ollama: NVIDIA dışı ekran kartları", () => {
  const base = ["os=Linux", "host=ali-ThinkBook-14-G6-IRL", "ncpu=20", "mem=33144487936", "cpu=13th Gen Intel(R) Core(TM) i7-13700H"];
  const probe = async (lines: string[]) =>
    readAdvisorResources({ ollamaUrl: "http://192.168.1.172:11434", ssh: async () => lines.join("\n") + "\n", readSshConfig: async () => CONFIG, readLocal: async () => MAC });
  it("Intel Iris Xe (tümleşik): adı özette, model payı sistem belleğinin %60'ı, Ollama varsayılanı yazılır", async () => {
    const r = await probe([...base, "drm=0x8086|i915||00:02.0 VGA compatible controller: Intel Corporation Raptor Lake-P [Iris Xe Graphics] (rev 04)", "ollama_env=Environment=OLLAMA_HOST=0.0.0.0:11434"]);
    expect(r.machine).toBe("ali-ThinkBook-14-G6-IRL (Linux): 13th Gen Intel(R) Core(TM) i7-13700H, 20 iş parçacığı, Intel Iris Xe Graphics (tümleşik, sistem belleğini paylaşır; Ollama tümleşik GPU'yu varsayılan olarak kullanmaz), 31 GB bellek");
    expect(r.modelMemoryBytes).toBe(Math.floor(33144487936 * 0.8));
    expect(r.accelerator).toBe("cpu");
  });
  it("Intel Iris Xe + OLLAMA_IGPU_ENABLE=1: tümleşik GPU açık yazılır", async () => {
    const r = await probe([...base, "drm=0x8086|i915||00:02.0 VGA compatible controller: Intel Corporation Raptor Lake-P [Iris Xe Graphics] (rev 04)", "ollama_env=Environment=OLLAMA_IGPU_ENABLE=1"]);
    expect(r.machine).toContain("Ollama tümleşik GPU açık");
  });
  it("AMD ayrı kart: ayrı belleği model payı olur", async () => {
    const r = await probe(["os=Linux", "host=amd-box", "ncpu=16", "mem=" + 64 * GB, "cpu=AMD Ryzen 9", "drm=0x1002|amdgpu|" + 24 * GB + "|03:00.0 VGA compatible controller: Advanced Micro Devices, Inc. [AMD/ATI] Navi 31 [Radeon RX 7900 XT/7900 XTX] (rev c8)"]);
    expect(r.machine).toBe("amd-box (Linux): AMD Radeon RX 7900 XT/7900 XTX 24 GB, 64 GB bellek");
    expect(r.modelMemoryBytes).toBe(24 * GB);
    expect(r.estimated).toBe(false);
  });
  it("AMD tümleşik (ayrı bellek yok): sistem belleğinin %60'ı", async () => {
    const r = await probe(["os=Linux", "host=apu", "ncpu=16", "mem=" + 32 * GB, "cpu=AMD Ryzen 7", "drm=0x1002|amdgpu||05:00.0 VGA compatible controller: Advanced Micro Devices, Inc. [AMD/ATI] Phoenix1 [Radeon 780M] (rev c1)"]);
    expect(r.machine).toContain("AMD Radeon 780M (tümleşik, sistem belleğini paylaşır");
    expect(r.modelMemoryBytes).toBe(Math.floor(32 * GB * 0.8));
  });
  it("NVIDIA nvidia-smi ile öncelikli; kart yoksa yalnız işlemci", async () => {
    const nv = await probe([...base, "gpu=NVIDIA GeForce RTX 4090, 24564", "drm=0x8086|i915||00:02.0 VGA compatible controller: Intel Corporation Raptor Lake-P [Iris Xe Graphics] (rev 04)"]);
    expect(nv.accelerator).toBe("nvidia-gpu");
    const none = await probe(base);
    expect(none.machine).toContain("yalnız işlemci");
  });
});

describe("uzak Ollama: bağlam belleği ayarı (Flash Attention, KV türü)", () => {
  const base = ["os=Linux", "host=ali-ThinkBook-14-G6-IRL", "ncpu=20", "mem=33144487936", "cpu=13th Gen Intel(R) Core(TM) i7-13700H",
    "drm=0x8086|i915||00:02.0 VGA compatible controller: Intel Corporation Raptor Lake-P [Iris Xe Graphics] (rev 04)"];
  const ENV = "Environment=PATH=/usr/bin:/bin OLLAMA_HOST=0.0.0.0:11434 OLLAMA_IGPU_ENABLE=1";
  const probe = async (env: string) =>
    readAdvisorResources({ ollamaUrl: "http://192.168.1.172:11434", ssh: async () => [...base, "ollama_env=" + env].join("\n") + "\n", readSshConfig: async () => CONFIG, readLocal: async () => MAC });
  it("OLLAMA_FLASH_ATTENTION=1 + OLLAMA_KV_CACHE_TYPE=q8_0 → 8 bit", async () => {
    const r = await probe(ENV + " OLLAMA_FLASH_ATTENTION=1 OLLAMA_KV_CACHE_TYPE=q8_0");
    expect(r.remoteKv).toEqual({ kvBits: 8, kvCacheType: "q8_0", flashAttention: true });
    expect(r.machine).toContain("Ollama tümleşik GPU açık");
  });
  it("OLLAMA_FLASH_ATTENTION=true + OLLAMA_KV_CACHE_TYPE=q4_0 → 4 bit", async () => {
    expect((await probe(ENV + " OLLAMA_FLASH_ATTENTION=true OLLAMA_KV_CACHE_TYPE=q4_0")).remoteKv?.kvBits).toBe(4);
  });
  it("q8_0 ama Flash Attention kapalı ya da yok → 16 bit", async () => {
    expect((await probe(ENV + " OLLAMA_FLASH_ATTENTION=0 OLLAMA_KV_CACHE_TYPE=q8_0")).remoteKv?.kvBits).toBe(16);
    expect((await probe(ENV + " OLLAMA_KV_CACHE_TYPE=q8_0")).remoteKv).toEqual({ kvBits: 16, kvCacheType: "q8_0", flashAttention: false });
  });
  it("Flash Attention açık ama KV türü yok ya da f16 → 16 bit; ortam hiç yoksa 16 bit", async () => {
    expect((await probe(ENV + " OLLAMA_FLASH_ATTENTION=1")).remoteKv?.kvBits).toBe(16);
    expect((await probe(ENV + " OLLAMA_FLASH_ATTENTION=1 OLLAMA_KV_CACHE_TYPE=f16")).remoteKv?.kvBits).toBe(16);
    expect((await probe("")).remoteKv?.kvBits).toBe(16);
  });
  it("SSH okunamadıysa uzak ayar yok (16 bit sayılır)", async () => {
    const r = await readAdvisorResources({ ollamaUrl: "http://192.168.1.172:11434", ssh: async () => { throw new Error("x"); }, readSshConfig: async () => CONFIG, readLocal: async () => MAC });
    expect(r.remoteKv).toBeUndefined();
  });

  const deps = (calls: string[], extra: Partial<MaximizeDeps>): MaximizeDeps => ({
    readResources: async () => { calls.push("read"); return MAC; },
    raiseGpuLimit: async () => { calls.push("gpu"); return ""; },
    readState: async () => { calls.push("state"); return { owned: true, kv_cache_type: "q8_0" }; },
    currentContext: () => 32768,
    saveContext: async () => {},
    requestRestart: () => {},
    sleep: async () => {},
    progress: (m) => calls.push(m),
    remoteOllama: true,
    ...extra,
  });
  const linux: SystemResources = { os: "linux", machine: "L", totalMemoryBytes: 30 * GB, modelMemoryBytes: 24 * GB, accelerator: "cpu", estimated: true };
  it("uzak maximize uzak 8 bit ayarını kullanır; Mac GPU sınırı ve yerel durum dosyası kullanılmaz", async () => {
    const calls: string[] = [];
    const r = await maximizeMachine(linux, deps(calls, { remoteKv: { kvBits: 8, kvCacheType: "q8_0", flashAttention: true } }));
    expect(r.context).toEqual({ tokens: 32768, kvBytes: 1 });
    expect(r.applyContext).toBeUndefined();
    expect(calls.filter((c) => ["read", "gpu", "state"].includes(c))).toEqual([]);
    expect(calls.join("\n")).toContain("32768 token bağlamla 8 bit (q8_0, Flash Attention) hesaplanıyor");
  });
  it("uzak maximize uzak 4 bit ayarını kullanır", async () => {
    const r = await maximizeMachine(linux, deps([], { remoteKv: { kvBits: 4, kvCacheType: "q4_0", flashAttention: true } }));
    expect(r.context).toEqual({ tokens: 32768, kvBytes: 0.5 });
  });
  it("uzak maximize uzak ayar yoksa ya da 16 bitse eskisi gibi 16 bit", async () => {
    const calls: string[] = [];
    expect((await maximizeMachine(linux, deps(calls, {}))).context).toEqual({ tokens: 32768, kvBytes: 2 });
    expect((await maximizeMachine(linux, deps(calls, { remoteKv: { kvBits: 16, kvCacheType: "q8_0", flashAttention: false } }))).context).toEqual({ tokens: 32768, kvBytes: 2 });
    expect(calls.every((c) => c.includes("16 bit hesaplanıyor"))).toBe(true);
  });
});

describe("uzak Ollama: disk kontrolü modellerin indiği makinede", () => {
  it("uzaktaysa SSH ile oradaki boş yer; yerelse null; okunamazsa görünür hata", async () => {
    const { remoteFreeDiskBytes, parseRemoteDisk, REMOTE_DISK_SCRIPT } = await import("../src/llm-advisor/remote-resources.js");
    expect(parseRemoteDisk("free_kb=1048576\n")).toBe(1073741824);
    expect(() => parseRemoteDisk("")).toThrow(/okunamadı/);
    expect(await remoteFreeDiskBytes({ ollamaUrl: "http://localhost:11434" })).toBeNull();
    const free = await remoteFreeDiskBytes({
      ollamaUrl: "http://192.168.1.172:11434",
      readSshConfig: async () => "Host linux-ev\n  HostName 192.168.1.172\n",
      ssh: async (target, script) => {
        expect(target).toBe("linux-ev");
        expect(script).toBe(REMOTE_DISK_SCRIPT);
        return "free_kb=20971520";
      },
    });
    expect(free).toBe(20 * 1073741824);
    await expect(remoteFreeDiskBytes({ ollamaUrl: "http://10.0.0.9:11434", readSshConfig: async () => "", ssh: async () => Promise.reject(new Error("timeout")) })).rejects.toThrow(/10\.0\.0\.9 diskinin boş yeri/);
  });
});

describe("uzak yapay zekâ sunucusu: model belleği boş bellekten", () => {
  it("MemAvailable okunursa model belleği odur ve tek model %88'ini kullanır; okunamazsa toplamın %80'i", async () => {
    const { remoteResourcesOf, parseRemoteProbe } = await import("../src/llm-advisor/remote-resources.js");
    const { loadBandBytes } = await import("../src/llm-advisor/resources.js");
    const GB = 1073741824;
    const lines = ["os=Linux", "host=h", "ncpu=20", `mem=${31 * GB}`, "cpu=i7",
      "drm=0x8086|i915||00:02.0 VGA compatible controller: Intel Corporation Raptor Lake-P [Iris Xe Graphics] (rev 04)"];
    const r = remoteResourcesOf(parseRemoteProbe([...lines, `memavail=${28 * GB}`].join("\n")), "linux-ev");
    expect(r.modelMemoryBytes).toBe(28 * GB);
    expect(loadBandBytes(r).max).toBe(Math.floor(28 * GB * 0.88));
    const old = remoteResourcesOf(parseRemoteProbe(lines.join("\n")), "linux-ev");
    expect(old.modelMemoryBytes).toBe(Math.floor(31 * GB * 0.8));
  });
});
