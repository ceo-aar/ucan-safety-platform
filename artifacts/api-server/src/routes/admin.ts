import { and, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { Router, type IRouter, type Response } from "express";
import {
  GetAdminDashboardResponse,
  GetIntegrationStatusResponse,
  ListAdminUsersResponse,
  UpdateAdminUserRoleBody,
  UpdateAdminUserRoleParams,
  UpdateAdminUserRoleResponse,
  UpdateReportStatusBody,
  UpdateReportStatusParams,
  UpdateReportStatusResponse,
} from "@workspace/api-zod";
import {
  auditLogsTable,
  db,
  evidenceTable,
  reportEventsTable,
  reportsTable,
  usersTable,
  type UcanUser,
} from "@workspace/db";
import { requireAdmin, requireAuth, requireReviewer, requireSuperAdmin } from "../middlewares/auth";
import { publishToAdmins, publishToUser } from "../lib/sseHub";
import { isTelegramWebhookReady } from "../lib/telegram";

const router: IRouter = Router();

function requestUser(res: Response): UcanUser {
  return res.locals.ucanUser as UcanUser;
}

router.get("/admin/users", requireAuth, requireSuperAdmin, async (_req, res): Promise<void> => {
  const rows = await db
    .select({
      telegramId: usersTable.telegramUserId,
      fullName: usersTable.fullName,
      phone: usersTable.phone,
      role: usersTable.role,
      createdAt: usersTable.createdAt,
    })
    .from(usersTable)
    .where(isNotNull(usersTable.telegramUserId))
    .orderBy(desc(usersTable.createdAt));

  res.json(ListAdminUsersResponse.parse({
    users: rows.flatMap((row) =>
      row.telegramId
        ? [{
            telegramId: row.telegramId,
            fullName: row.fullName,
            phone: row.phone,
            role: row.role,
            createdAt: row.createdAt,
          }]
        : [],
    ),
  }));
});

router.patch(
  "/admin/users/:telegramId/role",
  requireAuth,
  requireSuperAdmin,
  async (req, res): Promise<void> => {
    const params = UpdateAdminUserRoleParams.safeParse(req.params);
    const body = UpdateAdminUserRoleBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!body.success) {
      res.status(400).json({ error: body.error.message });
      return;
    }

    const [target] = await db
      .select()
      .from(usersTable)
      .where(eq(usersTable.telegramUserId, params.data.telegramId))
      .limit(1);
    if (!target || !target.telegramUserId) {
      res.status(404).json({ error: "Telegram account not found" });
      return;
    }
    if (target.role === "SUPER_ADMIN") {
      res.status(409).json({ error: "Super Admin accounts cannot be changed here" });
      return;
    }
    if (target.role === "REVIEWER") {
      res.status(409).json({ error: "Reviewer accounts cannot be changed here" });
      return;
    }

    const actor = requestUser(res);
    const [updated] = await db.transaction(async (tx) => {
      const [saved] = await tx
        .update(usersTable)
        .set({ role: body.data.role, updatedAt: new Date() })
        .where(and(
          eq(usersTable.telegramUserId, target.telegramUserId!),
          eq(usersTable.role, target.role),
        ))
        .returning();
      if (saved && saved.role !== target.role) {
        await tx.insert(auditLogsTable).values({
          actorId: actor.clerkId,
          action: "user.admin_role_changed",
          beforeState: { telegramId: target.telegramUserId, role: target.role },
          afterState: { telegramId: saved.telegramUserId, role: saved.role },
        });
      }
      return [saved];
    });

    if (!updated?.telegramUserId) {
      res.status(409).json({ error: "Account role changed. Reload the list and try again." });
      return;
    }
    res.json(UpdateAdminUserRoleResponse.parse({
      telegramId: updated.telegramUserId,
      fullName: updated.fullName,
      phone: updated.phone,
      role: updated.role,
      createdAt: updated.createdAt,
    }));
  },
);

router.get("/admin/dashboard", requireAuth, requireReviewer, async (_req, res): Promise<void> => {
  const submitted = isNotNull(reportsTable.submittedAt);
  const statuses = [
    "Yangi",
    "Ko'rib chiqilmoqda",
    "Qo'shimcha ma'lumot kerak",
    "Hal etildi",
    "Rad etildi",
  ] as const;
  const [total, statusCounts, categoryRows, activities, resolvedRows] = await Promise.all([
    db.select({ count: count() }).from(reportsTable).where(submitted),
    Promise.all(
      statuses.map(async (status) => {
        const [row] = await db
          .select({ count: count() })
          .from(reportsTable)
          .where(and(submitted, eq(reportsTable.status, status)));
        return [status, Number(row?.count ?? 0)] as const;
      }),
    ),
    db
      .select({ category: reportsTable.productCategory, count: count() })
      .from(reportsTable)
      .where(submitted)
      .groupBy(reportsTable.productCategory)
      .orderBy(desc(count()))
      .limit(8),
    db
      .select()
      .from(reportEventsTable)
      .innerJoin(reportsTable, eq(reportEventsTable.reportId, reportsTable.id))
      .where(submitted)
      .orderBy(desc(reportEventsTable.createdAt))
      .limit(8),
    db
      .select({
        submittedAt: reportsTable.submittedAt,
        resolvedAt: sql<Date>`(
          select min(${reportEventsTable.createdAt})
          from ${reportEventsTable}
          where ${reportEventsTable.reportId} = ${reportsTable.id}
            and ${reportEventsTable.status} = 'Hal etildi'
        )`,
      })
      .from(reportsTable)
      .where(and(submitted, eq(reportsTable.status, "Hal etildi"))),
  ]);
  const counts = Object.fromEntries(statusCounts);
  const durations = resolvedRows
    .filter((row) => row.submittedAt && row.resolvedAt)
    .map((row) => (row.resolvedAt.getTime() - row.submittedAt!.getTime()) / 3_600_000)
    .filter((hours) => hours >= 0);
  const payload = {
    total: Number(total[0]?.count ?? 0),
    newReports: counts["Yangi"] ?? 0,
    underReview:
      (counts["Ko'rib chiqilmoqda"] ?? 0) +
      (counts["Qo'shimcha ma'lumot kerak"] ?? 0),
    resolved: counts["Hal etildi"] ?? 0,
    rejected: counts["Rad etildi"] ?? 0,
    averageProcessingHours:
      durations.length > 0
        ? durations.reduce((sum, hours) => sum + hours, 0) / durations.length
        : null,
    categories: categoryRows.map((row) => ({
      category: row.category,
      count: Number(row.count),
    })),
    recentActivity: activities.map(({ ucan_report_events: event }) => ({
      id: event.id,
      event: event.event,
      ...(event.status ? { status: event.status } : {}),
      note: event.note,
      createdAt: event.createdAt,
    })),
  };
  res.json(GetAdminDashboardResponse.parse(payload));
});

router.patch(
  "/admin/reports/:id/status",
  requireAuth,
  requireReviewer,
  async (req, res): Promise<void> => {
    const params = UpdateReportStatusParams.safeParse(req.params);
    const body = UpdateReportStatusBody.safeParse(req.body);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    if (!body.success) {
      res.status(400).json({ error: body.error?.message ?? "Invalid status update" });
      return;
    }
    const user = requestUser(res);
    const { status, reason, publicComment, internalNote } = body.data;
    if (status === "Rad etildi" && !reason?.trim()) {
      res.status(400).json({ error: "A reason is required to reject a report" });
      return;
    }
    if (
      user.role === "REVIEWER" &&
      !["Ko'rib chiqilmoqda", "Qo'shimcha ma'lumot kerak"].includes(status)
    ) {
      res.status(403).json({ error: "Reviewers cannot resolve or reject reports" });
      return;
    }
    const [before] = await db
      .select()
      .from(reportsTable)
      .where(eq(reportsTable.id, params.data.id))
      .limit(1);
    if (!before || !before.submittedAt) {
      res.status(404).json({ error: "Submitted report not found" });
      return;
    }
    const [updated] = await db.transaction(async (tx) => {
      const [saved] = await tx
        .update(reportsTable)
        .set({ status, updatedAt: new Date() })
        .where(eq(reportsTable.id, before.id))
        .returning();
      if (status !== before.status) {
        await tx.insert(reportEventsTable).values({
          reportId: before.id,
          actorId: user.clerkId,
          event: `Holat yangilandi: ${status}`,
          status,
          note: publicComment?.trim() || reason?.trim() || null,
          visibility: "public",
        });
      } else if (publicComment?.trim()) {
        await tx.insert(reportEventsTable).values({
          reportId: before.id,
          actorId: user.clerkId,
          event: "Xodim izohi",
          status: null,
          note: publicComment.trim(),
          visibility: "public",
        });
      }
      if (internalNote?.trim()) {
        await tx.insert(reportEventsTable).values({
          reportId: before.id,
          actorId: user.clerkId,
          event: "Ichki izoh qo'shildi",
          note: internalNote.trim(),
          visibility: "internal",
        });
      }
      await tx.insert(auditLogsTable).values({
        actorId: user.clerkId,
        reportId: before.id,
        action: status === before.status ? "report.note_added" : "report.status_changed",
        beforeState: { status: before.status },
        afterState: { status, reason: reason ?? null },
      });
      return [saved];
    });
    const [evidence] = await db
      .select({ count: count() })
      .from(evidenceTable)
      .where(eq(evidenceTable.reportId, updated.id));
    res.json(
      UpdateReportStatusResponse.parse({
        id: updated.id,
        reportId: updated.reportId,
        productCategory: updated.productCategory,
        productName: updated.productName,
        violationTypes: updated.violationTypes,
        description: updated.description,
        status: updated.status,
        locationAddress: updated.locationAddress,
        latitude: updated.latitude,
        longitude: updated.longitude,
        aiConfidence:
          typeof (updated.aiAnalysis as { confidence?: unknown } | null)?.confidence === "number"
            ? (updated.aiAnalysis as { confidence: number }).confidence
            : null,
        suggestedAuthority: updated.suggestedAuthority,
        evidenceCount: Number(evidence?.count ?? 0),
        createdAt: updated.createdAt,
        updatedAt: updated.updatedAt,
      }),
    );
    const updateEvent = {
      id: updated.id,
      reportId: updated.reportId,
      status: updated.status,
      userId: before.userId,
      updatedAt: updated.updatedAt,
    };
    publishToUser(before.userId, "report_status_changed", updateEvent);
    publishToAdmins("report_status_changed", updateEvent);
  },
);

router.get("/integrations/status", requireAuth, requireAdmin, async (_req, res): Promise<void> => {
  const hasAI =
    Boolean(process.env.AI_INTEGRATIONS_OPENAI_BASE_URL) &&
    Boolean(process.env.AI_INTEGRATIONS_OPENAI_API_KEY);
  const hasStorage =
    Boolean(process.env.DEFAULT_OBJECT_STORAGE_BUCKET_ID) &&
    Boolean(process.env.PRIVATE_OBJECT_DIR);
  const hasTelegramMiniApp = isTelegramWebhookReady();
  const statuses = [
    {
      name: "Foydalanuvchi autentifikatsiyasi",
      state: hasTelegramMiniApp ? "configured" : "not_configured",
      detail: hasTelegramMiniApp
        ? "Telegram webhook ushbu ilovaga ulangan; Mini App initData serverda tekshiriladi."
        : "Bot webhooki ushbu ilovaga ulanmagan; Mini App onboarding ishlamasligi mumkin.",
    },
    {
      name: "AI mahsulot tahlili",
      state: hasAI ? "configured" : "not_configured",
      detail: hasAI
        ? "OpenAI vision provayderi sozlangan; operatsion holat birinchi tahlil so'rovida tekshiriladi."
        : "Replit AI Integrations uchun OpenAI provayderini sozlash kerak.",
    },
    {
      name: "Maxfiy dalil saqlash",
      state: hasStorage ? "configured" : "not_configured",
      detail: hasStorage
        ? "Dalillar yopiq App Storage bucketida saqlanadi."
        : "App Storage ulanmagan.",
    },
    {
      name: "Telegram bildirishnomalari",
      state: "not_configured",
      detail: "Murojaat holati o‘zgarganda bot orqali bildirishnoma yuborish hali ulanmagan.",
    },
    {
      name: "Vakolatli organga yuborish",
      state: "not_configured",
      detail: "Rasmiy qabul qilish API-si ulanmagan. Murojaat faqat U•CAN tizimida qabul qilinadi.",
    },
    {
      name: "Xarita va manzil aniqlash",
      state: "not_configured",
      detail: "Tashqi xarita provayderi ulanmagan. Foydalanuvchi roziligi bilan olingan GPS koordinatalari saqlanadi.",
    },
  ];
  res.json(GetIntegrationStatusResponse.parse(statuses));
});

export default router;
