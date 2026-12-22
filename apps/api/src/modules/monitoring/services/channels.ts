import { createTransport } from 'nodemailer';
import type { AlertsConfig } from '../../../core/config/app-config';

export interface NotificationChannel {
  readonly name: 'email' | 'telegram';
  /** Rejects when the message was not accepted. The error never holds an address or a token. */
  send(subject: string, text: string): Promise<void>;
}

export const NOTIFICATION_CHANNELS = Symbol('NOTIFICATION_CHANNELS');

const TIMEOUT_MS = 15_000;
/** Telegram refuses longer messages. */
const TELEGRAM_MAX_LENGTH = 4096;

export interface MailSender {
  sendMail(message: {
    from: string;
    to: string[];
    subject: string;
    text: string;
  }): Promise<unknown>;
}

/** A plain `smtp://` server must upgrade to TLS before the password is sent; only this machine may not. */
export function needsStartTls(url: string): boolean {
  const { protocol, hostname } = new URL(url);
  return protocol === 'smtp:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

function smtpSender(url: string): MailSender {
  return createTransport({
    url,
    requireTLS: needsStartTls(url),
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
  });
}

/** The sender is the SMTP account when it is an address, else the first recipient. */
function fromAddress(smtpUrl: string, fallback: string): string {
  const user = decodeURIComponent(new URL(smtpUrl).username);
  return user.includes('@') ? user : fallback;
}

export function emailChannel(
  smtpUrl: string,
  to: string[],
  sender: MailSender = smtpSender(smtpUrl),
): NotificationChannel {
  const from = fromAddress(smtpUrl, to[0]!);
  return {
    name: 'email',
    async send(subject, text) {
      try {
        await sender.sendMail({ from, to, subject, text });
      } catch (error) {
        // SMTP replies can quote addresses, so only the code is passed on.
        const code = (error as { code?: string }).code ?? 'unknown';
        // eslint-disable-next-line preserve-caught-error -- attaching it would leak addresses into logs
        throw new Error(`SMTP send failed (${code})`);
      }
    },
  };
}

export function telegramChannel(
  token: string,
  chatId: string,
  send: typeof fetch = fetch,
): NotificationChannel {
  return {
    name: 'telegram',
    async send(subject, text) {
      let status: number;
      try {
        // The token is part of the address: it must never reach a log or an error.
        const response = await send(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: `${subject}\n\n${text}`.slice(0, TELEGRAM_MAX_LENGTH),
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        status = response.status;
      } catch {
        throw new Error('Telegram could not be reached');
      }
      if (status !== 200) throw new Error(`Telegram refused the message (HTTP ${status})`);
    },
  };
}

export function buildChannels(config: AlertsConfig): NotificationChannel[] {
  const channels: NotificationChannel[] = [];
  if (config.smtpUrl && config.emailTo.length > 0) {
    channels.push(emailChannel(config.smtpUrl, config.emailTo));
  }
  if (config.telegramToken && config.telegramChatId) {
    channels.push(telegramChannel(config.telegramToken, config.telegramChatId));
  }
  return channels;
}
