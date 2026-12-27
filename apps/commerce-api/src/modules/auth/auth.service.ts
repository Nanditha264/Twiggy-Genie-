import crypto from "node:crypto";
import type {
  AuthSessionResponse,
  EvalTokenRequest,
  EvalTokenResponse,
  LoginRequest,
  RegisterRequest,
  UserProfile,
} from "@twiggy/shared-types";
import { ConflictError, NotFoundError, UnauthorizedError } from "../../common/app-error.js";
import type { UserRepository } from "../../repositories/user.repository.js";
import { hashPassword, verifyPassword } from "./password.service.js";
import { issueAccessToken } from "./token.service.js";

const GENERIC_LOGIN_ERROR = "Invalid email or password";

export class AuthService {
  constructor(private readonly userRepository: UserRepository) {}

  async register(input: RegisterRequest): Promise<AuthSessionResponse> {
    const existing = await this.userRepository.findByEmailForAuth(input.email);
    if (existing) {
      throw new ConflictError("An account with this email already exists");
    }

    const passwordHash = await hashPassword(input.password);
    const user = await this.userRepository.createUser({
      name: input.name,
      email: input.email,
      passwordHash,
      city: input.city,
      diet: input.diet,
      allergens: input.allergens,
      defaultBudget: input.defaultBudget ?? null,
      isEvaluationUser: false,
    });

    const token = issueAccessToken({ userId: user.id, tokenType: "user" });
    return { user, token };
  }

  async login(input: LoginRequest): Promise<AuthSessionResponse> {
    const record = await this.userRepository.findByEmailForAuth(input.email);
    if (!record) {
      throw new UnauthorizedError(GENERIC_LOGIN_ERROR);
    }

    const passwordValid = await verifyPassword(input.password, record.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedError(GENERIC_LOGIN_ERROR);
    }

    const token = issueAccessToken({ userId: record.id, tokenType: "user" });
    return { user: record.profile, token };
  }

  async getCurrentUser(userId: string): Promise<UserProfile> {
    const user = await this.userRepository.findProfileById(userId);
    if (!user) {
      throw new NotFoundError("Authenticated user no longer exists");
    }
    return user;
  }

  /**
   * Creates a fresh isolated evaluation user for every valid POST /api/eval/token request
   * and returns a standard JWT bearer token usable by both Commerce API and MCP server.
   */
  async issueEvaluationToken(input: EvalTokenRequest): Promise<EvalTokenResponse> {
    const uniqueSuffix = crypto.randomUUID();
    const internalEmail = `eval-${uniqueSuffix}@eval.twiggy.local`;
    const randomPassword = crypto.randomBytes(32).toString("base64url");
    const passwordHash = await hashPassword(randomPassword);

    const user = await this.userRepository.createUser({
      name: `Eval User (${input.city})`,
      email: internalEmail,
      passwordHash,
      city: input.city,
      diet: input.diet,
      allergens: input.allergens,
      defaultBudget: input.budget,
      isEvaluationUser: true,
    });

    const token = issueAccessToken({ userId: user.id, tokenType: "eval" });
    return { token };
  }
}
