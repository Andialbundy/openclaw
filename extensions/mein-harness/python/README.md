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

Erfordert MT5 Terminal auf dem Vault-Host (`100.110.194.122`) und einen
laufenden aiomql FastAPI Service (Port 8082).

### 1. Installieren (auf dem Vault-Host)

```bash
cd python/aiomql
pip install -r requirements.txt
```

### 2. Config generieren

```bash
cp config.yaml.template config.yaml
# AIOMQL_MT5_PASSWORD in .env oder Umgebungsvariablen setzen
```

### 3. Service starten

```bash
cd python/aiomql
python aiomql_service.py
```

Der FastAPI-Service läuft dann auf `http://0.0.0.0:8082` und wird vom Harness
(`AiomqlClient`) angesprochen. Endpunkte: `/health`, `/status`, `/scan`, `/order`,
`/positions`, `/account`, `/risk/metrics`, `/strategies`.

### 4. OpenClaw Agent einrichten

In der OpenClaw Agent-Konfig (`~/.openclaw/agents/<agentId>/agent/openclaw.json`):

```json
{
  "provider": "trading",
  "harness": "mein-harness",
  "config": {
    "aiomql": {
      "enabled": true,
      "host": "100.110.194.122",
      "port": 8082,
      "symbols": ["EURUSD", "GBPUSD", "XAUUSD", "US30", "GER40"],
      "timeframes": ["M15", "H1", "H4"],
      "strategies": ["TrendFollow", "Breakout", "MeanReversion"]
    }
  }
}
```

### 5. Credentials

`~/.openclaw/credentials/trading.json` erweitern um:

```json
{
  "aiomql": {
    "mt5Password": "...",
    "mt5Account": 12345678,
    "mt5Server": "ICMarkets-Demo"
  }
}
```

MT5 muss auf dem Vault-Host laufen (ICMarkets-Demo oder eigener Server). Der Harness
scannt Forex-Märkte, prüft das Unified-Risk-Limit und führt Trades nur aus, wenn
`dryRun`-ähnliche Sicherheiten aktiv sind (MT5 Demo-Konto empfohlen).

### 6. Strategien

- **TrendFollow** (M15): EMA 9/21 Crossover + ADX > 20 + RSI-Filter
- **Breakout** (H1): Donchian Channel 20 + Volume-Bestätigung
- **MeanReversion** (M15): Bollinger Bands + RSI < 30 / > 70 + VWAP

Alle Strategien sind in `python/aiomql/strategies/` und über `STRATEGY_REGISTRY`
im Service registrierbar.
