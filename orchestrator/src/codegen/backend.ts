// codegen/backend — Codegen backend soyutlaması.
//
// v15.8 (2026-05-30): Main codegen ajanı iki backend ile çalışabilir:
//   - SDK: Anthropic SDK turn-loop (CodegenBaseController) — MyGort'in kendi
//     tool'ları + bash-guard + path-sandbox + turn-bütçesi.
//   - CLI: `claude` CLI subprocess.
// Varsayılan backend "auto" (YZLLM 2026-06-12): CLI ile başla, abonelik limiti
// dolunca API/SDK'ya çöz; kullanıcı UI'dan API/CLI'ye sabitleyebilir.
//
// Factory `createCodegenBackend(opts)` config flag'ine göre uygun backend'i
// döner. CodegenBaseController zaten `run()`/`abort()` içerdiği için
// CodegenBackend interface'ini yapısal olarak karşılar (ekstra wrapper yok,
// circular import yok — codegen-controller backend'i import ETMEZ).

import { runAs, writerRole } from "../agent-cost-context.js";
import {
  CodegenBaseController,
  grantedTools,
  type CodegenOutcome,
  type CodegenRunOpts,
} from "../base/codegen-controller.js";
import { CliCodegenBackend, isClaudeAvailable } from "./cli-backend.js";
import { FILE_TOOLS_RULE, HAND_KEPT_VALUE_RULE, mainAgentLanguageRule, OVER_ENGINEERING_CONTROL_RULE } from "../agent-language.js";
import { isTurkishMode } from "../config.js";
import { autoBackendPair } from "../cli-rate-limit.js";
import { fixedRequestOf, isApiAccountError } from "../claude-api.js";
import { backendForRole, codeWriterPhase, isAutoMode, cliMissingRemedy, resolvePhaseModel } from "../config.js";
import { appendAudit } from "../audit.js";
import { CODE_WRITER_EVENT } from "../escalation.js";
import { emitChatMessage, emitError } from "../ipc.js";
import { log } from "../logger.js";
import { isLocalModel, type FixedRequest } from "../local-models.js";
import { cloudIfLocalPassive } from "../local-models-passive.js";

export interface CodegenBackend {
  run(): Promise<CodegenOutcome>;
  abort(): void;
  /**
   * doubt-driven eskalasyon cevabını controller'a iletir (SDK backend uygular;
   * CLI backend non-interactive olduğu için sağlamaz — opsiyonel).
   */
  submitAskqAnswer?(askqId: string, selected_tr: string): void;
}

/**
 * CLI backend kapsamındaki codegen fazları (v15.8, abonelik pipeline).
 * phase-5 (UI) + verify-feature + phase-8 (TDD — red/green stream-json
 * tool_result.is_error taşımadığı için MYGORT_TEST_RESULT marker self-report'u +
 * phase-8'in MyGort-koşulu deterministik anchor'ı ile çözülür). Faz 0 (report_root_cause)
 * CLI'da phase-0.ts içinde ayrı text-JSON yoluyla ele alınır (createCodegenBackend değil).
 */
const CLI_ELIGIBLE_TAGS = new Set([
  "phase-5",
  "verify-feature",
  "phase-8",
  "parallel-module",
  "gate-autofix",
]);

/**
 * Aktif config'e göre codegen backend'i seç.
 *
 * CLI koşulları (HEPSİ gerekli):
 *   - main rolü backend'i "cli" (Settings → Modeller → main = Claude Code Aboneliği)
 *   - faz CLI kapsamında (phase-5 / verify-feature)
 *   - `claude` binary erişilebilir
 * Aksi halde SDK (dürüst fallback). `claude` yoksa "cli" seçili olsa bile SDK +
 * tek seferlik uyarı.
 */
export function createCodegenBackend(opts: CodegenRunOpts): CodegenBackend {
  return runAs(pickCodegenBackend(opts), () => (opts.tag === "verify-feature" ? "yardımcı" : writerRole(opts.phaseId, opts.tag === "gate-autofix")));
}

type RuledOpts = Pick<CodegenRunOpts, "config" | "phaseId" | "modelId" | "systemPrompt" | "tools" | "allowed_tool_names">;
const canWrite = (o: RuledOpts): boolean => !o.allowed_tool_names || o.allowed_tool_names.some((t) => t === "Write" || t === "Edit");

/** SAF: fazın modeli ve her kod ajanına eklenen kurallar. */
function withAgentRules<O extends RuledOpts>(opts: O): O {
  // v15.11: main ajan yalnız İngilizce yazar (genel kural, CLI+SDK). Çevirmen hariç.
  // v15.14: Over Engineering Kontrolü açıksa gereksiz-mühendislik eleme talimatını da ekle.
  const overEng = opts.config?.features?.over_engineering_control === true;
  // Prompt 220: dosya yazabilen ajana (araç listesi verilmemiş ya da Write/Edit içeriyor) "proje dosyasını dosya araçlarıyla
  // yaz" kuralı. Yazma aracı olmayan araştırma ajanı (Faz 0 kök neden) kuralı almaz.
  const writes = canWrite(opts);
  return {
    ...opts,
    // Ümit 2026-12-21: yerel modeller Pasifse yerel model yerine bulut varsayılanı (kayıtlı seçim değişmez).
    modelId: cloudIfLocalPassive(resolvePhaseModel(opts.config, codeWriterPhase(opts.phaseId), opts.modelId)),
    systemPrompt:
      opts.systemPrompt +
      mainAgentLanguageRule(isTurkishMode(opts.config)) +
      (overEng ? OVER_ENGINEERING_CONTROL_RULE : "") +
      (writes ? FILE_TOOLS_RULE + HAND_KEPT_VALUE_RULE : ""),
  };
}

/** Yerel modelde bir fazın ilk isteğinin sabit kısmı (önceden okuma). `run` ile aynı kurallardan ve araçlardan kurulur. */
export function codegenFixedRequest(raw: RuledOpts & Pick<CodegenRunOpts, "effortOverride">): FixedRequest {
  const opts = withAgentRules(raw);
  return fixedRequestOf(opts.config, { system: opts.systemPrompt, model: opts.modelId, tools: grantedTools(opts), effortOverride: opts.effortOverride });
}

function pickCodegenBackend(opts: CodegenRunOpts): CodegenBackend {
  opts = withAgentRules(opts);
  const writes = canWrite(opts);
  // 2026-12-23: kod yazan her modelin izi; denetçi bunların hepsinden farklı seçilir.
  if (writes && opts.state?.project_root) {
    void appendAudit(opts.state.project_root, { ts: Date.now(), phase: opts.phaseId, event: CODE_WRITER_EVENT, caller: "mygort-orchestrator", detail: `model=${opts.modelId}` })
      .catch((e: unknown) => log.warn("codegen-backend", "yazan model kaydedilemedi", e));
  }
  if (isLocalModel(opts.modelId)) {
    log.info("codegen-backend", "using local (Ollama) SDK backend", { tag: opts.tag, modelId: opts.modelId });
    return new CodegenBaseController(opts);
  }
  const eligible = CLI_ELIGIBLE_TAGS.has(opts.tag);
  // Auto Mode: simetrik çift-yön. CLI-uygun faz + claude varsa CLI↔SDK kesintisiz;
  // CLI-uygun değilse (custom tool) ya da claude yoksa → SDK (görünür not).
  if (isAutoMode(opts.config, "main")) {
    if (!eligible) {
      emitChatMessage(
        "system",
        `ℹ️ Faz "${opts.tag}" custom tool gerektirir → SDK (API) kullanılıyor (Auto Mode; CLI bu fazı yapamaz).`,
      );
      return new CodegenBaseController(opts);
    }
    if (!isClaudeAvailable()) {
      emitChatMessage("system", "ℹ️ Auto Mode: `claude` bulunamadı → SDK (API) kullanılıyor.");
      return new CodegenBaseController(opts);
    }
    return autoBackendPair<CodegenOutcome, CodegenBackend>(
      backendForRole(opts.config, "main"),
      () => new CliCodegenBackend(opts),
      () => new CodegenBaseController(opts),
      isApiAccountError, // qa/production ile parite (mahkeme): kredi/yetki hatasında her iki kanal denenince döngüyü kır
    );
  }
  const flagOn = backendForRole(opts.config, "main") === "cli";
  if (flagOn && eligible) {
    if (isClaudeAvailable()) {
      log.info("codegen-backend", "using CLI backend", { tag: opts.tag });
      return new CliCodegenBackend(opts);
    }
    // Kullanıcı kuralı: HİÇBİR ŞEY SESSİZCE çalışmasın. Main 'CLI' seçili ama
    // `claude` yoksa SDK'ya (API'ye) SESSİZCE DÜŞME — abonelik kullanıcısında
    // sürpriz fatura/hata olur. Görünür hata ver + fazı fail et.
    const m =
      `Main 'Claude Code Aboneliği' (CLI) seçili ama \`claude\` bulunamadı ` +
      `(\`~/.local/bin/claude\`) — Faz ${opts.tag} çalıştırılamadı. API'ye SESSİZCE ` +
      `DÜŞÜLMEDİ. ${cliMissingRemedy(opts.config, "main'i")}`;
    log.warn("codegen-backend", "CLI seçili ama claude yok — görünür fail", { tag: opts.tag });
    return {
      run: async (): Promise<CodegenOutcome> => {
        emitError("Kod üretimi: claude bulunamadı (CLI arka ucu)", m);
        emitChatMessage("system", `🔴 ${m}`);
        return { kind: "failed", reason: m };
      },
      abort: () => {},
    };
  }
  // Kullanıcı kuralı: sessiz olma. Main 'CLI' seçili ama bu faz custom tool
  // gerektiriyor (Faz 0 report_root_cause / Faz 8 TDD tool-gate) → `claude -p`
  // bunları desteklemediği için SDK (API) ile çalışır. Kullanıcı, aboneliğin bu
  // fazda DEVREDE OLMADIĞINI görsün (sürpriz API kullanımı/faturası olmasın).
  if (flagOn && !eligible) {
    emitChatMessage(
      "system",
      `ℹ️ Faz "${opts.tag}" custom tool gerektirdiği için Claude Code CLI ile çalışamaz — ` +
        `dahili SDK (Anthropic API) kullanılıyor. Bu faz abonelik kapsamı dışında (API anahtarı + kredi gerekir).`,
    );
  }
  return new CodegenBaseController(opts);
}
