// Reads one raw email as our code writes it (functions/_mail_raw.js).
export function readMail(raw) {
  const [head, body] = String(raw).split('\r\n\r\n');
  return { subject: /^Subject: (.*)$/m.exec(head)[1].trim(), head, text: Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8') };
}
