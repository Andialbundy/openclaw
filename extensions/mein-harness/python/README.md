# Python-Services für mein-harness

Dieses Verzeichnis enthält die Python-Seite des Trading Harness (Freqtrade + aiomql).

## Freqtrade (Crypto, Phase 1)

### 1. Installieren

```bash
cd python/freqtrade
pip install -r requirements.txt
```

### 2. Config generieren

```bash
cp config.json.template ~/freqtrade/config.json
freqtrade new-config -c ~/freqtrade/config.json
```

API-Keys für Binance in `~/freqtrade/config.json` eintragen (oder Umgebungsvariablen nutzen).
Für Paper Trading reicht `dry_run: true` — keine echten Keys nötig.

### 3. Strategie kopieren

```bash
mkdir -p ~/freqtrade/user_data/strategies
cp strategies/FreqAIHybridStrategy.py ~/freqtrade/user_data/strategies/
```

### 4. Freqtrade mit REST API starten

```bash
cd ~/freqtrade
freqtrade trade -c config.json --strategy FreqAIHybridStrategy --api-server
```

Die REST API läuft dann auf `http://127.0.0.1:8081` und wird vom Harness (`FreqtradeClient`) angesprochen.

### 5. OpenClaw Agent einrichten

In der OpenClaw Agent-Konfig (`~/.openclaw/agents/<agentId>/agent/openclaw.json`):

```json
{
  "provider": "trading",
  "harness": "mein-harness",
  "config": {
    "freqtrade": {
      "enabled": true,
      "configPath": "~/freqtrade/config.json",
      "strategy": "FreqAIHybridStrategy",
      "dataDir": "~/freqtrade/data",
      "exchange": "binance",
      "stakeCurrency": "USDT",
      "symbols": ["BTC/USDT:USDT", "ETH/USDT:USDT", "SOL/USDT:USDT", "BNB/USDT:USDT"],
      "timeframes": ["15m", "1h", "4h"],
      "dryRun": true,
      "apiServer": {
        "enabled": true,
        "listenIp": "127.0.0.1",
        "port": 8081
      }
    }
  }
}
```

### 6. Credentials

`~/.openclaw/credentials/trading.json` (chmod 600):

```json
{
  "telegram": {
    "botToken": "123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11",
    "chatId": "-1001234567890"
  },
  "binance": {
    "apiKey": "...",
    "secret": "...",
    "testnet": false
  },
  "obsidian": {
    "apiKey": "...",
    "host": "100.110.194.122:27123"
  }
}
```

`testnet: true` für Paper Trading auf Binance Testnet.

### 7. Ersten Lauf starten

OpenClaw Agent mit dem `trading`-Provider starten. Der Harness scannt alle 15 Minuten,
prüft das Unified-Risk-Limit und führt Trades nur aus, wenn `dryRun: true` (kein echtes Geld).

## aiomql (Forex/MT5, Phase 2)

Siehe `PLAN.md` — erfordert MT5 Terminal auf dem Vault-Host (`100.110.194.122`) und einen
laufenden aiomql FastAPI Service (Port 8082).
