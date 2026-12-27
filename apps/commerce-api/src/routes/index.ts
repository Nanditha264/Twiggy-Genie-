import { Router, type Router as ExpressRouter } from "express";
import { agentRouter } from "./agent.routes.js";
import { authRouter } from "./auth.routes.js";
import { cartRouter } from "./cart.routes.js";
import { dishesRouter } from "./dishes.routes.js";
import { evalRouter } from "./eval.routes.js";
import { healthRouter } from "./health.routes.js";
import { ordersRouter } from "./orders.routes.js";
import { restaurantsRouter } from "./restaurants.routes.js";
import { usersRouter } from "./users.routes.js";

export const apiRouter: ExpressRouter = Router();

apiRouter.use("/health", healthRouter);
apiRouter.use("/auth", authRouter);
apiRouter.use("/users", usersRouter);
apiRouter.use("/eval", evalRouter);
apiRouter.use("/restaurants", restaurantsRouter);
apiRouter.use("/dishes", dishesRouter);
apiRouter.use("/cart", cartRouter);
apiRouter.use("/orders", ordersRouter);
apiRouter.use("/agent", agentRouter);
