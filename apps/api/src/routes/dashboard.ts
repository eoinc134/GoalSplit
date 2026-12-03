import { Router } from "express";
import type { ApiSuccess, FitnessSnapshot } from "@goalsplit/types";
import { getCurrentUserId } from "../services/user.service.js";
import { getFitnessSnapshot } from "../services/fitness-snapshot.service.js";

export const dashboardRouter = Router();

// The home page's fitness snapshot: each marker over the last 28 days against
// the 28 before. null until an athlete is connected.
dashboardRouter.get("/snapshot", async (_req, res) => {
  const userId = await getCurrentUserId();
  const data = userId ? await getFitnessSnapshot(userId) : null;
  return res.json({ data } satisfies ApiSuccess<FitnessSnapshot | null>);
});
