import { createHmac, timingSafeEqual } from "node:crypto";

type TelegramMiniAppUser = {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
};

function configuredBotToken(): string | null {
  return process.env.TELEGRAM_BOT_TOKEN?.trim() || null;
}

export function normalizeTelegramPhone(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  return `+${digits}`;
}

export function isConfiguredSuperAdminPhone(phone: string | null | undefined): boolean {
  const normalizedPhone = phone ? normalizeTelegramPhone(phone) : null;
  if (!normalizedPhone) return false;
  const configuredPhones = (process.env.UCAN_SUPER_ADMIN_PHONES ?? "")
    .split(/[,\n;]/)
    .map((value) => normalizeTelegramPhone(value.trim()))
    .filter((value): value is string => value !== null);
  return configuredPhones.includes(normalizedPhone);
}

export function resolveTelegramMiniAppUrl(options: {
  configured?: string;
  productionDomains?: string;
  previewDomain?: string;
  production: boolean;
}): string | null {
  const configured = options.configured?.trim();
  const productionDomain = options.production
    ? options.productionDomains?.split(",").map((domain) => domain.trim()).find(Boolean)
    : undefined;
  const fallbackDomain = options.production ? productionDomain : options.previewDomain?.trim();
  const fallbackUrl = fallbackDomain
    ? (/^https?:\/\//i.test(fallbackDomain) ? fallbackDomain : `https://${fallbackDomain}/`)
    : "";
  const candidate = configured || fallbackUrl;
  if (!candidate) return null;

  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function getTelegramWebhookSecret(token: string): string {
  return createHmac("sha256", "ucan-telegram-webhook-secret")
    .update(token)
    .digest("hex");
}

export function isValidTelegramWebhookSecret(value: string | undefined): boolean {
  const token = configuredBotToken();
  if (!token || !value) return false;
  const expected = Buffer.from(getTelegramWebhookSecret(token));
  const actual = Buffer.from(value);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function validateTelegramInitData(
  initData: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): TelegramMiniAppUser | null {
  const token = configuredBotToken();
  if (!token || !initData || initData.length > 8192) return null;

  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash");
  const authDate = Number(params.get("auth_date"));
  const userJson = params.get("user");
  if (!receivedHash || !/^[a-f0-9]{64}$/i.test(receivedHash) || !userJson) return null;
  if (!Number.isInteger(authDate) || authDate > nowSeconds + 30 || nowSeconds - authDate > 600) {
    return null;
  }

  params.delete("hash");
  const dataCheckString = [...params.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(token).digest();
  const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest();
  const actualHash = Buffer.from(receivedHash, "hex");
  if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) {
    return null;
  }

  try {
    const user = JSON.parse(userJson) as Partial<TelegramMiniAppUser>;
    if (
      typeof user.id !== "number" ||
      !Number.isSafeInteger(user.id) ||
      user.id <= 0 ||
      typeof user.first_name !== "string"
    ) {
      return null;
    }
    return user as TelegramMiniAppUser;
  } catch {
    return null;
  }
}
