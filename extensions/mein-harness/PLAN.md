# Hybrid Trading Analysis Harness — Phase 1 Implementation Plan

## Ziel
Ein **OpenClaw Agent Harness**, der **zwei Trading-Engines** orchestriert:
1. **Freqtrade** — Crypto (Spot + Futures, 150+ Exchanges via CCXT, FreqAI ML, Hyperopt)
2. **aiomql** — MT5 / Forex / CFDs / Gold / Indices (Async Python, MetaBackTester, Multi-Strategy)

Beide Engines laufen als **Sub-Prozesse / Services**, der Harness stellt **unified Risk + Portfolio Management** + **LLM Analysis** + **Reporting (Telegram + Obsidian)** bereit.

---

## Architektur

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         OpenClaw Gateway (neuralnode)                       │
│  ┌───────────────────────────────────────────────────────────────────────┐  │
│  │                    Trading Harness (mein-harness)                     │  │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌───────────┐ │  │
│  │  │ Freqtrade    │  │ aiomql       │  │ Unified Risk │  │ Channels  │ │  │
│  │  │ (Crypto)     │  │ (MT5/Forex)  │  │ Portfolio    │  │ Telegram  │ │  │
│  │  │              │  │              │  │ Manager      │  │ Obsidian  │ │  │
│  │  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘  └─────┬─────┘ │  │
│  └─────────┼─────────────────┼──────────────────┼────────────────┼───────┘  │
│            │                 │                  │                │          │
│            ▼                 ▼                  ▼                ▼          │
│  ┌─────────────────────────────────────────────────────────────────────┐   │
│  │              Shared Client Layer (TypeScript + Python Bridge)       │   │
│  │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌──────────────┐  │   │
│  │  │ Freqtrade   │ │ aiomql      │ │ CCXT        │ │ Telegram/    │  │   │
│  │  │ REST/CLI    │ │ Python API  │ │ Direct      │ │ Obsidian MCP │  │   │
│  │  └─────────────┘ └─────────────┘ └─────────────┘ └──────────────┘  │   │
│  └─────────────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────┘
                              │
          ┌───────────────────┼───────────────────┐
          ▼                   ▼                   ▼
┌─────────────────┐ ┌─────────────────┐ ┌─────────────────┐
│  FREQTRADE      │ │  AIOMQL         │ │  EXTERNAL       │
│  (Crypto)       │ │  (MT5/Forex)    │ │  (Future)       │
│                 │ │                 │ │                 │
│ • 150+ Exchanges│ │ • MT5 Terminal  │ │ • IBKR          │
│ • Spot + Futures│ │ • CFDs, Forex   │ │ • CQG/          │
│ • FreqAI (ML)   │ │ • Gold, Indices │ │   Rithmic       │
│ • Hyperopt      │ │ • Async Python  │ │                 │
│ • Telegram/UI   │ │ • Backtest+Live │ │                 │
└─────────────────┘ └─────────────────┘ └─────────────────┘
```

---

## Komponenten-Übersicht

| Komponente | Technologie | Laufort | Kommunikation |
|------------|-------------|---------|---------------|
| **OpenClaw Harness** | TypeScript (mein-harness) | neuralnode (Container) | In-Process |
| **Freqtrade** | Python (Subprocess/REST) | neuralnode (neben Container) | HTTP/CLI |
| **aiomql** | Python (Embedded/Subprocess) | Vault-Host (MT5 Terminal) | HTTP/WS Bridge |
| **Unified Risk** | TypeScript (im Harness) | neuralnode | In-Process |
| **Telegram** | Bot API | neuralnode | HTTPS |
| **Obsidian** | REST API (MCP) | Vault-Host (ml30-vault) | HTTPS via Tailscale |

---

## Implementierungs-Schritte

### 1. Config & Secrets (Tag 1)

**Dateien:**
- `~/.openclaw/agents/trading-agent/agent/openclaw.json` — Agent Config
- `~/.openclaw/credentials/trading.json` — API Keys

**Agent Config (openclaw.json):**
```json
{
  "provider": "openai",
  "model": "gpt-4o",
  "authProfile": "trading-openai",
  "harness": "mein-harness",
  "config": {
    "freqtrade": {
      "enabled": true,
      "configPath": "~/freqtrade/config.json",
      "strategy": "FreqAIHybridStrategy",
      "dataDir": "~/freqtrade/data",
      "exchange": "binance",
      "stakeCurrency": "USDT",
      "symbols": ["BTC/USDT", "ETH/USDT", "SOL/USDT", "BNB/USDT"],
      "timeframes": ["15m", "1h", "4h"],
      "dryRun": true,
      "apiServer": { "enabled": true, "listenIp": "127.0.0.1", "port": 8081 }
    },
    "aiomql": {
      "enabled": true,
      "host": "100.110.194.122",  // Vault-Host (ml30-vault)
      "port": 8082,
      "mt5Path": "C:/Program Files/MetaTrader 5/terminal64.exe",
      "account": 12345678,
      "password": "${AIOMQL_MT5_PASSWORD}",
      "server": "ICMarkets-Demo",
      "symbols": ["EURUSD", "GBPUSD", "XAUUSD", "US30", "GER40"],
      "timeframes": ["M15", "H1", "H4"],
      "strategies": ["TrendFollow", "Breakout", "MeanReversion"]
    },
    "unifiedRisk": {
      "maxTotalExposurePct": 10,
      "maxCryptoExposurePct": 7,
      "maxForexExposurePct": 5,
      "maxDailyDrawdownPct": 3,
      "maxDrawdownPct": 8,
      "maxOpenPositions": 15,
      "positionSizing": "kelly",
      "correlationFilter": true
    },
    "telegram": {
      "chatId": "-1001234567890",
      "reportIntervalMin": 30,
      "alertOnTrade": true
    },
    "obsidian": {
      "vaultPath": "Homelab/Rechner/trading-system.md",
      "logTrades": true,
      "logAnalysis": true
    }
  }
}
```

### 2. Shared Client Layer (Tag 2-3)

**TypeScript (im Harness):**
- `FreqtradeClient` — REST API + CLI Wrapper
- `AiomqlClient` — HTTP Bridge zu Python Service
- `UnifiedRiskManager` — Portfolio-Level Risk
- `TelegramClient` — Bot API
- `ObsidianClient` — MCP/REST

**Python Services (Separate Prozesse):**

**Freqtrade Service** (`~/freqtrade/`):
```bash
# Install
pip install freqtrade[ai]  # inkl. FreqAI

# Config generieren
freqtrade new-config -c config.json

# Strategy: FreqAIHybridStrategy (custom, siehe unten)
# REST API: freqtrade trade -c config.json --api-server
```

**aiomql Service** (auf Vault-Host, wo MT5 läuft):
```python
# aiomql_service.py
from aiomql import MetaTrader, Bot, Strategy, Session
from fastapi import FastAPI
import uvicorn

app = FastAPI()
mt5 = MetaTrader()

# Strategy Klassen registrieren
# REST Endpoints für Harness: /scan, /positions, /execute, /risk
```

### 3. Tools Definition (`src/tools/`) (Tag 3-4)

| Tool | Engine | Beschreibung |
|------|--------|--------------|
| `get_market_data_crypto` | Freqtrade/CCXT | OHLCV, Orderbook, Funding Rates |
| `get_market_data_forex` | aiomql | MT5 Rates, Ticks, Spread |
| `get_positions_all` | Both | Aggregierte Positionen |
| `get_balance_all` | Both | Aggregierte Balances |
| `analyze_setup_crypto` | LLM + Freqtrade | Setup Bewertung + FreqAI Signals |
| `analyze_setup_forex` | LLM + aiomql | Setup Bewertung + Indicators |
| `check_risk_unified` | Risk Manager | Portfolio Risk Metrics |
| `execute_trade_crypto` | Freqtrade | Order via REST/CLI |
| `execute_trade_forex` | aiomql | Order via MT5 |
| `close_position` | Both | Position schließen |
| `send_telegram` | — | Message an HQ |
| `log_to_obsidian` | — | Trade/Analysis in Vault |

### 4. Strategies (Python Side)

**Freqtrade: `FreqAIHybridStrategy.py`**
```python
# Kombiniert klassische Indikatoren + FreqAI ML Predictions
# LLM kann Parameter zur Runtime beeinflussen via Config Update
```

**aiomql: Strategy Classes**
```python
# TrendFollow, Breakout, MeanReversion
# Alle erben von aiomql.Strategy
# Parameter via Config injizierbar
```

### 5. Run Attempt Logic (`src/run-attempt.ts`) (Tag 4-5)

**Main Loop (alle 5-15 Min):**
```
1. Load Config + State
2. PARALLEL:
   a. Crypto Scan (Freqtrade) → alle Symbols/Timeframes
   b. Forex Scan (aiomql) → alle Symbols/Timeframes
3. Für jedes Signal (Crypto + Forex):
   a. Indicators + ML Signals sammeln
   b. LLM Prompt: "Bewerte {asset} {type} Setup: {data}"
   c. LLM Output: {action, confidence, reasoning, risk, size}
   d. Unified Risk Check → Position Sizing + Correlation
   e. Wenn Action != HOLD & Confidence > Threshold & Risk OK:
      - execute_trade_{crypto|forex}()
      - send_telegram()
      - log_to_obsidian()
4. Portfolio Risk Check (alle 30 Min)
5. Daily Summary → Telegram + Obsidian
```

### 6. Side Questions (`src/side-question.ts`) (Tag 5)

**Crypto:**
- "Warum BTC Long?" → Zeigt FreqAI Prediction + Indikatoren
- "Was ist dein Risk auf ETH?" → Position Size + SL/TP

**Forex:**
- "Warum EURUSD Short?" → aiomql Strategy Logic + MT5 Data
- "Wie ist der Spread auf XAUUSD?" → Live MT5 Data

**Portfolio:**
- "Gesamt Exposure?" → Unified Risk Metrics
- "Correlation BTC vs ETH?" → Correlation Matrix

### 7. Compaction (`src/compact.ts`) (Tag 5)

- Session Transcript: Nur Trades + Decisions + Risk Events behalten
- Context Engine: `bootstrap`, `assemble-before-prompt`, `after-turn`, `compact`

### 8. Tests (Tag 6)

- Unit: Risk Calc, Position Sizing, Prompt Building
- Integration: Mock Freqtrade/aiomql/Telegram → E2E
- Paper Trading: 2 Wochen (dryRun=true + MT5 Demo)

---

## Datei-Struktur (Final)

```
extensions/mein-harness/
├── package.json
├── openclaw.plugin.json
├── tsconfig.json
├── PLAN.md
├── src/
│   ├── index.ts                    ← Plugin Entry
│   ├── harness.ts                  ← Factory + Supports
│   ├── run-attempt.ts              ← Main Loop (Orchestrator)
│   ├── side-question.ts            ← Follow-ups
│   ├── compact.ts                  ← Compaction
│   ├── session-binding.ts          ← Cleanup
│   ├── shared-client.ts            ← Base Classes
│   ├── clients/
│   │   ├── freqtrade-client.ts     ← REST/CLI
│   │   ├── aiomql-client.ts        ← HTTP Bridge
│   │   ├── ccxt-client.ts          ← Direct CCXT
│   │   ├── telegram-client.ts
│   │   └── obsidian-client.ts
│   ├── tools/
│   │   ├── index.ts                ← Tool Catalog Export
│   │   ├── market-data-crypto.ts
│   │   ├── market-data-forex.ts
│   │   ├── positions.ts
│   │   ├── analyze-setup-crypto.ts
│   │   ├── analyze-setup-forex.ts
│   │   ├── check-risk.ts
│   │   ├── execute-trade-crypto.ts
│   │   ├── execute-trade-forex.ts
│   │   ├── close-position.ts
│   │   ├── send-telegram.ts
│   │   └── log-obsidian.ts
│   ├── risk/
│   │   ├── unified-manager.ts      ← Portfolio Risk
│   │   ├── calculator.ts
│   │   ├── limits.ts
│   │   └── correlation.ts
│   ├── prompts/
│   │   ├── system-prompt.ts
│   │   ├── analyze-crypto.ts
│   │   ├── analyze-forex.ts
│   │   └── risk-prompt.ts
│   └── harness.test.ts
├── python/
│   ├── freqtrade/
│   │   ├── config.json.template
│   │   ├── strategies/
│   │   │   └── FreqAIHybridStrategy.py
│   │   └── requirements.txt
│   └── aiomql/
│       ├── aiomql_service.py       ← FastAPI Bridge
│       ├── strategies/
│       │   ├── trend_follow.py
│       │   ├── breakout.py
│       │   └── mean_reversion.py
│       ├── config.yaml.template
│       └── requirements.txt
```

---

## Dependencies

**package.json (Extension):**
```json
"dependencies": {
  "@openclaw/plugin-sdk": "workspace:*",
  "ccxt": "^4.3",
  "ws": "^8.18",
  "zod": "^3.23",
  "axios": "^1.7"
},
"devDependencies": {
  "@types/ws": "^8.5",
  "vitest": "^2.1"
}
```

**python/freqtrade/requirements.txt:**
```
freqtrade[ai]>=2024.12
ccxt>=4.3
```

**python/aiomql/requirements.txt:**
```
aiomql>=0.5
fastapi>=0.110
uvicorn>=0.29
pydantic>=2.7
pandas-ta>=0.3
```

---

## Environment / Secrets

```bash
# ~/.openclaw/credentials/trading.json (chmod 600)
{
  "freqtrade": {
    "configPath": "~/freqtrade/config.json",
    "apiUrl": "http://127.0.0.1:8081",
    "apiKey": "...",
    "apiSecret": "..."
  },
  "aiomql": {
    "host": "100.110.194.122",
    "port": 8082,
    "mt5Account": 12345678,
    "mt5Password": "...",
    "mt5Server": "ICMarkets-Demo"
  },
  "binance": { "apiKey": "...", "secret": "...", "testnet": false },
  "bybit": { "apiKey": "...", "secret": "...", "testnet": false },
  "telegram": { "botToken": "...", "chatId": "-100..." },
  "openai": { "apiKey": "..." },
  "obsidian": { "apiKey": "...", "host": "100.110.194.122:27123" }
}
```

---

## Deployment Checklist

### Phase 1: Crypto Only (Freqtrade) — Woche 1-2
- [ ] Freqtrade installieren + Config
- [ ] `FreqAIHybridStrategy` implementieren
- [ ] Harness `FreqtradeClient` + Tools bauen
- [ ] Paper Trading (dryRun=true) — 1 Woche
- [ ] Telegram + Obsidian Integration

### Phase 2: Forex/MT5 (aiomql) — Woche 3
- [ ] aiomql Service auf Vault-Host deployen (MT5 Terminal muss laufen)
- [ ] Strategies: TrendFollow, Breakout, MeanReversion
- [ ] Harness `AiomqlClient` + Tools bauen
- [ ] Paper Trading (MT5 Demo) — 1 Woche

### Phase 3: Unified Risk + Portfolio — Woche 4
- [ ] `UnifiedRiskManager` implementieren
- [ ] Cross-Asset Correlation + Exposure Limits
- [ ] Combined Reporting

### Phase 4: Live — Woche 5+
- [ ] Crypto Live (kleine Positionen)
- [ ] Forex Live (kleine Positionen)
- [ ] Monitoring & Alerting

---

## Risiken & Mitigation

| Risiko | Mitigation |
|--------|------------|
| MT5 Terminal auf Vault-Host down | Health Check + Auto-Restart, Alert |
| Freqtrade/aiomql API Breaking Changes | Version Pinning, Integration Tests |
| Exchange/MT5 API Limits | Rate Limiter, WebSocket Preferred, Cache |
| LLM Halluzination | Structured Output (Zod), Thresholds, Human-in-Loop >$X |
| Network Partition (neuralnode ↔ Vault-Host) | Local State Persist, Circuit Breaker, Queue |
| Correlation Risk (Crypto + Forex) | Unified Risk Manager mit Hard Limits |

---

## Success Metrics (nach 4 Wochen Paper Trading)

- [ ] Crypto Win Rate > 55%, Risk:Reward > 1:1.5
- [ ] Forex Win Rate > 50%, Risk:Reward > 1:1.2
- [ ] Combined Max Drawdown < 5%
- [ ] 0 Critical Bugs (Order Execution, Risk)
- [ ] Daily Telegram Reports, Complete Obsidian Logs
- [ ] Latency: Signal → Order < 2s (Crypto), < 500ms (MT5)

---

## Nächste Phasen (nach Phase 1)

| Phase | Fokus | Timeline |
|-------|-------|----------|
| 2 | Obsidian Knowledge Harness | Monat 2 |
| 3 | Homelab Infra Harness | Monat 2 |
| 4 | Multi-Agent Orchestration | Monat 3+ |
| 5 | Advanced ML (Custom FreqAI Models) | Monat 3+ |
| 6 | Options / Futures Strategies | Monat 4+ |