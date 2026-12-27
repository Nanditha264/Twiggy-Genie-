-- CreateEnum
CREATE TYPE "diet_type" AS ENUM ('veg', 'eggetarian', 'nonveg', 'jain');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "password_hash" VARCHAR(255) NOT NULL,
    "city" VARCHAR(80) NOT NULL,
    "diet" "diet_type" NOT NULL,
    "default_budget" DECIMAL(10,2),
    "is_evaluation_user" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_allergens" (
    "user_id" UUID NOT NULL,
    "allergen_id" UUID NOT NULL,

    CONSTRAINT "user_allergens_pkey" PRIMARY KEY ("user_id","allergen_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_city_idx" ON "users"("city");

-- CreateIndex
CREATE INDEX "users_diet_idx" ON "users"("diet");

-- CreateIndex
CREATE INDEX "users_is_evaluation_user_idx" ON "users"("is_evaluation_user");

-- CreateIndex
CREATE INDEX "user_allergens_allergen_id_idx" ON "user_allergens"("allergen_id");

-- AddForeignKey
ALTER TABLE "user_allergens" ADD CONSTRAINT "user_allergens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_allergens" ADD CONSTRAINT "user_allergens_allergen_id_fkey" FOREIGN KEY ("allergen_id") REFERENCES "allergens"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Explicit Phase 3 PostgreSQL data-integrity constraints
ALTER TABLE "users"
  ADD CONSTRAINT "users_default_budget_check" CHECK ("default_budget" IS NULL OR "default_budget" > 0),
  ADD CONSTRAINT "users_email_normalized_check" CHECK ("email" = lower(btrim("email")) AND char_length("email") > 0),
  ADD CONSTRAINT "users_name_nonempty_check" CHECK (char_length(btrim("name")) > 0);
