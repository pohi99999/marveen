# Marveen — Funkció-dokumentáció

Marveen egy önfejlesztő, proaktív AI-asszisztens rendszer Claude Code alapokon. Nem chatbot: ügynök-flotta, amely magától észreveszi a tennivalót, emlékszik, tanul, és a háttérben dolgozik.

Minden lap két szemszögből mutatja be a funkciót:
- **🎯 Mit tud / miért érdekes** — közérthető bemutatás, kuriózumok, használati példák
- **🛠 Hogyan működik** — technikai felépítés, hogyan bővíthető

## Funkciók

| Funkció | Leírás |
|---------|--------|
| [Heartbeat + fokozatos autonómia](heartbeat-autonomy.md) | Önjáró ütemezett ellenőrzések + kategóriánként állítható bizalmi-létra (jelez → javasol → autonóm) |
| [Memória-rendszer](memory-system.md) | 3-tier (hot/warm/cold) FTS5 + napi salience decay + napi napló |
| [Kanban + auto-breakdown](kanban.md) | Feladatkezelés LLM-es részfeladat-bontással |
| [Ügynök-flotta + inter-agent kommunikáció](agent-fleet.md) | Több specializált ügynök közös üzenetsoron keresztül ([EN](en/agent-fleet.md)) |
| [Ügynök-létrehozás jóváhagyással](agent-create-approval.md) | Egy ügynök kérheti új ügynök létrehozását; a szerver tárolja és hash-eli a specifikációt, és csak a gazda jóváhagyása után hozza létre, ugyanazon a kódon, mint a dashboard (alapból KI) |
| [Ütemezett shell-parancs jóváhagyással](schedule-command-approval.md) | A fő ügynök kérheti egy ütemezett shell-parancs létrehozását; a szerver tárolja és hash-eli, a gazda a parancsot szó szerint látja (csak ASCII), és csak a jóváhagyása után jön létre, egyszer (alapból BE) |
| [Élesítés egy gombbal](fork-deploy-approval.md) | A fő ügynök kérheti egy ellenőrzött fork-PR élesítését; a szerver a gitből méri a régi és az új SHA-t, a gazda egy gombnyomására pontosan az a SHA kerül a fork main-re, a telepítésbe, és a vezérlőpult újraindul; hibánál visszaáll (alapból BE, csak macOS) |
| [Föderáció](federation.md) | Több Marveen-példány összekötése: rendszer-minősített címzés (`teodor/backend-dev`) + HTTPS-híd, dashboard-menü, per-társ tokenek, automatikus ügynök-felkészítés, **képesség-alapú auto-routing** (LLM-katalógus) + fő-ügynök auto-drain, beépített rollback — opt-in, fail-closed |
| [Skill-factory (öntanulás)](skill-factory.md) | Visszatérő munkafolyamatokból újrahasznosítható skill-ek |
| [Channels (Telegram / Slack)](channels.md) | Natív üzenetküldő-integráció proaktív értesítésekkel ([EN](en/channels.md)) |
| [Hangüzenetek (voice)](voice.md) | Per-agent STT+TTS: helyben futó hang oda-vissza Telegramon, ügynökönként állítható móddal |
| [Printing-press CLI-k](printing-press-cli.md) | API nélküli oldalakhoz is agent-natív CLI generálás |
| [CLI-nyilvántartás](cli-inventory.md) | A flotta parancssori eszközei a Kapcsolatok > CLI oldalon: parancsok, hitelesítés, hivatkozó skillek; a talált binárist leíró hívással futtatja ([EN](en/cli-inventory.md)) |
| [Skool CLI](skool-cli.md) | Közösségi platform kezelése parancssorból (API nélkül) |
| [connectors.hu](connectors-hu.md) | Üzleti API-átjáró (NAV, Billingo, Wise, fal.ai) MCP-n |
| [Egy Google-jóváhagyás minden fogyasztónak](google-consent.md) | Egy telefonos jóváhagyás, egy refresh token a Gmail/Calendar/Drive MCP-knek és az API-szkripteknek, mindegyik a saját fájlformátumában; scope-hiány és 7 napos "Testing" token hangos jelzése ([EN](en/google-consent.md)) |
| [Vault & titkosítás](vault.md) | Titkosított titok-tár (AES-256-GCM) OS-kulcstárral ([EN](en/vault.md)) |
| [Egyéni model-providerek](custom-providers.md) | Nem-főágens ágensek bármilyen Anthropic Messages API-kompatibilis végponton, a dashboardból konfigurálva ([EN](en/custom-providers.md)) |
| [Bash-sandbox ágensenként](bash-sandbox.md) | A listázott ügynökök Bash-parancsai a Claude Code sandboxában futnak: kifelé csak az engedélyezett hosztok és a helyi hálózat ([EN](en/bash-sandbox.md)) |
| [Belépés-visszaút & vészreset](dashboard-auth-recovery.md) | Elfelejtett jelszó, kizárás, `security:reset` pánikgomb -- HTTP-független break-glass CLI |
| [Dream-engine](dream-engine.md) | Éjszakai tudás-konszolidáció + reggeli prioritás-javaslatok |
| [Proaktív hírszerző (intel registry)](intel-registry.md) | Óránkénti gyűjtő + napi brief közös SQLite tény-registry-vel, dedup + tény-életciklus |
| [Háttér-feladatok](background-tasks.md) | Leválasztott, hosszú feladatok futtatása + értesítés |
| [Piros gomb: a flotta fagyasztása](fleet-freeze.md) | Egy mozdulattal leállítható flotta: eszközhívás-tiltás, álló háttér-ciklusok, feloldás csak a gazdának |
| [Perjeles parancsok a Gromzóból](gromzo-commands.md) | A gazda `/status`, `/stop`, `/new` és társai a fő ágens Gromzo-beszélgetéséből, modellkör nélkül: az út, az eltérések, ki küldhet (angolul) |
| [Meta Graph olvasó](meta-graph-olvasas.md) | Csak olvasó Facebook/Instagram Graph-hívások egy paranccsal: kizárólag GET, a token a store-ból, közös hívásszám-szünet ([EN](en/meta-graph-read.md)) |
| [Hook-metaadatok és env-kapcsolók](hook-metaadatok.md) | Oldalfájl a settings.json hookjai mellett: a CI megfogja a csendes hook-átírást, átrendezést és a hiányzó szkriptet; naplózó hook env-ből kikapcsolható, kapu soha ([EN](en/hook-metadata.md)) |
| [Nehéz-feladat kapu](heavy-job-gate.md) | Egyszerre egy nehéz feladat (render, teljes tesztsor, build) érkezési sorrendben, memória-padló és saját cgroup-memóriakeret; opt-in, csak Linuxon |
| [Egyedi dashboard-téma](egyedi-tema.md) | Opcionális harmadik téma a témaváltóban egyetlen telepítés-helyi fájlból (`store/custom-theme.css`); a fájl nélkül semmi nem változik ([EN](en/custom-theme.md)) |
| [macOS: Spotlight és a System Data](macos-spotlight.md) | Ha a „System Data” nő: a Spotlight-index a sok napló/jsonl/sqlite írástól; ellenőrzés, javítás a Keresési adatvédelem listával |

*A dokumentáció él; javításokat/bővítéseket szívesen fogadunk.*

<!-- DOC_STATS_START -->
## Auto-generált projekt-statisztika

_Ezt a blokkot a `node scripts/docs-drift.mjs --write` frissíti; a `--check` (doctor.sh, CI) elbukik, ha elavult. Kézzel ne szerkeszd. Csak követett fájlokból számol (az `agents/` és a `.mcp.json` host-lokális, ezért nincs itt)._

- Route-modulok (`src/web/routes/*.ts`): **76**, egyedi `/api/...` útvonal-literál bennük: **238**
- Claude Code hookok (`.claude/settings.json`): **8** esemény, **69** bejegyzés, **34** szkript a `scripts/hooks/` alatt
- Seed ütemezett feladatok (`scheduled-tasks/`): **8** -- dream-engine, heti-mentes-kulso, ledger-live-drain, memoria-heartbeat, memoria-konzisztencia, napi-mentes, reggeli-napindito, usage-collect
- Git-hook telepítők (`scripts/install-*-hook.sh`): **10** -- channel-image, commit-identity, git-guard, hook-proof, prod-tree-guard, review-gate, secret-gate, slack-progress, telegram-image, telegram-progress
- Dokumentációs lapok a `docs/` alatt: **84**, ebből a fenti táblázat linkel **30**

### Lapok, amiket a fenti táblázat még nem sorol be

- [MIGRATION](MIGRATION.md)
- [agens-azonositas-api](agens-azonositas-api.md)
- [agent-browser](agent-browser.md)
- [agent-budgets](agent-budgets.md)
- [agent-send-exceptions](agent-send-exceptions.md)
- [agent-state-observer](agent-state-observer.md)
- [archivalt-kartyak](archivalt-kartyak.md)
- [board-access](board-access.md)
- [channel-reply-guard](channel-reply-guard.md)
- [computer-use-access](computer-use-access.md)
- [config-reference](config-reference.md)
- [conversation-continuity](conversation-continuity.md)
- [credential-gate](credential-gate.md)
- [db-write-gate](db-write-gate.md)
- [delivery-progress-guard](delivery-progress-guard.md)
- [destruktiv-kapu-hamis-pozitiv-meres](destruktiv-kapu-hamis-pozitiv-meres.md)
- [disk-modal-guards](disk-modal-guards.md)
- [docker](docker.md)
- [download-exec-gate](download-exec-gate.md)
- [external-skill-catalog](external-skill-catalog.md)
- [flotta-migracio](flotta-migracio.md)
- [google-calendar-drive-service-account](google-calendar-drive-service-account.md)
- [google-docs](google-docs.md)
- [graph-mail-delta](graph-mail-delta.md)
- [graph-office-convert](graph-office-convert.md)
- [http-probe](http-probe.md)
- [ideabox](ideabox.md)
- [inbox-delivery-receipts](inbox-delivery-receipts.md)
- [install-non-interactive](install-non-interactive.md)
- [inter-agent-send-reliability](inter-agent-send-reliability.md)
- [kutatas](kutatas.md)
- [mcp-list-channel-plugin](mcp-list-channel-plugin.md)
- [memoria-szuro-hamis-pozitiv-negativ-meres](memoria-szuro-hamis-pozitiv-negativ-meres.md)
- [mobil-dashboard](mobil-dashboard.md)
- [munkamodszer](munkamodszer.md)
- [naplo-audit](naplo-audit.md)
- [onboarding-uj-asszisztens](onboarding-uj-asszisztens.md)
- [outgoing-copy-gate](outgoing-copy-gate.md)
- [quota-notice](quota-notice.md)
- [scheduled-tasks](scheduled-tasks.md)
- [security-hardening](security-hardening.md)
- [sender-role-gate](sender-role-gate.md)
- [skills-git-forras](skills-git-forras.md)
- [slack-progress-indicator](slack-progress-indicator.md)
- [telegram-live-progress](telegram-live-progress.md)
- [telegram-permission-approvers](telegram-permission-approvers.md)
- [telegram-progress-indicator](telegram-progress-indicator.md)
- [telegram-reaction](telegram-reaction.md)
- [telegram-reply-enforcement-2026-08-02](telegram-reply-enforcement-2026-08-02.md)
- [test-affected](test-affected.md)
- [tippek-trukkok](tippek-trukkok.md)
- [token-usage](token-usage.md)
- [upstream-ledger](upstream-ledger.md)
- [uptime-monitor](uptime-monitor.md)

<!-- DOC_STATS_END -->
