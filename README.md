**English** (this page) · [Türkçe](README.tr.md)

# MyGort Studio

**With MyGort Studio you do not need to review the written code by hand; the project passes quality checks clean.**

AI models can write code, but they skip steps, forget things, and say "done" without testing. MyGort puts the model inside a strict framework and backs these two claims like this:

- **It understands first, then writes.** It clarifies the request, writes a spec and gets your approval. It neither asks about nor adds anything you did not ask for.
- **The order never breaks.** The work goes through 17 phases in order. When a phase cannot measure something (the project has no tool for it, a setting turns it off, or it does not apply to the project), the chat says so and the verification summary shows it as not verified, or as not applicable when it does not apply. Duplicated code and performance are always measured with MyGort's own stack-independent checks as well, so these phases measure even when the project has no tool of its own.
- **It looks at measurements, not words.** Everything the model says it "did", MyGort measures itself: tests, security scan, the running app.
- **The writer does not review.** One model writes the code, another model looks for bugs; the tests themselves are tested too.
- **It does not give up.** If a measurement does not hold, it finds the cause, fixes it and measures again. A security finding cannot be waved through. Its limit: when a phase uses up its time budget, no new attempt starts; the job stops and says so.
- **It does not break what exists.** When a new request comes to a working project, the old behaviors are kept.

Measured durations (from test runs on an earlier build; a measurement, not a promise): about 20–30 minutes per request on an existing project, about 55 minutes for a new project.

It has three parts: a Tauri desktop shell ([src-tauri/](src-tauri/)), a React interface ([src/](src/)) and a Node orchestrator that runs the phases ([orchestrator/](orchestrator/)). It reaches the models through a Claude Code subscription (the `claude` command) or through the Anthropic API.

## Phases

| # | Phase | What it does |
|---|---|---|
| 0 | Debugging | Finds the root cause of the bug you report and proposes a fix. |
| 1 | Intent Collection | Clarifies what you want; it asks only about the ambiguity needed to do exactly what you asked, and it does not ask about or add features you did not ask for. |
| 2 | Precision Audit | Enriches the intent along eight dimensions and determines the project type. If the result contains several separate jobs, it splits them into work pieces when the parallel work setting is on. |
| 3 | Engineering Brief | Writes the brief and proposes the phases to run along with an estimated duration. It shows in advance which existing parts the request will break; if something you did not ask for will break or change, it asks you before any code is written (a change or removal the request itself asks for is not asked again). |
| 4 | Spec Writing | Writes the engineering spec with acceptance criteria. When the request removes or changes a feature, the help and guide texts, old tests and verification files describing it are in the same job's scope; no question is asked for them and nothing is "left with a known contradiction". A removed feature, or a value a later request changed (e.g. 10 days → 7 days), is no longer in later requests' list of existing behavior. |
| 5 | UI Build | Writes the interface, starts the application and opens it in the browser. |
| 6 | UI Review | Presents the interface for your review and waits for your decision; if the interface changes after approval, the review is requested once more. |
| 7 | Database Design | Designs the database schema. |
| 8 | BDD + TDD Implementation | Writes the tests first, then the code; when there is a structure plan, it works in a separate session per acceptance criterion, and MyGort itself checks each slice's tests and that the old tests are preserved. Files the plan says to delete are deleted by MyGort itself, with a backup, before the code is written (agents can not delete files). If the approved spec explicitly changes a value (e.g. 21 days instead of 14), old test lines changed only by that value pass without a question; when a question is needed, one question covers all affected old tests, and the same change in the same file is not asked twice in one job. Every new test file MyGort writes (the adversarial test included) passes the security scan and Phase 10's code quality rule in Phase 8 and is repaired there, before Phase 10 and 13. Earlier verification tests of a criterion the approved spec removes or changes are listed to the writer by name, so they are updated in this request rather than failing in Phase 16 (if one is still missed, it fails in Phase 16 and MyGort repairs it there; the old test change needs no question, and the repair is chosen without asking as described under gate failures below); when a removed feature's helper and its plain calls in kept tests go away, no old test question is asked. |
| 9 | Risk Review | Reviews the risks and immediately fixes what needs to be fixed. When the approved spec removes or changes a feature, deleting or updating MyGort's own verification tests of that feature counts as approved by the spec; deleting or weakening an unrelated old test is still refused. Old test updates that Phase 8 hands over are recorded here; if the regression review gives no readable verdict for them, Phase 9 does not pass, so the end-of-flow guard never rolls back an update the spec asked for. After Phase 9 MyGort refreshes the living documents (in-app help, user guide, feature list) from the project's current copies and lists the values the approved specs changed (e.g. 10 days → 7 days) so stale text is rewritten; Phases 10–17 then check what that step wrote, so a job that ends PASS also leaves green documents. |
| 10 | Lint | Runs the project's lint tool and MyGort's code quality checks. |
| 11 | Simplification | Measures duplicated code in the product code with MyGort's own stack-independent check (and, in a TypeScript project, unused exports with the language's tool). The measured value is written to the chat and the audit log. |
| 12 | Performance | Builds the project, then measures the bundle size, missing database indexes on foreign keys and the page performance score with MyGort's own stack-independent checks (and the project's own benchmark command if it has one). The page score is measured on the production build made in this phase, which MyGort serves itself (data requests go to the running app): a score below 90 (Lighthouse's "good" band) fails (unless the budget file is set to report only), and MyGort repairs it by making the product faster (the repair is chosen as described under gate failures below); the measurement is never loosened. If there is no such build to serve as a page, the development server is measured as before (regression and the old low floor of 25) and, if that does not fail, the page score is reported as not measured, never as passed. A missing index also fails at once (so does a bundle above a size ceiling, when the budget file sets one); for the score and the bundle size, a clear drop against the recorded baseline also fails. The measured values are written to the chat and the audit log. |
| 13 | Security | Runs the security scans; a security finding cannot be passed by accepting it; it must be fixed. |
| 14 | Unit Tests | Runs the unit tests. |
| 15 | Integration Tests | Runs the integration tests. |
| 16 | E2E Tests | Runs end-to-end tests in the browser. When it fails, the record names the failing tests and the error analysis gets their names and error messages (not the passing tests); a general quality check (e.g. accessibility) that fails on a real defect is fixed in the product, not loosened in the test. |
| 17 | Penetration Test | Runs a quick penetration scan on the running application (it kicks in once the project is 6 months old). If the scan is cut off from outside MyGort, it is retried, first with the same settings, then with a lighter load; it never counts as passed. |

The phases run in order: a phase starts only when the ones before it are closed. If a later phase whose turn has not come yet is requested (from the sidebar, a model decision or a fix), the flow continues from the first phase that is not closed and the reason is written to the chat; the request is kept and the phase runs when its turn comes. Going back to a closed phase is allowed. Phase 1 always starts through a single entry path; the end of the flow (verdict, summary) runs only when Phase 17 is closed.

If a gate fails, MyGort chooses the repair without asking you in a project it built itself (not one you opened with "Proje Aç" (Open Project)) (even when "Oto-cevap" (Auto-answer) is off): it tries every legitimate approach in order of likelihood, measures the gate again after each attempt, and does not retry, for that problem, an approach that did not work. A repair never undoes what you asked for: your approved spec outranks an older test, so a test that checks the old behavior is updated. These old test changes, which the approved spec explicitly covers, pass without a question: old test lines changed only by a value the spec changes (e.g. 21 days instead of 14), MyGort's own verification tests of a criterion the spec removes or changes, the checks of a module the plan deletes, and a security-only fix in a verification test MyGort wrote earlier when every expectation stays. Any other old test change is asked about (for example a test you wrote yourself for a feature the spec removes), in one question for all such tests, and the same change is not asked twice in one job. The app code is not changed back. If an old test still changed without your approval, MyGort puts it back before the verdict and reruns the tests; if they break, that is a regression and the app is repaired. The choice and its result are written to the audit log, not to the chat. A repair that loosens the check itself is refused and undone: skipping a test, adding a suppression marker, or loosening a lint, test or scanner config. This holds in every stack: besides the known config files, the config of every tool the stack profile's gate commands call and every `.<name>ignore` file are measured. Details: Gates and verdict.

When you choose "Revize" (Revise) on an approval question, the whole document opens: you quote the parts you want and write your opinion under them, the quotes accumulate, and "Gönder" (Send) sends them all to MyGort at once. If the document did not change at all after the revision, this is written to the chat.

The first approval question is the Phase 4 spec: no approval is asked at the end of Phases 1, 2 and 3, the summaries they produce are written to the chat for information and the flow continues; the phases that will run are also stated in one line without asking. If there is something you want to correct, you say it with "Revize" at the Phase 4 approval. A clarifying question is not an approval question and can come earlier: Phase 1 asks when the request is ambiguous, and Phase 3 asks before any code is written when the request would break or change something you did not ask for.

## Installation and first run

Requirements: macOS or Linux, Node 22 or later, Rust (`cargo`) and Tauri's system libraries.

```bash
bash setup.sh
```

[setup.sh](setup.sh) tries to install what is missing: Node packages, Rust, Tauri dependencies, security tools (`nuclei`, `katana`, `gitleaks`, `osv-scanner`, `semgrep`) and the Playwright browser. If you want to work with a subscription, install the Claude Code tool separately and sign in:

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

```bash
claude auth login
```

Start the application:

```bash
npm run tauri dev
```

On first launch the "Ayarlar" (Settings) window opens and asks you to choose the main model on the "Modeller" (Models) tab. Entering an API key is optional; if you leave it empty, MyGort works with the subscription only. Then you pick a project folder and write what you want in the chat box. Today the interface text and MyGort's replies are in Turkish. Packages are built with `npm run tauri build`; before packaging, [scripts/fetch-ollama.sh](scripts/fetch-ollama.sh) downloads Ollama so that it ships inside the package.

## Local models (Ollama)

MyGort can run phases on models on your own computer as well as on Claude. Settings has one tab per group: "Modeller" (Models: roles, tiers, plan model), "Claude" (settings that only affect Claude models: provider per role, effort, ultracode, prompt cache lifetime), "Yerel modeller" (Local models: the Ollama server address, context length, unload on phase change, and Splash on the Mac), "Faz modelleri" (Phase models) and "LLM önerisi" (LLM suggestion). Every phase, role, tier and the plan model can be set to an Ollama model, a Splash model (Mac) or a Claude model; the Ollama list comes live from the Ollama server. When no translator model is chosen, the main model translates.

- **One model at a time.** Local models share a single slot, because a 16 GB machine cannot hold two models. Before a model is loaded, any other loaded Ollama model is unloaded. The slot is also emptied on phase change (when "unload on phase change" is on), on abort and on exit.
- **Ollama starts with MyGort.** If Ollama is not running, MyGort starts it at launch with the context length from Settings (`OLLAMA_CONTEXT_LENGTH`, 16384 by default), one loaded model at most, no automatic unload and 8-bit context memory (`OLLAMA_KV_CACHE_TYPE=q8_0`, which halves it). An Ollama server that is already running is left alone.
- **Short context is an error, not a silent cut.** After loading an Ollama model, MyGort checks the context length it was loaded with. If it is below the setting, the model is unloaded and a visible error says how to fix it.
- **Packaged.** The macOS and Linux packages include Ollama (Linux: the full package with GPU libraries). If no bundled copy is found, the `ollama` on `PATH` is used.
- **Splash on the Mac.** On an Apple silicon Mac (M3 or newer, macOS 26.4 or later), [Splash](https://github.com/incoai/splash) is a second local runner next to Ollama. It streams large MoE models from the SSD and speeds them up with a draft model, so models larger than memory run too (for example Qwen4-35B-A3B on a 16 GB Mac). "Yerel modeller" shows its status and installs it with Homebrew on a button press (`brew install incoai/tap/splash`); pressing "LLM önerisi" also installs it first when this Mac can run it and it is missing (an install failure shows as a warning and the scan goes on; the automatic first-launch scan installs nothing). Its models appear in every model picker as "Splash (Lokal · Mac)": the list is the installed Splash's own suggestions that fit this Mac's memory, plus Qwen4-35B-A3B UD-IQ4_XS. MyGort starts `splash serve` when a Splash model is needed and stops it when the slot is emptied, with these settings: thinking off, BF16 recurrent state, SSD cache off, and on Qwen4 NVFP4 context memory and a 64 MB PLE table; expert memory stays automatic and the context comes from the local context setting ("auto" lets Splash choose). Splash and Ollama share the single slot. A model downloads on its first use, and that phase waits for it. The LLM suggestion lists Splash models with the same score rules, without a speed estimate. Its log is `~/.mygort/splash-serve.log`.

### LLM suggestion

The **LLM suggestion** button in the Settings → LLM önerisi (LLM suggestion) tab suggests local models for every phase on this computer, with no API key. It works in two steps: a scan that downloads nothing, then your choice, after which only the models you picked are downloaded. The scan also runs once by itself on first launch, unless local models are already set in Settings.

**The rule:** a model that produces a phase's work cannot be the model of a phase that checks that work. Phase 2 checks phase 1; phase 9 checks phases 4, 5, 7 and 8; phases 13 and 17 check phases 8, 11 and 12; phases 14, 15 and 16 check phase 8. Two local models of the same family count as the same (shared blind spots); for closed models a different model is enough (for example Opus writes, Sonnet checks). No phase both produces and checks, so two different models always satisfy the rule. The starting choice never breaks it. In the panel a clashing option is greyed out with the reason; the panel checks what will be saved, so the kept old setting of a phase you did not pick counts too (the summary marks it "eski ayar kalır"). Before saving, both the suggestion and a manual change in Settings → Faz modelleri are checked, and a choice that breaks the rule is not saved.

Scan (nothing is downloaded):

0. **Sets the machine to its maximum first.** On macOS it raises the GPU memory limit so macOS keeps at least 3 GB (or 10% of RAM). It asks for your password in the system window and installs a LaunchDaemon (`/Library/LaunchDaemons/com.mygort.gpu-wired-limit.plist`) so the limit survives a restart. If you close the window, it goes on with the current limit and says so. It searches at 16384 tokens, so every candidate fits at least that. If Ollama was started outside MyGort, the context is left as is and counted at 16 bits, with a visible note.
1. **Reads the machine.** Memory available to models (macOS: the GPU wired limit if set, otherwise 70% of RAM; Linux: the largest NVIDIA card, otherwise 60% of RAM; when Ollama runs on another Linux computer read over SSH, its free memory at scan time, or 80% of RAM if that cannot be read, since that machine is an AI server; there one model may use up to 88% of it). Each model should take 60–75% of it, context included. The context memory is computed per model from the GGUF file header (Hugging Face) or from Ollama, with sliding-window and hybrid layers counted as such. A model whose structure cannot be read, or whose longest supported context is shorter than the setting, is left out and named in the panel. It also measures memory speed (about one second, one thread per core copying memory), which sets the speed estimate.
2. **Fetches the open model ranking** live from independent leaderboards: Artificial Analysis (its open model pages for every size: large, medium, small and tiny; FrontierCode, Terminal-Bench, hallucination rate, Briefcase, GDP.pdf; the Hugging Face repository it names for each model is searched too), BenchLM SWE-bench Pro, ReviewBench and BaxBench. No model names are written in the code. A source that cannot be read is named in the panel and the others are used.
3. **Searches Hugging Face live** for GGUF models that fit: the models named in the rankings first, then popular, trending and coder / distill / agentic / instruct searches. Chat models only (a model without a chat template is a base model and is left out), updated within a year, at least 500 downloads, no uncensored or abliterated builds. The best quantization that fits is chosen (Q6_K first, Q3 only when nothing larger fits). A candidate is shown only if every file Ollama would pull exists on Hugging Face; otherwise it is listed among the dropped models with the reason. Repositories too large for this machine, by name or by the parameter count Hugging Face reports, are not inspected.
4. **Shows the phases one at a time, with nothing picked for you.** At the top, "Pick the best for every phase" picks, phase by phase, the highest-scored model that keeps the rule (the newest closed model where no local one does, so no phase is left empty), and goes to the summary; each card also has "Pick the best" at its top. Otherwise: picking a model moves on to the next phase; you can go back, or skip a phase to keep its current setting. The last step lists your choice. its name, what it does, its role (writer, test writer, reviewer, designer, design checker, security checker), and up to five suggested models, the best of each family first. Each model shows:
   - the longest context it fits on this computer together with its memory, which is also the most tokens one answer can write (the input takes its share of it), and how long writing that would take;
   - its score for that role, with the leaderboards it came from. A phase lists only models that fit this computer and have a score in a leaderboard that measures that phase's job (general intelligence does not count; a model missing from that phase's leaderboards may enter with its code score, marked "from code score", since strong models are often missing from the document and security leaderboards); the hallucination rate alone does not count either, since a small model that rarely answers scores well on it; a model with no score at all is not suggested, since nobody has tested it. On a small computer few or no local models may qualify; closed models remain;
   - its estimated tokens per second: memory speed (on the computer that runs Ollama; on a remote Linux machine it is measured over SSH) ÷ bytes read per token (the file; for a mixture of experts, only the active share, taken from the name or, when the name does not say it, from the parameter counts Artificial Analysis gives), shown at 70%. After the first download the measured ratio of this computer replaces 70%;
   - its estimated time for an average task in that phase: the tokens the phase writes in an average task ÷ the estimated speed. Writing time only; reading the input is not included. The token count comes from your own successful runs (`~/.mygort/phase-durations.jsonl`); until a phase has one, a starting value measured on MyGort's own projects is used, and a phase with neither shows "no data yet";
   - whether it is installed or would be downloaded, and its size.

   **Bu faz için kapalı kaynak kullan** (Use closed source for this phase) lists the current Claude models (the live API list with a key; without one, the models MyGort's daily web search found on Anthropic's documentation, then its built-in list). A phase you leave unpicked keeps its current setting.

Apply (the models you picked):

5. **Checks the rule** before anything is downloaded.
6. **Sets the context** to the longest option that fits every picked local model (file, context memory at 8 bits and overhead within the model budget, and no longer than the model supports). Ollama has one context setting, so the tightest model decides. Ollama is restarted with the new context before the downloads, and the run checks that it came back with it.
7. **Downloads only what you picked.** Free disk space is checked first, on the computer the models go to (over SSH when Ollama runs elsewhere).
8. **Checks and measures.** Each model's tool support is checked with a real tool call, not only Ollama's label. A model that cannot call tools, or cannot be loaded, is assigned to no phase; those phases keep their current setting, and the panel says why. Real speed and memory use are measured; the measured speed updates this computer's speed ratio. The downloaded version (Ollama digest) is recorded; if a later run finds a different version under the same name, it warns that the model may behave differently.
9. **Saves.** Main, orchestrator, plan model and tiers get phase 8's local model; the translator gets the smallest picked local model. If phase 8 uses a closed model, these are left as they are. The rule is checked once more on the final settings (current settings plus your choice); if it breaks, nothing is saved. Progress and the result show in the panel and in the chat.

## License and contributing

The repository has no license file; `package.json` and `src-tauri/Cargo.toml` carry no license field either.

Before contributing: `npm run check` is run after every change (build, tests, interface type check, leak and stale claim scan); the same check also runs automatically in CI on every push.
