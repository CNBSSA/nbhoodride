import { sql, relations } from 'drizzle-orm';
import {
  serial,
  index,
  uniqueIndex,
  jsonb,
  pgTable,
  timestamp,
  varchar,
  text,
  decimal,
  boolean,
  integer,
  pgEnum,
  date,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// zod 4 (WO #11422) rewrote the library's default refusal words: a missing
// field read "Required" and now reads "Invalid input: expected string,
// received undefined". Several routes hand the first refusal straight to the
// person, so the old words are kept for the two commonest cases, a missing
// field and a value of the wrong kind. A schema's own message still wins;
// every other refusal uses zod's wording.
const kindOf = (v: unknown): string =>
  v === undefined ? "undefined" : v === null ? "null" : Array.isArray(v) ? "array"
    : typeof v === "number" && Number.isNaN(v) ? "nan" : v instanceof Date ? "date" : typeof v;
z.config({
  customError: (issue) => {
    if (issue.code !== "invalid_type") return undefined;
    return issue.input === undefined ? "Required" : `Expected ${issue.expected}, received ${kindOf(issue.input)}`;
  },
});

// All Maryland counties + Baltimore City (used for driver county preference)
export const MD_COUNTIES = [
  "Allegany County",
  "Anne Arundel County",
  "Baltimore City",
  "Baltimore County",
  "Calvert County",
  "Caroline County",
  "Carroll County",
  "Cecil County",
  "Charles County",
  "Dorchester County",
  "Frederick County",
  "Garrett County",
  "Harford County",
  "Howard County",
  "Kent County",
  "Montgomery County",
  "Prince George's County",
  "Queen Anne's County",
  "Somerset County",
  "St. Mary's County",
  "Talbot County",
  "Washington County",
  "Wicomico County",
  "Worcester County",
] as const;

export type MdCounty = typeof MD_COUNTIES[number];

// Session storage table (required for session-based auth)
export const sessions = pgTable(
  "sessions",
  {
    sid: varchar("sid").primaryKey(),
    sess: jsonb("sess").notNull(),
    expire: timestamp("expire").notNull(),
  },
  (table) => [index("IDX_session_expire").on(table.expire)],
);

// User storage table
export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  email: varchar("email").unique(),
  password: varchar("password"),
  firstName: varchar("first_name"),
  lastName: varchar("last_name"),
  profileImageUrl: varchar("profile_image_url"),
  phone: varchar("phone"),
  isDriver: boolean("is_driver").default(false),
  // Admin-granted "trusted community member" badge surfaced as ✓ Verified on
  // the profile (client/src/pages/Profile.tsx). Distinct from emailVerifiedAt
  // (the timestamp of the email-click verification step at signup) — the
  // audit flagged this as a confusing pair, so flagging the difference here.
  isVerified: boolean("is_verified").default(false),
  isAdmin: boolean("is_admin").default(false),
  isSuperAdmin: boolean("is_super_admin").default(false),
  isApproved: boolean("is_approved").default(false),
  approvedBy: varchar("approved_by"),
  isSuspended: boolean("is_suspended").default(false),
  rating: decimal("rating", { precision: 3, scale: 2 }).default("5.00"),
  totalRides: integer("total_rides").default(0),
  emergencyContact: varchar("emergency_contact"),
  stripeCustomerId: varchar("stripe_customer_id"),
  stripePaymentMethodId: varchar("stripe_payment_method_id"),
  virtualCardBalance: decimal("virtual_card_balance", { precision: 10, scale: 2 }).default("0.00"),
  promoRidesRemaining: integer("promo_rides_remaining").default(0),
  passwordResetToken: varchar("password_reset_token"),
  passwordResetExpiry: timestamp("password_reset_expiry"),
  // Email verification
  emailVerificationToken: varchar("email_verification_token"),
  emailVerificationExpiry: timestamp("email_verification_expiry"),
  emailVerifiedAt: timestamp("email_verified_at"),
  // Set when the login gate admitted this account WITHOUT verification because
  // the server could not send a verification email. Recorded per user so that
  // repairing email delivery does not retroactively lock out people who were
  // already let in. Distinct from emailVerifiedAt: it records a waiver, not a
  // proof of ownership.
  emailVerificationWaivedAt: timestamp("email_verification_waived_at"),
  // Account deletion (store-policy requirement): set when the user deletes
  // their account; the row is retained anonymized for financial records.
  deletedAt: timestamp("deleted_at"),
  // Registration & consent tracking
  registrationCompletedAt: timestamp("registration_completed_at"),
  termsAcceptedAt: timestamp("terms_accepted_at"),
  privacyAcceptedAt: timestamp("privacy_accepted_at"),
  // TCPA: when this user agreed to receive ride-related SMS. Null means no
  // consent on file — transactional ride texts to them must not be sent.
  smsConsentAt: timestamp("sms_consent_at"),
  // Activity tracking
  lastLoginAt: timestamp("last_login_at"),
  // Per-account login throttling (R-L5). failedLoginAttempts increments on
  // each wrong password and resets on success; once it crosses the threshold
  // (5) we set lockoutUntil and refuse logins until that timestamp passes.
  // IP-based rate limiting (authLimiter) protects the endpoint; this protects
  // a specific account from credential-stuffing across IPs.
  failedLoginAttempts: integer("failed_login_attempts").default(0),
  lockoutUntil: timestamp("lockout_until"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_users_created_at").on(table.createdAt),
]);

// Driver profiles
export const driverProfiles = pgTable("driver_profiles", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  licenseNumber: varchar("license_number"),
  licenseImageUrl: varchar("license_image_url"),
  insuranceImageUrl: varchar("insurance_image_url"),
  // Vehicle photos uploaded during onboarding before a vehicles row is created
  // (vehicle make/model/year/etc are captured separately during admin review).
  vehiclePhotoUrls: jsonb("vehicle_photo_urls").$type<string[]>().default([]),
  isOnline: boolean("is_online").default(false),
  isVerifiedNeighbor: boolean("is_verified_neighbor").default(false),
  isSuspended: boolean("is_suspended").default(false),
  approvalStatus: varchar("approval_status").default("pending"),
  discountRate: decimal("discount_rate", { precision: 3, scale: 2 }).default("0.00"),
  currentLocation: jsonb("current_location").$type<{lat: number, lng: number}>(),
  // What this driver is cleared for beyond ordinary rides: medical transport,
  // deliveries (shared/driverBadges.ts). Granted by the operator; an unbadged
  // driver is never shown that work and cannot claim it.
  badges: text("badges").array().notNull().default(sql`ARRAY[]::text[]`),
  /**
   * Where the weekly payday sends this driver's money. Saved from the last
   * payout they asked for, so the automatic Friday run has somewhere to go
   * without asking again. A driver with neither is skipped and told why.
   */
  payoutMethod: varchar("payout_method"),
  payoutDetails: varchar("payout_details"),
  // Counties this driver accepts rides in. Empty array = all Maryland counties accepted.
  acceptedCounties: text("accepted_counties").array().notNull().default(sql`ARRAY[]::text[]`),
  // Daily session — cleared when driver goes offline or at midnight
  dailyCounties: text("daily_counties").array(),
  dailySessionStart: timestamp("daily_session_start"),
  // Background check identifiers (Checkr)
  checkrCandidateId: varchar("checkr_candidate_id"),
  checkrReportId: varchar("checkr_report_id"),
  // When this driver's last WebSocket closed and nothing has re-joined since
  // (shared/driverPresence.ts). Null while a socket is open. Their claimed
  // scheduled rides are released only once this is older than the grace.
  presenceDroppedAt: timestamp("presence_dropped_at"),
  // When the position in current_location was last written (shared/
  // liveLocation.ts). updated_at moves on any profile change, so the
  // ride-risk watch used to read a fresh profile edit as a fresh position.
  locationUpdatedAt: timestamp("location_updated_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_driver_profiles_user_id").on(table.userId),
  index("idx_driver_profiles_is_online").on(table.isOnline),
  index("idx_driver_profiles_approval_status").on(table.approvalStatus),
]);

// Vehicle information
export const vehicles = pgTable("vehicles", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driverProfileId: varchar("driver_profile_id").notNull().references(() => driverProfiles.id),
  make: varchar("make").notNull(),
  model: varchar("model").notNull(),
  year: integer("year").notNull(),
  color: varchar("color").notNull(),
  licensePlate: varchar("license_plate").notNull(),
  photos: jsonb("photos").$type<string[]>().default([]),
  /** Phase F4 — EV fleet incentives */
  isEv: boolean("is_ev").default(false),
  fuelType: varchar("fuel_type").default("gas"),
  /** Rider-requestable vehicle class (standard / xl / suv / wheelchair). */
  vehicleType: varchar("vehicle_type").default("standard"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
  /** Set when this row mirrors a PG Ride fleet car assigned to the driver (server/rental/drivers.ts). */
  rentalCarId: varchar("rental_car_id"),
  /** Set when this row mirrors a fleet management account's car given to the driver (server/fleet/drivers.ts). */
  fleetCarId: varchar("fleet_car_id"),
});

// Ride status enum
export const rideStatusEnum = pgEnum("ride_status", [
  "pending",
  "accepted",
  "driver_arriving",
  "in_progress",
  "completed",
  "cancelled",
  // Terminal outcome distinct from `cancelled`: driver arrived, waited the
  // full no-show window inside the pickup geofence, rider never appeared.
  // Kept separate so reliability stats and disputes can tell the two apart.
  "no_show"
]);

// Payment status enum
export const paymentStatusEnum = pgEnum("payment_status", [
  "pending_payment",
  "authorized",
  "paid_card",
  "paid_cash",
  "cancelled_with_fee",
  "cancelled",
  "disputed",
  "settlement_failed"
]);

// Payment method enum
export const paymentMethodEnum = pgEnum("payment_method", [
  "cash",
  "card",
  // Commercial jobs: billed to the organization on a statement, never charged at the ride.
  "invoice"
]);

// Ownership status enum
export const ownershipStatusEnum = pgEnum("ownership_status", [
  "none",
  "ad_hoc",
  "lifetime"
]);

// Share certificate status enum
export const shareCertStatusEnum = pgEnum("share_cert_status", [
  "active",
  "revoked",
  "transferred"
]);

// Profit declaration status enum
export const profitDeclStatusEnum = pgEnum("profit_decl_status", [
  "draft",
  "declared",
  "distributed"
]);

// Rides table
export const rides = pgTable("rides", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  riderId: varchar("rider_id").notNull().references(() => users.id),
  driverId: varchar("driver_id").references(() => users.id),
  pickupLocation: jsonb("pickup_location").$type<{lat: number, lng: number, address: string}>().notNull(),
  destinationLocation: jsonb("destination_location").$type<{lat: number, lng: number, address: string}>().notNull(),
  pickupInstructions: text("pickup_instructions"),
  status: rideStatusEnum("status").default("pending"),
  // Cash is no longer taken (shared/paymentMethods.ts). The enum keeps `cash`
  // because rides booked before that still carry it and must still settle.
  paymentMethod: paymentMethodEnum("payment_method").default("card"),
  estimatedFare: decimal("estimated_fare", { precision: 8, scale: 2 }),
  actualFare: decimal("actual_fare", { precision: 8, scale: 2 }),
  distance: decimal("distance", { precision: 8, scale: 2 }),
  duration: integer("duration"),
  tipAmount: decimal("tip_amount", { precision: 8, scale: 2 }).default("0.00"),
  /** PG Ride's share of the fare, fixed at completion (see shared/payoutPolicy.ts). */
  platformFee: decimal("platform_fee", { precision: 8, scale: 2 }),
  /** What the driver is credited for this ride: 85% of the fare + 100% of the tip. */
  driverEarnings: decimal("driver_earnings", { precision: 8, scale: 2 }),
  paymentStatus: paymentStatusEnum("payment_status").default("pending_payment"),
  stripePaymentIntentId: varchar("stripe_payment_intent_id"),
  virtualAmountAuthorized: decimal("virtual_amount_authorized", { precision: 8, scale: 2 }).default("0.00"),
  stripeAuthorizedAmount: decimal("stripe_authorized_amount", { precision: 8, scale: 2 }).default("0.00"),
  refundedAmount: decimal("refunded_amount", { precision: 8, scale: 2 }),
  cancellationFee: decimal("cancellation_fee", { precision: 8, scale: 2 }),
  cancellationReason: text("cancellation_reason"),
  driverTraveledDistance: decimal("driver_traveled_distance", { precision: 8, scale: 2 }),
  driverTraveledTime: integer("driver_traveled_time"),
  routePath: jsonb("route_path").$type<Array<{lat: number, lng: number, timestamp: number}>>(),
  cashReceivedAt: timestamp("cash_received_at"),
  paidBy: varchar("paid_by").references(() => users.id),
  riderRating: integer("rider_rating"),
  driverRating: integer("driver_rating"),
  riderReview: text("rider_review"),
  driverReview: text("driver_review"),
  scheduledAt: timestamp("scheduled_at"),
  pickupCounty: varchar("pickup_county"),
  sharedRideGroupId: varchar("shared_ride_group_id"),
  wantsSharedRide: boolean("wants_shared_ride").default(false),
  sharedFareDiscount: decimal("shared_fare_discount", { precision: 8, scale: 2 }).default("0.00"),
  groupId: varchar("group_id"),
  rideType: varchar("ride_type").default("solo"),
  /** Book for someone else — payer is riderId; passenger fields name the rider. */
  bookedForFriend: boolean("booked_for_friend").default(false),
  passengerName: varchar("passenger_name"),
  passengerPhone: varchar("passenger_phone"),
  /** Rider preference: standard, xl, suv, wheelchair */
  requestedVehicleType: varchar("requested_vehicle_type"),
  /** Vehicle-class multiplier the quote was priced with (1.00 for standard / wheelchair). */
  vehicleFareMultiplier: decimal("vehicle_fare_multiplier", { precision: 4, scale: 2 }).default("1.00"),
  pickupStops: jsonb("pickup_stops").$type<Array<{lat: number, lng: number, address: string}>>(),
  /** Extra destinations on the way, in order, between pickup and destination ("Add a stop"). */
  stops: jsonb("stops").$type<Array<{lat: number, lng: number, address: string}>>(),
  /** Set when this ride was booked automatically by a standing weekly plan (shared/weeklyPlan.ts). */
  planId: varchar("plan_id"),
  originalFare: decimal("original_fare", { precision: 8, scale: 2 }),
  groupDiscountAmount: decimal("group_discount_amount", { precision: 8, scale: 2 }).default("0.00"),
  promoDiscountApplied: decimal("promo_discount_applied", { precision: 8, scale: 2 }).default("0.00"),
  acceptedAt: timestamp("accepted_at"),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  /** Stamped by confirm-arrival; anchors the rider no-show wait timer. */
  arrivedAt: timestamp("arrived_at"),
  /**
   * Idempotency stamps for the scheduled-ride minute sweep (same pattern as
   * circuit cutoffNotifiedAt): each key records when that reminder/warning
   * stage fired, so a 1-minute sweep never re-sends a stage and restarts
   * don't duplicate. Keys: w120/w15/w5 (rider warnings), b120/b60/b15
   * (driver re-broadcasts), r30 (reminder), c60/c30 (confirm nudges).
   */
  reminderStamps: jsonb("reminder_stamps").$type<Record<string, string>>().default({}),
  /** Who ended the ride early — userId, or "system" for auto-cancellations. */
  cancelledBy: varchar("cancelled_by"),
  /** rider | driver | system | admin — drives reliability stats. */
  cancelledByRole: varchar("cancelled_by_role"),
  /**
   * Set when the rider was re-quoted after their coworker group shrank
   * (shared/groupRatePolicy.ts): cancelling is free until this moment.
   */
  freeCancelUntil: timestamp("free_cancel_until"),
  /**
   * Fleet management accounts, slice 4: set when the ride was driven in a
   * fleet's car (shared/fleet.ts fleetRideFor, decided once at completion or
   * when a fee is earned). driverEarnings is then the driver's 75% of their
   * fare share plus the whole tip, and fleetShare the fleet owner's 25%.
   */
  fleetCarId: varchar("fleet_car_id"),
  fleetOrgId: varchar("fleet_org_id"),
  fleetShare: decimal("fleet_share", { precision: 8, scale: 2 }),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_rides_rider_id").on(table.riderId),
  index("idx_rides_driver_id").on(table.driverId),
  index("idx_rides_status").on(table.status),
  index("idx_rides_created_at").on(table.createdAt),
]);

// Shared ride groups (cluster scheduling)
export const sharedRideGroups = pgTable("shared_ride_groups", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  scheduledAt: timestamp("scheduled_at").notNull(),
  destinationLabel: varchar("destination_label").notNull(),
  destinationLat: decimal("destination_lat", { precision: 10, scale: 6 }).notNull(),
  destinationLng: decimal("destination_lng", { precision: 10, scale: 6 }).notNull(),
  radiusMiles: decimal("radius_miles", { precision: 4, scale: 2 }).default("2.00"),
  maxRiders: integer("max_riders").default(4),
  riderCount: integer("rider_count").default(0),
  status: varchar("status").default("open"),
  driverId: varchar("driver_id").references(() => users.id),
  discountPct: integer("discount_pct").default(30),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Ride groups — for Mode 3 (multi-stop, organizer pays) and Mode 4 (code-based shared schedule)
export const rideGroups = pgTable("ride_groups", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  scheduleCode: varchar("schedule_code", { length: 12 }).unique(),
  organizerId: varchar("organizer_id").notNull().references(() => users.id),
  groupType: varchar("group_type").notNull(),
  sharedDestination: jsonb("shared_destination").$type<{lat: number, lng: number, address: string}>(),
  maxSlots: integer("max_slots").default(3),
  filledSlots: integer("filled_slots").default(1),
  status: varchar("status").default("open"),
  driverId: varchar("driver_id").references(() => users.id),
  discountActive: boolean("discount_active").default(false),
  /**
   * Who can join a shared_schedule group:
   *   "code" — invite code only (private crew; the default, and what all
   *            legacy groups become)
   *   "open" — also published in the app so nearby workers heading the same
   *            way can take an empty seat (codeless join, corridor-checked)
   */
  visibility: varchar("visibility").default("code"),
  scheduledAt: timestamp("scheduled_at"),
  // Set when this group is a materialized weekly run of a circuit
  // (docs/CIRCUITS_LAUNCH_PLAN.md). Lazy-created on first seat booking.
  circuitId: varchar("circuit_id").references(() => circuits.id),
  // Reminder idempotency stamps (circuit runs): set once when the cutoff /
  // pre-departure notifications have been sent, so the minute sweep never
  // re-sends across restarts.
  cutoffNotifiedAt: timestamp("cutoff_notified_at"),
  departureNotifiedAt: timestamp("departure_notified_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Push notification subscriptions
export const pushSubscriptions = pgTable("push_subscriptions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

// Driver payout requests
export const payoutRequests = pgTable("payout_requests", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driverId: varchar("driver_id").notNull().references(() => users.id),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  payoutMethod: varchar("payout_method").notNull(), // 'zelle' | 'cashapp' | 'paypal' | 'check'
  payoutDetails: varchar("payout_details").notNull(), // phone/email/address for payout
  status: varchar("status").default("pending"), // 'pending' | 'processing' | 'paid' | 'rejected'
  adminNote: text("admin_note"),
  processedBy: varchar("processed_by").references(() => users.id),
  processedAt: timestamp("processed_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Dispute reports
export const disputes = pgTable("disputes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rideId: varchar("ride_id").notNull().references(() => rides.id),
  reporterId: varchar("reporter_id").notNull().references(() => users.id),
  issueType: varchar("issue_type").notNull(),
  description: text("description").notNull(),
  status: varchar("status").default("pending"),
  resolution: text("resolution"),
  resolvedBy: varchar("resolved_by").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

/** Lost & found — rider↔driver item coordination on completed rides. */
export const lostFoundReports = pgTable("lost_found_reports", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rideId: varchar("ride_id").notNull().references(() => rides.id),
  riderId: varchar("rider_id").notNull().references(() => users.id),
  driverId: varchar("driver_id").notNull().references(() => users.id),
  itemDescription: text("item_description").notNull(),
  itemCategory: varchar("item_category").default("other").notNull(),
  status: varchar("status").default("reported").notNull(),
  driverNote: text("driver_note"),
  riderNote: text("rider_note"),
  adminNote: text("admin_note"),
  resolvedBy: varchar("resolved_by").references(() => users.id),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_lost_found_ride").on(table.rideId),
  index("idx_lost_found_rider").on(table.riderId),
  index("idx_lost_found_driver").on(table.driverId),
  index("idx_lost_found_status").on(table.status),
]);

// Emergency incidents
export const emergencyIncidents = pgTable("emergency_incidents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  rideId: varchar("ride_id").references(() => rides.id),
  incidentType: varchar("incident_type").notNull(),
  location: jsonb("location").$type<{lat: number, lng: number}>(),
  description: text("description"),
  status: varchar("status").default("active"),
  shareToken: varchar("share_token").unique(),
  emergencyContactAlerted: boolean("emergency_contact_alerted").default(false),
  lastLocationUpdate: timestamp("last_location_update"),
  // Admin triage: who acknowledged/resolved the incident and when. Lets the
  // super-admin ops surface show an auditable queue instead of relying on a
  // WebSocket push reaching a currently-open dashboard tab.
  acknowledgedAt: timestamp("acknowledged_at"),
  acknowledgedBy: varchar("acknowledged_by").references(() => users.id),
  resolvedAt: timestamp("resolved_at"),
  resolvedBy: varchar("resolved_by").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// ============================================================
// OWNERSHIP & BACK OFFICE TABLES
// ============================================================

// Weekly driving hours log - tracks hours per driver per week
export const driverWeeklyHours = pgTable("driver_weekly_hours", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driverId: varchar("driver_id").notNull().references(() => users.id),
  weekStart: date("week_start").notNull(),
  totalMinutes: integer("total_minutes").default(0),
  rideCount: integer("ride_count").default(0),
  qualifiesWeek: boolean("qualifies_week").default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

// Driver ownership status - tracks qualification progress
export const driverOwnership = pgTable("driver_ownership", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driverId: varchar("driver_id").notNull().references(() => users.id).unique(),
  status: ownershipStatusEnum("status").default("none"),
  totalQualifyingWeeks: integer("total_qualifying_weeks").default(0),
  totalLifetimeMinutes: integer("total_lifetime_minutes").default(0),
  year1Minutes: integer("year1_minutes").default(0),
  year2Minutes: integer("year2_minutes").default(0),
  year3Minutes: integer("year3_minutes").default(0),
  year4Minutes: integer("year4_minutes").default(0),
  year5Minutes: integer("year5_minutes").default(0),
  trackingStartDate: timestamp("tracking_start_date"),
  adHocQualificationDate: timestamp("ad_hoc_qualification_date"),
  lifetimeQualificationDate: timestamp("lifetime_qualification_date"),
  graceDeadline: timestamp("grace_deadline"),
  ratingAtQualification: decimal("rating_at_qualification", { precision: 3, scale: 2 }),
  backgroundCheckStatus: varchar("background_check_status").default("pending"),
  backgroundCheckDate: timestamp("background_check_date"),
  hasAdverseRecord: boolean("has_adverse_record").default(false),
  violationNotes: text("violation_notes"),
  removedFromDriving: boolean("removed_from_driving").default(false),
  removalReason: text("removal_reason"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Share certificates - issued to qualifying drivers
export const shareCertificates = pgTable("share_certificates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  ownerId: varchar("owner_id").notNull().references(() => users.id),
  ownershipId: varchar("ownership_id").notNull().references(() => driverOwnership.id),
  certificateNumber: varchar("certificate_number").notNull().unique(),
  sharePercentage: decimal("share_percentage", { precision: 8, scale: 4 }),
  status: shareCertStatusEnum("status").default("active"),
  issuedAt: timestamp("issued_at").defaultNow(),
  revokedAt: timestamp("revoked_at"),
  revokeReason: text("revoke_reason"),
  transferredTo: varchar("transferred_to").references(() => users.id),
  transferredAt: timestamp("transferred_at"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Ownership rebalance log - audit trail of share redistributions
export const ownershipRebalanceLog = pgTable("ownership_rebalance_log", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  eventType: varchar("event_type").notNull(),
  triggeredBy: varchar("triggered_by").references(() => users.id),
  affectedDriverId: varchar("affected_driver_id").references(() => users.id),
  previousSnapshot: jsonb("previous_snapshot").$type<Record<string, number>>(),
  newSnapshot: jsonb("new_snapshot").$type<Record<string, number>>(),
  totalActiveOwners: integer("total_active_owners").default(0),
  driverPoolPercentage: decimal("driver_pool_percentage", { precision: 5, scale: 2 }).default("49.00"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
});

// Profit declarations - yearly profit declared by admin/board
export const profitDeclarations = pgTable("profit_declarations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  fiscalYear: integer("fiscal_year").notNull(),
  totalRevenue: decimal("total_revenue", { precision: 12, scale: 2 }),
  totalExpenses: decimal("total_expenses", { precision: 12, scale: 2 }),
  netProfit: decimal("net_profit", { precision: 12, scale: 2 }),
  distributableProfit: decimal("distributable_profit", { precision: 12, scale: 2 }),
  status: profitDeclStatusEnum("status").default("draft"),
  declaredBy: varchar("declared_by").references(() => users.id),
  declaredAt: timestamp("declared_at"),
  distributedAt: timestamp("distributed_at"),
  boardNotes: text("board_notes"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// Profit distributions - individual payouts to owners
export const profitDistributions = pgTable("profit_distributions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  declarationId: varchar("declaration_id").notNull().references(() => profitDeclarations.id),
  ownerId: varchar("owner_id").notNull().references(() => users.id),
  sharePercentage: decimal("share_percentage", { precision: 8, scale: 4 }),
  ownershipType: ownershipStatusEnum("ownership_type"),
  amount: decimal("amount", { precision: 12, scale: 2 }),
  status: varchar("status").default("pending"),
  paidAt: timestamp("paid_at"),
  paymentMethod: varchar("payment_method"),
  paymentReference: varchar("payment_reference"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  // AH-062: a given (declaration, owner) pair must be unique so a re-invoked
  // distributeProfits() can't insert duplicates. Combined with a transaction
  // wrapper and an explicit duplicate check this makes the function safe to
  // retry after a partial crash.
  index("idx_profit_distributions_declaration_owner_unique")
    .on(table.declarationId, table.ownerId),
]);

// Admin activity log - audit trail for admin actions
export const adminActivityLog = pgTable("admin_activity_log", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  adminId: varchar("admin_id").notNull().references(() => users.id),
  action: varchar("action").notNull(),
  targetType: varchar("target_type"),
  targetId: varchar("target_id"),
  details: jsonb("details").$type<Record<string, any>>(),
  createdAt: timestamp("created_at").defaultNow(),
});

// Immutable ledger of every virtual card balance change
export const walletTransactions = pgTable("wallet_transactions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(), // positive = credit, negative = debit
  balanceAfter: decimal("balance_after", { precision: 10, scale: 2 }).notNull(),
  reason: varchar("reason", { length: 100 }).notNull(), // e.g. 'ride_charge', 'tip', 'refund', 'topup', 'payout', 'dispute_refund'
  rideId: varchar("ride_id"),
  disputeId: varchar("dispute_id"),
  performedBy: varchar("performed_by"), // admin userId if manually adjusted
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("idx_wallet_user_created").on(table.userId, table.createdAt),
]);

// AH-065: idempotency log for incoming webhooks. Stripe (and Checkr) retry
// delivery on any non-2xx response or network timeout; without this table
// a successful-but-slow handler could be invoked multiple times and apply
// the same state transition repeatedly (e.g. paying a driver twice on
// charge.refunded). Unique constraint on (provider, event_id) makes the
// INSERT itself the locking primitive — try-insert-then-process means a
// duplicate gets rejected before any side effects fire.
export const processedWebhookEvents = pgTable("processed_webhook_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  provider: varchar("provider").notNull(), // 'stripe' | 'checkr'
  eventId: varchar("event_id").notNull(),
  eventType: varchar("event_type"),
  processedAt: timestamp("processed_at").defaultNow().notNull(),
}, (table) => [
  // UNIQUE, not a plain index: claimWebhookEvent relies on a duplicate INSERT
  // throwing a unique violation (webhook idempotency + the settlement-retry
  // mutex). The live DB enforces this via CONSTRAINT processed_webhook_events_
  // unique in scripts/migrate.mjs — this mirrors it in schema-as-code so the two
  // never drift.
  uniqueIndex("idx_processed_webhook_provider_event").on(table.provider, table.eventId),
]);

// ============================================================
// RELATIONS
// ============================================================

export const usersRelations = relations(users, ({ one, many }) => ({
  driverProfile: one(driverProfiles, {
    fields: [users.id],
    references: [driverProfiles.userId],
  }),
  ridesAsRider: many(rides, { relationName: "rider" }),
  ridesAsDriver: many(rides, { relationName: "driver" }),
  disputes: many(disputes),
  emergencyIncidents: many(emergencyIncidents),
  ownership: one(driverOwnership, {
    fields: [users.id],
    references: [driverOwnership.driverId],
  }),
  shareCertificates: many(shareCertificates),
  profitDistributions: many(profitDistributions),
}));

export const driverProfilesRelations = relations(driverProfiles, ({ one, many }) => ({
  user: one(users, {
    fields: [driverProfiles.userId],
    references: [users.id],
  }),
  vehicles: many(vehicles),
}));

export const vehiclesRelations = relations(vehicles, ({ one }) => ({
  driverProfile: one(driverProfiles, {
    fields: [vehicles.driverProfileId],
    references: [driverProfiles.id],
  }),
}));

export const ridesRelations = relations(rides, ({ one, many }) => ({
  rider: one(users, {
    fields: [rides.riderId],
    references: [users.id],
    relationName: "rider",
  }),
  driver: one(users, {
    fields: [rides.driverId],
    references: [users.id],
    relationName: "driver",
  }),
  disputes: many(disputes),
}));

export const disputesRelations = relations(disputes, ({ one }) => ({
  ride: one(rides, {
    fields: [disputes.rideId],
    references: [rides.id],
  }),
  reporter: one(users, {
    fields: [disputes.reporterId],
    references: [users.id],
  }),
}));

export const emergencyIncidentsRelations = relations(emergencyIncidents, ({ one }) => ({
  user: one(users, {
    fields: [emergencyIncidents.userId],
    references: [users.id],
  }),
  ride: one(rides, {
    fields: [emergencyIncidents.rideId],
    references: [rides.id],
  }),
}));

export const driverOwnershipRelations = relations(driverOwnership, ({ one, many }) => ({
  driver: one(users, {
    fields: [driverOwnership.driverId],
    references: [users.id],
  }),
  certificates: many(shareCertificates),
}));

export const shareCertificatesRelations = relations(shareCertificates, ({ one }) => ({
  owner: one(users, {
    fields: [shareCertificates.ownerId],
    references: [users.id],
  }),
  ownership: one(driverOwnership, {
    fields: [shareCertificates.ownershipId],
    references: [driverOwnership.id],
  }),
}));

export const profitDeclarationsRelations = relations(profitDeclarations, ({ many }) => ({
  distributions: many(profitDistributions),
}));

export const profitDistributionsRelations = relations(profitDistributions, ({ one }) => ({
  declaration: one(profitDeclarations, {
    fields: [profitDistributions.declarationId],
    references: [profitDeclarations.id],
  }),
  owner: one(users, {
    fields: [profitDistributions.ownerId],
    references: [users.id],
  }),
}));

export const driverWeeklyHoursRelations = relations(driverWeeklyHours, ({ one }) => ({
  driver: one(users, {
    fields: [driverWeeklyHours.driverId],
    references: [users.id],
  }),
}));

// AI Assistant conversations
export const conversations = pgTable("conversations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  title: text("title").notNull().default("New Chat"),
  createdAt: timestamp("created_at").defaultNow(),
});

// AI Assistant messages
export const chatMessages = pgTable("chat_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  conversationId: varchar("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  role: varchar("role").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  user: one(users, {
    fields: [conversations.userId],
    references: [users.id],
  }),
  messages: many(chatMessages),
}));

export const chatMessagesRelations = relations(chatMessages, ({ one }) => ({
  conversation: one(conversations, {
    fields: [chatMessages.conversationId],
    references: [conversations.id],
  }),
}));

// ============================================================
// DRIVER RATE CARDS
// ============================================================

export const driverRateCards = pgTable("driver_rate_cards", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driverId: varchar("driver_id").notNull().references(() => users.id).unique(),
  minimumFare: decimal("minimum_fare", { precision: 8, scale: 2 }).default("7.65"),
  baseFare: decimal("base_fare", { precision: 8, scale: 2 }).default("4.00"),
  perMinuteRate: decimal("per_minute_rate", { precision: 8, scale: 4 }).default("0.2900"),
  perMileRate: decimal("per_mile_rate", { precision: 8, scale: 4 }).default("0.9000"),
  surgeAdjustment: decimal("surge_adjustment", { precision: 8, scale: 2 }).default("0.00"),
  useSuggested: boolean("use_suggested").default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const driverRateCardsRelations = relations(driverRateCards, ({ one }) => ({
  driver: one(users, {
    fields: [driverRateCards.driverId],
    references: [users.id],
  }),
}));

// Central, admin-set fare rate that applies to EVERY ride app-wide. PG Ride
// runs Uber-style (the platform sets one competitive price) rather than letting
// each driver set their own, so fare math reads from this single row instead of
// per-driver rate cards. Kept as a one-row table keyed by a fixed id.
export const platformRateCard = pgTable("platform_rate_card", {
  id: varchar("id").primaryKey().default("platform"),
  minimumFare: decimal("minimum_fare", { precision: 8, scale: 2 }).default("7.65"),
  baseFare: decimal("base_fare", { precision: 8, scale: 2 }).default("4.00"),
  perMinuteRate: decimal("per_minute_rate", { precision: 8, scale: 4 }).default("0.2900"),
  perMileRate: decimal("per_mile_rate", { precision: 8, scale: 4 }).default("0.9000"),
  surgeAdjustment: decimal("surge_adjustment", { precision: 8, scale: 2 }).default("0.00"),
  /** Vehicle-class pricing (shared/vehicleTypes.ts): XL and SUV multiply the standard fare. */
  xlMultiplier: decimal("xl_multiplier", { precision: 4, scale: 2 }).default("1.50"),
  suvMultiplier: decimal("suv_multiplier", { precision: 4, scale: 2 }).default("1.80"),
  updatedBy: varchar("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type PlatformRateCard = typeof platformRateCard.$inferSelect;

// ============================================================
// ANALYTICS & SELF-LEARNING TABLES
// ============================================================

export const eventTracking = pgTable("event_tracking", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").references(() => users.id),
  eventType: varchar("event_type").notNull(),
  eventCategory: varchar("event_category").notNull(),
  eventData: jsonb("event_data").$type<Record<string, any>>(),
  sessionId: varchar("session_id"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_event_type").on(table.eventType),
  index("idx_event_category").on(table.eventCategory),
  index("idx_event_created").on(table.createdAt),
]);

export const aiFeedback = pgTable("ai_feedback", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  messageId: varchar("message_id").notNull().references(() => chatMessages.id, { onDelete: "cascade" }),
  conversationId: varchar("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id),
  rating: varchar("rating").notNull(),
  reason: text("reason"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const platformInsights = pgTable("platform_insights", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  insightType: varchar("insight_type").notNull(),
  category: varchar("category").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  data: jsonb("data").$type<Record<string, any>>(),
  severity: varchar("severity").default("info"),
  isRead: boolean("is_read").default(false),
  isActionable: boolean("is_actionable").default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

export const faqEntries = pgTable("faq_entries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  category: varchar("category").notNull(),
  sourceCount: integer("source_count").default(1),
  isPublished: boolean("is_published").default(false),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

/** RAG knowledge base — FAQ, insights, policies indexed for AI assistant retrieval. */
export const knowledgeChunks = pgTable("knowledge_chunks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sourceType: varchar("source_type").notNull(),
  sourceId: varchar("source_id"),
  title: text("title").notNull(),
  content: text("content").notNull(),
  /** Hash-based embedding (384-dim); upgrade to external embed API when keyed. */
  embedding: jsonb("embedding").$type<number[]>(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_knowledge_source").on(table.sourceType, table.sourceId),
]);

/** In-app notification inbox (push is optional via VAPID). */
export const inAppNotifications = pgTable("in_app_notifications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  type: varchar("type").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  data: jsonb("data").$type<Record<string, any>>(),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_in_app_notif_user").on(table.userId),
  index("idx_in_app_notif_created").on(table.createdAt),
]);

// Reliability events — every error that reached a person (app error, crash,
// server 5xx, failed push enable) and every ride-risk page, as rows, so the
// Rider Promise Review can count "how many people hit an error yesterday"
// instead of relying on Telegram history. Written fire-and-forget by
// server/riderAlerts.ts through server/reliabilityEvents.ts.
export const reliabilityEvents = pgTable("reliability_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  kind: varchar("kind").notNull(),
  userId: varchar("user_id"),
  page: varchar("page"),
  message: text("message"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("idx_reliability_events_created").on(table.createdAt),
  index("idx_reliability_events_kind").on(table.kind),
]);

// ── Commercial riders (shared/commercial.ts) ──
// An organization books rides and deliveries for other people and is billed
// for them. Every commercial job is still a row in `rides` (dispatch,
// claiming, tracking, paging and the driver app all key off it); the
// commercial detail lives in `commercial_jobs`, joined one to one, so rider
// flows never learn it exists.
export const organizations = pgTable("organizations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: varchar("name").notNull(),
  /** medical | business | food | fleet (a fleet supplies cars and drivers and never books; shared/fleet.ts) */
  category: varchar("category").notNull(),
  /** active | paused — paused organizations cannot book. An account that applied for itself, a fleet or a booking one, is also pending or rejected (sent back). */
  status: varchar("status").notNull().default("active"),
  /** weekly_debit | net_terms */
  billingMode: varchar("billing_mode").notNull().default("weekly_debit"),
  /** Charged to the organization on every completed job, on top of the fare. */
  facilityFee: decimal("facility_fee", { precision: 8, scale: 2 }).notNull().default("0.00"),
  contactName: varchar("contact_name"),
  contactEmail: varchar("contact_email"),
  contactPhone: varchar("contact_phone"),
  address: jsonb("address").$type<{ lat?: number; lng?: number; address?: string }>(),
  notes: text("notes"),
  stripeCustomerId: varchar("stripe_customer_id"),
  /** The bank account or card the weekly debit is taken from. */
  defaultPaymentMethodId: varchar("default_payment_method_id"),
  /** us_bank_account | card — what the desk attached, for the words shown. */
  defaultPaymentMethodKind: varchar("default_payment_method_kind"),
  /** Cancellation / no-show terms, per agreement (slice 3). */
  terms: jsonb("terms").$type<Record<string, unknown>>(),
  /** Whether the parcel form starts with "ask the recipient to approve the delivery fee first" (shared/recipientApproval.ts). */
  askRecipientByDefault: boolean("ask_recipient_by_default").notNull().default(false),
  /** A fleet's business: legal name, EIN, kind (shared/fleet.ts checkFleetApplication). Null for other organizations. */
  fleetDetails: jsonb("fleet_details").$type<{ legalName: string; ein: string; businessType: string }>(),
  /** A booking account that applied for itself: its legal name, EIN, kind (shared/orgApplication.ts). Null for accounts PG Ride created. */
  businessDetails: jsonb("business_details").$type<{ legalName: string; ein: string; businessType: string }>(),
  /** PG Ride's note when a fleet application is sent back; the owner sees it. */
  reviewNote: text("review_note"),
  /** Where a fleet is paid (the business's own account): shared/fleet.ts FLEET_PAYOUT_METHODS. */
  payoutMethod: varchar("payout_method"),
  payoutDetails: varchar("payout_details"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const organizationMembers = pgTable("organization_members", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: varchar("organization_id").notNull().references(() => organizations.id),
  userId: varchar("user_id").notNull().references(() => users.id),
  /** owner | requester | billing */
  role: varchar("role").notNull().default("requester"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("uq_organization_member").on(table.organizationId, table.userId),
  index("idx_organization_members_user").on(table.userId),
]);

/** An email invited to an organization before it holds an account (shared/invitations.ts). */
export const organizationInvitations = pgTable("organization_invitations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: varchar("organization_id").notNull().references(() => organizations.id),
  email: varchar("email").notNull(),
  /** owner | requester | billing */
  role: varchar("role").notNull().default("requester"),
  /** sha256 of the link token; the token itself is never stored. */
  tokenHash: varchar("token_hash").notNull(),
  invitedBy: varchar("invited_by").notNull().references(() => users.id),
  expiresAt: timestamp("expires_at").notNull(),
  acceptedAt: timestamp("accepted_at"),
  acceptedUserId: varchar("accepted_user_id").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("uq_organization_invitation_email").on(table.organizationId, table.email),
  index("idx_organization_invitations_token").on(table.tokenHash),
]);
export type OrganizationInvitation = typeof organizationInvitations.$inferSelect;

/** The recipient book: people an organization sends parcels to again and again (shared/recipients.ts). */
export const organizationRecipients = pgTable("organization_recipients", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: varchar("organization_id").notNull().references(() => organizations.id),
  name: varchar("name").notNull(),
  /** Ten digits, or null. */
  phone: varchar("phone"),
  address: jsonb("address").$type<{ lat: number; lng: number; address: string }>().notNull(),
  /** person | reception | unattended (shared/deliveries.ts). */
  handover: varchar("handover").notNull().default("person"),
  note: text("note"),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  archivedAt: timestamp("archived_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("idx_organization_recipients_org").on(table.organizationId),
  uniqueIndex("uq_organization_recipient_phone").on(table.organizationId, table.phone).where(sql`phone IS NOT NULL`),
]);
export type OrganizationRecipient = typeof organizationRecipients.$inferSelect;

export const commercialJobs = pgTable("commercial_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rideId: varchar("ride_id").notNull().unique().references(() => rides.id),
  organizationId: varchar("organization_id").notNull().references(() => organizations.id),
  /** The member who booked it (or the admin booking on the organization's behalf). */
  requesterId: varchar("requester_id").references(() => users.id),
  category: varchar("category").notNull(),
  /** Short number the facility and the driver can say aloud: J-00042. */
  jobNumber: serial("job_number").notNull(),
  poNumber: varchar("po_number"),
  notes: text("notes"),
  facilityFee: decimal("facility_fee", { precision: 8, scale: 2 }).notNull().default("0.00"),
  waitMinutes: integer("wait_minutes").notNull().default(0),
  waitFee: decimal("wait_fee", { precision: 8, scale: 2 }).notNull().default("0.00"),
  cancellationFee: decimal("cancellation_fee", { precision: 8, scale: 2 }).notNull().default("0.00"),
  /** Deliveries (slice 6): a job with no passenger. */
  parcelSize: varchar("parcel_size"),
  /** person | reception | unattended — how the parcel changes hands, which decides the proof (shared/deliveries.ts). */
  handover: varchar("handover"),
  /** none | awaiting | approved | declined | expired | cancelled — the recipient's answer to the delivery fee (shared/recipientApproval.ts). No money moves. */
  recipientApproval: varchar("recipient_approval").notNull().default("none"),
  /** The link the recipient answers from: /approve/<token>. Known to the desk that booked it. */
  recipientApprovalToken: varchar("recipient_approval_token"),
  /** The delivery fee shown to the recipient, frozen at booking. */
  recipientFee: decimal("recipient_fee", { precision: 8, scale: 2 }),
  recipientApprovedAt: timestamp("recipient_approved_at"),
  /** The link the receiver opens from the "delivered" text: /delivered/<token> (server/commercial/delivered.ts). */
  proofShareToken: varchar("proof_share_token"),
  recipientNudgedAt: timestamp("recipient_nudged_at"),
  shopAskedAt: timestamp("shop_asked_at"),
  pickupContact: jsonb("pickup_contact").$type<{ name: string; phone?: string | null; note?: string | null }>(),
  dropContact: jsonb("drop_contact").$type<{ name: string; phone?: string | null; note?: string | null }>(),
  windowStart: timestamp("window_start"),
  windowEnd: timestamp("window_end"),
  /** Who received the passenger or the parcel, and the photo if there is one. */
  proof: jsonb("proof").$type<Record<string, unknown>>(),
  /** The standing order this job came from, if any (slice 3). */
  standingOrderId: varchar("standing_order_id"),
  /** Eastern service date "YYYY-MM-DD": one job per order, date and leg. */
  serviceDate: varchar("service_date"),
  /** out | return */
  leg: varchar("leg").notNull().default("out"),
  /** For a will-call return: the outbound job it belongs to. */
  returnOf: varchar("return_of"),
  /** open | statement | paid */
  billedStatus: varchar("billed_status").notNull().default("open"),
  statementId: varchar("statement_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("idx_commercial_jobs_recipient_token").on(table.recipientApprovalToken),
  index("idx_commercial_jobs_proof_share_token").on(table.proofShareToken),
  index("idx_commercial_jobs_org").on(table.organizationId),
  // One job per standing order, service date and leg: the sweep can run as
  // often as it likes and never books the same trip twice.
  uniqueIndex("uq_commercial_job_standing").on(table.standingOrderId, table.serviceDate, table.leg),
  uniqueIndex("uq_commercial_job_return_of").on(table.returnOf),
]);

// One week's work, priced and collected: issued the following Monday and
// charged to the organization's bank account (shared/billingCycle.ts). Jobs
// carry the statement id once issued, so a job is billed exactly once.
export const commercialStatements = pgTable("commercial_statements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: varchar("organization_id").notNull().references(() => organizations.id),
  /** The Eastern date of the week's Monday, "YYYY-MM-DD". */
  periodKey: varchar("period_key").notNull(),
  periodLabel: varchar("period_label").notNull(),
  periodStart: timestamp("period_start").notNull(),
  periodEnd: timestamp("period_end").notNull(),
  jobCount: integer("job_count").notNull().default(0),
  total: decimal("total", { precision: 10, scale: 2 }).notNull().default("0.00"),
  /** open | charging | paid | failed | void */
  status: varchar("status").notNull().default("open"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  stripePaymentIntentId: varchar("stripe_payment_intent_id"),
  issuedAt: timestamp("issued_at").defaultNow().notNull(),
  paidAt: timestamp("paid_at"),
}, (table) => [
  uniqueIndex("uq_commercial_statement_period").on(table.organizationId, table.periodKey),
]);
export type CommercialStatement = typeof commercialStatements.$inferSelect;

// A facility's recurring instruction: "Monday, Wednesday, Friday at 6:10 AM,
// return when the patient is ready". Jobs are booked from it a week ahead
// (server/commercial/standingOrders.ts); rules in shared/commercialTerms.ts.
export const commercialStandingOrders = pgTable("commercial_standing_orders", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: varchar("organization_id").notNull().references(() => organizations.id),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  passengerName: varchar("passenger_name").notNull(),
  passengerPhone: varchar("passenger_phone"),
  pickup: jsonb("pickup").$type<{ lat: number; lng: number; address: string }>().notNull(),
  destination: jsonb("destination").$type<{ lat: number; lng: number; address: string }>().notNull(),
  /** 0 = Sunday … 6 = Saturday. */
  days: jsonb("days").$type<number[]>().notNull(),
  departureHour: integer("departure_hour").notNull(),
  departureMinute: integer("departure_minute").notNull().default(0),
  /** none | fixed | will_call */
  returnMode: varchar("return_mode").notNull().default("none"),
  returnHour: integer("return_hour"),
  returnMinute: integer("return_minute"),
  vehicleType: varchar("vehicle_type").notNull().default("standard"),
  notes: text("notes"),
  poNumber: varchar("po_number"),
  /** ride | delivery — a standing delivery books a parcel each service day (slice 4 of the delivery plan, 2026-09-17). */
  kind: varchar("kind").notNull().default("ride"),
  parcelSize: varchar("parcel_size"),
  handover: varchar("handover"),
  pickupContact: jsonb("pickup_contact").$type<{ name: string; phone?: string | null; note?: string | null }>(),
  dropContact: jsonb("drop_contact").$type<{ name: string; phone?: string | null; note?: string | null }>(),
  windowHours: integer("window_hours"),
  isActive: boolean("is_active").notNull().default(true),
  pausedAt: timestamp("paused_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("idx_commercial_standing_orders_org").on(table.organizationId),
]);
export type CommercialStandingOrder = typeof commercialStandingOrders.$inferSelect;
export type Organization = typeof organizations.$inferSelect;
export type OrganizationMember = typeof organizationMembers.$inferSelect;
export type CommercialJob = typeof commercialJobs.$inferSelect;

export const agentAuditLog = pgTable("agent_audit_log", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  agent: varchar("agent").notNull(),
  action: varchar("action").notNull(),
  userId: varchar("user_id").references(() => users.id),
  rideId: varchar("ride_id").references(() => rides.id),
  reasoning: text("reasoning"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").defaultNow(),
});

/** Autonomy dial — how much the orchestrator can do without confirmation (B5). */
export const userAutonomySettings = pgTable("user_autonomy_settings", {
  userId: varchar("user_id").primaryKey().references(() => users.id),
  autonomyLevel: integer("autonomy_level").default(1).notNull(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

/** Parsed delegative intents from voice/text (B2).
 *
 * Privacy / retention notes (post-supervisor review):
 *  - `utterance` holds raw user input. It's PII-adjacent (often
 *    includes addresses or names) so the user FK uses ON DELETE
 *    CASCADE — deleting a user must remove their intents too.
 *  - Scheduled purge: rows older than 90 days deleted daily (03:00 UTC)
 *    via `purgeExpiredMobilityIntents`; admin can trigger manually.
 */
export const mobilityIntents = pgTable("mobility_intents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  intentType: varchar("intent_type").notNull(),
  utterance: text("utterance"),
  payload: jsonb("payload").$type<Record<string, unknown>>(),
  status: varchar("status").default("parsed"),
  createdAt: timestamp("created_at").defaultNow(),
});

/** Cached GenUI spec per active ride (B1). */
export const rideSurfaceCache = pgTable("ride_surface_cache", {
  rideId: varchar("ride_id").primaryKey().references(() => rides.id, { onDelete: "cascade" }),
  spec: jsonb("spec").$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

/** Saved ride templates — home, work, repeat (B4). */
export const rideTemplates = pgTable("ride_templates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  label: varchar("label").notNull(),
  pickup: jsonb("pickup").$type<{ lat: number; lng: number; address: string }>(),
  destination: jsonb("destination").$type<{ lat: number; lng: number; address: string }>().notNull(),
  isDefault: boolean("is_default").default(false),
  createdAt: timestamp("created_at").defaultNow(),
});

/** Guardian / family tracking share links (B7).
 *
 * Security model (post-supervisor review):
 *  - expires_at is NOT NULL. Server-enforced max of 7 days. A nullable
 *    expiry was a "link lives forever" footgun.
 *  - revoked_at supports soft-revocation. getGuardianLinkByToken filters
 *    on (expires_at > now AND revoked_at IS NULL) so a rider can kill
 *    a shared link immediately without waiting for the 24h TTL.
 *  - rider_user_id is indexed so the rider can list and revoke their
 *    own active links cheaply.
 */
export const guardianLinks = pgTable("guardian_links", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  riderUserId: varchar("rider_user_id").notNull().references(() => users.id),
  guardianName: varchar("guardian_name").notNull(),
  shareToken: varchar("share_token").notNull().unique(),
  activeRideId: varchar("active_ride_id").references(() => rides.id),
  expiresAt: timestamp("expires_at").notNull(),
  revokedAt: timestamp("revoked_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_guardian_links_rider").on(table.riderUserId),
]);

/** Rider↔driver trust graph edges (C1). */
export const trustEdges = pgTable("trust_edges", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  riderId: varchar("rider_id").notNull().references(() => users.id),
  driverId: varchar("driver_id").notNull().references(() => users.id),
  edgeType: varchar("edge_type").notNull().default("rode_together"),
  rideCount: integer("ride_count").default(0),
  lastRideAt: timestamp("last_ride_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_trust_edges_rider").on(table.riderId),
  index("idx_trust_edges_driver").on(table.driverId),
]);

/** Rider favorite drivers (C3). */
export const favoriteDrivers = pgTable("favorite_drivers", {
  riderId: varchar("rider_id").notNull().references(() => users.id),
  driverId: varchar("driver_id").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_favorite_drivers_rider").on(table.riderId),
]);

/** Rider trust matching preferences (C3). */
export const riderTrustPreferences = pgTable("rider_trust_preferences", {
  userId: varchar("user_id").primaryKey().references(() => users.id),
  /** 0 = open, 1 = rode together only, 2 = within 2 degrees */
  maxSeparationDegrees: integer("max_separation_degrees").default(0).notNull(),
  preferFavorites: boolean("prefer_favorites").default(true),
  updatedAt: timestamp("updated_at").defaultNow(),
});

/** Community referral chains (C4). */
export const communityReferrals = pgTable("community_referrals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  referrerId: varchar("referrer_id").notNull().references(() => users.id),
  referredId: varchar("referred_id").references(() => users.id),
  referralCode: varchar("referral_code").notNull().unique(),
  chainType: varchar("chain_type").notNull(),
  status: varchar("status").default("pending"),
  creditAmount: decimal("credit_amount", { precision: 8, scale: 2 }),
  createdAt: timestamp("created_at").defaultNow(),
});

/** Community mobility anchors — churches, campuses, Metro (C5). */
export const communityAnchors = pgTable("community_anchors", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  anchorType: varchar("anchor_type").notNull(),
  name: text("name").notNull(),
  location: jsonb("location").$type<{ lat: number; lng: number; address?: string }>(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

/** Pre-set community corridors — anchor-to-anchor quick booking. */
export const communityRoutes = pgTable("community_routes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  routeCategory: varchar("route_category").notNull(),
  destinationLocation: jsonb("destination_location").$type<{ lat: number; lng: number; address: string }>().notNull(),
  fromAnchorId: varchar("from_anchor_id").references(() => communityAnchors.id),
  toAnchorId: varchar("to_anchor_id").references(() => communityAnchors.id),
  sortOrder: integer("sort_order").default(0),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
});

/** In-ride rider ↔ driver messages (quick + free-text). */
export const rideMessages = pgTable("ride_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rideId: varchar("ride_id").notNull().references(() => rides.id, { onDelete: "cascade" }),
  senderId: varchar("sender_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  senderRole: varchar("sender_role").notNull(),
  kind: varchar("kind").notNull().default("text"),
  messageKey: varchar("message_key"),
  body: text("body").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  index("ride_messages_ride_created_idx").on(table.rideId, table.createdAt),
]);

/** Phase D1 — Hourly demand forecast grid (extends heatmap). */
export const demandForecasts = pgTable("demand_forecasts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  gridLat: decimal("grid_lat", { precision: 10, scale: 6 }).notNull(),
  gridLng: decimal("grid_lng", { precision: 10, scale: 6 }).notNull(),
  hourOfDay: integer("hour_of_day").notNull(),
  dayOfWeek: integer("day_of_week").notNull(),
  forecastDate: timestamp("forecast_date").notNull(),
  predictedRides: integer("predicted_rides").default(0),
  confidence: decimal("confidence", { precision: 4, scale: 2 }).default("0.50"),
  lastUpdated: timestamp("last_updated").defaultNow(),
});

/** Phase D4 — Community bonus pool (no surge; subsidize undersupply). */
export const communityBonusPool = pgTable("community_bonus_pool", {
  id: varchar("id").primaryKey().default("default"),
  balance: decimal("balance", { precision: 12, scale: 2 }).default("0.00"),
  totalAllocated: decimal("total_allocated", { precision: 12, scale: 2 }).default("0.00"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const bonusAllocations = pgTable("bonus_allocations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driverId: varchar("driver_id").notNull().references(() => users.id),
  rideId: varchar("ride_id").references(() => rides.id),
  amount: decimal("amount", { precision: 8, scale: 2 }).notNull(),
  reason: text("reason"),
  zoneLabel: varchar("zone_label"),
  createdAt: timestamp("created_at").defaultNow(),
});

/** Phase D6 — Recurring ride auto-rebook prompts. */
export const recurringRideSchedules = pgTable("recurring_ride_schedules", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id").notNull().references(() => users.id),
  templateId: varchar("template_id").references(() => rideTemplates.id),
  label: varchar("label").notNull(),
  pickup: jsonb("pickup").$type<{ lat: number; lng: number; address: string }>(),
  destination: jsonb("destination").$type<{ lat: number; lng: number; address: string }>().notNull(),
  recurrence: varchar("recurrence").notNull().default("weekly"),
  dayOfWeek: integer("day_of_week").notNull(),
  preferredHour: integer("preferred_hour").notNull().default(9),
  preferredMinute: integer("preferred_minute").notNull().default(0),
  /** solo_schedule | coworker_group | circuit */
  rideKind: varchar("ride_kind").notNull().default("solo_schedule"),
  circuitId: varchar("circuit_id").references(() => circuits.id),
  options: jsonb("options").$type<Record<string, unknown>>().default({}),
  lastPromptAt: timestamp("last_prompt_at"),
  isActive: boolean("is_active").default(true),
  createdAt: timestamp("created_at").defaultNow(),
});


/**
 * Standing weekly ride plans (shared/weeklyPlan.ts) — "same route, same
 * time, Mon–Fri". Each occurrence is booked ahead as an ordinary scheduled
 * ride (rides.plan_id points back here) at the per-ride fare locked when the
 * plan was created. Nothing is prepaid; every ride settles on its own.
 */
export const weeklyRidePlans = pgTable("weekly_ride_plans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  riderId: varchar("rider_id").notNull().references(() => users.id),
  label: varchar("label").notNull().default("Weekly ride"),
  pickup: jsonb("pickup").$type<{ lat: number; lng: number; address: string }>().notNull(),
  destination: jsonb("destination").$type<{ lat: number; lng: number; address: string }>().notNull(),
  stops: jsonb("stops").$type<Array<{ lat: number; lng: number; address: string }>>(),
  pickupInstructions: text("pickup_instructions"),
  /** Days of the week the ride runs, 0 = Sunday … 6 = Saturday. */
  days: jsonb("days").$type<number[]>().notNull(),
  departureHour: integer("departure_hour").notNull(),
  departureMinute: integer("departure_minute").notNull().default(0),
  timezone: varchar("timezone").notNull().default("America/New_York"),
  /** One-off quote for the same trip, before the plan rate. */
  fullFare: decimal("full_fare", { precision: 8, scale: 2 }).notNull(),
  /** What each plan ride is booked at — locked for the life of the plan. */
  perRideFare: decimal("per_ride_fare", { precision: 8, scale: 2 }).notNull(),
  quotedMiles: decimal("quoted_miles", { precision: 8, scale: 2 }),
  quotedMinutes: integer("quoted_minutes"),
  pickupCounty: varchar("pickup_county"),
  /** Rider asked for a particular driver; each booked ride is offered to them first. */
  preferredDriverId: varchar("preferred_driver_id").references(() => users.id),
  isActive: boolean("is_active").notNull().default(true),
  pausedAt: timestamp("paused_at"),
  /** Latest departure the sweep has booked, so the rolling window is cheap to top up. */
  bookedThrough: timestamp("booked_through"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

/**
 * Circuits (docs/CIRCUITS_LAUNCH_PLAN.md) — named recurring shared runs that
 * form the published weekly timetable: "Sunday Church Circuit, 9:00am,
 * Largo Town Center → First Baptist, 3 seats, $6/seat". Admins define
 * circuits; weekly run generation and rider booking build on ride_groups.
 */
export const circuits = pgTable("circuits", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: varchar("name").notNull(),
  description: text("description"),
  // The org/facility that concentrates riders on this circuit (church,
  // warehouse, senior center) — anchors are the launch marketing channel.
  anchorName: varchar("anchor_name"),
  pickup: jsonb("pickup").$type<{ lat: number; lng: number; address: string }>().notNull(),
  destination: jsonb("destination").$type<{ lat: number; lng: number; address: string }>().notNull(),
  dayOfWeek: integer("day_of_week").notNull(), // 0 = Sunday … 6 = Saturday
  departureHour: integer("departure_hour").notNull(), // 0–23 local time
  departureMinute: integer("departure_minute").notNull().default(0),
  seatCount: integer("seat_count").notNull().default(3),
  farePerSeat: decimal("fare_per_seat", { precision: 8, scale: 2 }).notNull(),
  // Booking closes this many hours before departure so the driver's
  // manifest is fixed (Phase 1 item 4 consumes this).
  cutoffHoursBefore: integer("cutoff_hours_before").notNull().default(12),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

/**
 * Database-backed object storage — fallback for driver document uploads when
 * no GCS bucket is configured (launch scale: a handful of drivers, a few MB
 * each). When GCS_BUCKET_NAME is set, uploads go to GCS instead and this
 * table simply stops growing. Content is stored base64 in text for
 * simplicity; ACL is owner-or-admin.
 */
export const storedObjects = pgTable("stored_objects", {
  id: varchar("id").primaryKey(),
  ownerUserId: varchar("owner_user_id").notNull().references(() => users.id),
  contentType: varchar("content_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  dataBase64: text("data_base64").notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

/** Phase E3 — Admin approve-and-apply queue for agent actions. */
export const agentActionProposals = pgTable("agent_action_proposals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  agent: varchar("agent").notNull(),
  action: varchar("action").notNull(),
  status: varchar("status").default("pending").notNull(),
  userId: varchar("user_id").references(() => users.id),
  rideId: varchar("ride_id").references(() => rides.id),
  payload: jsonb("payload").$type<Record<string, unknown>>(),
  reasoning: text("reasoning"),
  proposedAt: timestamp("proposed_at").defaultNow(),
  reviewedBy: varchar("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at"),
  reviewNote: text("review_note"),
});

/** Phase E2 — Driver compliance (W-9, doc expiry). */
export const complianceRecords = pgTable("compliance_records", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driverId: varchar("driver_id").notNull().references(() => users.id),
  recordType: varchar("record_type").notNull(),
  status: varchar("status").default("missing").notNull(),
  expiresAt: timestamp("expires_at"),
  taxCompliancePath: varchar("tax_compliance_path"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
  index("idx_compliance_driver").on(table.driverId),
]);

/** Phase E4 — SMS booking session state. */
export const smsBookingSessions = pgTable("sms_booking_sessions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  phone: varchar("phone").notNull().unique(),
  userId: varchar("user_id").references(() => users.id),
  state: varchar("state").default("idle").notNull(),
  context: jsonb("context").$type<Record<string, unknown>>(),
  activeRideId: varchar("active_ride_id").references(() => rides.id),
  updatedAt: timestamp("updated_at").defaultNow(),
  createdAt: timestamp("created_at").defaultNow(),
});

/**
 * Operational announcements sent by an admin to riders and/or drivers.
 * Stored so there is an auditable record of what was told to whom and when —
 * important when the message is a compliance or safety instruction.
 */
export const announcements = pgTable("announcements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  createdBy: varchar("created_by").notNull().references(() => users.id),
  title: varchar("title").notNull(),
  body: text("body").notNull(),
  /** all | riders | drivers | specific */
  audience: varchar("audience").notNull(),
  /** Populated when audience = specific. */
  targetUserIds: jsonb("target_user_ids").$type<string[]>(),
  /** Urgent notices reach users who muted routine notifications. */
  urgent: boolean("urgent").default(false).notNull(),
  emailAlso: boolean("email_also").default(false).notNull(),
  recipientCount: integer("recipient_count").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

/**
 * Phone numbers that have opted out of SMS (replied STOP), keyed by the
 * number itself rather than a user id — the people we text most often, the
 * passengers on a ride booked for a friend, have no account at all. Every
 * outbound message checks this table first, and START clears the row.
 */
export const smsOptOuts = pgTable("sms_opt_outs", {
  phone: varchar("phone").primaryKey(),
  optedOutAt: timestamp("opted_out_at").defaultNow().notNull(),
  source: varchar("source").default("stop_keyword").notNull(),
});

/** Phase F1 — L4 readiness research (waypoint quality, disengagement). */
export const l4ReadinessEvents = pgTable("l4_readiness_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  rideId: varchar("ride_id").notNull().references(() => rides.id),
  driverId: varchar("driver_id").notNull().references(() => users.id),
  eventType: varchar("event_type").notNull(),
  waypointQuality: decimal("waypoint_quality", { precision: 4, scale: 3 }),
  speedMph: decimal("speed_mph", { precision: 6, scale: 2 }),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => [
  index("idx_l4_readiness_ride").on(table.rideId),
]);

/** Phase F2 — Share certificate provenance hash (off-chain SHA-256 v1). */
export const certificateProvenance = pgTable("certificate_provenance", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  certificateId: varchar("certificate_id").notNull().references(() => shareCertificates.id).unique(),
  contentHash: varchar("content_hash").notNull(),
  algorithm: varchar("algorithm").notNull().default("sha256"),
  payloadVersion: varchar("payload_version").default("v1"),
  onChainTxId: varchar("on_chain_tx_id"),
  createdAt: timestamp("created_at").defaultNow(),
});

/** Phase F3 — Transit feed cache (WMATA, MARC, regional bus). */
export const transitFeedCache = pgTable("transit_feed_cache", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  agency: varchar("agency").notNull(),
  externalId: varchar("external_id"),
  alertType: varchar("alert_type").notNull(),
  title: varchar("title").notNull(),
  summary: text("summary"),
  severity: varchar("severity").default("info"),
  rawPayload: jsonb("raw_payload").$type<Record<string, unknown>>(),
  expiresAt: timestamp("expires_at"),
  fetchedAt: timestamp("fetched_at").defaultNow(),
}, (table) => [
  index("idx_transit_feed_agency").on(table.agency),
  index("idx_transit_feed_expires").on(table.expiresAt),
]);

/** Phase E6/E7 — Calm Ride mode + language preference. */
export const userRidePreferences = pgTable("user_ride_preferences", {
  userId: varchar("user_id").primaryKey().references(() => users.id),
  calmRideMode: varchar("calm_ride_mode").default("off").notNull(),
  preferredLanguage: varchar("preferred_language").default("en").notNull(),
  minimizeNotifications: boolean("minimize_notifications").default(false),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const demandHeatmap = pgTable("demand_heatmap", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  gridLat: decimal("grid_lat", { precision: 10, scale: 6 }).notNull(),
  gridLng: decimal("grid_lng", { precision: 10, scale: 6 }).notNull(),
  hourOfDay: integer("hour_of_day").notNull(),
  dayOfWeek: integer("day_of_week").notNull(),
  rideCount: integer("ride_count").default(0),
  avgFare: decimal("avg_fare", { precision: 8, scale: 2 }),
  avgWaitTime: integer("avg_wait_time"),
  lastUpdated: timestamp("last_updated").defaultNow(),
});

export const driverScorecard = pgTable("driver_scorecard", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  driverId: varchar("driver_id").notNull().references(() => users.id).unique(),
  totalRidesCompleted: integer("total_rides_completed").default(0),
  totalRidesCancelled: integer("total_rides_cancelled").default(0),
  acceptanceRate: decimal("acceptance_rate", { precision: 5, scale: 2 }).default("0.00"),
  completionRate: decimal("completion_rate", { precision: 5, scale: 2 }).default("0.00"),
  avgRating: decimal("avg_rating", { precision: 3, scale: 2 }).default("5.00"),
  avgResponseTime: integer("avg_response_time"),
  totalEarnings: decimal("total_earnings", { precision: 12, scale: 2 }).default("0.00"),
  peakHoursWorked: jsonb("peak_hours_worked").$type<Record<string, number>>(),
  bestZones: jsonb("best_zones").$type<Array<{lat: number, lng: number, count: number}>>(),
  disputeCount: integer("dispute_count").default(0),
  sosCount: integer("sos_count").default(0),
  lastUpdated: timestamp("last_updated").defaultNow(),
});

export const safetyAlerts = pgTable("safety_alerts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  alertType: varchar("alert_type").notNull(),
  severity: varchar("severity").notNull(),
  targetUserId: varchar("target_user_id").references(() => users.id),
  title: text("title").notNull(),
  description: text("description"),
  data: jsonb("data").$type<Record<string, any>>(),
  isResolved: boolean("is_resolved").default(false),
  resolvedBy: varchar("resolved_by").references(() => users.id),
  resolvedAt: timestamp("resolved_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

// ── Car rental (PG Ride Car Rental Master Plan; rules in shared/rental.ts,
// server in server/rental/, behind RENTAL_ENABLED). Phase 1 lists PG Ride's
// own fleet; owner_kind and owner_user_id are there for private owners in
// phase 2. Only fleet cars are ever assigned to drivers (Festus, 2026-09-27).
export const rentalCars = pgTable("rental_cars", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  /** fleet | private */
  ownerKind: varchar("owner_kind").notNull().default("fleet"),
  ownerUserId: varchar("owner_user_id").references(() => users.id),
  make: varchar("make").notNull(),
  model: varchar("model").notNull(),
  year: integer("year").notNull(),
  color: varchar("color").notNull(),
  seats: integer("seats").notNull().default(5),
  vehicleType: varchar("vehicle_type").notNull().default("standard"),
  licensePlate: varchar("license_plate").notNull(),
  vin: varchar("vin"),
  photos: jsonb("photos").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  dailyPrice: decimal("daily_price", { precision: 8, scale: 2 }).notNull(),
  /** Between $100 and $1,000, $250 unless the lister sets it (shared/rental.ts depositProblem). */
  deposit: decimal("deposit", { precision: 8, scale: 2 }).notNull().default("250.00"),
  milesPerDay: integer("miles_per_day").notNull().default(0),
  extraMileFee: decimal("extra_mile_fee", { precision: 6, scale: 2 }).notNull().default("0.00"),
  lateHourFee: decimal("late_hour_fee", { precision: 6, scale: 2 }).notNull().default("0.00"),
  /** Weekly rent for a PG Ride driver; null = not offered to drivers. Only fleet cars are ever offered. */
  weeklyDriverRent: decimal("weekly_driver_rent", { precision: 8, scale: 2 }),
  pickupLocation: jsonb("pickup_location").$type<{ lat: number; lng: number; address: string }>(),
  inspectionExpires: timestamp("inspection_expires"),
  /**
   * A per-car grant (Chairman, 2026-12-20): an admin exempts this named
   * company car from the inspection requirement. Only a fleet car can hold
   * it; every other car needs its inspection date. Who granted it and when.
   */
  inspectionExempt: boolean("inspection_exempt").notNull().default(false),
  inspectionExemptBy: varchar("inspection_exempt_by"),
  inspectionExemptAt: timestamp("inspection_exempt_at"),
  registrationExpires: timestamp("registration_expires"),
  insuranceExpires: timestamp("insurance_expires"),
  /** The engine cut-off (Festus, 2026-09-27): when the desk recorded it cut off, by whom, and when restored. */
  engineCutOffAt: timestamp("engine_cut_off_at"),
  engineCutOffBy: varchar("engine_cut_off_by"),
  engineRestoredAt: timestamp("engine_restored_at"),
  engineRestoredBy: varchar("engine_restored_by"),
  /** A private owner's papers (phase 2): photos or PDFs in PG Ride's own store. */
  registrationDocUrl: varchar("registration_doc_url"),
  insuranceDocUrl: varchar("insurance_doc_url"),
  inspectionDocUrl: varchar("inspection_doc_url"),
  ownershipDocUrl: varchar("ownership_doc_url"),
  /** A private owner's car is checked by PG Ride before it lists: pending | approved | rejected. Fleet cars: approved. */
  reviewStatus: varchar("review_status").notNull().default("approved"),
  reviewNote: text("review_note"),
  /** hidden | listed — listed only while shared/rental.ts qualificationProblems is empty. */
  status: varchar("status").notNull().default("hidden"),
  hiddenReason: text("hidden_reason"),
  createdBy: varchar("created_by").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
export type RentalCar = typeof rentalCars.$inferSelect;

export const rentalBookings = pgTable("rental_bookings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  carId: varchar("car_id").notNull().references(() => rentalCars.id),
  renterId: varchar("renter_id").notNull().references(() => users.id),
  startsAt: timestamp("starts_at").notNull(),
  endsAt: timestamp("ends_at").notNull(),
  days: integer("days").notNull(),
  dailyPrice: decimal("daily_price", { precision: 8, scale: 2 }).notNull(),
  /** Under 25 on the first day: $25 a day, included in rental_total, PG Ride's alone. */
  youngRenterFee: decimal("young_renter_fee", { precision: 8, scale: 2 }).notNull().default("0.00"),
  rentalTotal: decimal("rental_total", { precision: 10, scale: 2 }).notNull(),
  deposit: decimal("deposit", { precision: 8, scale: 2 }).notNull(),
  milesAllowed: integer("miles_allowed").notNull().default(0),
  extraMileFee: decimal("extra_mile_fee", { precision: 6, scale: 2 }).notNull().default("0.00"),
  lateHourFee: decimal("late_hour_fee", { precision: 6, scale: 2 }).notNull().default("0.00"),
  /** requested | confirmed | collected | returned | closed | declined | cancelled */
  status: varchar("status").notNull().default("requested"),
  licenceNumber: varchar("licence_number").notNull(),
  licenceImageUrl: varchar("licence_image_url").notNull(),
  collectedAt: timestamp("collected_at"),
  collectOdometer: integer("collect_odometer"),
  collectPhotos: jsonb("collect_photos").$type<string[]>(),
  returnedAt: timestamp("returned_at"),
  returnOdometer: integer("return_odometer"),
  returnPhotos: jsonb("return_photos").$type<string[]>(),
  /** The figures the return was settled on (shared/rental.ts settleReturn). */
  settlement: jsonb("settlement").$type<Record<string, number>>(),
  damageNote: text("damage_note"),
  chargeIntentId: varchar("charge_intent_id"),
  depositIntentId: varchar("deposit_intent_id"),
  beyondDepositIntentId: varchar("beyond_deposit_intent_id"),
  /** none | charged | settled | failed | refunded */
  paymentStatus: varchar("payment_status").notNull().default("none"),
  paymentError: text("payment_error"),
  cancelReason: text("cancel_reason"),
  /** When ops were paged that the car is overdue (once per rental). */
  overduePagedAt: timestamp("overdue_paged_at"),
  /** A private owner's car: what the rental collected, the owner's 90% and PG Ride's 10%, fixed at close. */
  ownerShare: decimal("owner_share", { precision: 10, scale: 2 }),
  platformShare: decimal("platform_share", { precision: 10, scale: 2 }),
  ownerCreditedAt: timestamp("owner_credited_at"),
  /** Stripe attempt per purpose (rental, deposit, extras); bumped only after a recorded decline (code review 2026-10-06). */
  paymentAttempts: jsonb("payment_attempts").$type<Record<string, number>>().notNull().default({}),
  /**
   * WO #11375: recorded consent at request (exact rental charge + deposit hold
   * to the cent) and again at collection / return settlement. Holds amounts,
   * masked last4, timestamps and the id of the card consented to (so a
   * changed card is caught); that id is for PG Ride only and is stripped
   * from what a renter, a driver and a car's owner are sent.
   */
  paymentConsent: jsonb("payment_consent").$type<Record<string, unknown>>(),
  collectionConsent: jsonb("collection_consent").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("idx_rental_bookings_car").on(table.carId, table.startsAt),
  index("idx_rental_bookings_renter").on(table.renterId),
]);
export type RentalBooking = typeof rentalBookings.$inferSelect;

// A PG Ride fleet car assigned to a driver to earn with, by the week
// (Car Rental Master Plan, phase 3; only fleet cars, Festus 2026-09-27).
export const driverCarAssignments = pgTable("driver_car_assignments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  carId: varchar("car_id").notNull().references(() => rentalCars.id),
  driverUserId: varchar("driver_user_id").notNull().references(() => users.id),
  /** requested | assigned | active | ended | declined | cancelled */
  status: varchar("status").notNull().default("requested"),
  startsAt: timestamp("starts_at").notNull(),
  weeks: integer("weeks").notNull(),
  endsAt: timestamp("ends_at").notNull(),
  weeklyRent: decimal("weekly_rent", { precision: 8, scale: 2 }).notNull(),
  /** The vehicles row that mirrors the car while the driver has it. */
  vehicleId: varchar("vehicle_id"),
  collectedAt: timestamp("collected_at"),
  collectOdometer: integer("collect_odometer"),
  collectPhotos: jsonb("collect_photos").$type<string[]>(),
  returnedAt: timestamp("returned_at"),
  returnOdometer: integer("return_odometer"),
  returnPhotos: jsonb("return_photos").$type<string[]>(),
  damageAmount: decimal("damage_amount", { precision: 8, scale: 2 }),
  damageNote: text("damage_note"),
  damageIntentId: varchar("damage_intent_id"),
  /** Rent is paid up to here; the driver may drive the car until then. */
  paidThrough: timestamp("paid_through"),
  /** none | paid | due | failed */
  paymentStatus: varchar("payment_status").notNull().default("none"),
  paymentError: text("payment_error"),
  cancelReason: text("cancel_reason"),
  /** When ops were paged that the car is overdue (once per assignment). */
  overduePagedAt: timestamp("overdue_paged_at"),
  /** The driver's written agreement that rent is taken from earnings first (shared/rental.ts RENT_FROM_EARNINGS_SENTENCE); null = card only. */
  rentFromEarningsAgreedAt: timestamp("rent_from_earnings_agreed_at"),
  /** Kept past the end of the weeks: hours started and their charge (weekly rent / 168 each). */
  lateHours: integer("late_hours"),
  lateCharge: decimal("late_charge", { precision: 8, scale: 2 }),
  /** Of the damage and late charge, what was taken from the driver's earnings (the card is charged the rest). */
  returnFromEarnings: decimal("return_from_earnings", { precision: 8, scale: 2 }),
  /** Stripe attempt for what is owed at return; bumped only after a recorded decline (code review 2026-10-06). */
  returnAttempt: integer("return_attempt").notNull().default(1),
  /** WO #11375: recorded consent at request — weekly rent × weeks to the cent. */
  paymentConsent: jsonb("payment_consent").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("idx_driver_car_assignments_car").on(table.carId, table.startsAt),
  index("idx_driver_car_assignments_driver").on(table.driverUserId),
]);
export type DriverCarAssignment = typeof driverCarAssignments.$inferSelect;

// One row per week of rent: written before the card is charged, so a week is
// charged at most once however often the sweep or the desk asks.
export const driverRentCharges = pgTable("driver_rent_charges", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  assignmentId: varchar("assignment_id").notNull().references(() => driverCarAssignments.id),
  periodStart: timestamp("period_start").notNull(),
  amount: decimal("amount", { precision: 8, scale: 2 }).notNull(),
  /** charging | paid | failed | refunded */
  status: varchar("status").notNull().default("charging"),
  /** Taken from the driver's earnings, once, before the card (null = not decided yet). */
  fromEarnings: decimal("from_earnings", { precision: 8, scale: 2 }),
  /** Stripe attempt for this week; bumped only after a recorded decline (code review 2026-10-06). */
  attempt: integer("attempt").notNull().default(1),
  stripePaymentIntentId: varchar("stripe_payment_intent_id"),
  error: text("error"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  uniqueIndex("uq_driver_rent_charge_period").on(table.assignmentId, table.periodStart),
]);
export type DriverRentCharge = typeof driverRentCharges.$inferSelect;

// Where a private car owner is paid (phase 2). Owners are paid weekly by the
// Friday payday, as drivers are (Festus, 2026-09-27).
export const rentalOwnerProfiles = pgTable("rental_owner_profiles", {
  userId: varchar("user_id").primaryKey().references(() => users.id),
  payoutMethod: varchar("payout_method").notNull(),
  payoutDetails: varchar("payout_details").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
export type RentalOwnerProfile = typeof rentalOwnerProfiles.$inferSelect;

// A renter's facts and their driving-record check (industry rules adopted
// 2026-09-28; shared/rental.ts renterProblems, drivingRecordCurrent). One row
// per person, kept between rentals; a changed licence sends the check back to
// pending. Only PG Ride records a check's result.
export const rentalRenters = pgTable("rental_renters", {
  userId: varchar("user_id").primaryKey().references(() => users.id),
  dateOfBirth: varchar("date_of_birth", { length: 10 }).notNull(),
  licenceNumber: varchar("licence_number").notNull(),
  licenceIssuedOn: varchar("licence_issued_on", { length: 10 }).notNull(),
  licenceExpiresOn: varchar("licence_expires_on", { length: 10 }).notNull(),
  licenceImageUrl: varchar("licence_image_url").notNull(),
  /** pending | cleared | refused */
  recordStatus: varchar("record_status").notNull().default("pending"),
  recordNote: text("record_note"),
  recordCheckedAt: timestamp("record_checked_at"),
  recordCheckedBy: varchar("record_checked_by"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
export type RentalRenter = typeof rentalRenters.$inferSelect;

// A fleet organization's cars (Fleet Management Accounts Plan, slice 2;
// rules in shared/fleet.ts fleetCarProblems). Checked like a rental car and
// by PG Ride before it carries riders; "ready" only while every check holds.
// Slice 3 gives a ready car to one of the fleet's drivers.
export const fleetCars = pgTable("fleet_cars", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: varchar("organization_id").notNull().references(() => organizations.id),
  make: varchar("make").notNull(),
  model: varchar("model").notNull(),
  year: integer("year").notNull(),
  color: varchar("color").notNull(),
  seats: integer("seats").notNull().default(5),
  vehicleType: varchar("vehicle_type").notNull().default("standard"),
  licensePlate: varchar("license_plate").notNull(),
  vin: varchar("vin"),
  photos: jsonb("photos").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  /** The papers: photos or PDFs in PG Ride's own store, the uploader's own uploads. */
  registrationDocUrl: varchar("registration_doc_url"),
  insuranceDocUrl: varchar("insurance_doc_url"),
  inspectionDocUrl: varchar("inspection_doc_url"),
  inspectionExpires: timestamp("inspection_expires"),
  registrationExpires: timestamp("registration_expires"),
  insuranceExpires: timestamp("insurance_expires"),
  /** pending | approved | rejected: PG Ride's check of the papers. */
  reviewStatus: varchar("review_status").notNull().default("pending"),
  reviewNote: text("review_note"),
  /** parked | ready (shared/fleet.ts): ready only while fleetCarProblems is empty. */
  status: varchar("status").notNull().default("parked"),
  parkedReason: text("parked_reason"),
  /** The fleet driver who has the car (slice 3); null while nobody does. */
  driverUserId: varchar("driver_user_id").references(() => users.id),
  createdBy: varchar("created_by").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
  index("idx_fleet_cars_org").on(table.organizationId),
  // One fleet car per driver (slice 3).
  uniqueIndex("uq_fleet_cars_driver").on(table.driverUserId).where(sql`driver_user_id IS NOT NULL`),
]);
export type FleetCar = typeof fleetCars.$inferSelect;

// Fleet management accounts, slice 4: the fleet owner's 25% of what its
// drivers earned in its cars (shared/fleet.ts). A fleet is not a user and has
// no wallet: its money lives here until the Friday payday takes it into a
// fleet_payouts row. One row per (ride, kind), so a retried credit writes once.
export const fleetPayouts = pgTable("fleet_payouts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: varchar("organization_id").notNull().references(() => organizations.id),
  /** The Friday it belongs to (shared/paydayCycle.ts paydayKeyOf). */
  paydayKey: varchar("payday_key").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  /** Where it was to be sent, as the fleet had it on file that Friday. */
  payoutMethod: varchar("payout_method").notNull(),
  payoutDetails: varchar("payout_details").notNull(),
  /** requested | sent */
  status: varchar("status").notNull().default("requested"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  sentAt: timestamp("sent_at"),
  sentBy: varchar("sent_by").references(() => users.id),
}, (table) => [
  uniqueIndex("uq_fleet_payouts_org_payday").on(table.organizationId, table.paydayKey),
]);
export type FleetPayout = typeof fleetPayouts.$inferSelect;

export const fleetEarnings = pgTable("fleet_earnings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  organizationId: varchar("organization_id").notNull().references(() => organizations.id),
  fleetCarId: varchar("fleet_car_id").notNull(),
  driverUserId: varchar("driver_user_id").notNull().references(() => users.id),
  rideId: varchar("ride_id").notNull().references(() => rides.id),
  /** fare | waiting | cancel_fee | no_show_fee (shared/fleet.ts FLEET_EARNING_KINDS) */
  kind: varchar("kind").notNull(),
  /** The driver's share before the split (their 85% of the fare, or their cut of a fee). */
  gross: decimal("gross", { precision: 10, scale: 2 }).notNull(),
  fleetShare: decimal("fleet_share", { precision: 10, scale: 2 }).notNull(),
  driverKeeps: decimal("driver_keeps", { precision: 10, scale: 2 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  /** Set by the Friday payday that paid it; null while it is owed. */
  payoutId: varchar("payout_id").references(() => fleetPayouts.id),
}, (table) => [
  uniqueIndex("uq_fleet_earnings_ride_kind").on(table.rideId, table.kind),
  index("idx_fleet_earnings_org").on(table.organizationId),
]);
export type FleetEarning = typeof fleetEarnings.$inferSelect;

export const eventTrackingRelations = relations(eventTracking, ({ one }) => ({
  user: one(users, {
    fields: [eventTracking.userId],
    references: [users.id],
  }),
}));

export const aiFeedbackRelations = relations(aiFeedback, ({ one }) => ({
  message: one(chatMessages, {
    fields: [aiFeedback.messageId],
    references: [chatMessages.id],
  }),
  conversation: one(conversations, {
    fields: [aiFeedback.conversationId],
    references: [conversations.id],
  }),
  user: one(users, {
    fields: [aiFeedback.userId],
    references: [users.id],
  }),
}));

export const driverScorecardRelations = relations(driverScorecard, ({ one }) => ({
  driver: one(users, {
    fields: [driverScorecard.driverId],
    references: [users.id],
  }),
}));

export const safetyAlertsRelations = relations(safetyAlerts, ({ one }) => ({
  targetUser: one(users, {
    fields: [safetyAlerts.targetUserId],
    references: [users.id],
  }),
}));

// ============================================================
// ZOD SCHEMAS
// ============================================================

export const insertUserSchema = createInsertSchema(users).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertDriverProfileSchema = createInsertSchema(driverProfiles).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertVehicleSchema = createInsertSchema(vehicles).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertRideSchema = createInsertSchema(rides).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  // Clients send scheduledAt as an ISO string (JSON has no Date type);
  // the raw drizzle-zod schema demanded a Date object, which made EVERY
  // "Schedule a Ride" booking fail with "Expected date, received string".
  // Coerce valid date strings, pass real Dates through, keep null/undefined
  // as-is (z.coerce.date() alone would turn null into 1970-01-01).
  scheduledAt: z.preprocess(
    (v) => (typeof v === "string" && v ? new Date(v) : v),
    z.date().nullish(),
  ),
});

// Constrain issueType to a closed enum so the support auto-resolver can't be
// tricked by a client picking 'duplicate_charge' for unrelated complaints.
// Previously this was a free varchar — anything went, including invented
// types that would silently get high-credit treatment.
const ISSUE_TYPES_FOR_DISPUTE = [
  "fare_dispute",
  "short_wait",
  "wrong_route",
  "lost_item_minor",
  "promo_not_applied",
  "duplicate_charge",
  "driver_no_show",
  "safety",
  "other",
] as const;
export const insertDisputeSchema = createInsertSchema(disputes).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).extend({
  issueType: z.enum(ISSUE_TYPES_FOR_DISPUTE),
});

export const insertEmergencyIncidentSchema = createInsertSchema(emergencyIncidents).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertDriverWeeklyHoursSchema = createInsertSchema(driverWeeklyHours).omit({
  id: true,
  createdAt: true,
});

export const insertDriverOwnershipSchema = createInsertSchema(driverOwnership).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertShareCertificateSchema = createInsertSchema(shareCertificates).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertProfitDeclarationSchema = createInsertSchema(profitDeclarations).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertProfitDistributionSchema = createInsertSchema(profitDistributions).omit({
  id: true,
  createdAt: true,
});

export const insertAdminActivityLogSchema = createInsertSchema(adminActivityLog).omit({
  id: true,
  createdAt: true,
});

export const insertEventTrackingSchema = createInsertSchema(eventTracking).omit({
  id: true,
  createdAt: true,
});

export const insertAiFeedbackSchema = createInsertSchema(aiFeedback).omit({
  id: true,
  createdAt: true,
});

export const insertPlatformInsightSchema = createInsertSchema(platformInsights).omit({
  id: true,
  createdAt: true,
});

export const insertFaqEntrySchema = createInsertSchema(faqEntries).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export const insertSafetyAlertSchema = createInsertSchema(safetyAlerts).omit({
  id: true,
  createdAt: true,
});

export const insertDriverRateCardSchema = createInsertSchema(driverRateCards).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

// ============================================================
// TYPES
// ============================================================

export type UpsertUser = typeof users.$inferInsert;
export type User = typeof users.$inferSelect;
export type DriverProfile = typeof driverProfiles.$inferSelect;
export type Vehicle = typeof vehicles.$inferSelect;
export type Ride = typeof rides.$inferSelect;
export type Dispute = typeof disputes.$inferSelect;
export type LostFoundReport = typeof lostFoundReports.$inferSelect;
export type EmergencyIncident = typeof emergencyIncidents.$inferSelect;
// Admin SOS queue row: the incident plus the rider's identity/contact so the
// super-admin can act (call the rider, dispatch) without a second lookup.
export type EmergencyIncidentForAdmin = EmergencyIncident & {
  riderName: string | null;
  riderPhone: string | null;
  riderEmergencyContact: string | null;
  acknowledgedByName: string | null;
};
export type DriverWeeklyHours = typeof driverWeeklyHours.$inferSelect;
export type DriverOwnership = typeof driverOwnership.$inferSelect;
export type ShareCertificate = typeof shareCertificates.$inferSelect;
export type OwnershipRebalanceLog = typeof ownershipRebalanceLog.$inferSelect;
export type ProfitDeclaration = typeof profitDeclarations.$inferSelect;
export type ProfitDistribution = typeof profitDistributions.$inferSelect;
export type AdminActivityLog = typeof adminActivityLog.$inferSelect;

export type PushSubscription = typeof pushSubscriptions.$inferSelect;

export const insertPayoutRequestSchema = createInsertSchema(payoutRequests).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  processedAt: true,
  processedBy: true,
  adminNote: true,
  status: true,
});
export type InsertPayoutRequest = z.infer<typeof insertPayoutRequestSchema>;
export type PayoutRequest = typeof payoutRequests.$inferSelect;

export const insertSharedRideGroupSchema = createInsertSchema(sharedRideGroups).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type InsertSharedRideGroup = z.infer<typeof insertSharedRideGroupSchema>;
export type SharedRideGroup = typeof sharedRideGroups.$inferSelect;

export const insertRideGroupSchema = createInsertSchema(rideGroups).omit({
  id: true,
  createdAt: true,
});
export type InsertRideGroup = z.infer<typeof insertRideGroupSchema>;
export type RideGroup = typeof rideGroups.$inferSelect;

export const insertCircuitSchema = createInsertSchema(circuits)
  .omit({
    id: true,
    createdAt: true,
    updatedAt: true,
  })
  .extend({
    dayOfWeek: z.number().int().min(0).max(6),
    departureHour: z.number().int().min(0).max(23),
    departureMinute: z.number().int().min(0).max(59).optional(),
    seatCount: z.number().int().min(1).max(8).optional(),
    cutoffHoursBefore: z.number().int().min(0).max(72).optional(),
  });
export type InsertCircuit = z.infer<typeof insertCircuitSchema>;
export type Circuit = typeof circuits.$inferSelect;

export type StoredObject = typeof storedObjects.$inferSelect;
export type InsertStoredObject = typeof storedObjects.$inferInsert;

export type InsertDriverProfile = z.infer<typeof insertDriverProfileSchema>;
export type InsertVehicle = z.infer<typeof insertVehicleSchema>;
export type InsertRide = z.infer<typeof insertRideSchema>;
export type InsertDispute = z.infer<typeof insertDisputeSchema>;
export type InsertEmergencyIncident = z.infer<typeof insertEmergencyIncidentSchema>;
export type InsertDriverWeeklyHours = z.infer<typeof insertDriverWeeklyHoursSchema>;
export type InsertDriverOwnership = z.infer<typeof insertDriverOwnershipSchema>;
export type InsertShareCertificate = z.infer<typeof insertShareCertificateSchema>;
export type InsertProfitDeclaration = z.infer<typeof insertProfitDeclarationSchema>;
export type InsertProfitDistribution = z.infer<typeof insertProfitDistributionSchema>;
export type InsertAdminActivityLog = z.infer<typeof insertAdminActivityLogSchema>;

export type Conversation = typeof conversations.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type EventTracking = typeof eventTracking.$inferSelect;
export type AiFeedback = typeof aiFeedback.$inferSelect;
export type AgentAuditLog = typeof agentAuditLog.$inferSelect;
export type PlatformInsight = typeof platformInsights.$inferSelect;
export type FaqEntry = typeof faqEntries.$inferSelect;
export type KnowledgeChunk = typeof knowledgeChunks.$inferSelect;
export type InAppNotification = typeof inAppNotifications.$inferSelect;
export type UserAutonomySettings = typeof userAutonomySettings.$inferSelect;
export type MobilityIntent = typeof mobilityIntents.$inferSelect;
export type RideSurfaceCache = typeof rideSurfaceCache.$inferSelect;
export type RideTemplate = typeof rideTemplates.$inferSelect;
export type GuardianLink = typeof guardianLinks.$inferSelect;
export type TrustEdge = typeof trustEdges.$inferSelect;
export type FavoriteDriver = typeof favoriteDrivers.$inferSelect;
export type RiderTrustPreferences = typeof riderTrustPreferences.$inferSelect;
export type CommunityReferral = typeof communityReferrals.$inferSelect;
export type CommunityAnchor = typeof communityAnchors.$inferSelect;
export type CommunityRoute = typeof communityRoutes.$inferSelect;
export type RideMessage = typeof rideMessages.$inferSelect;
export type DemandForecast = typeof demandForecasts.$inferSelect;
export type CommunityBonusPool = typeof communityBonusPool.$inferSelect;
export type BonusAllocation = typeof bonusAllocations.$inferSelect;
export type RecurringRideSchedule = typeof recurringRideSchedules.$inferSelect;
export type WeeklyRidePlan = typeof weeklyRidePlans.$inferSelect;
export type InsertWeeklyRidePlan = typeof weeklyRidePlans.$inferInsert;
export type AgentActionProposal = typeof agentActionProposals.$inferSelect;
export type ComplianceRecord = typeof complianceRecords.$inferSelect;
export type SmsBookingSession = typeof smsBookingSessions.$inferSelect;
export type SmsOptOut = typeof smsOptOuts.$inferSelect;
export type Announcement = typeof announcements.$inferSelect;
export type UserRidePreferences = typeof userRidePreferences.$inferSelect;
export type DemandHeatmapEntry = typeof demandHeatmap.$inferSelect;
export type DriverScorecardEntry = typeof driverScorecard.$inferSelect;
export type SafetyAlert = typeof safetyAlerts.$inferSelect;
export type L4ReadinessEvent = typeof l4ReadinessEvents.$inferSelect;
export type CertificateProvenance = typeof certificateProvenance.$inferSelect;
export type TransitFeedEntry = typeof transitFeedCache.$inferSelect;

export type InsertEventTracking = z.infer<typeof insertEventTrackingSchema>;
export type InsertAiFeedback = z.infer<typeof insertAiFeedbackSchema>;
export type InsertPlatformInsight = z.infer<typeof insertPlatformInsightSchema>;
export type InsertFaqEntry = z.infer<typeof insertFaqEntrySchema>;
export type InsertSafetyAlert = z.infer<typeof insertSafetyAlertSchema>;

export type DriverRateCard = typeof driverRateCards.$inferSelect;
export type InsertDriverRateCard = z.infer<typeof insertDriverRateCardSchema>;

export const insertWalletTransactionSchema = createInsertSchema(walletTransactions).omit({
  id: true,
  createdAt: true,
});
export type InsertWalletTransaction = z.infer<typeof insertWalletTransactionSchema>;
export type WalletTransaction = typeof walletTransactions.$inferSelect;
