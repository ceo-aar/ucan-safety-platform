import { and, eq } from "drizzle-orm";
import {
  db,
  telegramOnboardingTable,
  usersTable,
  type UcanUser,
} from "@workspace/db";
import { logger } from "./logger";
import {
  getTelegramWebhookSecret,
  isConfiguredSuperAdminPhone,
  isValidTelegramWebhookSecret,
  normalizeTelegramPhone,
  resolveTelegramMiniAppUrl,
  validateTelegramInitData,
} from "./telegramSecurity";

type TelegramBotResponse<T> = {
  ok: boolean;
  result?: T;
};

type TelegramMessage = {
  from?: { id: number };
  chat?: { id: number; type?: string };
  text?: string;
  contact?: { user_id?: number; phone_number?: string };
};

export type TelegramUpdate = {
  update_id: number;
  message?: TelegramMessage;
};

type TelegramReplyMarkup = {
  keyboard?: Array<Array<Record<string, unknown>>>;
  inline_keyboard?: Array<Array<Record<string, unknown>>>;
  resize_keyboard?: boolean;
  one_time_keyboard?: boolean;
  remove_keyboard?: boolean;
};

let cachedBotUsername: string | null = null;
let telegramWebhookReady = false;

function botToken(): string | null {
  return process.env.TELEGRAM_BOT_TOKEN?.trim() || null;
}

export function getMiniAppUrl(): string | null {
  return resolveTelegramMiniAppUrl({
    configured: process.env.TELEGRAM_MINI_APP_URL,
    productionDomains: process.env.REPLIT_DOMAINS,
    previewDomain: process.env.REPLIT_DEV_DOMAIN,
    production: process.env.NODE_ENV === "production",
  });
}

function webhookUrl(): string | null {
  const configured = process.env.TELEGRAM_WEBHOOK_URL?.trim();
  if (configured) {
    try {
      const url = new URL(configured);
      return url.protocol === "https:" && !url.username && !url.password
        ? url.toString()
        : null;
    } catch {
      return null;
    }
  }
  const miniAppUrl = getMiniAppUrl();
  return miniAppUrl ? new URL("/api/telegram/webhook", miniAppUrl).toString() : null;
}

async function telegramApi<T>(
  method: string,
  payload?: Record<string, unknown>,
): Promise<T> {
  const token = botToken();
  if (!token) throw new Error("Telegram bot token is not configured");

  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload ?? {}),
    });
  } catch {
    throw new Error("Telegram Bot API is unreachable");
  }

  let result: TelegramBotResponse<T>;
  try {
    result = await response.json() as TelegramBotResponse<T>;
  } catch {
    throw new Error("Telegram Bot API returned an invalid response");
  }
  if (!response.ok || !result.ok || result.result === undefined) {
    throw new Error("Telegram Bot API rejected the request");
  }
  return result.result;
}

export async function registerTelegramWebhook(): Promise<void> {
  const token = botToken();
  if (!token) {
    telegramWebhookReady = false;
    logger.info("Telegram bot is not configured; webhook registration skipped");
    return;
  }
  const url = webhookUrl();
  if (!url) {
    telegramWebhookReady = false;
    logger.warn("Telegram webhook URL is missing or invalid");
    return;
  }

  const bot = await telegramApi<{ username?: string }>("getMe");
  cachedBotUsername = bot.username ?? null;
  const existing = await telegramApi<{ url?: string }>("getWebhookInfo");
  const allowedPreviousUrl = process.env.TELEGRAM_WEBHOOK_ALLOWED_PREVIOUS_URL?.trim();
  if (existing.url && existing.url !== url && existing.url !== allowedPreviousUrl) {
    telegramWebhookReady = false;
    logger.warn("Telegram bot already has a different webhook; leaving it unchanged");
    return;
  }
  await telegramApi<boolean>("setWebhook", {
    url,
    secret_token: getTelegramWebhookSecret(token),
    allowed_updates: ["message"],
  });
  telegramWebhookReady = true;
  logger.info({ botUsername: cachedBotUsername ?? "unknown" }, "Telegram webhook registered");
  const delivery = await telegramApi<{
    url?: string;
    pending_update_count?: number;
    last_error_date?: number;
    last_error_message?: string;
  }>("getWebhookInfo");
  logger.info({
    webhookTargetMatches: delivery.url === url,
    pendingUpdates: delivery.pending_update_count ?? 0,
    lastDeliveryErrorAt: delivery.last_error_date ?? null,
    lastDeliveryError: delivery.last_error_message?.slice(0, 240) ?? null,
  }, "Telegram webhook delivery status");
}

export function isTelegramWebhookReady(): boolean {
  return telegramWebhookReady;
}

export async function getTelegramConfig(): Promise<{
  botUrl: string | null;
  miniAppUrl: string | null;
}> {
  const miniAppUrl = getMiniAppUrl();
  if (!botToken()) return { botUrl: null, miniAppUrl };

  try {
    if (!cachedBotUsername) {
      const bot = await telegramApi<{ username?: string }>("getMe");
      cachedBotUsername = bot.username ?? null;
    }
    return {
      botUrl: cachedBotUsername ? `https://t.me/${cachedBotUsername}?start=ucan` : null,
      miniAppUrl,
    };
  } catch {
    return { botUrl: null, miniAppUrl };
  }
}

async function sendMessage(
  chatId: number | string,
  text: string,
  replyMarkup?: TelegramReplyMarkup,
): Promise<void> {
  await telegramApi("sendMessage", {
    chat_id: chatId,
    text,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

function contactKeyboard(): TelegramReplyMarkup {
  return {
    keyboard: [[{ text: "Telefon raqamimni yuborish", request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true,
  };
}

async function requestPhone(chatId: number): Promise<void> {
  await sendMessage(
    chatId,
    "U•CAN’ga kirishni boshlash uchun telefon raqamingizni Telegram orqali yuboring.",
    contactKeyboard(),
  );
}

async function startOnboarding(
  telegramUserId: string,
  chatId: string,
): Promise<void> {
  const [existing] = await db
    .select()
    .from(telegramOnboardingTable)
    .where(eq(telegramOnboardingTable.telegramUserId, telegramUserId))
    .limit(1);
  if (existing) {
    if (existing.chatId !== chatId) {
      await db
        .update(telegramOnboardingTable)
        .set({ chatId, updatedAt: new Date() })
        .where(eq(telegramOnboardingTable.telegramUserId, telegramUserId));
    }
    if (existing.step === "ready") {
      await sendOpenApp(chatId);
    } else if (existing.step === "awaiting_name") {
      await sendMessage(Number(chatId), "Endi ism-familiyangizni yozing.");
    } else {
      await requestPhone(Number(chatId));
    }
    return;
  }

  await db
    .insert(telegramOnboardingTable)
    .values({
      telegramUserId,
      chatId,
      phone: null,
      fullName: null,
      step: "awaiting_contact",
      updatedAt: new Date(),
    });
  await requestPhone(Number(chatId));
}

async function sendOpenApp(chatId: string): Promise<void> {
  const miniAppUrl = getMiniAppUrl();
  if (!miniAppUrl) {
    await sendMessage(Number(chatId), "Ilova manzili sozlanmagan. Birozdan so‘ng qayta urinib ko‘ring.");
    return;
  }
  await sendMessage(
    Number(chatId),
    "Rahmat, ma’lumotlaringiz saqlandi. Ilovani ochish uchun tugmani bosing.",
    {
      remove_keyboard: true,
      inline_keyboard: [[{ text: "Open App", web_app: { url: miniAppUrl } }]],
    },
  );
}

export async function handleTelegramUpdate(update: TelegramUpdate): Promise<void> {
  const message = update.message;
  const senderId = message?.from?.id;
  const chatId = message?.chat?.id;
  if (!message || !senderId || !chatId || message.chat?.type !== "private") return;

  const telegramUserId = String(senderId);
  const chatIdValue = String(chatId);
  const text = message.text?.trim() ?? "";
  if (/^\/start(?:@\w+)?(?:\s.*)?$/i.test(text)) {
    await startOnboarding(telegramUserId, chatIdValue);
    return;
  }

  const [onboarding] = await db
    .select()
    .from(telegramOnboardingTable)
    .where(eq(telegramOnboardingTable.telegramUserId, telegramUserId))
    .limit(1);
  if (!onboarding) {
    await sendMessage(chatId, "Boshlash uchun /start buyrug‘ini yuboring.");
    return;
  }

  const contact = message.contact;
  if (contact) {
    if (contact.user_id !== senderId) {
      await sendMessage(chatId, "Faqat o‘zingizning Telegram kontaktingizni yuboring.", contactKeyboard());
      return;
    }
    const phone = contact.phone_number ? normalizeTelegramPhone(contact.phone_number) : null;
    if (!phone) {
      await sendMessage(chatId, "Telefon raqami formati noto‘g‘ri. Qayta yuboring.", contactKeyboard());
      return;
    }
    await db
      .update(telegramOnboardingTable)
      .set({ phone, step: "awaiting_name", updatedAt: new Date() })
      .where(eq(telegramOnboardingTable.telegramUserId, telegramUserId));
    await sendMessage(chatId, "Rahmat. Endi ism-familiyangizni yozing.", {
      remove_keyboard: true,
    });
    return;
  }

  if (onboarding.step === "awaiting_name" && text && !text.startsWith("/")) {
    const fullName = text.replace(/\s+/g, " ").trim();
    if (fullName.length < 2 || fullName.length > 160) {
      await sendMessage(chatId, "Ism-familiyangiz 2–160 belgidan iborat bo‘lsin. Qayta yozing.");
      return;
    }
    await db
      .update(telegramOnboardingTable)
      .set({ fullName, step: "ready", updatedAt: new Date() })
      .where(eq(telegramOnboardingTable.telegramUserId, telegramUserId));
    await sendOpenApp(chatIdValue);
    return;
  }

  if (onboarding.step === "ready") {
    await sendOpenApp(chatIdValue);
    return;
  }
  if (onboarding.step === "awaiting_contact") {
    await requestPhone(chatId);
  } else {
    await sendMessage(chatId, "Ism-familiyangizni yozing.");
  }
}

export async function provisionTelegramUser(
  telegramUserId: string,
  chatId: string,
): Promise<UcanUser | null> {
  const [onboarding] = await db
    .select()
    .from(telegramOnboardingTable)
    .where(and(
      eq(telegramOnboardingTable.telegramUserId, telegramUserId),
      eq(telegramOnboardingTable.step, "ready"),
    ))
    .limit(1);
  if (!onboarding?.phone || !onboarding.fullName) return null;

  const isConfiguredSuperAdmin = isConfiguredSuperAdminPhone(onboarding.phone);
  const [existing] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.telegramUserId, telegramUserId))
    .limit(1);

  if (existing) {
    const [updated] = await db
      .update(usersTable)
      .set({
        telegramChatId: chatId,
        fullName: onboarding.fullName,
        phone: onboarding.phone,
        role: isConfiguredSuperAdmin && existing.role !== "SUPER_ADMIN" ? "SUPER_ADMIN" : existing.role,
        updatedAt: new Date(),
      })
      .where(eq(usersTable.telegramUserId, telegramUserId))
      .returning();
    return updated ?? existing;
  }

  const [created] = await db
    .insert(usersTable)
    .values({
      clerkId: `telegram:${telegramUserId}`,
      telegramUserId,
      telegramChatId: chatId,
      fullName: onboarding.fullName,
      phone: onboarding.phone,
      role: isConfiguredSuperAdmin ? "SUPER_ADMIN" : "CONSUMER",
    })
    .onConflictDoUpdate({
      target: usersTable.telegramUserId,
      set: {
        telegramChatId: chatId,
        fullName: onboarding.fullName,
        phone: onboarding.phone,
        updatedAt: new Date(),
      },
    })
    .returning();
  if (created && isConfiguredSuperAdmin && created.role !== "SUPER_ADMIN") {
    const [promoted] = await db
      .update(usersTable)
      .set({ role: "SUPER_ADMIN", updatedAt: new Date() })
      .where(eq(usersTable.telegramUserId, telegramUserId))
      .returning();
    return promoted ?? created;
  }
  return created ?? null;
}
