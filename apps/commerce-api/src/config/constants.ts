import { env } from "./env.js";

/**
 * Backend-authoritative threshold (INR) above which additional order confirmation
 * is required by the assignment specification.
 */
export const DEFAULT_HIGH_VALUE_THRESHOLD_INR = 2000;
export const DEFAULT_CONFIRMATION_EXPIRY_MINUTES = 5;
export const DEFAULT_DELIVERY_FEE_INR = 0;

export function getHighValueThresholdInr(): number {
  const configured = Number(process.env.ORDER_HIGH_VALUE_THRESHOLD_INR);
  if (Number.isFinite(configured) && configured > 0) {
    return configured;
  }
  return env.ORDER_HIGH_VALUE_THRESHOLD_INR || DEFAULT_HIGH_VALUE_THRESHOLD_INR;
}

export function getConfirmationExpiryMinutes(): number {
  const configured = Number(process.env.CONFIRMATION_EXPIRY_MINUTES);
  if (Number.isInteger(configured) && configured >= 1 && configured <= 60) {
    return configured;
  }
  return env.CONFIRMATION_EXPIRY_MINUTES || DEFAULT_CONFIRMATION_EXPIRY_MINUTES;
}

export function getOrderSimulatorIntervalMs(): number {
  const configured = Number(process.env.ORDER_SIMULATOR_INTERVAL_MS);
  if (Number.isInteger(configured) && configured >= 1000) {
    return configured;
  }
  return env.ORDER_SIMULATOR_INTERVAL_MS || 15_000;
}
