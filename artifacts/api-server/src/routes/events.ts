import { Router, type IRouter, type Response } from "express";
import type { UcanUser } from "@workspace/db";
import { requireAuth } from "../middlewares/auth";
import { subscribeToReportEvents } from "../lib/sseHub";

const router: IRouter = Router();

router.get("/events", requireAuth, (req, res): void => {
  const user = res.locals.ucanUser as UcanUser;
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const unsubscribe = subscribeToReportEvents(
    res as Response,
    user.clerkId,
    ["SUPER_ADMIN", "ADMIN", "REVIEWER"].includes(user.role),
  );
  const heartbeat = setInterval(() => {
    if (!res.writableEnded) res.write(": heartbeat\n\n");
  }, 25_000);
  res.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
});

export default router;
