// magnitude-vote — Balanced/Strong oylama kuralı (tek slot, oylar arası unload).
//
// Kural:
//   - Kurala takılırsa (güvenlik, auth, şema/göç, mimari kırılım vb.) direkt strong (LLM çağrısı yok).
//   - Aksi halde: Qwen3.5 9B + gemma 4 12B v2 oylar; uyuşmazlıkta gemma 4 E4B karar verir.
//   - Tek slot: her oy arasında aktif model bellekten boşaltılır (unload).

import type { WorkTier } from "./model-catalog.js";
import { log } from "./logger.js";
import {
  MAGNITUDE_TEAM_MODELS,
  MagnitudeSlotManager,
  magnitudeManager,
  makeMagnitudeAnthropicClient,
  type MagnitudeConfig,
} from "./magnitude.js";

export interface VoterCallResult {
  modelId: string;
  vote: WorkTier;
  rawText: string;
}

export interface TierVoteResult {
  tier: WorkTier;
  reason: "rule-direct-strong" | "unanimous-balanced" | "unanimous-strong" | "tiebreak-e4b";
  votes: VoterCallResult[];
}

const FORCE_STRONG_PATTERNS: readonly RegExp[] = [
  /\b(security|güvenlik|auth|oauth|jwt|csrf|xss|sqli|pentest|sızma|secret|credential|şifre|yetki)\b/i,
  /\b(migration|göç|schema\s+break|mimari|architecture|refactor|yeniden\s+yapılandırma|n\+1)\b/i,
  /\b(payment|ödeme|billing|encryption|kripto|sandbox|privilege)\b/i,
];

export function matchesForceStrongRule(taskSummary: string): string | null {
  for (const re of FORCE_STRONG_PATTERNS) {
    const m = re.exec(taskSummary);
    if (m) return m[0];
  }
  return null;
}

export function parseTierVote(text: string): WorkTier {
  const norm = text.trim().toLowerCase();
  if (/\bstrong\b|güçlü/.test(norm) && !/\bbalanced\b|dengeli/.test(norm)) return "strong";
  if (/\bbalanced\b|dengeli/.test(norm) && !/\bstrong\b|güçlü/.test(norm)) return "balanced";
  return norm.startsWith("balanced") ? "balanced" : "strong";
}

export type VoteRunner = (modelId: string, prompt: string) => Promise<string>;

async function defaultVoteRunner(
  modelId: string,
  prompt: string,
  cfg: Partial<MagnitudeConfig> | undefined,
  manager: MagnitudeSlotManager,
): Promise<string> {
  return manager.withModel(modelId, cfg, async () => {
    const client = makeMagnitudeAnthropicClient(modelId, cfg, { timeoutMs: 90_000, maxRetries: 0, manager });
    const resp = await client.messages.create({
      model: modelId,
      max_tokens: 32,
      system: "Classify the software engineering task complexity. Reply with ONLY one word: balanced or strong.",
      messages: [{ role: "user", content: prompt }],
    });
    return resp.content.filter((b) => b.type === "text").map((b) => ("text" in b ? b.text : "")).join(" ");
  });
}

export async function voteBalancedOrStrong(opts: {
  taskSummary: string;
  forceStrongRuleHit?: boolean;
  magnitudeConfig?: Partial<MagnitudeConfig>;
  manager?: MagnitudeSlotManager;
  runVote?: VoteRunner;
}): Promise<TierVoteResult> {
  const ruleMatch = opts.forceStrongRuleHit ? "explicit-rule" : matchesForceStrongRule(opts.taskSummary);
  if (ruleMatch) {
    log.info("magnitude-vote", "direct strong via rule", { ruleMatch });
    return { tier: "strong", reason: "rule-direct-strong", votes: [] };
  }
  const manager = opts.manager ?? magnitudeManager;
  const runVote: VoteRunner =
    opts.runVote ?? ((m, p) => defaultVoteRunner(m, p, opts.magnitudeConfig, manager));
  const prompt = "Task:\n" + opts.taskSummary.slice(0, 2000) + "\n\nAnswer balanced or strong:";
  const votes: VoterCallResult[] = [];

  const castVote = async (modelId: string, label: string): Promise<WorkTier> => {
    try {
      const rawText = await runVote(modelId, prompt);
      const vote = parseTierVote(rawText);
      votes.push({ modelId, vote, rawText });
      return vote;
    } finally {
      await manager.unload("vote:" + label);
    }
  };

  const v1 = await castVote(MAGNITUDE_TEAM_MODELS.QWEN_KIMI, "qwen-kimi");
  const v2 = await castVote(MAGNITUDE_TEAM_MODELS.AGENTIC_V2, "gemma-v2");
  if (v1 === v2) {
    const reason = v1 === "strong" ? "unanimous-strong" : "unanimous-balanced";
    log.info("magnitude-vote", "unanimous vote", { tier: v1, reason });
    return { tier: v1, reason, votes };
  }
  const tie = await castVote(MAGNITUDE_TEAM_MODELS.E4B, "tiebreak-e4b");
  log.info("magnitude-vote", "tiebreak resolved by E4B", { tier: tie });
  return { tier: tie, reason: "tiebreak-e4b", votes };
}
