import type {
  UpdatePreferencesRequest,
  UpdateProfileRequest,
  UserProfile,
} from "@twiggy/shared-types";
import { NotFoundError } from "../../common/app-error.js";
import type { UserRepository } from "../../repositories/user.repository.js";

export class UserProfileService {
  constructor(private readonly userRepository: UserRepository) {}

  async getProfile(userId: string): Promise<UserProfile> {
    const profile = await this.userRepository.findProfileById(userId);
    if (!profile) {
      throw new NotFoundError("User profile not found");
    }
    return profile;
  }

  async updateProfile(userId: string, input: UpdateProfileRequest): Promise<UserProfile> {
    return this.userRepository.updateProfile(userId, input);
  }

  async replacePreferences(userId: string, input: UpdatePreferencesRequest): Promise<UserProfile> {
    return this.userRepository.updateProfile(userId, {
      ...(input.city !== undefined ? { city: input.city } : {}),
      ...(input.diet !== undefined ? { diet: input.diet } : {}),
      ...(input.defaultBudget !== undefined ? { defaultBudget: input.defaultBudget } : {}),
      allergens: input.allergens,
    });
  }

  async addAllergens(userId: string, allergens: string[]): Promise<UserProfile> {
    return this.userRepository.addAllergens(userId, allergens);
  }

  async removeAllergen(userId: string, allergenName: string): Promise<UserProfile> {
    return this.userRepository.removeAllergen(userId, allergenName);
  }
}
