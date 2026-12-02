/**
 * Credentials Loader for OpenClaw Trading Harness
 * Loads API keys and secrets from secure location
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

export interface TradingCredentials {
  freqtrade?: {
    configPath: string;
    apiUrl: string;
    apiKey: string;
    apiSecret: string;
  };
  binance?: {
    apiKey: string;
    secret: string;
    testnet: boolean;
  };
  bybit?: {
    apiKey: string;
    secret: string;
    testnet: boolean;
  };
  telegram?: {
    botToken: string;
    chatId: string;
  };
  openai?: {
    apiKey: string;
  };
  obsidian?: {
    apiKey: string;
    host: string;
  };
  aiomql?: {
    mt5Password: string;
  };
}

let cachedCredentials: TradingCredentials = {};

export function loadCredentials(): TradingCredentials {
  if (Object.keys(cachedCredentials).length > 0) {
    return cachedCredentials;
  }

  try {
    const credentialsPath = join(homedir(), ".openclaw", "credentials", "trading.json");
    
    if (!existsSync(credentialsPath)) {
      console.warn("[credentials] Trading credentials file not found:", credentialsPath);
      return {};
    }

    const content = readFileSync(credentialsPath, "utf-8");
    cachedCredentials = JSON.parse(content);
    
    console.log("[credentials] Loaded trading credentials");
    return cachedCredentials;
  } catch (err) {
    console.error("[credentials] Failed to load credentials:", err);
    return {};
  }
}

export function getCredential<K extends keyof TradingCredentials>(key: K): TradingCredentials[K] | undefined {
  const creds = loadCredentials();
  return creds[key];
}

export function requireCredential<K extends keyof TradingCredentials>(key: K): TradingCredentials[K] {
  const value = getCredential(key);
  if (!value) {
    throw new Error(`Required credential missing: ${key}`);
  }
  return value;
}

export function clearCache(): void {
  cachedCredentials = {};
}