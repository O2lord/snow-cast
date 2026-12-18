// Shared by the landing page form (browser) and lib/partner-requests.ts (server). Nothing here may import
// server-only code. Keep the limits in step with the check constraints on partner_requests (supabase/schema.sql).

export const PARTNER_KINDS = {
  ngo: "NGO or non-profit",
  government: "Government or extension service",
  funder: "Funder",
  researcher: "Researcher",
  farmer_group: "Farmer group or cooperative",
  other: "Something else",
} as const;

export type PartnerKind = keyof typeof PARTNER_KINDS;

export const MAX_NAME = 100;
export const MAX_ORGANISATION = 120;
export const MAX_MESSAGE = 2000;
