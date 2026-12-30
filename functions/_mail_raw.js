// One plain-text email to Chris as raw MIME, the form the fairways-mail
// Worker takes. Used by request emails (_mail.js) and by alerts
// (_alert_mail.js, also bundled into the fairways-ops monitor).
export const MAIL_FROM = 'alerts@fairwayslive.com';
export const MAIL_FROM_NAME = 'Fairways Live';
// Same address as the mail Worker's binding lock (workers/fairways-mail).
export const MAIL_TO = 'chris@fairwayslive.com';

// Text cut in the middle of an emoji becomes "?"-like marks, never an error.
function base64(text) {
  let bin = '';
  for (const b of new TextEncoder().encode(String(text))) bin += String.fromCharCode(b);
  return btoa(bin);
}

// The "To" is the brand address; the mail Worker's binding
// (destination_address) decides who really gets it, and it is the same.
export function rawMessage({ subject, text, to }) {
  return [
    `From: "${MAIL_FROM_NAME}" <${MAIL_FROM}>`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Message-ID: <${crypto.randomUUID()}@fairwayslive.com>`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64(text).replace(/.{1,76}/g, '$&\r\n'),
  ].join('\r\n');
}
