import { randomInt } from "node:crypto";
import { and, count, desc, eq, ilike, inArray, isNotNull, or } from "drizzle-orm";
import { Router, type IRouter, type Response } from "express";
import {
  CreateReportBody,
  CreateReportResponse,
  GetReportParams,
  GetReportResponse,
  ListReportsQueryParams,
  ListReportsResponse,
  SubmitReportBody,
  SubmitReportParams,
  SubmitReportResponse,
  GetReportTimelineParams,
  GetReportTimelineResponse,
} from "@workspace/api-zod";
import {
  auditLogsTable,
  db,
  evidenceTable,
  reportEventsTable,
  reportsTable,
  type UcanReport,
  type UcanUser,
} from "@workspace/db";
import { requireAuth, requireReviewer } from "../middlewares/auth";
import { publishToAdmins } from "../lib/sseHub";

const router: IRouter = Router();
const officialAuthority =
  "Raqobatni rivojlantirish va iste'molchilar huquqlarini himoya qilish qo'mitasi";

function responseFor(report: UcanReport, evidenceCount: number) {
  const analysis = report.aiAnalysis as
    | { confidence?: number; [key: string]: unknown }
    | null;
  return {
    id: report.id,
    reportId: report.reportId,
    productCategory: report.productCategory,
    productName: report.productName,
    violationTypes: report.violationTypes,
    description: report.description,
    status: report.status,
    locationAddress: report.locationAddress,
    latitude: report.latitude,
    longitude: report.longitude,
    aiConfidence: typeof analysis?.confidence === "number" ? analysis.confidence : null,
    suggestedAuthority: report.suggestedAuthority,
    evidenceCount,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
  };
}

function requestUser(res: Response): UcanUser {
  return res.locals.ucanUser as UcanUser;
}

function queryFilters(
  userId: string | undefined,
  params: { search?: string; status?: UcanReport["status"]; category?: string },
) {
  const conditions = [isNotNull(reportsTable.submittedAt)];
  if (userId) conditions.push(eq(reportsTable.userId, userId));
  if (params.status) conditions.push(eq(reportsTable.status, params.status));
  if (params.category) conditions.push(eq(reportsTable.productCategory, params.category));
  if (params.search?.trim()) {
    const pattern = `%${params.search.trim()}%`;
    conditions.push(
      or(
        ilike(reportsTable.reportId, pattern),
        ilike(reportsTable.productName, pattern),
        ilike(reportsTable.description, pattern),
      )!,
    );
  }
  return and(...conditions);
}

router.get("/reports", requireAuth, async (req, res): Promise<void> => {
  const parsed = ListReportsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }

  const user = requestUser(res);
  const { page = 1, pageSize = 20 } = parsed.data;
  const where = queryFilters(user.clerkId, parsed.data);
  const [totals, rows] = await Promise.all([
    db.select({ total: count() }).from(reportsTable).where(where),
    db
      .select({ report: reportsTable, evidenceCount: count(evidenceTable.id) })
      .from(reportsTable)
      .leftJoin(evidenceTable, eq(evidenceTable.reportId, reportsTable.id))
      .where(where)
      .groupBy(reportsTable.id)
      .orderBy(desc(reportsTable.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
  ]);

  res.json(
    ListReportsResponse.parse({
      items: rows.map(({ report, evidenceCount }) =>
        responseFor(report, Number(evidenceCount)),
      ),
      total: Number(totals[0]?.total ?? 0),
      page,
      pageSize,
    }),
  );
});

router.post("/reports", requireAuth, async (req, res): Promise<void> => {
  const parsed = CreateReportBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const user = requestUser(res);
  const evidenceIds = parsed.data.evidenceIds;
  if (evidenceIds.length === 0) {
    res.status(400).json({ error: "At least one live-captured evidence item is required" });
    return;
  }

  const ownedEvidence = await db
    .select({ id: evidenceTable.id })
    .from(evidenceTable)
    .where(
      and(
        eq(evidenceTable.userId, user.clerkId),
        eq(evidenceTable.state, "ready"),
        inArray(evidenceTable.id, evidenceIds),
      ),
    );
  if (ownedEvidence.length !== new Set(evidenceIds).size) {
    res.status(400).json({ error: "Evidence is missing, not ready, or not owned by this account" });
    return;
  }

  const year = new Date().getUTCFullYear();
  const reportId = `UC-${year}-${randomInt(100000, 1000000)}`;
  const [created] = await db.transaction(async (tx) => {
    const [report] = await tx
      .insert(reportsTable)
      .values({
        reportId,
        userId: user.clerkId,
        productCategory: parsed.data.productCategory,
        productName: parsed.data.productName ?? null,
        violationTypes: parsed.data.violationTypes,
        description: parsed.data.description,
        locationAddress: parsed.data.locationAddress ?? null,
        latitude: parsed.data.latitude ?? null,
        longitude: parsed.data.longitude ?? null,
        accuracyMeters: parsed.data.accuracyMeters ?? null,
        aiAnalysis: parsed.data.aiAnalysis ?? null,
        suggestedAuthority: parsed.data.suggestedAuthority ?? officialAuthority,
      })
      .returning();

    await tx
      .update(evidenceTable)
      .set({ reportId: report.id, state: "attached" })
      .where(inArray(evidenceTable.id, evidenceIds));
    await tx.insert(reportEventsTable).values({
      reportId: report.id,
      actorId: user.clerkId,
      event: "Murojaat loyihasi yaratildi",
      status: "Yangi",
      visibility: "public",
    });
    await tx.insert(auditLogsTable).values({
      actorId: user.clerkId,
      reportId: report.id,
      action: "report.created",
      afterState: { reportId, status: "Yangi" },
    });
    return [report];
  });

  const [evidenceTotal] = await db
    .select({ total: count() })
    .from(evidenceTable)
    .where(eq(evidenceTable.reportId, created.id));
  res.status(201).json(
    CreateReportResponse.parse(responseFor(created, Number(evidenceTotal?.total ?? 0))),
  );
});

router.get("/reports/:id", requireAuth, async (req, res): Promise<void> => {
  const params = GetReportParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const user = requestUser(res);
  const [report] = await db
    .select()
    .from(reportsTable)
    .where(eq(reportsTable.id, params.data.id))
    .limit(1);
  if (!report) {
    res.status(404).json({ error: "Report not found" });
    return;
  }
  if (report.userId !== user.clerkId && !["SUPER_ADMIN", "ADMIN", "REVIEWER"].includes(user.role)) {
    res.status(404).json({ error: "Report not found" });
    return;
  }

  const [evidence, events] = await Promise.all([
    db.select().from(evidenceTable).where(eq(evidenceTable.reportId, report.id)),
    db
      .select()
      .from(reportEventsTable)
      .where(
        user.role === "CONSUMER"
          ? and(eq(reportEventsTable.reportId, report.id), eq(reportEventsTable.visibility, "public"))
          : eq(reportEventsTable.reportId, report.id),
      )
      .orderBy(reportEventsTable.createdAt),
  ]);
  const detail = {
    ...responseFor(report, evidence.length),
    evidence: evidence.map((item) => ({
      id: item.id,
      kind: item.kind,
      objectPath: item.objectPath,
      capturedAt: item.capturedAt,
      contentType: item.contentType,
      sizeBytes: item.sizeBytes,
      sha256: item.sha256,
      latitude: item.latitude,
      longitude: item.longitude,
      accuracyMeters: item.accuracyMeters,
      viewUrl:
        user.role === "CONSUMER"
          ? `/api/evidence/${item.id}/content`
          : `/api/admin/evidence/${item.id}/content`,
    })),
    timeline: events.map((event) => ({
      id: event.id,
      event: event.event,
      ...(event.status ? { status: event.status } : {}),
      note: event.note,
      createdAt: event.createdAt,
    })),
    aiAnalysis: report.aiAnalysis ?? null,
  };
  res.json(GetReportResponse.parse(detail));
});

router.post("/reports/:id/submit", requireAuth, async (req, res): Promise<void> => {
  const params = SubmitReportParams.safeParse(req.params);
  const body = SubmitReportBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!body.success) {
    res.status(400).json({ error: body.error?.message ?? "Invalid report confirmation" });
    return;
  }
  if (!body.data.confirmation) {
    res.status(400).json({ error: "Explicit confirmation is required" });
    return;
  }
  const user = requestUser(res);
  const [report] = await db
    .select()
    .from(reportsTable)
    .where(and(eq(reportsTable.id, params.data.id), eq(reportsTable.userId, user.clerkId)))
    .limit(1);
  if (!report) {
    res.status(404).json({ error: "Report not found" });
    return;
  }
  if (report.submittedAt) {
    const [evidenceTotal] = await db
      .select({ total: count() })
      .from(evidenceTable)
      .where(eq(evidenceTable.reportId, report.id));
    res.json(SubmitReportResponse.parse(responseFor(report, Number(evidenceTotal?.total ?? 0))));
    return;
  }

  const submittedAt = new Date();
  const [updated] = await db.transaction(async (tx) => {
    const [saved] = await tx
      .update(reportsTable)
      .set({ submittedAt, updatedAt: submittedAt })
      .where(eq(reportsTable.id, report.id))
      .returning();
    await tx.insert(reportEventsTable).values({
      reportId: report.id,
      actorId: user.clerkId,
      event: "Murojaat U•CAN tizimida qabul qilindi",
      status: saved.status,
      note: "Vakolatli organga yuborilish holati alohida ko'rsatiladi.",
      visibility: "public",
    });
    await tx.insert(auditLogsTable).values({
      actorId: user.clerkId,
      reportId: report.id,
      action: "report.submitted",
      beforeState: { submittedAt: null },
      afterState: { submittedAt: submittedAt.toISOString() },
    });
    return [saved];
  });
  const [evidenceTotal] = await db
    .select({ total: count() })
    .from(evidenceTable)
    .where(eq(evidenceTable.reportId, report.id));
  res.json(
    SubmitReportResponse.parse(responseFor(updated, Number(evidenceTotal?.total ?? 0))),
  );
  publishToAdmins("new_report", {
    id: updated.id,
    reportId: updated.reportId,
    status: updated.status,
    userId: updated.userId,
  });
});

router.get("/reports/:id/timeline", requireAuth, async (req, res): Promise<void> => {
  const params = GetReportTimelineParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const user = requestUser(res);
  const [report] = await db
    .select()
    .from(reportsTable)
    .where(eq(reportsTable.id, params.data.id))
    .limit(1);
  if (!report || (report.userId !== user.clerkId && !["SUPER_ADMIN", "ADMIN", "REVIEWER"].includes(user.role))) {
    res.status(404).json({ error: "Report not found" });
    return;
  }
  const events = await db
    .select()
    .from(reportEventsTable)
    .where(
      user.role === "CONSUMER"
        ? and(eq(reportEventsTable.reportId, report.id), eq(reportEventsTable.visibility, "public"))
        : eq(reportEventsTable.reportId, report.id),
    )
    .orderBy(reportEventsTable.createdAt);
  res.json(
    GetReportTimelineResponse.parse(
      events.map((event) => ({
        id: event.id,
        event: event.event,
        ...(event.status ? { status: event.status } : {}),
        note: event.note,
        createdAt: event.createdAt,
      })),
    ),
  );
});

router.get("/admin/reports", requireAuth, requireReviewer, async (req, res): Promise<void> => {
  const parsed = ListReportsQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { page = 1, pageSize = 20 } = parsed.data;
  const where = queryFilters(undefined, parsed.data);
  const [totals, rows] = await Promise.all([
    db.select({ total: count() }).from(reportsTable).where(where),
    db
      .select({ report: reportsTable, evidenceCount: count(evidenceTable.id) })
      .from(reportsTable)
      .leftJoin(evidenceTable, eq(evidenceTable.reportId, reportsTable.id))
      .where(where)
      .groupBy(reportsTable.id)
      .orderBy(desc(reportsTable.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
  ]);
  res.json(
    ListReportsResponse.parse({
      items: rows.map(({ report, evidenceCount }) =>
        responseFor(report, Number(evidenceCount)),
      ),
      total: Number(totals[0]?.total ?? 0),
      page,
      pageSize,
    }),
  );
});

router.get("/admin/reports/export", requireAuth, requireReviewer, async (req, res): Promise<void> => {
  const parsed = ListReportsQueryParams.safeParse({
    search: req.query.search,
    status: req.query.status,
    category: req.query.category,
    page: 1,
    pageSize: 100,
  });
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const rows = await db
    .select()
    .from(reportsTable)
    .where(queryFilters(undefined, parsed.data))
    .orderBy(desc(reportsTable.createdAt))
    .limit(10_000);
  const cell = (value: unknown) => {
    let text = value === null || value === undefined ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const columns = [
    "report_id",
    "status",
    "product_category",
    "product_name",
    "violation_types",
    "description",
    "location_address",
    "latitude",
    "longitude",
    "created_at",
    "submitted_at",
  ];
  const dataRows = rows.map((report) => [
    report.reportId,
    report.status,
    report.productCategory,
    report.productName,
    report.violationTypes.join("; "),
    report.description,
    report.locationAddress,
    report.latitude,
    report.longitude,
    report.createdAt.toISOString(),
    report.submittedAt?.toISOString(),
  ].map(cell).join(","));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="ucan-reports.csv"');
  res.send(`\uFEFF${[columns.map(cell).join(","), ...dataRows].join("\r\n")}`);
});

router.get("/admin/reports/:id", requireAuth, requireReviewer, async (req, res): Promise<void> => {
  const params = GetReportParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const user = requestUser(res);
  const [report] = await db
    .select()
    .from(reportsTable)
    .where(eq(reportsTable.id, params.data.id))
    .limit(1);
  if (!report) {
    res.status(404).json({ error: "Report not found" });
    return;
  }
  const evidence = await db.select().from(evidenceTable).where(eq(evidenceTable.reportId, report.id));
  const events = await db.select().from(reportEventsTable).where(eq(reportEventsTable.reportId, report.id)).orderBy(reportEventsTable.createdAt);
  const detail = {
    ...responseFor(report, evidence.length),
    evidence: evidence.map((item) => ({
      id: item.id,
      kind: item.kind,
      objectPath: item.objectPath,
      capturedAt: item.capturedAt,
      contentType: item.contentType,
      sizeBytes: item.sizeBytes,
      sha256: item.sha256,
      latitude: item.latitude,
      longitude: item.longitude,
      accuracyMeters: item.accuracyMeters,
      viewUrl: `/api/admin/evidence/${item.id}/content`,
    })),
    timeline: events.map((event) => ({
      id: event.id,
      event: event.event,
      ...(event.status ? { status: event.status } : {}),
      note: event.note,
      createdAt: event.createdAt,
    })),
    aiAnalysis: report.aiAnalysis ?? null,
    ownerId: report.userId,
  };
  res.json(GetReportResponse.parse(detail));
});

export default router;
