import type { ServerConfig } from "../config.ts";
import { maskEmail, maskPhone, type Logger } from "../util/logger.ts";

/**
 * Delivery transports behind interfaces. Dev implementations print to the log (addresses masked);
 * production uses a webhook bridge (POST JSON with a bearer token) to the mail/SMS/push provider.
 */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** For dev transports / tests only: structured data such as a one-time code. */
  meta?: Record<string, string>;
}
export interface Mailer {
  send(msg: MailMessage): Promise<void>;
}

export interface SmsMessage {
  to: string;
  text: string;
  meta?: Record<string, string>;
}
export interface SmsSender {
  send(msg: SmsMessage): Promise<void>;
}

export interface PushMessage {
  tokens: { token: string; platform: string }[];
  title: string;
  body: string;
  link?: string;
}
export interface PushSender {
  send(msg: PushMessage): Promise<void>;
}

async function postJson(url: string, token: string | undefined, body: unknown): Promise<void> {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`webhook responded ${r.status}`);
}

/** Dev mailer: logs subject + body with the address masked. One-time codes appear in the body (dev only). */
export class ConsoleMailer implements Mailer {
  constructor(private readonly log: Logger) {}
  async send(m: MailMessage) {
    this.log.info("mail (console transport)", { to: maskEmail(m.to), subject: m.subject, text: m.text });
  }
}

export class WebhookMailer implements Mailer {
  constructor(
    private readonly url: string,
    private readonly token: string | undefined,
    private readonly from: string,
  ) {}
  send(m: MailMessage) {
    return postJson(this.url, this.token, { from: this.from, to: m.to, subject: m.subject, text: m.text });
  }
}

export class ConsoleSms implements SmsSender {
  constructor(private readonly log: Logger) {}
  async send(m: SmsMessage) {
    this.log.info("sms (console transport)", { to: maskPhone(m.to), text: m.text });
  }
}

export class WebhookSms implements SmsSender {
  constructor(
    private readonly url: string,
    private readonly token: string | undefined,
  ) {}
  send(m: SmsMessage) {
    return postJson(this.url, this.token, { to: m.to, text: m.text });
  }
}

export class ConsolePush implements PushSender {
  constructor(private readonly log: Logger) {}
  async send(m: PushMessage) {
    this.log.info("push (console transport)", { devices: m.tokens.length, title: m.title });
  }
}

export class NoopPush implements PushSender {
  async send() {}
}

export class WebhookPush implements PushSender {
  constructor(
    private readonly url: string,
    private readonly token: string | undefined,
  ) {}
  send(m: PushMessage) {
    return postJson(this.url, this.token, m);
  }
}

/** Test double that records everything. */
export class RecordingTransport implements Mailer, SmsSender, PushSender {
  readonly mails: MailMessage[] = [];
  readonly sms: SmsMessage[] = [];
  readonly pushes: PushMessage[] = [];
  async send(m: MailMessage | SmsMessage | PushMessage) {
    if ("tokens" in m) this.pushes.push(m);
    else if ("subject" in m) this.mails.push(m);
    else this.sms.push(m);
  }
}

export function createTransports(config: ServerConfig, log: Logger): { mailer: Mailer; sms: SmsSender; push: PushSender } {
  const mailer =
    config.mail.transport === "webhook"
      ? new WebhookMailer(config.mail.webhookUrl!, config.mail.webhookToken, config.mail.from)
      : new ConsoleMailer(log);
  const sms = config.sms.transport === "webhook" ? new WebhookSms(config.sms.webhookUrl!, config.sms.webhookToken) : new ConsoleSms(log);
  const push =
    config.push.transport === "webhook"
      ? new WebhookPush(config.push.webhookUrl!, config.push.webhookToken)
      : config.push.transport === "none"
        ? new NoopPush()
        : new ConsolePush(log);
  return { mailer, sms, push };
}
