/**
 * Telegram Client for OpenClaw Trading Harness
 * Sends trade alerts, reports, and receives commands
 */

import axios, { type AxiosInstance } from "axios";

export interface TelegramConfig {
  botToken: string;
  chatId: string;
  apiUrl?: string;
  timeout?: number;
}

export interface TelegramMessage {
  message_id: number;
  from: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  entities?: TelegramEntity[];
}

export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  username?: string;
  language_code?: string;
}

export interface TelegramChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  title?: string;
  username?: string;
}

export interface TelegramEntity {
  type: string;
  offset: number;
  length: number;
  url?: string;
  user?: TelegramUser;
}

export interface SendMessageOptions {
  chat_id?: string;
  text: string;
  parse_mode?: "HTML" | "Markdown" | "MarkdownV2";
  disable_web_page_preview?: boolean;
  disable_notification?: boolean;
  reply_to_message_id?: number;
  reply_markup?: TelegramReplyMarkup;
}

export interface TelegramReplyMarkup {
  inline_keyboard?: TelegramInlineKeyboardButton[][];
  keyboard?: TelegramKeyboardButton[][];
  resize_keyboard?: boolean;
  one_time_keyboard?: boolean;
  selective?: boolean;
}

export interface TelegramInlineKeyboardButton {
  text: string;
  url?: string;
  callback_data?: string;
  switch_inline_query?: string;
  switch_inline_query_current_chat?: string;
}

export interface TelegramKeyboardButton {
  text: string;
  request_contact?: boolean;
  request_location?: boolean;
  request_poll?: { type?: string };
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
  channel_post?: TelegramMessage;
  edited_channel_post?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  inline_message_id?: string;
  chat_instance: string;
  data?: string;
  game_short_name?: string;
}

export class TelegramClient {
  private httpClient: AxiosInstance;
  private config: TelegramConfig;
  private offset = 0;
  private polling = false;
  private pollInterval: NodeJS.Timeout | null = null;
  private messageHandlers: Map<string, (msg: TelegramMessage) => Promise<void>> = new Map();
  private commandHandlers: Map<string, (msg: TelegramMessage, args: string[]) => Promise<void>> = new Map();
  private callbackHandlers: Map<string, (query: TelegramCallbackQuery) => Promise<void>> = new Map();

  constructor(config: TelegramConfig) {
    this.config = {
      apiUrl: `https://api.telegram.org/bot${config.botToken}`,
      timeout: 30000,
      ...config,
    };

    this.httpClient = axios.create({
      baseURL: this.config.apiUrl,
      timeout: this.config.timeout,
      headers: { "Content-Type": "application/json" },
    });
  }

  // =========================================================================
  // BASIC API
  // =========================================================================

  async sendMessage(options: SendMessageOptions): Promise<any> {
    const resp = await this.httpClient.post("sendMessage", {
      chat_id: options.chat_id || this.config.chatId,
      text: options.text,
      parse_mode: options.parse_mode,
      disable_web_page_preview: options.disable_web_page_preview,
      disable_notification: options.disable_notification,
      reply_to_message_id: options.reply_to_message_id,
      reply_markup: options.reply_markup,
    });
    return resp.data.result;
  }

  async editMessageText(
    text: string,
    chatId: string,
    messageId: number,
    parseMode?: "HTML" | "Markdown" | "MarkdownV2",
    replyMarkup?: TelegramReplyMarkup
  ): Promise<any> {
    const resp = await this.httpClient.post("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: parseMode,
      reply_markup: replyMarkup,
    });
    return resp.data.result;
  }

  async deleteMessage(chatId: string, messageId: number): Promise<boolean> {
    const resp = await this.httpClient.post("deleteMessage", {
      chat_id: chatId,
      message_id: messageId,
    });
    return resp.data.result;
  }

  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string,
    showAlert = false
  ): Promise<boolean> {
    const resp = await this.httpClient.post("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      text,
      show_alert: showAlert,
    });
    return resp.data.result;
  }

  async getMe(): Promise<any> {
    const resp = await this.httpClient.get("getMe");
    return resp.data.result;
  }

  // =========================================================================
  // TRADING-SPECIFIC MESSAGES
  // =========================================================================

  async sendTradeAlert(trade: {
    symbol: string;
    side: "buy" | "sell";
    volume: number;
    price: number;
    sl?: number;
    tp?: number;
    strategy: string;
    confidence: number;
    exchange: "crypto" | "forex";
  }): Promise<any> {
    const emoji = trade.side === "buy" ? "🟢" : "🔴";
    const exchangeEmoji = trade.exchange === "crypto" ? "₿" : "💱";
    
    const text = [
      `${emoji} <b>TRADE EXECUTED</b> ${exchangeEmoji}`,
      "",
      `<b>Symbol:</b> ${trade.symbol}`,
      `<b>Side:</b> ${trade.side.toUpperCase()}`,
      `<b>Volume:</b> ${trade.volume}`,
      `<b>Price:</b> ${trade.price}`,
      trade.sl ? `<b>SL:</b> ${trade.sl}` : "",
      trade.tp ? `<b>TP:</b> ${trade.tp}` : "",
      "",
      `<b>Strategy:</b> ${trade.strategy}`,
      `<b>Confidence:</b> ${(trade.confidence * 100).toFixed(1)}%`,
      `<b>Time:</b> ${new Date().toISOString()}`,
    ].filter(Boolean).join("\n");

    return this.sendMessage({
      text,
      parse_mode: "HTML",
    });
  }

  async sendPositionUpdate(position: {
    symbol: string;
    side: "long" | "short";
    volume: number;
    entryPrice: number;
    currentPrice: number;
    unrealizedPnl: number;
    unrealizedPnlPct: number;
    sl?: number;
    tp?: number;
  }): Promise<any> {
    const pnlEmoji = position.unrealizedPnl >= 0 ? "🟢" : "🔴";
    const sideEmoji = position.side === "long" ? "📈" : "📉";
    
    const text = [
      `${pnlEmoji} <b>POSITION UPDATE</b> ${sideEmoji}`,
      "",
      `<b>Symbol:</b> ${position.symbol}`,
      `<b>Side:</b> ${position.side.toUpperCase()}`,
      `<b>Volume:</b> ${position.volume}`,
      `<b>Entry:</b> ${position.entryPrice}`,
      `<b>Current:</b> ${position.currentPrice}`,
      `<b>PnL:</b> ${position.unrealizedPnl.toFixed(2)} (${position.unrealizedPnlPct.toFixed(2)}%)`,
      position.sl ? `<b>SL:</b> ${position.sl}` : "",
      position.tp ? `<b>TP:</b> ${position.tp}` : "",
    ].filter(Boolean).join("\n");

    return this.sendMessage({
      text,
      parse_mode: "HTML",
    });
  }

  async sendDailyReport(report: {
    date: string;
    crypto: { trades: number; pnl: number; winRate: number };
    forex: { trades: number; pnl: number; winRate: number };
    totalPnl: number;
    openPositions: number;
    maxDrawdown: number;
  }): Promise<any> {
    const pnlEmoji = report.totalPnl >= 0 ? "🟢" : "🔴";
    
    const text = [
      `${pnlEmoji} <b>DAILY TRADING REPORT</b> 📊`,
      `<b>Date:</b> ${report.date}`,
      "",
      `<b>📈 CRYPTO (Freqtrade)</b>`,
      `  Trades: ${report.crypto.trades}`,
      `  PnL: ${report.crypto.pnl.toFixed(2)} USDT`,
      `  Win Rate: ${report.crypto.winRate.toFixed(1)}%`,
      "",
      `<b>💱 FOREX (aiomql)</b>`,
      `  Trades: ${report.forex.trades}`,
      `  PnL: ${report.forex.pnl.toFixed(2)} USD`,
      `  Win Rate: ${report.forex.winRate.toFixed(1)}%`,
      "",
      `<b>📊 TOTAL</b>`,
      `  PnL: ${report.totalPnl.toFixed(2)}`,
      `  Open Positions: ${report.openPositions}`,
      `  Max Drawdown: ${report.maxDrawdown.toFixed(2)}%`,
    ].join("\n");

    return this.sendMessage({
      text,
      parse_mode: "HTML",
    });
  }

  async sendRiskAlert(alert: {
    type: "drawdown" | "exposure" | "correlation" | "margin";
    message: string;
    severity: "warning" | "critical";
    value: number;
    threshold: number;
  }): Promise<any> {
    const emoji = alert.severity === "critical" ? "🚨" : "⚠️";
    const typeLabels = {
      drawdown: "Drawdown",
      exposure: "Exposure",
      correlation: "Correlation",
      margin: "Margin",
    };

    const text = [
      `${emoji} <b>RISK ALERT: ${typeLabels[alert.type].toUpperCase()}</b>`,
      "",
      `<b>Severity:</b> ${alert.severity.toUpperCase()}`,
      `<b>Message:</b> ${alert.message}`,
      `<b>Current:</b> ${alert.value.toFixed(2)}`,
      `<b>Threshold:</b> ${alert.threshold.toFixed(2)}`,
      `<b>Time:</b> ${new Date().toISOString()}`,
    ].join("\n");

    return this.sendMessage({
      text,
      parse_mode: "HTML",
      disable_notification: alert.severity !== "critical",
    });
  }

  async sendSystemAlert(message: string, severity: "info" | "warning" | "error" = "info"): Promise<any> {
    const emojis = { info: "ℹ️", warning: "⚠️", error: "❌" };
    const text = `${emojis[severity]} <b>SYSTEM</b>\n\n${message}\n\n${new Date().toISOString()}`;
    
    return this.sendMessage({
      text,
      parse_mode: "HTML",
    });
  }

  // =========================================================================
  // POLLING / COMMAND HANDLING
  // =========================================================================

  onCommand(command: string, handler: (msg: TelegramMessage, args: string[]) => Promise<void>): void {
    this.commandHandlers.set(command.toLowerCase(), handler);
  }

  onMessage(pattern: string, handler: (msg: TelegramMessage) => Promise<void>): void {
    this.messageHandlers.set(pattern, handler);
  }

  onCallbackQuery(data: string, handler: (query: TelegramCallbackQuery) => Promise<void>): void {
    this.callbackHandlers.set(data, handler);
  }

  startPolling(intervalMs = 1000): void {
    if (this.polling) return;
    this.polling = true;
    this.pollInterval = setInterval(() => this.poll(), intervalMs);
    this.poll(); // Initial poll
  }

  stopPolling(): void {
    this.polling = false;
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  private async poll(): Promise<void> {
    try {
      const resp = await this.httpClient.get("getUpdates", {
        params: { offset: this.offset + 1, timeout: 30, allowed_updates: ["message", "callback_query"] },
      });

      for (const update of resp.data.result) {
        this.offset = update.update_id;
        await this.handleUpdate(update);
      }
    } catch (err) {
      console.error("[Telegram] Poll error:", err);
    }
  }

  private async handleUpdate(update: TelegramUpdate): Promise<void> {
    if (update.message) {
      await this.handleMessage(update.message);
    }
    if (update.callback_query) {
      await this.handleCallbackQuery(update.callback_query);
    }
  }

  private async handleMessage(msg: TelegramMessage): Promise<void> {
    if (!msg.text) return;

    // Check commands
    const commandMatch = msg.text.match(/^\/(\w+)(?:\s+(.+))?$/);
    if (commandMatch) {
      const [, command, argsStr] = commandMatch;
      const args = argsStr ? argsStr.split(/\s+/).filter(Boolean) : [];
      const handler = this.commandHandlers.get(command.toLowerCase());
      if (handler) {
        await handler(msg, args);
        return;
      }
    }

    // Check pattern handlers
    for (const [pattern, handler] of this.messageHandlers) {
      if (msg.text.includes(pattern) || new RegExp(pattern).test(msg.text)) {
        await handler(msg);
        break;
      }
    }
  }

  private async handleCallbackQuery(query: TelegramCallbackQuery): Promise<void> {
    if (!query.data) return;
    
    const handler = this.callbackHandlers.get(query.data);
    if (handler) {
      await handler(query);
    }
    
    // Always answer callback query
    await this.answerCallbackQuery(query.id);
  }

  // =========================================================================
  // KEYBOARDS
  // =========================================================================

  static createInlineKeyboard(buttons: { text: string; callback_data: string }[][]): TelegramReplyMarkup {
    return {
      inline_keyboard: buttons.map(row => 
        row.map(btn => ({ text: btn.text, callback_data: btn.callback_data }))
      ),
    };
  }

  static createMainMenu(): TelegramReplyMarkup {
    return TelegramClient.createInlineKeyboard([
      [{ text: "📊 Positions", callback_data: "positions" }, { text: "📈 Performance", callback_data: "performance" }],
      [{ text: "⚙️ Settings", callback_data: "settings" }, { text: "🛑 Stop All", callback_data: "stop_all" }],
      [{ text: "📋 Report", callback_data: "report" }, { text: "🔄 Refresh", callback_data: "refresh" }],
    ]);
  }

  static createPositionKeyboard(symbol: string): TelegramReplyMarkup {
    return TelegramClient.createInlineKeyboard([
      [{ text: "🔴 Close", callback_data: `close_${symbol}` }, { text: "✏️ Modify SL/TP", callback_data: `modify_${symbol}` }],
      [{ text: "📊 Details", callback_data: `details_${symbol}` }, { text: "⬅️ Back", callback_data: "positions" }],
    ]);
  }
}

// Factory
export function createTelegramClient(config: TelegramConfig): TelegramClient {
  return new TelegramClient(config);
}