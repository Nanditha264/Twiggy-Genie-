// Public internal workspace exports for @twiggy/mcp-server (and future agent orchestration).
// Importing this module does NOT start the HTTP server or background simulator.

export { getPrismaClient, disconnectDatabase, isDatabaseConfigured } from "./config/database.js";
export {
  AppError,
  NotFoundError,
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
  ConflictError,
  BusinessRuleError,
} from "./common/app-error.js";
export { verifyAccessToken, issueAccessToken } from "./modules/auth/token.service.js";
export { UserRepository } from "./repositories/user.repository.js";
export { DiscoveryService } from "./modules/discovery/discovery.service.js";
export { CartService } from "./modules/cart/cart.service.js";
export { OrdersService } from "./modules/orders/orders.service.js";
export { OrderLifecycleService } from "./modules/orders/order-lifecycle.service.js";
