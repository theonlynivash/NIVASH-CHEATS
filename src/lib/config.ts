export type PlanId = "trial" | "weekly" | "monthly";
export type PaidPlanId = "weekly" | "monthly";
export type SupportedCurrency = "INR" | "USD";

export type FeatureFlag =
  | "OVERLAY"
  | "MACRO_RECORD"
  | "MACRO_HUMANIZE"
  | "CHORD_MULTITOUCH"
  | "PROFILE_SYNC";

export interface PlanSpec {
  readonly id: PlanId;
  readonly label: string;
  readonly durationSec: number;
  readonly graceSec: number;
  readonly features: readonly FeatureFlag[];
  readonly pricesMinor: Readonly<Record<SupportedCurrency, number>>;
}

export const DURATIONS = {
  TRIAL_SECONDS: 5 * 60 * 60,
  TRIAL_GRACE_SECONDS: 15 * 60,
  WEEKLY_SECONDS: 7 * 24 * 60 * 60,
  MONTHLY_SECONDS: 30 * 24 * 60 * 60,
  PAID_GRACE_SECONDS: 24 * 60 * 60,
  NONCE_TTL_SECONDS: 5 * 60,
  SESSION_TTL_SECONDS: 30 * 24 * 60 * 60,
} as const;

export const LIMITS = {
  SEAT_LIMIT: 1,
  REBIND_COOLDOWN_DAYS: 30,
  MAX_TRIALS_PER_IP_24H: 3,
  AUTH_RATE_MAX_PER_MIN: 15,
  TRIAL_RATE_MAX_PER_MIN: 10,
  ACTIVATE_RATE_MAX_PER_MIN: 15,
  REFRESH_RATE_MAX_PER_MIN: 30,
  REBIND_RATE_MAX_PER_MIN: 5,
} as const;

export const PLANS: Readonly<Record<PlanId, PlanSpec>> = {
  trial: {
    id: "trial",
    label: "5-Hour Trial",
    durationSec: DURATIONS.TRIAL_SECONDS,
    graceSec: DURATIONS.TRIAL_GRACE_SECONDS,
    features: ["OVERLAY", "MACRO_RECORD"],
    pricesMinor: { INR: 0, USD: 0 },
  },
  weekly: {
    id: "weekly",
    label: "Weekly Key",
    durationSec: DURATIONS.WEEKLY_SECONDS,
    graceSec: DURATIONS.PAID_GRACE_SECONDS,
    features: ["OVERLAY", "MACRO_RECORD", "MACRO_HUMANIZE", "CHORD_MULTITOUCH"],
    pricesMinor: { INR: 14900, USD: 299 },
  },
  monthly: {
    id: "monthly",
    label: "Monthly Key",
    durationSec: DURATIONS.MONTHLY_SECONDS,
    graceSec: DURATIONS.PAID_GRACE_SECONDS,
    features: [
      "OVERLAY",
      "MACRO_RECORD",
      "MACRO_HUMANIZE",
      "CHORD_MULTITOUCH",
      "PROFILE_SYNC",
    ],
    pricesMinor: { INR: 39900, USD: 699 },
  },
};

export const MEDIA_CONFIG = {
  demoVideoUrl: process.env.NEXT_PUBLIC_DEMO_VIDEO_URL ?? "",
} as const;

export const DEVELOPER_EMAIL = "theonlynivash@gmail.com";

