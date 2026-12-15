import { Router, type IRouter } from "express";
import {
  GetTelegramConfigResponse,
  GetTelegramSessionResponse,
  TelegramAuthBody,
  TelegramAuthResponse,
  TelegramLogoutResponse,
  TelegramWebhookBody,
  TelegramWebhookResponse,
} from "@workspace/api-zod";
import { type UcanUser } from "@workspace/db";
import {
  clearSessionCookie,
  createSessionCookie,
  requireAuth,
} from "../middlewares/auth";
import {
  getTelegramConfig,
  handleTelegramUpdate,
  provisionTelegramUser,
  type TelegramUpdate,
} from "../lib/telegram";
import {
  isValidTelegramWebhookSecret,
  validateTelegramInitData,
} from "../lib/telegramSecurity";

const router: IRouter = Router();

function telegramSession(user: UcanUser) {
  return {
    user: {
      id: user.clerkId,
      telegramId: user.telegramUserId ?? "",
      fullName: user.fullName,
      phone: user.phone,
      role: user.role,
    },
  };
}

router.get("/telegram/config", async (_req, res): Promise<void> => {
  res.json(GetTelegramConfigResponse.parse(await getTelegramConfig()));
});

router.post("/telegram/auth", async (req, res): Promise<void> => {
  const parsed = TelegramAuthBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const telegramUser = validateTelegramInitData(parsed.data.initData);
  if (!telegramUser) {
    res.status(401).json({ error: "Invalid or expired Telegram Mini App data" });
    return;
  }

  const user = await provisionTelegramUser(String(telegramUser.id), String(telegramUser.id));
  if (!user) {
    res.status(401).json({ error: "Complete phone and name setup with the U•CAN Telegram bot first" });
    return;
  }

  createSessionCookie(res, user.clerkId);
  res.json(TelegramAuthResponse.parse(telegramSession(user)));
});

router.get("/telegram/session", requireAuth, async (_req, res): Promise<void> => {
  const user = res.locals.ucanUser as UcanUser;
  res.json(GetTelegramSessionResponse.parse(telegramSession(user)));
});

router.post("/telegram/logout", async (_req, res): Promise<void> => {
  clearSessionCookie(res);
  res.json(TelegramLogoutResponse.parse({ ok: true }));
});

router.post("/telegram/webhook", async (req, res): Promise<void> => {
  if (!isValidTelegramWebhookSecret(req.get("x-telegram-bot-api-secret-token"))) {
    res.status(401).json({ error: "Invalid webhook secret" });
    return;
  }
  const parsed = TelegramWebhookBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  try {
    await handleTelegramUpdate(parsed.data as TelegramUpdate);
    res.json(TelegramWebhookResponse.parse({ ok: true }));
  } catch (error) {
    req.log.error({ err: error }, "Telegram update processing failed");
    res.status(500).json({ error: "Telegram update could not be processed" });
  }
});

export default router;
