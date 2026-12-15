import { and, count, eq } from "drizzle-orm";
import { Router, type IRouter, type Response } from "express";
import {
  GetProfileResponse,
  UpdateProfileBody,
  UpdateProfileResponse,
} from "@workspace/api-zod";
import { db, reportsTable, usersTable, type UcanUser } from "@workspace/db";
import { requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

function requestUser(res: Response): UcanUser {
  return res.locals.ucanUser as UcanUser;
}

async function profileResponse(user: UcanUser) {
  const [total] = await db
    .select({ count: count() })
    .from(reportsTable)
    .where(and(eq(reportsTable.userId, user.clerkId)));
  const [resolved] = await db
    .select({ count: count() })
    .from(reportsTable)
    .where(and(eq(reportsTable.userId, user.clerkId), eq(reportsTable.status, "Hal etildi")));
  return {
    id: user.clerkId,
    fullName: user.fullName,
    email: user.email ?? "",
    telegramId: user.telegramUserId ?? "",
    phone: user.phone,
    totalReports: Number(total?.count ?? 0),
    resolvedReports: Number(resolved?.count ?? 0),
    language: user.language,
    notificationsEnabled: user.notificationsEnabled,
  };
}

router.get("/profile", requireAuth, async (_req, res): Promise<void> => {
  const profile = await profileResponse(requestUser(res));
  res.json(GetProfileResponse.parse(profile));
});

router.patch("/profile", requireAuth, async (req, res): Promise<void> => {
  const parsed = UpdateProfileBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const user = requestUser(res);
  const patch: Partial<typeof usersTable.$inferInsert> = { updatedAt: new Date() };
  if (parsed.data.fullName !== undefined) patch.fullName = parsed.data.fullName;
  if (parsed.data.language !== undefined) patch.language = parsed.data.language;
  if (parsed.data.notificationsEnabled !== undefined) {
    patch.notificationsEnabled = parsed.data.notificationsEnabled;
  }
  const [updated] = await db
    .update(usersTable)
    .set(patch)
    .where(eq(usersTable.clerkId, user.clerkId))
    .returning();
  res.json(UpdateProfileResponse.parse(await profileResponse(updated)));
});

export default router;
