import { Router, type IRouter } from "express";
import healthRouter from "./health";
import reportRouter from "./reports";
import evidenceRouter from "./evidence";
import analysisRouter from "./analysis";
import profileRouter from "./profile";
import adminRouter from "./admin";
import eventsRouter from "./events";
import telegramRouter from "./telegram";

const router: IRouter = Router();

router.use(healthRouter);
router.use(reportRouter);
router.use(evidenceRouter);
router.use(analysisRouter);
router.use(profileRouter);
router.use(adminRouter);
router.use(eventsRouter);
router.use(telegramRouter);

export default router;
