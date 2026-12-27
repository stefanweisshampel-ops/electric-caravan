// Supabase Edge Function „route-planen“. Der Ablauf steht in handler.js, die Planung in ../_shared/planer/.
// Secrets: ORS_API_KEY (von Hand anlegen). Die SUPABASE_…-Werte stellt Supabase selbst bereit.
import { macheHandler } from './handler.js';

// Neue Schlüssel (sb_publishable_…, sb_secret_…) liegen als JSON vor, die alten als einzelner Wert
function schluessel(neu: string, alt: string): string {
  try {
    const wert = JSON.parse(Deno.env.get(neu) ?? '{}').default;
    if (wert) return wert;
  } catch { /* dann der alte */ }
  return Deno.env.get(alt) ?? '';
}

Deno.serve(macheHandler({
  umgebung: {
    supabaseUrl: Deno.env.get('SUPABASE_URL') ?? '',
    oeffentlicherSchluessel: schluessel('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'),
    geheimerSchluessel: schluessel('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'),
    orsSchluessel: Deno.env.get('ORS_API_KEY') ?? '',
    datenBasis: 'https://gespann-lader.de/',
  },
  fetch: (url: string, init?: RequestInit) => fetch(url, init),
}));
