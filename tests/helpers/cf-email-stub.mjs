// Lets Node import a Worker that uses `import { EmailMessage } from
// "cloudflare:email"`. Test-only: maps that module to a small stand-in.
import { register } from 'node:module';

const stub = 'export class EmailMessage { constructor(from, to, raw) { this.from = from; this.to = to; this.raw = raw; } }';
const hooks = `
export async function resolve(specifier, context, next) {
  if (specifier === 'cloudflare:email') return { url: 'data:text/javascript,' + encodeURIComponent(${JSON.stringify(stub)}), shortCircuit: true };
  return next(specifier, context);
}`;
register('data:text/javascript,' + encodeURIComponent(hooks));
