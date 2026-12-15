import { createInsertSchema } from "drizzle-zod";
import {
  index,
  integer,
  boolean,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const reportStatusEnum = pgEnum("ucan_report_status", [
  "Yangi",
  "Ko'rib chiqilmoqda",
  "Qo'shimcha ma'lumot kerak",
  "Hal etildi",
  "Rad etildi",
]);

export const userRoleEnum = pgEnum("ucan_user_role", [
  "CONSUMER",
  "REVIEWER",
  "ADMIN",
  "SUPER_ADMIN",
]);

export const evidenceKindEnum = pgEnum("ucan_evidence_kind", ["photo", "video"]);
export const evidenceStateEnum = pgEnum("ucan_evidence_state", [
  "pending",
  "ready",
  "attached",
]);

export const usersTable = pgTable("ucan_users", {
  clerkId: text("clerk_id").primaryKey(),
  telegramUserId: text("telegram_user_id"),
  telegramChatId: text("telegram_chat_id"),
  fullName: varchar("full_name", { length: 160 }).notNull().default(""),
  email: text("email"),
  phone: varchar("phone", { length: 40 }),
  role: userRoleEnum("role").notNull().default("CONSUMER"),
  language: varchar("language", { length: 5 }).notNull().default("uz"),
  notificationsEnabled: boolean("notifications_enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("ucan_users_telegram_user_id_unique").on(table.telegramUserId),
]);

export const telegramOnboardingTable = pgTable("ucan_telegram_onboarding", {
  telegramUserId: text("telegram_user_id").primaryKey(),
  chatId: text("chat_id").notNull(),
  phone: varchar("phone", { length: 40 }),
  fullName: varchar("full_name", { length: 160 }),
  step: varchar("step", { length: 24 }).notNull().default("awaiting_contact"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const reportsTable = pgTable(
  "ucan_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reportId: varchar("report_id", { length: 24 }).notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.clerkId, { onDelete: "restrict" }),
    productCategory: varchar("product_category", { length: 120 }).notNull(),
    productName: varchar("product_name", { length: 240 }),
    violationTypes: jsonb("violation_types").$type<string[]>().notNull(),
    description: text("description").notNull(),
    status: reportStatusEnum("status").notNull().default("Yangi"),
    locationAddress: text("location_address"),
    latitude: real("latitude"),
    longitude: real("longitude"),
    accuracyMeters: real("accuracy_meters"),
    aiAnalysis: jsonb("ai_analysis").$type<Record<string, unknown> | null>(),
    suggestedAuthority: text("suggested_authority"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("ucan_reports_report_id_unique").on(table.reportId),
    index("ucan_reports_user_created_idx").on(table.userId, table.createdAt),
    index("ucan_reports_status_created_idx").on(table.status, table.createdAt),
  ],
);

export const evidenceTable = pgTable(
  "ucan_report_evidence",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => usersTable.clerkId, { onDelete: "restrict" }),
    reportId: uuid("report_id").references(() => reportsTable.id, {
      onDelete: "cascade",
    }),
    kind: evidenceKindEnum("kind").notNull(),
    originalName: varchar("original_name", { length: 255 }).notNull(),
    contentType: varchar("content_type", { length: 80 }).notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    objectPath: text("object_path").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
    latitude: real("latitude"),
    longitude: real("longitude"),
    accuracyMeters: real("accuracy_meters"),
    sha256: varchar("sha256", { length: 64 }).notNull(),
    state: evidenceStateEnum("state").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("ucan_evidence_object_path_unique").on(table.objectPath),
    index("ucan_evidence_user_idx").on(table.userId),
    index("ucan_evidence_report_idx").on(table.reportId),
  ],
);

export const reportEventsTable = pgTable(
  "ucan_report_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reportsTable.id, { onDelete: "cascade" }),
    actorId: text("actor_id").references(() => usersTable.clerkId, {
      onDelete: "set null",
    }),
    event: text("event").notNull(),
    status: reportStatusEnum("status"),
    note: text("note"),
    visibility: varchar("visibility", { length: 12 }).notNull().default("public"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ucan_report_events_report_created_idx").on(table.reportId, table.createdAt)],
);

export const auditLogsTable = pgTable(
  "ucan_audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorId: text("actor_id").references(() => usersTable.clerkId, {
      onDelete: "set null",
    }),
    reportId: uuid("report_id").references(() => reportsTable.id, {
      onDelete: "set null",
    }),
    action: varchar("action", { length: 100 }).notNull(),
    beforeState: jsonb("before_state").$type<Record<string, unknown> | null>(),
    afterState: jsonb("after_state").$type<Record<string, unknown> | null>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ucan_audit_actor_created_idx").on(table.actorId, table.createdAt),
    index("ucan_audit_report_created_idx").on(table.reportId, table.createdAt),
  ],
);

export const insertUserSchema = createInsertSchema(usersTable).omit({
  createdAt: true,
  updatedAt: true,
});
export const insertReportSchema = createInsertSchema(reportsTable).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export const insertEvidenceSchema = createInsertSchema(evidenceTable).omit({
  id: true,
  createdAt: true,
});
export const insertReportEventSchema = createInsertSchema(reportEventsTable).omit({
  id: true,
  createdAt: true,
});

export type UcanUser = typeof usersTable.$inferSelect;
export type InsertUcanUser = z.infer<typeof insertUserSchema>;
export type UcanReport = typeof reportsTable.$inferSelect;
export type InsertUcanReport = z.infer<typeof insertReportSchema>;
export type UcanEvidence = typeof evidenceTable.$inferSelect;
export type InsertUcanEvidence = z.infer<typeof insertEvidenceSchema>;
export type UcanReportEvent = typeof reportEventsTable.$inferSelect;
