-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "veg_type" AS ENUM ('veg', 'egg', 'nonveg');

-- CreateTable
CREATE TABLE "restaurants" (
    "id" UUID NOT NULL,
    "source_id" VARCHAR(32) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "city" VARCHAR(80) NOT NULL,
    "cuisine" VARCHAR(80) NOT NULL,
    "description" TEXT NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "rating" DECIMAL(2,1) NOT NULL,
    "open_hours" VARCHAR(32) NOT NULL,
    "is_open" BOOLEAN NOT NULL,
    "price_band" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "restaurants_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "restaurants_latitude_check" CHECK ("latitude" >= -90 AND "latitude" <= 90),
    CONSTRAINT "restaurants_longitude_check" CHECK ("longitude" >= -180 AND "longitude" <= 180),
    CONSTRAINT "restaurants_rating_check" CHECK ("rating" >= 0 AND "rating" <= 5),
    CONSTRAINT "restaurants_price_band_check" CHECK ("price_band" >= 1 AND "price_band" <= 4)
);

-- CreateTable
CREATE TABLE "dishes" (
    "id" UUID NOT NULL,
    "source_id" VARCHAR(32) NOT NULL,
    "restaurant_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "veg_type" "veg_type" NOT NULL,
    "jain_friendly" BOOLEAN NOT NULL,
    "spice_level" INTEGER NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "prep_minutes" INTEGER NOT NULL,
    "rating" DECIMAL(2,1) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dishes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "dishes_spice_level_check" CHECK ("spice_level" >= 0 AND "spice_level" <= 5),
    CONSTRAINT "dishes_price_check" CHECK ("price" >= 0),
    CONSTRAINT "dishes_prep_minutes_check" CHECK ("prep_minutes" > 0),
    CONSTRAINT "dishes_rating_check" CHECK ("rating" >= 0 AND "rating" <= 5)
);

-- CreateTable
CREATE TABLE "allergens" (
    "id" UUID NOT NULL,
    "name" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "allergens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dish_allergens" (
    "dish_id" UUID NOT NULL,
    "allergen_id" UUID NOT NULL,

    CONSTRAINT "dish_allergens_pkey" PRIMARY KEY ("dish_id","allergen_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "restaurants_source_id_key" ON "restaurants"("source_id");

-- CreateIndex
CREATE INDEX "restaurants_city_idx" ON "restaurants"("city");

-- CreateIndex
CREATE INDEX "restaurants_city_is_open_idx" ON "restaurants"("city", "is_open");

-- CreateIndex
CREATE INDEX "restaurants_cuisine_idx" ON "restaurants"("cuisine");

-- CreateIndex
CREATE INDEX "restaurants_price_band_idx" ON "restaurants"("price_band");

-- CreateIndex
CREATE INDEX "restaurants_rating_idx" ON "restaurants"("rating");

-- CreateIndex
CREATE UNIQUE INDEX "dishes_source_id_key" ON "dishes"("source_id");

-- CreateIndex
CREATE INDEX "dishes_restaurant_id_idx" ON "dishes"("restaurant_id");

-- CreateIndex
CREATE INDEX "dishes_veg_type_idx" ON "dishes"("veg_type");

-- CreateIndex
CREATE INDEX "dishes_jain_friendly_idx" ON "dishes"("jain_friendly");

-- CreateIndex
CREATE INDEX "dishes_price_idx" ON "dishes"("price");

-- CreateIndex
CREATE INDEX "dishes_spice_level_idx" ON "dishes"("spice_level");

-- CreateIndex
CREATE INDEX "dishes_rating_idx" ON "dishes"("rating");

-- CreateIndex
CREATE INDEX "dishes_restaurant_id_veg_type_jain_friendly_idx" ON "dishes"("restaurant_id", "veg_type", "jain_friendly");

-- CreateIndex
CREATE UNIQUE INDEX "allergens_name_key" ON "allergens"("name");

-- CreateIndex
CREATE INDEX "dish_allergens_allergen_id_idx" ON "dish_allergens"("allergen_id");

-- AddForeignKey
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_restaurant_id_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dish_allergens" ADD CONSTRAINT "dish_allergens_dish_id_fkey" FOREIGN KEY ("dish_id") REFERENCES "dishes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dish_allergens" ADD CONSTRAINT "dish_allergens_allergen_id_fkey" FOREIGN KEY ("allergen_id") REFERENCES "allergens"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
