import { Resend } from "resend";
import type { EmailConfig } from "../env";

export type EmailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
};

/** Sends one email; resolves with the provider's id. Swappable so tests never hit the network. */
export type SendEmailFn = (message: EmailMessage & { from: string }) => Promise<{ id: string }>;

export type Mailer = { send(message: EmailMessage): Promise<{ id: string }> };

function resendSender(apiKey: string): SendEmailFn {
  const resend = new Resend(apiKey);
  return async (message) => {
    const { data, error } = await resend.emails.send(message);
    if (error || !data) throw new Error(`Email not sent: ${error?.message ?? "no response"}`);
    return { id: data.id };
  };
}

/** Email through Resend (or a fake in tests). */
export function createMailer(config: EmailConfig, send?: SendEmailFn): Mailer {
  const deliver = send ?? resendSender(config.apiKey);
  return { send: (message) => deliver({ ...message, from: config.from }) };
}
