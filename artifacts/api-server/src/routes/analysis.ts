import { Readable } from "node:stream";
import { Router, type IRouter, type Response } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { AnalyzeEvidenceBody, AnalyzeEvidenceResponse } from "@workspace/api-zod";
import { db, evidenceTable, type UcanUser } from "@workspace/db";
import { openai } from "@workspace/integrations-openai-ai-server";
import { ObjectStorageService } from "../lib/objectStorage";
import { requireAuth } from "../middlewares/auth";
import { userRateLimit } from "../middlewares/userRateLimit";

const router: IRouter = Router();
const storage = new ObjectStorageService();
const analysisSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    productCategory: { type: ["string", "null"] },
    productName: { type: ["string", "null"] },
    barcode: { type: ["string", "null"] },
    expirationDate: { type: ["string", "null"] },
    manufacturingDate: { type: ["string", "null"] },
    detectedIssues: { type: "array", items: { type: "string" } },
    labelText: { type: "array", items: { type: "string" } },
    confidence: { type: "number", minimum: 0, maximum: 1 },
    explanation: { type: "string" },
    requiresHumanReview: { type: "boolean" },
    preliminary: { type: "boolean", const: true },
  },
  required: [
    "productCategory",
    "productName",
    "barcode",
    "expirationDate",
    "manufacturingDate",
    "detectedIssues",
    "labelText",
    "confidence",
    "explanation",
    "requiresHumanReview",
    "preliminary",
  ],
} as const;

function requestUser(res: Response): UcanUser {
  return res.locals.ucanUser as UcanUser;
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

router.post("/ai/analyze", requireAuth, userRateLimit("ai-analysis", 10, 60 * 60 * 1000), async (req, res): Promise<void> => {
  const parsed = AnalyzeEvidenceBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const user = requestUser(res);
  const evidence = await db
    .select()
    .from(evidenceTable)
    .where(
      and(
        eq(evidenceTable.userId, user.clerkId),
        eq(evidenceTable.state, "ready"),
        inArray(evidenceTable.id, parsed.data.evidenceIds),
      ),
    );
  if (evidence.length !== new Set(parsed.data.evidenceIds).size) {
    res.status(400).json({ error: "One or more evidence items are unavailable" });
    return;
  }
  const photos = evidence.filter((item) => item.kind === "photo");
  if (photos.length === 0) {
    res.status(422).json({
      error: "AI tahlili uchun kamida bitta jonli surat kerak. Video dalil sifatida saqlanadi, ammo hozircha avtomatik tahlil qilinmaydi.",
    });
    return;
  }

  try {
    const content: Array<
      | { type: "text"; text: string }
      | { type: "image_url"; image_url: { url: string; detail: "high" } }
    > = [
      {
        type: "text",
        text: "Analyze these consumer product photos for visible product category, name, readable labels, barcode, expiration/manufacturing dates, packaging damage, visible contamination, and potential labeling or sanitary concerns. Never guess a barcode or date; return null when illegible or uncertain. Separate observations from possible concerns. Confidence is uncertainty-aware and is not proof of a violation. Explanations should be in Uzbek. The authorized human reviewer makes the final assessment.",
      },
    ];
    for (const item of photos.slice(0, 5)) {
      const objectFile = await storage.getObjectEntityFile(item.objectPath);
      const metadata = await objectFile.getMetadata();
      if (metadata.size && metadata.size > 15 * 1024 * 1024) {
        res.status(413).json({ error: "Image is too large for AI analysis; capture a closer, smaller photo." });
        return;
      }
      const buffer = await streamToBuffer(objectFile.createReadStream());
      content.push({
        type: "image_url",
        image_url: {
          url: `data:${item.contentType};base64,${buffer.toString("base64")}`,
          detail: "high",
        },
      });
    }
    const result = await openai.chat.completions.create({
      model: "gpt-6.1-sol",
      max_completion_tokens: 8192,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "ucan_product_safety_analysis",
          strict: true,
          schema: analysisSchema,
        },
      },
      messages: [
        {
          role: "system",
          content:
            "You provide preliminary visual observations for a consumer safety reporting service. You do not determine legal violations. Never infer exact numbers from unreadable text. Return only fields permitted by the supplied JSON schema.",
        },
        { role: "user", content },
      ],
    });
    const output = result.choices[0]?.message?.content;
    if (!output) throw new Error("AI returned an empty response");
    const structured = JSON.parse(output) as Record<string, unknown>;
    structured.requiresHumanReview = true;
    structured.preliminary = true;
    structured.explanation = `${String(structured.explanation ?? "")} AI tahlili dastlabki kuzatuvdir; yakuniy huquqiy xulosani vakolatli organ beradi.`;
    res.json(AnalyzeEvidenceResponse.parse(structured));
  } catch (error) {
    req.log.error({ err: error }, "Evidence analysis failed");
    res.status(503).json({
      error: "AI tahlili hozircha mavjud emas. Dalillar saqlangan; keyinroq qayta urinib ko'ring.",
    });
  }
});

export default router;
