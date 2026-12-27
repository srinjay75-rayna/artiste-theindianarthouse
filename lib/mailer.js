import 'server-only';
import nodemailer from 'nodemailer';

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** The one SMTP connection used by sale emails. */
export function createMailTransport(purpose = 'order emails') {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`SMTP is not configured for ${purpose}.`);
  }
  return nodemailer.createTransport({
    host, port, secure: port === 465, requireTLS: port !== 465,
    tls: { minVersion: 'TLSv1.2' }, auth: { user, pass },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 25000,
  });
}

/** Permanent refusals (wrong address, wrong password) are not worth repeating. */
function isTemporary(error) {
  const code = Number(error?.responseCode || 0);
  if (code >= 400 && code < 500) return true; // the mail server said "try later"
  if (code >= 500 || error?.code === 'EAUTH' || error?.code === 'EENVELOPE') return false;
  return true;
}

/** Sends one message, retrying short network or mail-server interruptions. */
export async function sendMailReliably(transport, message, attempts = 3) {
  for (let attempt = 1; ; attempt += 1) {
    try { return await transport.sendMail(message); }
    catch (error) {
      if (attempt >= attempts || !isTemporary(error)) throw error;
      console.warn(`Email attempt ${attempt} failed; trying again:`, error?.message || error);
      await pause(1200 * attempt);
    }
  }
}
