#!/usr/bin/env node
// One-time browser sign-in so daily.mjs can write comments with a Cursor model.
// Mints a 90-day API key stored in ~/.cursor/sdk/auth.json; run again when it expires.

import { Cursor } from "@cursor/sdk";

const result = await Cursor.auth.login({ apiKeyName: "itfin-daily-comments", onLoginUrl: (url) => console.log(`Sign in: ${url}`) });
console.log(`Signed in as ${result.email ?? "unknown"}; key valid until ${new Date(result.apiKeyExpiresAtMs).toISOString()}`);
