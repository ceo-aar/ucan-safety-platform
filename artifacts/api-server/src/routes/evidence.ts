import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { and, eq } from "drizzle-orm";
import { Router, type IRouter, type Response } from "express";
import {
  CompleteEvidenceUploadBody,
  CompleteEvidenceUploadResponse,
  CreateEvidenceUploadBody,
  CreateEvidenceUploadResponse,
  DeleteEvidenceParams,
  GetEvidenceParams,
  GetEvidenceResponse,
} from "@workspace/api-zod";
import {
  auditLogsTable,
  db,
  evidenceTable,
  type UcanUser,
} from "@workspace/db";
import { ObjectStorageService } from "../lib/objectStorage";
import { ObjectPermission } from "../lib/objectAcl";
import { requireAuth, requireReviewer } from "../middlewares/auth";
import { userRateLimit } from "../middlewares/userRateLimit";

const router: IRouter = Router();
const storage = new ObjectStorageService();

function requestUser(res: Response): UcanUser {
  return res.locals.ucanUser as UcanUser;
}

function evidenceResponse(
  evidence: typeof evidenceTable.$inferSelect,
) {
  return {
    id: evidence.id,
    kind: evidence.kind,
    objectPath: evidence.objectPath,
    capturedAt: evidence.capturedAt,
    contentType: evidence.contentType,
    sizeBytes: evidence.sizeBytes,
    sha256: evidence.sha256,
    latitude: evidence.latitude,
    longitude: evidence.longitude,
    accuracyMeters: evidence.accuracyMeters,
    viewUrl: `/api/evidence/${evidence.id}/content`,
  };
}

async function mayReadEvidence(evidenceId: string, user: UcanUser): Promise<boolean> {
  const [evidence] = await db
    .select({ userId: evidenceTable.userId })
    .from(evidenceTable)
    .where(eq(evidenceTable.id, evidenceId))
    .limit(1);
  if (!evidence) return false;
  return (
    evidence.userId === user.clerkId ||
    ["SUPER_ADMIN", "ADMIN", "REVIEWER"].includes(user.role)
  );
}

router.post(
  "/evidence/upload-session",
  requireAuth,
  userRateLimit("evidence-upload", 20, 60 * 60 * 1000),
  async (req, res): Promise<void> => {
  const parsed = CreateEvidenceUploadBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { name, size, contentType, kind, capturedAt, sha256 } = parsed.data;
  if (size > 50 * 1024 * 1024) {
    res.status(413).json({ error: "Evidence files must be 50 MB or smaller" });
    return;
  }
  const contentMatchesKind =
    (kind === "photo" && contentType.startsWith("image/")) ||
    (kind === "video" && contentType.startsWith("video/"));
  if (!contentMatchesKind) {
    res.status(400).json({ error: "Evidence kind does not match its MIME type" });
    return;
  }
  const user = requestUser(res);
  const uploadURL = await storage.getObjectEntityUploadURL();
  const objectPath = storage.normalizeObjectEntityPath(uploadURL);
  const [evidence] = await db
    .insert(evidenceTable)
    .values({
      userId: user.clerkId,
      kind,
      originalName: name.replace(/[\\/]/g, "_"),
      contentType,
      sizeBytes: size,
      objectPath,
      capturedAt: new Date(capturedAt),
      sha256: sha256.toLowerCase(),
      latitude: parsed.data.latitude ?? null,
      longitude: parsed.data.longitude ?? null,
      accuracyMeters: parsed.data.accuracyMeters ?? null,
      state: "pending",
    })
    .returning();

  await db.insert(auditLogsTable).values({
    actorId: user.clerkId,
    action: "evidence.upload_started",
    afterState: { evidenceId: evidence.id, kind },
  });
  res.status(201).json(
    CreateEvidenceUploadResponse.parse({
      evidenceId: evidence.id,
      uploadURL,
      objectPath,
    }),
  );
  },
);

router.post("/evidence/complete", requireAuth, async (req, res): Promise<void> => {
  const parsed = CompleteEvidenceUploadBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const user = requestUser(res);
  const [evidence] = await db
    .select()
    .from(evidenceTable)
    .where(
      and(
        eq(evidenceTable.id, parsed.data.evidenceId),
        eq(evidenceTable.userId, user.clerkId),
      ),
    )
    .limit(1);
  if (!evidence) {
    res.status(404).json({ error: "Evidence upload not found" });
    return;
  }
  if (evidence.state !== "pending") {
    res.json(CompleteEvidenceUploadResponse.parse(evidenceResponse(evidence)));
    return;
  }

  const objectFile = await storage.getObjectEntityFile(evidence.objectPath);
  const metadata = await objectFile.getMetadata();
  if (metadata.size !== evidence.sizeBytes || metadata.contentType !== evidence.contentType) {
    res.status(400).json({ error: "Uploaded evidence metadata does not match the capture record" });
    return;
  }
  const hash = createHash("sha256");
  let actualSize = 0;
  for await (const chunk of objectFile.createReadStream()) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    hash.update(bytes);
    actualSize += bytes.length;
  }
  if (actualSize !== evidence.sizeBytes || hash.digest("hex") !== evidence.sha256) {
    await storage.deleteObjectEntity(evidence.objectPath).catch((error: unknown) => {
      req.log.warn({ err: error }, "Unable to remove invalid evidence upload");
    });
    res.status(400).json({ error: "Evidence integrity check failed" });
    return;
  }
  await storage.trySetObjectEntityAclPolicy(evidence.objectPath, {
    owner: user.clerkId,
    visibility: "private",
  });
  const [saved] = await db
    .update(evidenceTable)
    .set({ state: "ready" })
    .where(eq(evidenceTable.id, evidence.id))
    .returning();
  await db.insert(auditLogsTable).values({
    actorId: user.clerkId,
    action: "evidence.upload_completed",
    afterState: { evidenceId: evidence.id, sha256: evidence.sha256 },
  });
  res.json(CompleteEvidenceUploadResponse.parse(evidenceResponse(saved)));
});

router.get("/evidence/:id/content", requireAuth, async (req, res): Promise<void> => {
  const params = GetEvidenceParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const user = requestUser(res);
  const [evidence] = await db
    .select()
    .from(evidenceTable)
    .where(eq(evidenceTable.id, params.data.id))
    .limit(1);
  if (!evidence || evidence.state === "pending" || !(await mayReadEvidence(evidence.id, user))) {
    res.status(404).json({ error: "Evidence not found" });
    return;
  }
  const objectFile = await storage.getObjectEntityFile(evidence.objectPath);
  const allowed = await storage.canAccessObjectEntity({
    userId: user.clerkId,
    objectFile,
    requestedPermission: ObjectPermission.READ,
  });
  if (!allowed) {
    res.status(403).json({ error: "Evidence access denied" });
    return;
  }
  const response = await storage.downloadObject(objectFile, 60);
  res.status(response.status);
  response.headers.forEach((value, key) => res.setHeader(key, value));
  if (response.body) {
    Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
  } else {
    res.end();
  }
});

router.get("/evidence/:id", requireAuth, async (req, res): Promise<void> => {
  const params = GetEvidenceParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const user = requestUser(res);
  const [evidence] = await db
    .select()
    .from(evidenceTable)
    .where(eq(evidenceTable.id, params.data.id))
    .limit(1);
  if (!evidence || evidence.state === "pending" || !(await mayReadEvidence(evidence.id, user))) {
    res.status(404).json({ error: "Evidence not found" });
    return;
  }
  res.json(GetEvidenceResponse.parse(evidenceResponse(evidence)));
});

router.delete("/evidence/:id", requireAuth, async (req, res): Promise<void> => {
  const params = DeleteEvidenceParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const user = requestUser(res);
  const [evidence] = await db
    .select()
    .from(evidenceTable)
    .where(
      and(
        eq(evidenceTable.id, params.data.id),
        eq(evidenceTable.userId, user.clerkId),
      ),
    )
    .limit(1);
  if (!evidence || evidence.reportId) {
    res.status(404).json({ error: "Unattached evidence not found" });
    return;
  }
  if (evidence.state !== "pending") {
    await storage.deleteObjectEntity(evidence.objectPath);
  }
  await db.delete(evidenceTable).where(eq(evidenceTable.id, evidence.id));
  await db.insert(auditLogsTable).values({
    actorId: user.clerkId,
    action: "evidence.deleted",
    afterState: { evidenceId: evidence.id },
  });
  res.sendStatus(204);
});

router.get("/admin/evidence/:id/content", requireAuth, requireReviewer, async (req, res): Promise<void> => {
  const params = GetEvidenceParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const user = requestUser(res);
  const [evidence] = await db
    .select()
    .from(evidenceTable)
    .where(eq(evidenceTable.id, params.data.id))
    .limit(1);
  if (!evidence || evidence.state === "pending") {
    res.status(404).json({ error: "Evidence not found" });
    return;
  }
  const objectFile = await storage.getObjectEntityFile(evidence.objectPath);
  const allowed = await storage.canAccessObjectEntity({
    userId: evidence.userId,
    objectFile,
    requestedPermission: ObjectPermission.READ,
  });
  if (!allowed) {
    res.status(403).json({ error: "Evidence access denied" });
    return;
  }
  const response = await storage.downloadObject(objectFile, 60);
  res.status(response.status);
  response.headers.forEach((value, key) => res.setHeader(key, value));
  if (response.body) {
    Readable.fromWeb(response.body as ReadableStream<Uint8Array>).pipe(res);
  } else {
    res.end();
  }
});

export default router;
