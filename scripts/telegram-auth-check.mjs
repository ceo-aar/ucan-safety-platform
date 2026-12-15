import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

const testToken = "local-unit-test-bot-token";
process.env.TELEGRAM_BOT_TOKEN = testToken;

const {
  getTelegramWebhookSecret,
  isConfiguredSuperAdminPhone,
  isValidTelegramWebhookSecret,
  normalizeTelegramPhone,
  resolveTelegramMiniAppUrl,
  validateTelegramInitData,
} = await import("../artifacts/api-server/src/lib/telegramSecurity.ts");

const now = Math.floor(Date.now() / 1000);

function signedInitData(authDate = now) {
  const params = new URLSearchParams({
    auth_date: String(authDate),
    query_id: "test-query",
    user: JSON.stringify({ id: 123456789, first_name: "Test" }),
  });
  const checkString = [...params.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(testToken).digest();
  params.set("hash", createHmac("sha256", secretKey).update(checkString).digest("hex"));
  return params.toString();
}

const validInitData = signedInitData();
assert.equal(validateTelegramInitData(validInitData, now)?.id, 123456789);
assert.equal(validateTelegramInitData(validInitData.replace("Test", "Tampered"), now), null);
assert.equal(validateTelegramInitData(signedInitData(now - 601), now), null);
assert.equal(validateTelegramInitData(signedInitData(now + 31), now), null);
assert.equal(validateTelegramInitData("auth_date=not-a-date&user=%7B%7D", now), null);

const webhookSecret = getTelegramWebhookSecret(testToken);
assert.equal(isValidTelegramWebhookSecret(webhookSecret), true);
assert.equal(isValidTelegramWebhookSecret("not-the-webhook-secret"), false);
assert.equal(isValidTelegramWebhookSecret(undefined), false);

process.env.UCAN_SUPER_ADMIN_PHONES = "+1 (555) 123-4567; +44 7700 900123";
assert.equal(normalizeTelegramPhone("+1 (555) 123-4567"), "+15551234567");
assert.equal(isConfiguredSuperAdminPhone("+15551234567"), true);
assert.equal(isConfiguredSuperAdminPhone("+44 7700 900123"), true);
assert.equal(isConfiguredSuperAdminPhone("+15551234568"), false);
assert.equal(isConfiguredSuperAdminPhone(null), false);

assert.equal(resolveTelegramMiniAppUrl({
  configured: "https://mini.example.test/app",
  productionDomains: "published.example.replit.app",
  production: true,
}), "https://mini.example.test/app");
assert.equal(resolveTelegramMiniAppUrl({
  productionDomains: "published.example.replit.app,other.example.test",
  production: true,
}), "https://published.example.replit.app/");
assert.equal(resolveTelegramMiniAppUrl({
  previewDomain: "private-preview.replit.dev",
  production: false,
}), "https://private-preview.replit.dev/");
assert.equal(resolveTelegramMiniAppUrl({
  configured: "http://unsafe.example.test",
  productionDomains: "published.example.replit.app",
  production: true,
}), null);
assert.equal(resolveTelegramMiniAppUrl({ production: true }), null);

console.log("PASS Telegram auth, phone bootstrap, Mini App URL resolution, and webhook-secret checks");
