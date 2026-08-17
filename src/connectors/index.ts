import { config } from "../config.js";

/** A connector is just somewhere to send the brief. The loop doesn't care where. */
export interface Notifier {
  name: string;
  send(title: string, body: string): Promise<void>;
}

class ConsoleNotifier implements Notifier {
  name = "console";
  async send(title: string, body: string): Promise<void> {
    console.log("\n" + "─".repeat(60));
    console.log(title + "\n");
    console.log(body);
    console.log("─".repeat(60) + "\n");
  }
}

/** ntfy.sh — push to your phone, no account, nothing banned. Title goes in the header,
 *  the brief is the body. Tap the notification to open the app; topics are public URLs. */
class NtfyNotifier implements Notifier {
  name = "ntfy";
  constructor(private server: string, private topic: string) {}
  async send(title: string, body: string): Promise<void> {
    // HTTP headers must be ASCII — strip emoji from the title (keep them in the body).
    const safeTitle = title.replace(/[^\x20-\x7E]/g, "").trim() || "Pulse";
    const res = await fetch(`${this.server}/${this.topic}`, {
      method: "POST",
      headers: { Title: safeTitle, Tags: "rocket", Priority: "default" },
      body,
    });
    if (!res.ok) console.error(`  ! ntfy send failed: ${res.status} ${await res.text()}`);
  }
}

class TelegramNotifier implements Notifier {
  name = "telegram";
  constructor(private token: string, private chatId: string) {}
  async send(title: string, body: string): Promise<void> {
    const res = await fetch(`https://api.telegram.org/bot${this.token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: this.chatId, text: `${title}\n\n${body}` }),
    });
    if (!res.ok) console.error(`  ! telegram send failed: ${res.status} ${await res.text()}`);
  }
}

/** It comes to YOU. ntfy if configured, then Telegram, else your console. */
export function buildNotifier(): Notifier {
  if (config.hasNtfy) return new NtfyNotifier(config.ntfy.server, config.ntfy.topic);
  if (config.hasTelegram) return new TelegramNotifier(config.telegram.botToken, config.telegram.chatId);
  return new ConsoleNotifier();
}
