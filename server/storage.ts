import { normalizeBadges } from "@shared/driverBadges";
import {
  users,
  driverProfiles,
  vehicles,
  rides,
  disputes,
  lostFoundReports,
  emergencyIncidents,
  driverWeeklyHours,
  driverOwnership,
  shareCertificates,
  ownershipRebalanceLog,
  profitDeclarations,
  profitDistributions,
  adminActivityLog,
  conversations,
  chatMessages,
  eventTracking,
  aiFeedback,
  agentAuditLog,
  platformInsights,
  faqEntries,
  knowledgeChunks,
  inAppNotifications,
  userAutonomySettings,
  mobilityIntents,
  rideSurfaceCache,
  rideTemplates,
  guardianLinks,
  trustEdges,
  favoriteDrivers,
  riderTrustPreferences,
  communityReferrals,
  communityAnchors,
  communityRoutes,
  rideMessages,
  demandForecasts,
  communityBonusPool,
  bonusAllocations,
  recurringRideSchedules,
  weeklyRidePlans,
  agentActionProposals,
  complianceRecords,
  smsBookingSessions,
  smsOptOuts,
  announcements,
  userRidePreferences,
  l4ReadinessEvents,
  certificateProvenance,
  transitFeedCache,
  demandHeatmap,
  driverScorecard,
  safetyAlerts,
  payoutRequests,
  pushSubscriptions,
  rideGroups,
  circuits,
  storedObjects,
  walletTransactions,
  processedWebhookEvents,
  type PayoutRequest,
  type InsertPayoutRequest,
  type PushSubscription,
  type RideGroup,
  type InsertRideGroup,
  type Circuit,
  type InsertCircuit,
  type StoredObject,
  type InsertStoredObject,
  type WalletTransaction,
  type User,
  type UpsertUser,
  type DriverProfile,
  type Vehicle,
  type Ride,
  type Dispute,
  type LostFoundReport,
  type EmergencyIncident,
  type EmergencyIncidentForAdmin,
  type DriverWeeklyHours,
  type DriverOwnership,
  type ShareCertificate,
  type ProfitDeclaration,
  type ProfitDistribution,
  type AdminActivityLog,
  type Conversation,
  type ChatMessage,
  type EventTracking,
  type AiFeedback,
  type AgentAuditLog,
  type PlatformInsight,
  type FaqEntry,
  type KnowledgeChunk,
  type InAppNotification,
  type UserAutonomySettings,
  type MobilityIntent,
  type RideTemplate,
  type GuardianLink,
  type TrustEdge,
  type RiderTrustPreferences,
  type CommunityReferral,
  type CommunityAnchor,
  type CommunityRoute,
  type RideMessage,
  type DemandForecast,
  type CommunityBonusPool,
  type BonusAllocation,
  type RecurringRideSchedule,
  type WeeklyRidePlan,
  type InsertWeeklyRidePlan,
  type AgentActionProposal,
  type ComplianceRecord,
  type SmsBookingSession,
  type Announcement,
  type UserRidePreferences,
  type L4ReadinessEvent,
  type CertificateProvenance,
  type TransitFeedEntry,
  type DemandHeatmapEntry,
  type DriverScorecardEntry,
  type SafetyAlert,
  type InsertDriverProfile,
  type InsertVehicle,
  type InsertRide,
  type InsertDispute,
  type InsertEmergencyIncident,
  driverRateCards,
  type DriverRateCard,
  platformRateCard,
  type PlatformRateCard,
  commercialJobs,
} from "@shared/schema";
import { filterDriversByVehicleType } from "@shared/vehicleTypes";
import { resolveCompletedFare, type FarePricing } from "@shared/farePolicy";
import { splitFare, driverBasisFor } from "@shared/payoutPolicy";
import { fleetRideSplit } from "@shared/fleet";
import { fleetStampForDriver, writeFleetFareEarning } from "./fleet/earnings";
import { CASH_DISCONTINUED_MESSAGE, mayCreateWithPaymentMethod, settlesInCash } from "@shared/paymentMethods";
import { parseReferralCreditAmount, REFERRAL_CREDIT_REASONS } from "@shared/referralPolicy";
import { isPayoutTarget, payoutFromStatuses } from "@shared/payoutRequestStatus";
import { db } from "./db";
import { isUniqueViolation } from "./pgErrors";
import { eq, and, desc, asc, sql, or, isNull, isNotNull, gt, like, inArray, notInArray, count, sum, gte, lte, lt } from "drizzle-orm";
import { hashResetToken } from "./resetTokens";
import { alias } from "drizzle-orm/pg-core";

function haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 3959; // Earth's radius in miles
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function estimateRideDurationMinutes(ride: any): number {
  const pickup = ride.pickupLocation as { lat: number; lng: number } | null;
  const dest = ride.destinationLocation as { lat: number; lng: number } | null;
  if (!pickup || !dest) return 30;
  const straightLineMiles = haversineDistance(pickup.lat, pickup.lng, dest.lat, dest.lng);
  const roadMiles = straightLineMiles * 1.3;
  const avgSpeedMph = 25;
  return Math.max(5, (roadMiles / avgSpeedMph) * 60);
}

async function filterAvailableDrivers(
  drivers: any[],
  getUserId: (driver: any) => string
): Promise<any[]> {
  const driverUserIds = drivers.map(getUserId).filter(Boolean);
  if (driverUserIds.length === 0) return [];

  const activeStatuses = ['accepted', 'driver_arriving', 'in_progress'] as const;
  const activeRidesForDrivers = await db
    .select()
    .from(rides)
    .where(
      and(
        inArray(rides.driverId, driverUserIds),
        inArray(rides.status, [...activeStatuses])
      )
    );

  const ridesByDriver = new Map<string, typeof activeRidesForDrivers>();
  for (const ride of activeRidesForDrivers) {
    if (!ride.driverId) continue;
    if (!ridesByDriver.has(ride.driverId)) {
      ridesByDriver.set(ride.driverId, []);
    }
    ridesByDriver.get(ride.driverId)!.push(ride);
  }

  return drivers.filter(driver => {
    const userId = getUserId(driver);
    const driverRides = ridesByDriver.get(userId);

    if (!driverRides || driverRides.length === 0) {
      return true;
    }

    // Driver is unavailable if they have any ride in 'accepted' or 'driver_arriving' status
    // (committed to a rider but ride hasn't started yet)
    const hasPreStartRide = driverRides.some(
      r => r.status === 'accepted' || r.status === 'driver_arriving'
    );
    if (hasPreStartRide) {
      return false;
    }

    // For in_progress rides, check if ALL have ≤5 minutes remaining
    const inProgressRides = driverRides.filter(r => r.status === 'in_progress');
    if (inProgressRides.length === 0) {
      return true;
    }

    return inProgressRides.every(ride => {
      if (!ride.startedAt) return false;
      const estimatedMinutes = estimateRideDurationMinutes(ride);
      const elapsedMinutes = (Date.now() - new Date(ride.startedAt).getTime()) / 60000;
      const remainingMinutes = estimatedMinutes - elapsedMinutes;
      return remainingMinutes <= 5;
    });
  });
}

export interface IStorage {
  // User operations (required for Replit Auth)
  getUser(id: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  deleteUserAccount(userId: string): Promise<void>;
  createUser(user: UpsertUser): Promise<User>;
  upsertUser(user: UpsertUser): Promise<User>;
  updatePassword(userId: string, hashedPassword: string): Promise<void>;
  endAllSessionsFor(userId: string, reason: string): Promise<void>;
  setPasswordResetToken(userId: string, token: string, expiry: Date): Promise<void>;
  getUserByResetToken(token: string): Promise<User | undefined>;
  updateLastLogin(userId: string): Promise<void>;
  recordFailedLogin(userId: string, opts: { threshold: number; lockoutMinutes: number }): Promise<{ attempts: number; lockoutUntil: Date | null }>;
  /** Admin-issued temporary password; also clears any login lockout. */
  setTemporaryPassword(userId: string, passwordHash: string): Promise<void>;
  
  deleteUser(userId: string): Promise<void>;
  deleteDriverProfile(userId: string): Promise<void>;
  
  // Driver operations
  createDriverProfile(profile: InsertDriverProfile): Promise<DriverProfile>;
  getDriverProfile(userId: string): Promise<DriverProfile | undefined>;
  updateDriverProfile(userId: string, updates: Partial<InsertDriverProfile>): Promise<DriverProfile>;
  updateDriverLocation(userId: string, location: {lat: number, lng: number}): Promise<void>;
  toggleDriverOnlineStatus(userId: string, isOnline: boolean): Promise<void>;
  getNearbyDrivers(location: {lat: number, lng: number}, radiusMiles: number, vehicleType?: string): Promise<(DriverProfile & {user: User, vehicles: Vehicle[]})[]>;
  searchDriversByPhone(phone: string): Promise<(DriverProfile & {user: User, vehicles: Vehicle[]})[]>;
  
  getAllDriverProfiles(): Promise<DriverProfile[]>;
  getAllCompletedRides(): Promise<Ride[]>;
  
  // Vehicle operations
  createVehicle(vehicle: InsertVehicle): Promise<Vehicle>;
  getVehiclesByDriverId(driverProfileId: string): Promise<Vehicle[]>;
  updateVehicle(vehicleId: string, updates: Partial<InsertVehicle>): Promise<Vehicle>;
  
  // Ride operations
  createRide(ride: InsertRide): Promise<Ride>;
  getRide(rideId: string): Promise<Ride | undefined>;
  updateRide(rideId: string, updates: Partial<InsertRide>): Promise<Ride>;
  getRidesByUser(userId: string, limit?: number): Promise<Ride[]>;
  getActiveRides(userId: string): Promise<Ride[]>;
  /**
   * Rides that belong on the home screen right now: anything under way, plus
   * a scheduled ride once it is within an hour of departure. A ride booked
   * for tomorrow (or all week, on a plan) is "upcoming", not "active" — it
   * lives on the Upcoming list, and must not park the home screen on
   * "Finding your driver".
   */
  getLiveRides(userId: string): Promise<Ride[]>;
  getScheduledRides(userId: string): Promise<Ride[]>;
  
  // Rating operations
  updateRideRating(rideId: string, raterId: string, rating: number, review?: string): Promise<boolean>;
  getRidesForRating(userId: string): Promise<any[]>;
  updateUserRating(userId: string): Promise<void>;
  
  // Payment operations
  confirmCashPayment(rideId: string, confirmerId: string, tipAmount?: number): Promise<Ride>;
  getRidesAwaitingPayment(userId: string): Promise<any[]>;
  getRidesAwaitingSettlement(): Promise<any[]>;
  updateUserStripeInfo(userId: string, stripeCustomerId?: string, stripePaymentMethodId?: string): Promise<User>;
  setRidePaymentAuthorization(rideId: string, paymentIntentId: string, virtualAmount?: number, stripeAmount?: number): Promise<Ride | undefined>;
  captureRidePayment(rideId: string, capturedAmount?: number, tipAmount?: number): Promise<Ride>;
  cancelRideWithFee(rideId: string, cancellationFee: number, reason: string, traveledDistance?: number, traveledTime?: number, cancelledBy?: string, cancelledByRole?: string): Promise<Ride>;
  markRideNoShow(rideId: string, fee: number, reason: string, driverId?: string): Promise<Ride>;
  markRideNoShowIfWaiting(rideId: string, fee: number, reason: string, driverId?: string): Promise<Ride | undefined>;
  getCancellationStats(userId: string, windowDays?: number): Promise<{
    windowDays: number;
    asRider: { lateCancellations: number; noShows: number };
    asDriver: { cancellations: number };
  }>;

  // Virtual card operations
  deductVirtualCardBalance(userId: string, amount: number, reason?: string, rideId?: string, performedBy?: string): Promise<User>;
  addVirtualCardBalance(userId: string, amount: number, reason?: string, rideId?: string, performedBy?: string): Promise<User>;
  creditDriverEarningsOnce(rideId: string, driverId: string, amount: number): Promise<boolean>;
  recordRideTipOnce(rideId: string, driverId: string, amount: number): Promise<boolean>;
  splitDeductForRide(userId: string, totalAmount: number, rideId: string): Promise<{ virtualDeducted: number; stripeAmount: number }>;
  getVirtualCardBalance(userId: string): Promise<number>;
  consumePromoRide(userId: string, discountAmount: number, rideId: string): Promise<boolean>;
  restorePromoRide(rideId: string): Promise<boolean>;
  logWalletTransaction(data: { userId: string; amount: number; balanceAfter: number; reason: string; rideId?: string; disputeId?: string; performedBy?: string }): Promise<WalletTransaction>;
  getWalletTransactions(userId: string, limit?: number): Promise<WalletTransaction[]>;
  // Idempotency probe for settlement retries: has a ledger entry with this
  // (rideId, reason) already been written? Lets a retry skip a money move that
  // already happened (driver earnings, rider refund, overage deduct).
  hasWalletTransaction(rideId: string, reason: string): Promise<boolean>;
  // AH-065 webhook idempotency. Returns true if the (provider, eventId) was
  // newly recorded; false if it was already present. Callers should only
  // proceed with side effects when the return is true.
  claimWebhookEvent(provider: string, eventId: string, eventType?: string): Promise<boolean>;
  // Release a previously-claimed event so a retry can re-claim and re-run the
  // side effect. Use ONLY when the side effect after a successful claim failed
  // (e.g. the wallet credit threw) — otherwise the claim must stand.
  releaseWebhookEvent(provider: string, eventId: string): Promise<void>;
  releaseStaleWebhookEvent(provider: string, eventId: string, olderThanSeconds: number): Promise<void>;

  // Push subscription operations
  savePushSubscription(userId: string, sub: { endpoint: string; p256dh: string; auth: string }): Promise<PushSubscription>;
  getPushSubscriptionsByUser(userId: string): Promise<PushSubscription[]>;
  deletePushSubscription(endpoint: string): Promise<void>;

  // Payout request operations
  createPayoutRequest(request: InsertPayoutRequest): Promise<PayoutRequest>;
  getDriverPayoutRequests(driverId: string): Promise<PayoutRequest[]>;
  getAllPayoutRequests(): Promise<(PayoutRequest & { driverName: string; driverEmail: string })[]>;
  updatePayoutRequest(id: string, updates: { status: string; adminNote?: string; processedBy?: string }): Promise<PayoutRequest | undefined>;
  movePayoutRequest(id: string, to: "processing" | "paid" | "rejected", processedBy: string, adminNote?: string): Promise<{ request?: PayoutRequest; from?: string | null; found: boolean }>;
  rejectPayoutRequestIfPending(id: string, processedBy: string, adminNote?: string): Promise<PayoutRequest | undefined>;

  // Dispute operations
  createDispute(dispute: InsertDispute): Promise<Dispute>;
  getDisputesByRide(rideId: string): Promise<Dispute[]>;
  createLostFoundReport(data: {
    rideId: string;
    riderId: string;
    driverId: string;
    itemDescription: string;
    itemCategory: string;
    riderNote?: string;
    status?: string;
  }): Promise<LostFoundReport>;
  getLostFoundReportById(id: string): Promise<LostFoundReport | undefined>;
  getOpenLostFoundReportForRide(rideId: string, riderId: string): Promise<LostFoundReport | undefined>;
  getLostFoundReportsForUser(userId: string): Promise<LostFoundReport[]>;
  getLostFoundReportsForDriver(driverId: string): Promise<LostFoundReport[]>;
  getAllLostFoundReports(status?: string): Promise<LostFoundReport[]>;
  updateLostFoundReport(id: string, updates: Partial<{
    status: string;
    driverNote: string;
    riderNote: string;
    adminNote: string;
    resolvedBy: string;
    resolvedAt: Date;
  }>): Promise<LostFoundReport>;
  updateDispute(disputeId: string, updates: Partial<InsertDispute>): Promise<Dispute>;
  
  // Emergency operations
  createEmergencyIncident(incident: InsertEmergencyIncident): Promise<EmergencyIncident>;
  createEmergencyIncidentWithSharing(incident: InsertEmergencyIncident): Promise<EmergencyIncident>;
  getActiveEmergencyIncidents(): Promise<EmergencyIncident[]>;
  getEmergencyIncidentByToken(token: string): Promise<EmergencyIncident | null>;
  updateEmergencyIncident(incidentId: string, updates: Partial<InsertEmergencyIncident>): Promise<EmergencyIncident>;
  updateEmergencyIncidentLocation(incidentId: string, location: { lat: number; lng: number }): Promise<EmergencyIncident>;
  getEmergencyIncidentsForAdmin(limit?: number): Promise<EmergencyIncidentForAdmin[]>;
  getEmergencyIncidentById(incidentId: string): Promise<EmergencyIncident | undefined>;
  acknowledgeEmergencyIncident(incidentId: string, adminId: string): Promise<EmergencyIncident | undefined>;
  resolveEmergencyIncident(incidentId: string, adminId: string): Promise<EmergencyIncident | undefined>;
  updateUserEmergencyContact(userId: string, phone: string): Promise<User>;
  
  // Earnings operations
  getDriverEarnings(driverId: string, period: 'today' | 'week' | 'month'): Promise<{fare: number, tips: number, total: number, rideCount: number}>;
  getDriverRides(driverId: string, period: 'today' | 'week' | 'month'): Promise<Ride[]>;
  
  // Daily county session
  startDriverDailySession(userId: string, counties: string[]): Promise<void>;
  endDriverDailySession(userId: string): Promise<void>;
  getDriverDailySession(userId: string): Promise<{ dailyCounties: string[] | null, dailySessionStart: Date | null } | null>;

  // Scheduled ride operations
  getOpenScheduledRides(driverCounties?: string[], driverBadges?: string[]): Promise<any[]>;
  updateRideCounty(rideId: string, county: string): Promise<void>;
  getScheduledRidesWithDriver(userId: string): Promise<any[]>;
  claimScheduledRide(rideId: string, driverId: string): Promise<Ride>;
  unclaimScheduledRide(rideId: string, driverId?: string): Promise<Ride | null>;
  getClaimedScheduledRidesForDriver(driverId: string, withinMinutes: number): Promise<any[]>;
  /** A driver's socket closed: note when, unless one is already noted (the first close counts). */
  noteDriverSocketDropped(userId: string): Promise<void>;
  /** A driver's socket joined: they are back. */
  clearDriverSocketDrop(userId: string): Promise<void>;
  /** Drivers whose last socket closed at or before `cutoff` and who have not re-joined. */
  getDriversDroppedBefore(cutoff: Date): Promise<Array<{ userId: string; presenceDroppedAt: Date }>>;
  getDriverUpcomingRides(driverId: string): Promise<any[]>;

  // Driver ride management operations
  getPendingRidesForDriver(driverId: string): Promise<any[]>;
  acceptRide(rideId: string, driverId: string): Promise<Ride>;
  declineRide(rideId: string, driverId: string): Promise<void>;
  startRide(rideId: string, driverId: string): Promise<Ride>;
  claimDriverCancel(rideId: string, driverId: string): Promise<Ride | undefined>;
  completeRide(rideId: string, driverId: string, actualFare?: number, tipAmount?: number, pricing?: FarePricing): Promise<Ride>;
  getActiveRidesForDriver(driverId: string): Promise<any[]>;
  
  // GPS tracking operations
  addRouteWaypoint(rideId: string, driverId: string, waypoint: {lat: number, lng: number}): Promise<void>;
  calculateActualDistance(routePath: Array<{lat: number, lng: number, timestamp: number}>): number;
  getRideStats(rideId: string, userId?: string): Promise<{distance: number, duration: number, estimatedFare: number}>;

  // Rate card operations
  getDriverRateCard(driverId: string): Promise<DriverRateCard | undefined>;
  upsertDriverRateCard(driverId: string, data: Partial<DriverRateCard>): Promise<DriverRateCard>;
  getPlatformRates(): Promise<{ minimumFare: number; baseFare: number; perMinuteRate: number; perMileRate: number; surgeAdjustment: number }>;
  getPlatformRateCard(): Promise<PlatformRateCard | undefined>;
  upsertPlatformRateCard(data: Partial<PlatformRateCard>, updatedBy?: string): Promise<PlatformRateCard>;

  // AI Chat operations
  getConversationsByUser(userId: string): Promise<Conversation[]>;
  getConversation(id: string, userId?: string): Promise<Conversation | undefined>;
  createConversation(userId: string, title: string): Promise<Conversation>;
  deleteConversation(id: string, userId: string): Promise<void>;
  getChatMessages(conversationId: string): Promise<ChatMessage[]>;
  createChatMessage(conversationId: string, role: string, content: string): Promise<ChatMessage>;

  // Analytics & Self-Learning operations
  trackEvent(data: { userId?: string; eventType: string; eventCategory: string; eventData?: Record<string, any>; sessionId?: string }): Promise<EventTracking>;
  getEventsByType(eventType: string, limit?: number): Promise<EventTracking[]>;
  getEventStats(startDate: Date, endDate: Date): Promise<{ eventType: string; count: number }[]>;
  submitAiFeedback(data: { messageId: string; conversationId: string; userId: string; rating: string; reason?: string }): Promise<AiFeedback>;
  getAiFeedbackStats(): Promise<{ positive: number; negative: number; total: number }>;
  createAgentAuditLog(data: {
    agent: string;
    action: string;
    userId?: string;
    rideId?: string;
    reasoning?: string;
    metadata?: Record<string, unknown>;
  }): Promise<AgentAuditLog>;
  createPlatformInsight(data: { insightType: string; category: string; title: string; description?: string; data?: Record<string, any>; severity?: string; isActionable?: boolean }): Promise<PlatformInsight>;
  getPlatformInsights(limit?: number): Promise<PlatformInsight[]>;
  getUnreadInsights(): Promise<PlatformInsight[]>;
  markInsightRead(id: string): Promise<void>;
  createFaqEntry(data: { question: string; answer: string; category: string; sourceCount?: number; isPublished?: boolean }): Promise<FaqEntry>;
  getFaqEntries(publishedOnly?: boolean): Promise<FaqEntry[]>;
  updateFaqEntry(id: string, updates: Partial<{ question: string; answer: string; category: string; isPublished: boolean; sourceCount: number }>): Promise<FaqEntry>;
  getRecentUserChatExcerpts(limit?: number): Promise<string[]>;
  upsertKnowledgeChunk(data: { sourceType: string; sourceId?: string | null; title: string; content: string; embedding?: number[] }): Promise<KnowledgeChunk>;
  getAllKnowledgeChunks(): Promise<KnowledgeChunk[]>;
  createInAppNotification(data: { userId: string; type: string; title: string; body: string; data?: Record<string, unknown> }): Promise<InAppNotification>;
  getInAppNotifications(userId: string, limit?: number): Promise<InAppNotification[]>;
  getUnreadInAppNotificationCount(userId: string): Promise<number>;
  markInAppNotificationRead(userId: string, id: string): Promise<void>;
  markAllInAppNotificationsRead(userId: string): Promise<void>;
  getUserAutonomyLevel(userId: string): Promise<number>;
  setUserAutonomyLevel(userId: string, level: number): Promise<UserAutonomySettings>;
  createMobilityIntent(data: { userId: string; intentType: string; utterance?: string; payload?: Record<string, unknown> }): Promise<MobilityIntent>;
  purgeMobilityIntentsOlderThan(cutoff: Date): Promise<number>;
  getLastCompletedRideForUser(userId: string): Promise<Ride | undefined>;
  getRecentCompletedRidesForRider(userId: string, limit?: number): Promise<Ride[]>;
  upsertRideSurfaceCache(rideId: string, spec: Record<string, unknown>): Promise<void>;
  getRideSurfaceCache(rideId: string): Promise<Record<string, unknown> | undefined>;
  getRideTemplateByLabel(userId: string, label: string): Promise<RideTemplate | undefined>;
  upsertRideTemplateFromRide(userId: string, label: string, ride: Ride): Promise<RideTemplate>;
  // expiresAt is required — a nullable expiry was the original footgun.
  // Server enforces a max of 7 days at the route layer.
  createGuardianLink(data: { riderUserId: string; guardianName: string; shareToken: string; activeRideId?: string; expiresAt: Date }): Promise<GuardianLink>;
  getGuardianLinkByToken(token: string): Promise<GuardianLink | undefined>;
  getTrustEdge(riderId: string, driverId: string): Promise<TrustEdge | undefined>;
  upsertTrustEdge(riderId: string, driverId: string, edgeType?: string): Promise<TrustEdge>;
  isFavoriteDriver(riderId: string, driverId: string): Promise<boolean>;
  addFavoriteDriver(riderId: string, driverId: string): Promise<void>;
  removeFavoriteDriver(riderId: string, driverId: string): Promise<void>;
  getFavoriteDriverIds(riderId: string): Promise<string[]>;
  getRiderTrustPreferences(userId: string): Promise<RiderTrustPreferences>;
  setRiderTrustPreferences(userId: string, prefs: { maxSeparationDegrees?: number; preferFavorites?: boolean }): Promise<RiderTrustPreferences>;
  getSeparationDegrees(riderId: string, driverId: string): Promise<number>;
  createCommunityReferral(data: { referrerId: string; referralCode: string; chainType: string; creditAmount?: string }): Promise<CommunityReferral>;
  getCommunityReferralByCode(code: string): Promise<CommunityReferral | undefined>;
  redeemCommunityReferral(code: string, referredId: string): Promise<{ referral: CommunityReferral; creditAmount: number } | undefined>;
  listCommunityReferralsByReferrer(referrerId: string): Promise<CommunityReferral[]>;
  getRedeemedReferralForUser(userId: string): Promise<CommunityReferral | undefined>;
  getCommunityAnchors(activeOnly?: boolean): Promise<CommunityAnchor[]>;
  getCommunityRoutes(activeOnly?: boolean): Promise<CommunityRoute[]>;
  createRideMessage(data: {
    rideId: string;
    senderId: string;
    senderRole: string;
    kind: string;
    messageKey?: string | null;
    body: string;
  }): Promise<RideMessage>;
  getRideMessages(rideId: string, limit?: number, before?: Date): Promise<RideMessage[]>;
  // List a rider's active (non-revoked, non-expired) guardian links so they
  // can review and revoke. Sorted newest-first.
  listActiveGuardianLinksByRider(riderUserId: string): Promise<GuardianLink[]>;
  // Soft-revoke. Returns true if a row was actually revoked (i.e. the link
  // belonged to this rider and was not already revoked/expired); false
  // otherwise so the route can return 404 without leaking existence.
  revokeGuardianLink(linkId: string, riderUserId: string): Promise<boolean>;
  // Count active links so the route can enforce a per-user cap and prevent
  // spam-link creation.
  countActiveGuardianLinks(riderUserId: string): Promise<number>;
  upsertDemandHeatmap(data: { gridLat: string; gridLng: string; hourOfDay: number; dayOfWeek: number; rideCount: number; avgFare?: string; avgWaitTime?: number }): Promise<DemandHeatmapEntry>;
  getDemandHeatmap(hourOfDay?: number, dayOfWeek?: number): Promise<DemandHeatmapEntry[]>;
  upsertDemandForecast(data: {
    gridLat: string;
    gridLng: string;
    hourOfDay: number;
    dayOfWeek: number;
    forecastDate: Date;
    predictedRides: number;
    confidence: number;
  }): Promise<DemandForecast>;
  getDemandForecasts(hourOfDay?: number, dayOfWeek?: number): Promise<DemandForecast[]>;
  getCommunityBonusPool(): Promise<CommunityBonusPool>;
  fundCommunityBonusPool(amount: number): Promise<CommunityBonusPool>;
  deductCommunityBonusPool(amount: number): Promise<CommunityBonusPool>;
  /**
   * Atomically deduct `amount` from the bonus pool, but only if the current
   * balance is sufficient. Returns true if the deduction happened, false if
   * the balance was too low. Used by allocateDriverBonus so concurrent
   * allocations can't double-spend through a read-then-write race.
   */
  tryDeductCommunityBonusPool(amount: number): Promise<boolean>;
  /**
   * Sum the auto-credit refunds applied to a reporter within the lookback
   * window. Used by the support agent's cumulative-cap guard: once a rider
   * crosses $50 of auto-credit in 30 days, further disputes escalate to
   * admin review rather than auto-resolving.
   */
  sumAutoCreditByReporterSince(reporterId: string, since: Date): Promise<number>;
  createBonusAllocation(data: {
    driverId: string;
    rideId?: string;
    amount: string;
    reason?: string;
    zoneLabel?: string;
  }): Promise<BonusAllocation>;
  getBonusAllocations(driverId?: string): Promise<BonusAllocation[]>;
  getRecurringRideSchedules(userId: string): Promise<RecurringRideSchedule[]>;
  getRecurringRideScheduleById(id: string): Promise<RecurringRideSchedule | undefined>;
  deactivateRecurringRideSchedule(userId: string, id: string): Promise<boolean>;
  upsertRecurringRideSchedule(data: {
    userId: string;
    templateId?: string;
    label: string;
    pickup?: { lat: number; lng: number; address: string };
    destination: { lat: number; lng: number; address: string };
    dayOfWeek: number;
    preferredHour?: number;
    preferredMinute?: number;
    rideKind?: string;
    circuitId?: string | null;
    options?: Record<string, unknown>;
  }): Promise<RecurringRideSchedule>;
  getDueRecurringSchedules(): Promise<RecurringRideSchedule[]>;
  markRecurringSchedulePrompted(id: string): Promise<void>;

  // Standing weekly ride plans (shared/weeklyPlan.ts)
  createWeeklyRidePlan(data: InsertWeeklyRidePlan): Promise<WeeklyRidePlan>;
  getWeeklyRidePlans(riderId: string): Promise<WeeklyRidePlan[]>;
  getWeeklyRidePlanById(id: string): Promise<WeeklyRidePlan | undefined>;
  getActiveWeeklyRidePlans(): Promise<WeeklyRidePlan[]>;
  updateWeeklyRidePlan(id: string, patch: Partial<InsertWeeklyRidePlan>): Promise<void>;
  /** Every departure already booked for the plan, any status — a cancelled day stays cancelled. */
  getPlanRideDepartures(planId: string): Promise<Date[]>;
  getUpcomingPlanRides(planId: string): Promise<Array<{ id: string; scheduledAt: Date | null; status: string | null; driverId: string | null }>>;
  /** Pause: the plan stops booking; future rides no driver has confirmed are cancelled. */
  pauseWeeklyRidePlan(riderId: string, id: string, reason: string): Promise<{ found: boolean; cancelledRideIds: string[]; keptRideIds: string[] }>;
  getDisputeById(disputeId: string): Promise<Dispute | undefined>;
  getAllDisputes(): Promise<Dispute[]>;
  adminResolveDispute(disputeId: string, resolution: string, resolvedBy?: string | null, refundAmount?: number): Promise<Dispute>;
  adminUpdateDriverProfile(userId: string, updates: Partial<{ isVerifiedNeighbor: boolean; isSuspended: boolean; approvalStatus: string }>): Promise<DriverProfile>;
  createAgentActionProposal(data: {
    agent: string;
    action: string;
    userId?: string;
    rideId?: string;
    reasoning?: string;
    payload?: Record<string, unknown>;
  }): Promise<AgentActionProposal>;
  getAgentActionProposal(id: string): Promise<AgentActionProposal | undefined>;
  getPendingAgentActionProposals(limit?: number): Promise<AgentActionProposal[]>;
  updateAgentActionProposal(id: string, updates: { status: string; reviewedBy?: string; reviewNote?: string }): Promise<AgentActionProposal>;
  upsertComplianceRecord(data: {
    driverId: string;
    recordType: string;
    status: string;
    expiresAt?: Date;
    taxCompliancePath?: string;
    metadata?: Record<string, unknown>;
  }): Promise<ComplianceRecord>;
  getComplianceRecords(driverId?: string): Promise<ComplianceRecord[]>;
  // Operational announcements from an admin to riders/drivers.
  createAnnouncement(data: {
    createdBy: string;
    title: string;
    body: string;
    audience: string;
    targetUserIds?: string[] | null;
    urgent: boolean;
    emailAlso: boolean;
    recipientCount: number;
  }): Promise<Announcement>;
  getRecentAnnouncements(limit?: number): Promise<Announcement[]>;
  // SMS opt-out registry (TCPA). Keyed by phone, not user id — the friend
  // passengers we text often have no account.
  isPhoneOptedOut(phone: string): Promise<boolean>;
  recordSmsOptOut(phone: string, source?: string): Promise<void>;
  clearSmsOptOut(phone: string): Promise<void>;
  getOrCreateSmsBookingSession(phone: string): Promise<SmsBookingSession>;
  updateSmsBookingSession(phone: string, updates: Partial<{ state: string; context: Record<string, unknown>; activeRideId: string | null; userId: string }>): Promise<SmsBookingSession>;
  getUserRidePreferences(userId: string): Promise<UserRidePreferences>;
  setUserRidePreferences(userId: string, prefs: Partial<{ calmRideMode: string; preferredLanguage: string; minimizeNotifications: boolean }>): Promise<UserRidePreferences>;
  upsertDriverScorecard(driverId: string): Promise<DriverScorecardEntry>;
  getDriverScorecard(driverId: string): Promise<DriverScorecardEntry | undefined>;
  getAllDriverScorecards(): Promise<DriverScorecardEntry[]>;
  createSafetyAlert(data: { alertType: string; severity: string; targetUserId?: string; title: string; description?: string; data?: Record<string, any> }): Promise<SafetyAlert>;
  getActiveSafetyAlerts(): Promise<SafetyAlert[]>;
  resolveSafetyAlert(id: string, resolvedBy: string): Promise<SafetyAlert>;
  getConversionMetrics(startDate: Date, endDate: Date): Promise<{ searches: number; bookings: number; completions: number; conversionRate: number }>;
  getDriverOptimalHours(driverId: string): Promise<{ hour: number; dayOfWeek: number; avgRides: number; avgEarnings: number }[]>;
  getOrCreateOwnership(driverId: string): Promise<DriverOwnership>;
  getDriverWeeklyHoursHistory(driverId: string, limit?: number): Promise<DriverWeeklyHours[]>;
  getShareCertificates(ownerId?: string): Promise<ShareCertificate[]>;
  getShareCertificateById(certificateId: string): Promise<ShareCertificate | undefined>;
  getDriverProfitDistributions(driverId: string): Promise<(ProfitDistribution & { declaration: ProfitDeclaration })[]>;
  // Driver hour tracking for ownership qualification
  getOrCreateWeeklyHours(driverId: string, weekStart: string): Promise<DriverWeeklyHours>;
  addDriverMinutes(driverId: string, minutes: number): Promise<void>;
  // Circuits — published weekly timetable (docs/CIRCUITS_LAUNCH_PLAN.md)
  createCircuit(data: InsertCircuit): Promise<Circuit>;
  getCircuit(id: string): Promise<Circuit | undefined>;
  listCircuits(opts?: { includeInactive?: boolean }): Promise<Circuit[]>;
  updateCircuit(id: string, updates: Partial<InsertCircuit>): Promise<Circuit>;
  getCircuitRunGroup(circuitId: string, scheduledAt: Date): Promise<RideGroup | undefined>;
  getUpcomingCircuitRunGroups(): Promise<RideGroup[]>;
  getAdminUserIds(): Promise<string[]>;
  getAdminEmailRecipients(): Promise<{ email: string; firstName: string | null }[]>;
  assignDriverToCircuitRun(groupId: string, driverId: string): Promise<{ group: RideGroup; rides: Ride[] } | null>;
  assignDriverToSharedScheduleGroup(groupId: string, driverId: string): Promise<{ group: RideGroup; rides: Ride[] } | null>;
  claimScheduleSlot(groupId: string): Promise<RideGroup | null>;
  releaseScheduleSlot(groupId: string): Promise<void>;
  getOpenSharedGroups(): Promise<RideGroup[]>;
  // DB-backed object storage (driver docs fallback when GCS is unset)
  createStoredObject(data: InsertStoredObject): Promise<StoredObject>;
  getStoredObject(id: string): Promise<StoredObject | undefined>;
  // Self-service profile edit (whitelisted fields only)
  updateUserProfile(userId: string, updates: Partial<{ firstName: string; lastName: string; phone: string; emergencyContact: string }>): Promise<User>;
  // Ride groups (Mode 3: multi-stop, Mode 4: shared schedule)
  createRideGroup(data: InsertRideGroup): Promise<RideGroup>;
  getRideGroupByCode(code: string): Promise<RideGroup | undefined>;
  getRideGroupById(id: string): Promise<RideGroup | undefined>;
  updateRideGroup(id: string, updates: Partial<RideGroup>): Promise<RideGroup>;
  getRidesInGroup(groupId: string): Promise<Ride[]>;
  applyGroupDiscount(groupId: string, discountPct: number): Promise<void>;
  /** Rides in the group that are still going (not completed / cancelled / no-show). */
  getActiveGroupRides(groupId: string): Promise<Ride[]>;
  /**
   * Group dropped below the minimum before the driver confirmed: put every
   * still-pending seat back to its solo fare and switch the group rate off.
   * Seats already authorized on a card (accepted or later) are left alone —
   * that fare is locked. Returns the ids of the rides re-quoted.
   */
  revertGroupDiscount(groupId: string): Promise<string[]>;
  setFreeCancelUntil(rideId: string, until: Date | null): Promise<void>;
  createL4ReadinessEvent(data: {
    rideId: string;
    driverId: string;
    eventType: string;
    waypointQuality?: string;
    speedMph?: string;
    metadata?: Record<string, unknown>;
  }): Promise<L4ReadinessEvent>;
  getL4ReadinessEvents(rideId?: string, limit?: number): Promise<L4ReadinessEvent[]>;
  upsertCertificateProvenance(data: {
    certificateId: string;
    contentHash: string;
    algorithm: string;
    payloadVersion?: string;
    onChainTxId?: string;
  }): Promise<CertificateProvenance>;
  getCertificateProvenance(certificateId: string): Promise<CertificateProvenance | undefined>;
  replaceTransitFeedCache(alerts: Array<{
    agency: string;
    externalId?: string;
    alertType: string;
    title: string;
    summary?: string;
    severity?: string;
    rawPayload?: Record<string, unknown>;
    expiresAt?: Date;
  }>): Promise<void>;
  getActiveTransitAlerts(agency?: string): Promise<TransitFeedEntry[]>;
  updateVehicleEvStatus(vehicleId: string, driverProfileId: string, isEv: boolean, fuelType?: string): Promise<Vehicle>;
  updateVehicleType(vehicleId: string, driverProfileId: string, vehicleType: string): Promise<Vehicle>;
  getEvDrivers(): Promise<Array<{
    driverId: string;
    driverProfileId: string;
    vehicleId: string;
    make: string;
    model: string;
    fuelType: string | null;
  }>>;
}

export class DatabaseStorage implements IStorage {
  // User operations
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    // Case-insensitive lookup to prevent duplicate accounts with different casing
    const [user] = await db.select().from(users).where(
      sql`LOWER(${users.email}) = LOWER(${email})`
    );
    return user;
  }

  // Account deletion (Google Play + Apple 5.1.1 requirement): anonymize rather
  // than hard-delete — rides and wallet_transactions reference the user and
  // must survive as financial records, but every piece of personal data is
  // scrubbed and the account becomes permanently unusable. Transactional so a
  // partial scrub can't leave a half-deleted account.
  async deleteUserAccount(userId: string): Promise<void> {
    await db.transaction(async (tx) => {
      await tx.update(users)
        .set({
          email: `deleted-${userId}@removed.invalid`,
          firstName: "Deleted",
          lastName: "User",
          phone: null,
          password: null,
          profileImageUrl: null,
          emergencyContact: null,
          stripeCustomerId: null,
          stripePaymentMethodId: null,
          passwordResetToken: null,
          passwordResetExpiry: null,
          emailVerificationToken: null,
          emailVerificationExpiry: null,
          isApproved: false,
          isSuspended: true,
          deletedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));

      // Driver applicants/drivers: scrub identity documents and go dark.
      await tx.update(driverProfiles)
        .set({
          licenseNumber: null,
          licenseImageUrl: null,
          insuranceImageUrl: null,
          vehiclePhotoUrls: null,
          currentLocation: null,
          isOnline: false,
          updatedAt: new Date(),
        })
        .where(eq(driverProfiles.userId, userId));

      // Vehicle identity: plate + photos are PII the privacy policy promises
      // to remove (make/model/color stay — they identify a car type, not a
      // person, and completed rides reference them).
      await tx.update(vehicles)
        .set({ licensePlate: "REMOVED", photos: [] })
        .where(sql`${vehicles.driverProfileId} IN (SELECT id FROM driver_profiles WHERE user_id = ${userId})`);

      // Book-for-friend passenger contact details stored on the rider's rides.
      await tx.update(rides)
        .set({ passengerName: null, passengerPhone: null })
        .where(eq(rides.riderId, userId));

      // Payout destinations are contact/financial PII (Zelle/CashApp/PayPal
      // handles). The request rows stay for accounting; the handle goes.
      await tx.update(payoutRequests)
        .set({ payoutDetails: "removed" })
        .where(eq(payoutRequests.driverId, userId));

      // Uploaded documents live as rows in stored_objects — actually delete
      // them (license/insurance images, profile photos), not just the URLs.
      await tx.delete(storedObjects).where(eq(storedObjects.ownerUserId, userId));

      await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));

      // Kill every session this user holds, on every device — not just the
      // one that issued the deletion. connect-pg-simple stores our keys
      // inside the sess JSON.
      await tx.execute(sql`DELETE FROM sessions WHERE sess->>'userId' = ${userId} OR sess->>'testUserId' = ${userId}`);
    });
  }

  async createUser(userData: UpsertUser): Promise<User> {
    const [user] = await db
      .insert(users)
      .values(userData)
      .returning();
    return user;
  }

  async upsertUser(userData: UpsertUser): Promise<User> {
    // First check if user already exists by ID
    if (userData.id) {
      const existingUser = await this.getUser(userData.id);
      if (existingUser) {
        // Update existing user
        const [user] = await db
          .update(users)
          .set({
            ...userData,
            updatedAt: new Date(),
          })
          .where(eq(users.id, userData.id))
          .returning();
        return user;
      }
    }
    
    // Insert new user
    const [user] = await db
      .insert(users)
      .values(userData)
      .returning();
    return user;
  }

  /**
   * Every session this user holds is ended (reliability audit 2026-09-29).
   * A password is reset because the old one is forgotten or feared stolen;
   * either way a session opened with it must not outlive the reset. The
   * same statement `adminUpdateUser` uses on revoke and suspend.
   */
  async endAllSessionsFor(userId: string, reason: string): Promise<void> {
    await db.execute(sql`DELETE FROM sessions WHERE sess->>'userId' = ${userId} OR sess->>'testUserId' = ${userId}`)
      .then(() => console.log(`[AUDIT] sessions_ended userId=${userId} reason=${reason}`))
      .catch((err) => console.error(`[AUDIT] could not end sessions for ${userId}:`, err));
  }

  // A reset by emailed link. Also clears the login lockout — the usual
  // reason someone is here — which the SMS and admin resets already did
  // (reliability audit 2026-09-29: a rider locked out at five tries who
  // reset by email was still told to wait up to fifteen minutes).
  async updatePassword(userId: string, hashedPassword: string): Promise<void> {
    await db
      .update(users)
      .set({ 
        password: hashedPassword,
        passwordResetToken: null,
        passwordResetExpiry: null,
        failedLoginAttempts: 0,
        lockoutUntil: null,
        updatedAt: new Date() 
      })
      .where(eq(users.id, userId));
    await this.endAllSessionsFor(userId, "password_reset");
  }

  // Keyed by the user's id, never by the email as typed: accounts are stored
  // lowercased and looked up case-insensitively, so a token written by
  // `WHERE email = 'Festus@Gmail.com'` matched no row while the email still
  // went out with a link that could never work (reliability audit 2026-09-29).
  async setPasswordResetToken(userId: string, token: string, expiry: Date): Promise<void> {
    // Only the hash is stored (server/resetTokens.ts); the email carries the token.
    await db
      .update(users)
      .set({ 
        passwordResetToken: hashResetToken(token),
        passwordResetExpiry: expiry,
        updatedAt: new Date() 
      })
      .where(eq(users.id, userId));
  }

  async getUserByResetToken(token: string): Promise<User | undefined> {
    // The hash is what is stored now; a plain token from a row written by
    // the code before 2026-09-29 is accepted for the hour it lives.
    const [user] = await db
      .select()
      .from(users)
      .where(
        and(
          or(
            eq(users.passwordResetToken, hashResetToken(token)),
            // A plain token only where a plain token is stored: the stored
            // hash itself must never open the account.
            and(eq(users.passwordResetToken, token), sql`${users.passwordResetToken} !~ '^[0-9a-f]{64}$'`),
          ),
          sql`${users.passwordResetExpiry} > NOW()`
        )
      );
    return user;
  }

  async updateLastLogin(userId: string): Promise<void> {
    // Successful login also clears the lockout counter (R-L5).
    await db
      .update(users)
      .set({
        lastLoginAt: new Date(),
        failedLoginAttempts: 0,
        lockoutUntil: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  }

  // R-L5: bump the failed-login counter for a user and, once we've crossed
  // the threshold, set lockoutUntil. Returns the new attempt count and the
  // resulting lockout time (or null) so the route can branch.
  // A reset by text code or by an admin. Also voids any emailed reset link
  // still out there, so a link requested before this reset cannot change
  // the password again for its hour, and ends every session.
  async setTemporaryPassword(userId: string, passwordHash: string): Promise<void> {
    await db
      .update(users)
      .set({ password: passwordHash, failedLoginAttempts: 0, lockoutUntil: null, passwordResetToken: null, passwordResetExpiry: null, updatedAt: new Date() })
      .where(eq(users.id, userId));
    await this.endAllSessionsFor(userId, "password_reset");
  }

  async recordFailedLogin(userId: string, opts: { threshold: number; lockoutMinutes: number }): Promise<{ attempts: number; lockoutUntil: Date | null }> {
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    const next = (u?.failedLoginAttempts ?? 0) + 1;
    const lockoutUntil = next >= opts.threshold
      ? new Date(Date.now() + opts.lockoutMinutes * 60 * 1000)
      : null;
    await db
      .update(users)
      .set({
        failedLoginAttempts: next,
        lockoutUntil,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
    return { attempts: next, lockoutUntil };
  }

  // Driver operations
  async createDriverProfile(profile: InsertDriverProfile): Promise<DriverProfile> {
    const [driverProfile] = await db
      .insert(driverProfiles)
      .values(profile)
      .returning();
    return driverProfile;
  }

  async getDriverProfile(userId: string): Promise<DriverProfile | undefined> {
    const [profile] = await db
      .select()
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, userId));
    return profile;
  }

  async updateDriverProfile(userId: string, updates: Partial<InsertDriverProfile>): Promise<DriverProfile> {
    const [profile] = await db
      .update(driverProfiles)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(driverProfiles.userId, userId))
      .returning();
    return profile;
  }

  async updateDriverLocation(userId: string, location: {lat: number, lng: number}): Promise<void> {
    const now = new Date();
    await db
      .update(driverProfiles)
      .set({ 
        currentLocation: location,
        locationUpdatedAt: now,
        updatedAt: now 
      })
      .where(eq(driverProfiles.userId, userId));
  }

  async toggleDriverOnlineStatus(userId: string, isOnline: boolean): Promise<void> {
    await db
      .update(driverProfiles)
      .set({ 
        isOnline,
        updatedAt: new Date() 
      })
      .where(eq(driverProfiles.userId, userId));
  }

  async getNearbyDrivers(location: {lat: number, lng: number}, radiusMiles: number, vehicleType?: string): Promise<(DriverProfile & {user: User, vehicles: Vehicle[]})[]> {
    // Fetch all active drivers (not suspended) — show pending/approved drivers during early launch
    // Admins can suspend bad actors; the approval gate is secondary during onboarding
    const results = await db
      .select()
      .from(driverProfiles)
      .innerJoin(users, eq(driverProfiles.userId, users.id))
      .leftJoin(vehicles, eq(vehicles.driverProfileId, driverProfiles.id))
      .where(
        and(
          // NULL is not suspended (see findBestDriver / payday for why).
          sql`COALESCE(${driverProfiles.isSuspended}, false) = false`,
          sql`COALESCE(${users.isSuspended}, false) = false`
        )
      );

    const driversMap = new Map();
    for (const result of results) {
      const driverId = result.driver_profiles.id;
      if (!driversMap.has(driverId)) {
        driversMap.set(driverId, {
          ...result.driver_profiles,
          user: result.users,
          vehicles: []
        });
      }
      if (result.vehicles) {
        driversMap.get(driverId).vehicles.push(result.vehicles);
      }
    }

    const allDrivers = Array.from(driversMap.values());

    // Assign a default PG County location for drivers who haven't set one yet
    const PG_COUNTY_CENTER = { lat: 38.9073, lng: -76.7781 };
    const driversWithLocation = allDrivers.map(driver => {
      const loc = driver.currentLocation as { lat: number; lng: number } | null;
      if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) {
        return { ...driver, currentLocation: PG_COUNTY_CENTER };
      }
      return driver;
    });

    // Prefer drivers within radius; fall back to all approved drivers if none are nearby
    const nearby = driversWithLocation.filter(driver => {
      const loc = driver.currentLocation as { lat: number; lng: number };
      const distance = haversineDistance(location.lat, location.lng, loc.lat, loc.lng);
      return distance <= radiusMiles;
    });

    const pool = nearby.length > 0 ? nearby : driversWithLocation;

    // Online drivers first, then offline
    pool.sort((a, b) => (b.isOnline ? 1 : 0) - (a.isOnline ? 1 : 0));

    const available = await filterAvailableDrivers(pool, (d) => d.userId);
    if (vehicleType) {
      return filterDriversByVehicleType(available, vehicleType);
    }
    return available;
  }

  async getAllDriverProfiles(): Promise<DriverProfile[]> {
    return db.select().from(driverProfiles);
  }

  async getAllCompletedRides(): Promise<Ride[]> {
    return db.select().from(rides).where(eq(rides.status, "completed")).orderBy(desc(rides.completedAt));
  }

  async searchDriversByPhone(phone: string): Promise<(DriverProfile & {user: User, vehicles: Vehicle[]})[]> {
    // Normalize phone number by removing all non-numeric characters
    const normalizedPhone = phone.replace(/\D/g, '');
    
    // Search for drivers with matching phone number
    // Use LIKE pattern matching which is safe with parameter binding
    const results = await db
      .select()
      .from(driverProfiles)
      .innerJoin(users, eq(driverProfiles.userId, users.id))
      .leftJoin(vehicles, eq(vehicles.driverProfileId, driverProfiles.id))
      .where(
        and(
          eq(users.isDriver, true),
          like(users.phone, `%${normalizedPhone}%`)
        )
      );

    const driversMap = new Map();
    for (const result of results) {
      const driverId = result.driver_profiles.id;
      if (!driversMap.has(driverId)) {
        driversMap.set(driverId, {
          ...result.driver_profiles,
          user: result.users,
          vehicles: []
        });
      }
      if (result.vehicles) {
        driversMap.get(driverId).vehicles.push(result.vehicles);
      }
    }

    const allDrivers = Array.from(driversMap.values());

    return filterAvailableDrivers(allDrivers, (d) => d.userId);
  }

  // Vehicle operations
  async createVehicle(vehicle: InsertVehicle): Promise<Vehicle> {
    const [newVehicle] = await db
      .insert(vehicles)
      .values([vehicle as any])
      .returning();
    return newVehicle;
  }

  async getVehiclesByDriverId(driverProfileId: string): Promise<Vehicle[]> {
    return await db
      .select()
      .from(vehicles)
      .where(eq(vehicles.driverProfileId, driverProfileId))
      // A driver's own car before a PG Ride car they are renting or a fleet
      // car they were given, then oldest first: dispatch and the rider's card
      // read the first one.
      .orderBy(sql`(${vehicles.rentalCarId} IS NOT NULL OR ${vehicles.fleetCarId} IS NOT NULL)`, vehicles.createdAt);
  }

  async updateVehicle(vehicleId: string, updates: Partial<InsertVehicle>): Promise<Vehicle> {
    const [vehicle] = await db
      .update(vehicles)
      .set({ 
        ...updates,
        updatedAt: new Date(),
        photos: updates.photos as string[] || []
      })
      .where(eq(vehicles.id, vehicleId))
      .returning();
    return vehicle;
  }

  // Ride operations
  async createRide(ride: InsertRide): Promise<Ride> {
    // Cash is no longer taken (shared/paymentMethods.ts, 2026-09-18). Every
    // booking door writes card or invoice; this is the one place they all
    // pass through, so no future door can quietly bring cash back.
    const method = (ride as any).paymentMethod ?? "card";
    if (!mayCreateWithPaymentMethod(method)) {
      throw new Error(`${CASH_DISCONTINUED_MESSAGE} (asked for: ${String(method)})`);
    }
    const [newRide] = await db
      .insert(rides)
      .values({ ...(ride as any), paymentMethod: method })
      .returning();
    return newRide;
  }

  async getRide(rideId: string): Promise<Ride | undefined> {
    const [ride] = await db
      .select()
      .from(rides)
      .where(eq(rides.id, rideId));
    return ride;
  }

  async updateRide(rideId: string, updates: Partial<InsertRide>): Promise<Ride> {
    const [ride] = await db
      .update(rides)
      .set({ ...updates, updatedAt: new Date() } as any)
      .where(eq(rides.id, rideId))
      .returning();
    return ride;
  }

  async getRidesByUser(userId: string, limit = 50): Promise<Ride[]> {
    return await db
      .select()
      .from(rides)
      .where(or(eq(rides.riderId, userId), eq(rides.driverId, userId)))
      .orderBy(desc(rides.createdAt))
      .limit(limit);
  }

  async getActiveRides(userId: string): Promise<Ride[]> {
    return await db
      .select()
      .from(rides)
      .where(
        and(
          or(eq(rides.riderId, userId), eq(rides.driverId, userId)),
          or(
            eq(rides.status, "pending"),
            eq(rides.status, "accepted"),
            eq(rides.status, "driver_arriving"),
            eq(rides.status, "in_progress")
          )
        )
      )
      .orderBy(desc(rides.createdAt));
  }

  async getLiveRides(userId: string): Promise<Ride[]> {
    const soon = sql`now() + interval '60 minutes'`;
    return await db
      .select()
      .from(rides)
      .where(
        and(
          or(eq(rides.riderId, userId), eq(rides.driverId, userId)),
          or(
            eq(rides.status, "driver_arriving"),
            eq(rides.status, "in_progress"),
            and(
              or(eq(rides.status, "pending"), eq(rides.status, "accepted")),
              or(isNull(rides.scheduledAt), lte(rides.scheduledAt, soon)),
            ),
          ),
        ),
      )
      .orderBy(desc(rides.createdAt));
  }

  async getScheduledRides(userId: string): Promise<Ride[]> {
    return await db
      .select()
      .from(rides)
      .where(
        and(
          eq(rides.riderId, userId),
          eq(rides.status, "pending"),
          isNotNull(rides.scheduledAt),
          gt(rides.scheduledAt, sql`now()`)
        )
      )
      .orderBy(asc(rides.scheduledAt));
  }

  async getScheduledRidesWithDriver(userId: string): Promise<any[]> {
    const driverAlias = alias(users, 'driver_user');
    return await db
      .select({
        id: rides.id,
        riderId: rides.riderId,
        driverId: rides.driverId,
        // Group identity so a coworker ride can be recognised as one on the
        // rider's Upcoming list (pickup order, "everyone's 30% off" copy).
        groupId: rides.groupId,
        rideType: rides.rideType,
        planId: rides.planId,
        pickupLocation: rides.pickupLocation,
        destinationLocation: rides.destinationLocation,
        stops: rides.stops,
        pickupInstructions: rides.pickupInstructions,
        status: rides.status,
        estimatedFare: rides.estimatedFare,
        originalFare: rides.originalFare,
        groupDiscountAmount: rides.groupDiscountAmount,
        scheduledAt: rides.scheduledAt,
        createdAt: rides.createdAt,
        driver: {
          id: driverAlias.id,
          firstName: driverAlias.firstName,
          lastName: driverAlias.lastName,
          rating: driverAlias.rating,
          profileImageUrl: driverAlias.profileImageUrl,
        }
      })
      .from(rides)
      .leftJoin(driverAlias, eq(rides.driverId, driverAlias.id))
      .where(
        and(
          eq(rides.riderId, userId),
          isNotNull(rides.scheduledAt),
          gt(rides.scheduledAt, sql`now()`),
          sql`${rides.status} IN ('pending', 'accepted')`
        )
      )
      .orderBy(asc(rides.scheduledAt));
  }

  async getOpenScheduledRides(driverCounties?: string[], driverBadges?: string[]): Promise<any[]> {
    const riderAlias = alias(users, 'rider_user');
    // Commercial work is shown only to drivers cleared for it
    // (shared/driverBadges.ts). The badge follows what the job IS: a parcel
    // needs the delivery badge whoever sends it; a person on a medical
    // account's job needs the medical badge; a person on a business or food
    // account's job is an ordinary ride and needs nothing — so NULL here
    // means "anyone", whether the ride is commercial or not.
    // Each badge is bound as its own parameter: drizzle expands a JS array
    // into a row, not a text[], so `= ANY(...)` cannot be used here.
    const badges = normalizeBadges(driverBadges);
    const needed = sql`(SELECT CASE
        WHEN cj.parcel_size IS NOT NULL THEN 'delivery'
        WHEN cj.category = 'medical' THEN 'medical'
        ELSE NULL END
      FROM commercial_jobs cj WHERE cj.ride_id = ${rides.id})`;
    const badgeWhere = badges.length === 0
      ? sql`${needed} IS NULL`
      : sql`(${needed} IS NULL OR ${needed} IN (${sql.join(badges.map((b) => sql`${b}`), sql`, `)}))`;
    const baseWhere = and(
      eq(rides.status, "pending"),
      isNotNull(rides.scheduledAt),
      gt(rides.scheduledAt, sql`now()`),
      sql`${rides.driverId} IS NULL`,
      // A delivery the recipient must approve is HELD until they do, or
      // the shop sends it anyway (shared/recipientApproval.ts).
      sql`NOT EXISTS (SELECT 1 FROM commercial_jobs h WHERE h.ride_id = ${rides.id} AND h.recipient_approval IN ('awaiting', 'declined'))`,
      // Circuit seats are claimed as a whole RUN via the circuit-runs claim
      // board — listing them individually here would let one driver claim a
      // single seat and split the run.
      or(isNull(rides.rideType), sql`${rides.rideType} <> 'circuit'`),
      badgeWhere
    );

    // If driver has specific county preferences, filter to rides in those counties.
    // Rides without a recorded county are shown to everyone (county detection may have failed).
    const countyWhere = driverCounties && driverCounties.length > 0
      ? and(baseWhere, or(
          isNull(rides.pickupCounty),
          inArray(rides.pickupCounty, driverCounties)
        ))
      : baseWhere;

    const rows = await db
      .select({
        id: rides.id,
        riderId: rides.riderId,
        driverId: rides.driverId,
        groupId: rides.groupId,
        rideType: rides.rideType,
        planId: rides.planId,
        pickupLocation: rides.pickupLocation,
        destinationLocation: rides.destinationLocation,
        stops: rides.stops,
        pickupInstructions: rides.pickupInstructions,
        status: rides.status,
        estimatedFare: rides.estimatedFare,
        scheduledAt: rides.scheduledAt,
        pickupCounty: rides.pickupCounty,
        createdAt: rides.createdAt,
        // medical | business | food when this is commercial work, so the
        // driver's card can say what it is before they claim it.
        commercialKind: sql<string | null>`(SELECT cj.category FROM commercial_jobs cj WHERE cj.ride_id = ${rides.id})`,
        rider: {
          id: riderAlias.id,
          firstName: riderAlias.firstName,
          lastName: riderAlias.lastName,
          rating: riderAlias.rating,
        }
      })
      .from(rides)
      .leftJoin(riderAlias, eq(rides.riderId, riderAlias.id))
      .where(countyWhere)
      .orderBy(asc(rides.scheduledAt));

    // One claim board row per coworker group (organizer ride is the anchor).
    const seenGroups = new Set<string>();
    return rows.filter((r) => {
      if (!r.groupId || r.rideType !== "shared_schedule") return true;
      if (seenGroups.has(r.groupId)) return false;
      seenGroups.add(r.groupId);
      return true;
    });
  }

  async updateRideCounty(rideId: string, county: string): Promise<void> {
    await db
      .update(rides)
      .set({ pickupCounty: county, updatedAt: new Date() })
      .where(eq(rides.id, rideId));
  }

  async startDriverDailySession(userId: string, counties: string[]): Promise<void> {
    const profile = await db.select().from(driverProfiles).where(eq(driverProfiles.userId, userId)).limit(1);
    if (!profile.length) return;
    await db
      .update(driverProfiles)
      .set({ dailyCounties: counties, dailySessionStart: new Date(), updatedAt: new Date() })
      .where(eq(driverProfiles.userId, userId));
  }

  async endDriverDailySession(userId: string): Promise<void> {
    const profile = await db.select().from(driverProfiles).where(eq(driverProfiles.userId, userId)).limit(1);
    if (!profile.length) return;
    await db
      .update(driverProfiles)
      .set({ dailyCounties: null, dailySessionStart: null, updatedAt: new Date() })
      .where(eq(driverProfiles.userId, userId));
  }

  async getDriverDailySession(userId: string): Promise<{ dailyCounties: string[] | null, dailySessionStart: Date | null } | null> {
    const [profile] = await db
      .select({ dailyCounties: driverProfiles.dailyCounties, dailySessionStart: driverProfiles.dailySessionStart })
      .from(driverProfiles)
      .where(eq(driverProfiles.userId, userId))
      .limit(1);
    return profile ?? null;
  }

  async claimScheduledRide(rideId: string, driverId: string): Promise<Ride> {
    const ride = await this.getRide(rideId);
    if (!ride) throw new Error("Ride not found");
    if (ride.driverId) throw new Error("This ride has already been claimed by another driver");
    if (!ride.scheduledAt) throw new Error("This is not a scheduled ride");
    if (new Date(ride.scheduledAt) <= new Date()) throw new Error("This scheduled ride has already passed");

    const [updated] = await db
      .update(rides)
      .set({ driverId, updatedAt: new Date() })
      .where(
        and(
          eq(rides.id, rideId),
          sql`${rides.driverId} IS NULL`,
          // Only a ride still waiting: never a cancelled one.
          eq(rides.status, "pending"),
          // A held delivery cannot be claimed, whatever board or push the
          // driver saw it on (shared/recipientApproval.ts).
          sql`NOT EXISTS (SELECT 1 FROM commercial_jobs h WHERE h.ride_id = ${rides.id} AND h.recipient_approval IN ('awaiting', 'declined'))`
        )
      )
      .returning();

    if (!updated) throw new Error("Ride was just claimed by another driver");
    return updated;
  }

  // Only a claim that is still a claim is undone (code review 2026-10-06):
  // the ride is still `pending` and still this driver's. An accepted ride
  // carries the rider's payment authorization, and a ride that has moved on
  // to driver_arriving or in_progress has a driver at the door; resetting
  // either to pending (as the unconditional update did) stranded the hold
  // and could pull a ride out from under a driver who was driving it.
  async unclaimScheduledRide(rideId: string, driverId?: string): Promise<Ride | null> {
    const [updated] = await db
      .update(rides)
      .set({ driverId: null, status: "pending", updatedAt: new Date() })
      .where(and(
        eq(rides.id, rideId),
        eq(rides.status, "pending"),
        ...(driverId ? [eq(rides.driverId, driverId)] : []),
      ))
      .returning();
    return updated ?? null;
  }

  async noteDriverSocketDropped(userId: string): Promise<void> {
    // The FIRST close starts the clock; a later close while still dropped
    // must not push the release out again.
    await db
      .update(driverProfiles)
      .set({ presenceDroppedAt: new Date() })
      .where(and(eq(driverProfiles.userId, userId), isNull(driverProfiles.presenceDroppedAt)));
  }

  async clearDriverSocketDrop(userId: string): Promise<void> {
    await db
      .update(driverProfiles)
      .set({ presenceDroppedAt: null })
      .where(and(eq(driverProfiles.userId, userId), isNotNull(driverProfiles.presenceDroppedAt)));
  }

  async getDriversDroppedBefore(cutoff: Date): Promise<Array<{ userId: string; presenceDroppedAt: Date }>> {
    const rows = await db
      .select({ userId: driverProfiles.userId, presenceDroppedAt: driverProfiles.presenceDroppedAt })
      .from(driverProfiles)
      .where(and(isNotNull(driverProfiles.presenceDroppedAt), lte(driverProfiles.presenceDroppedAt, cutoff)));
    return rows.filter((r): r is { userId: string; presenceDroppedAt: Date } => !!r.presenceDroppedAt);
  }

  async getClaimedScheduledRidesForDriver(driverId: string, withinMinutes: number): Promise<any[]> {
    const cutoff = new Date(Date.now() + withinMinutes * 60 * 1000);
    return await db
      .select()
      .from(rides)
      .where(
        and(
          eq(rides.driverId, driverId),
          isNotNull(rides.scheduledAt),
          lte(rides.scheduledAt, cutoff),
          gt(rides.scheduledAt, sql`now()`),
          // Claimed and not yet confirmed. An accepted ride stays with its
          // driver: it holds the rider's authorization (code review 2026-10-06).
          eq(rides.status, "pending")
        )
      );
  }

  async getDriverUpcomingRides(driverId: string): Promise<any[]> {
    const riderAlias = alias(users, 'rider_user');
    return await db
      .select({
        id: rides.id,
        riderId: rides.riderId,
        driverId: rides.driverId,
        groupId: rides.groupId,
        rideType: rides.rideType,
        pickupLocation: rides.pickupLocation,
        destinationLocation: rides.destinationLocation,
        stops: rides.stops,
        pickupInstructions: rides.pickupInstructions,
        status: rides.status,
        estimatedFare: rides.estimatedFare,
        scheduledAt: rides.scheduledAt,
        createdAt: rides.createdAt,
        rider: {
          id: riderAlias.id,
          firstName: riderAlias.firstName,
          lastName: riderAlias.lastName,
          rating: riderAlias.rating,
          profileImageUrl: riderAlias.profileImageUrl,
        }
      })
      .from(rides)
      .leftJoin(riderAlias, eq(rides.riderId, riderAlias.id))
      .where(
        and(
          eq(rides.driverId, driverId),
          isNotNull(rides.scheduledAt),
          gt(rides.scheduledAt, sql`now()`),
          sql`${rides.status} IN ('pending', 'accepted')`
        )
      )
      .orderBy(asc(rides.scheduledAt));
  }

  // Rating operations
  // True when this call wrote the rating. The write only lands on a
  // completed ride whose rating is still empty, so two taps at once rate it
  // once (code review 2026-10-06).
  async updateRideRating(rideId: string, raterId: string, rating: number, review?: string): Promise<boolean> {
    const ride = await this.getRide(rideId);
    if (!ride) throw new Error("Ride not found");

    if (ride.riderId === raterId) {
      const written = await db
        .update(rides)
        .set({ 
          driverRating: rating,
          driverReview: review,
          updatedAt: new Date()
        })
        .where(and(eq(rides.id, rideId), eq(rides.status, "completed"), isNull(rides.driverRating)))
        .returning({ id: rides.id });
      return written.length > 0;
    } else if (ride.driverId === raterId) {
      const written = await db
        .update(rides)
        .set({ 
          riderRating: rating,
          riderReview: review,
          updatedAt: new Date()
        })
        .where(and(eq(rides.id, rideId), eq(rides.status, "completed"), isNull(rides.riderRating)))
        .returning({ id: rides.id });
      return written.length > 0;
    }
    return false;
  }

  // Push subscription operations
  async savePushSubscription(userId: string, sub: { endpoint: string; p256dh: string; auth: string }): Promise<PushSubscription> {
    const [record] = await db
      .insert(pushSubscriptions)
      .values({ userId, endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId, p256dh: sub.p256dh, auth: sub.auth } })
      .returning();
    return record;
  }

  async getPushSubscriptionsByUser(userId: string): Promise<PushSubscription[]> {
    return await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  }

  // Payout request operations
  async createPayoutRequest(request: InsertPayoutRequest): Promise<PayoutRequest> {
    const [record] = await db.insert(payoutRequests).values(request).returning();
    return record;
  }

  async getDriverPayoutRequests(driverId: string): Promise<PayoutRequest[]> {
    return await db
      .select()
      .from(payoutRequests)
      .where(eq(payoutRequests.driverId, driverId))
      .orderBy(desc(payoutRequests.createdAt));
  }

  async getAllPayoutRequests(): Promise<(PayoutRequest & { driverName: string; driverEmail: string })[]> {
    const rows = await db
      .select({
        payout: payoutRequests,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
      })
      .from(payoutRequests)
      .leftJoin(users, eq(payoutRequests.driverId, users.id))
      .orderBy(desc(payoutRequests.createdAt));

    return rows.map((r) => ({
      ...r.payout,
      driverName: `${r.firstName || ''} ${r.lastName || ''}`.trim(),
      driverEmail: r.email || '',
    }));
  }

  // Guarded like movePayoutRequest (code review 2026-10-06): the status only
  // changes from a status that may move to it, so a paid or rejected request
  // is never rewritten. Returns undefined when the request was not movable.
  // It never refunds; the admin route moves requests through
  // movePayoutRequest, which does.
  async updatePayoutRequest(
    id: string,
    updates: { status: string; adminNote?: string; processedBy?: string }
  ): Promise<PayoutRequest | undefined> {
    if (!isPayoutTarget(updates.status)) throw new Error(`Unknown payout status: ${updates.status}`);
    const [record] = await db
      .update(payoutRequests)
      .set({
        status: updates.status,
        ...(updates.adminNote !== undefined && { adminNote: updates.adminNote }),
        ...(updates.processedBy && { processedBy: updates.processedBy, processedAt: new Date() }),
        updatedAt: new Date(),
      })
      .where(and(
        eq(payoutRequests.id, id),
        sql`COALESCE(${payoutRequests.status}, 'pending') IN (${sql.join(payoutFromStatuses(updates.status).map((s) => sql`${s}`), sql`, `)})`,
      ))
      .returning();
    return record;
  }

  /**
   * Move a payout request one step, exactly once (code review 2026-10-06).
   * One conditional UPDATE decides the move (shared/payoutRequestStatus.ts):
   * pending → processing | paid | rejected, processing → paid | rejected,
   * and nothing out of paid or rejected. A move into `rejected` gives the
   * held amount back to the driver's balance, with its ledger row, in the
   * same transaction — so a refund happens only on the call that won the
   * move, whether the request was pending or already processing, and two
   * admins pressing at once refund once. `from` is where the request was
   * when the move was refused.
   */
  async movePayoutRequest(
    id: string,
    to: "processing" | "paid" | "rejected",
    processedBy: string,
    adminNote?: string,
  ): Promise<{ request?: PayoutRequest; from?: string | null; found: boolean }> {
    return await db.transaction(async (tx) => {
      const [record] = await tx
        .update(payoutRequests)
        .set({
          status: to,
          ...(adminNote !== undefined && { adminNote }),
          processedBy,
          processedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(
          eq(payoutRequests.id, id),
          sql`COALESCE(${payoutRequests.status}, 'pending') IN (${sql.join(payoutFromStatuses(to).map((s) => sql`${s}`), sql`, `)})`,
        ))
        .returning();
      if (!record) {
        const [now] = await tx.select({ status: payoutRequests.status }).from(payoutRequests).where(eq(payoutRequests.id, id));
        return { found: !!now, from: now?.status ?? null };
      }
      if (to === "rejected") {
        const amount = parseFloat(record.amount);
        if (amount > 0) {
          const [u] = await tx
            .update(users)
            .set({
              virtualCardBalance: sql`(CAST(COALESCE(${users.virtualCardBalance}, '0') AS DECIMAL(10,2)) + ${amount})`,
              updatedAt: new Date(),
            })
            .where(eq(users.id, record.driverId))
            .returning({ balance: users.virtualCardBalance });
          if (!u) throw new Error("Driver not found");
          await tx.insert(walletTransactions).values({
            userId: record.driverId,
            amount: amount.toFixed(2),
            balanceAfter: parseFloat(u.balance || "0").toFixed(2),
            reason: "payout_rejected",
            performedBy: processedBy,
          });
        }
      }
      return { request: record, found: true };
    });
  }

  /**
   * Atomically reject a payout request ONLY if it is still `pending`, in a
   * single conditional UPDATE. Returns the row if this call won the
   * transition, or undefined if it was already processed by a concurrent
   * request. The caller credits the driver's balance only on a win, so a
   * double-reject (admin double-click / two admins) can never refund twice.
   */
  async rejectPayoutRequestIfPending(
    id: string,
    processedBy: string,
    adminNote?: string
  ): Promise<PayoutRequest | undefined> {
    const [record] = await db
      .update(payoutRequests)
      .set({
        status: "rejected",
        ...(adminNote !== undefined && { adminNote }),
        processedBy,
        processedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(payoutRequests.id, id), eq(payoutRequests.status, "pending")))
      .returning();
    return record;
  }

  // Dispute operations
  async createDispute(dispute: InsertDispute): Promise<Dispute> {
    const [newDispute] = await db
      .insert(disputes)
      .values(dispute)
      .returning();
    return newDispute;
  }

  async getDisputesByRide(rideId: string): Promise<Dispute[]> {
    return await db
      .select()
      .from(disputes)
      .where(eq(disputes.rideId, rideId))
      .orderBy(desc(disputes.createdAt));
  }

  async createLostFoundReport(data: {
    rideId: string;
    riderId: string;
    driverId: string;
    itemDescription: string;
    itemCategory: string;
    riderNote?: string;
    status?: string;
  }): Promise<LostFoundReport> {
    const [row] = await db.insert(lostFoundReports).values(data).returning();
    return row;
  }

  async getLostFoundReportById(id: string): Promise<LostFoundReport | undefined> {
    const [row] = await db.select().from(lostFoundReports).where(eq(lostFoundReports.id, id));
    return row;
  }

  async getOpenLostFoundReportForRide(
    rideId: string,
    riderId: string,
  ): Promise<LostFoundReport | undefined> {
    const rows = await db
      .select()
      .from(lostFoundReports)
      .where(and(eq(lostFoundReports.rideId, rideId), eq(lostFoundReports.riderId, riderId)))
      .orderBy(desc(lostFoundReports.createdAt));
    return rows.find((r) =>
      ["reported", "driver_notified", "driver_has_item"].includes(r.status ?? ""),
    );
  }

  async getLostFoundReportsForUser(userId: string): Promise<LostFoundReport[]> {
    return db
      .select()
      .from(lostFoundReports)
      .where(eq(lostFoundReports.riderId, userId))
      .orderBy(desc(lostFoundReports.createdAt));
  }

  async getLostFoundReportsForDriver(driverId: string): Promise<LostFoundReport[]> {
    return db
      .select()
      .from(lostFoundReports)
      .where(eq(lostFoundReports.driverId, driverId))
      .orderBy(desc(lostFoundReports.createdAt));
  }

  async getAllLostFoundReports(status?: string): Promise<LostFoundReport[]> {
    if (status) {
      return db
        .select()
        .from(lostFoundReports)
        .where(eq(lostFoundReports.status, status))
        .orderBy(desc(lostFoundReports.createdAt));
    }
    return db.select().from(lostFoundReports).orderBy(desc(lostFoundReports.createdAt));
  }

  async updateLostFoundReport(
    id: string,
    updates: Partial<{
      status: string;
      driverNote: string;
      riderNote: string;
      adminNote: string;
      resolvedBy: string;
      resolvedAt: Date;
    }>,
  ): Promise<LostFoundReport> {
    const [row] = await db
      .update(lostFoundReports)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(lostFoundReports.id, id))
      .returning();
    if (!row) throw new Error("Lost & found report not found");
    return row;
  }

  async updateDispute(disputeId: string, updates: Partial<InsertDispute>): Promise<Dispute> {
    const [dispute] = await db
      .update(disputes)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(disputes.id, disputeId))
      .returning();
    return dispute;
  }

  // Emergency operations
  async createEmergencyIncident(incident: InsertEmergencyIncident): Promise<EmergencyIncident> {
    const [newIncident] = await db
      .insert(emergencyIncidents)
      .values(incident)
      .returning();
    return newIncident;
  }

  async getActiveEmergencyIncidents(): Promise<EmergencyIncident[]> {
    return await db
      .select()
      .from(emergencyIncidents)
      .where(eq(emergencyIncidents.status, "active"))
      .orderBy(desc(emergencyIncidents.createdAt));
  }

  async updateEmergencyIncident(incidentId: string, updates: Partial<InsertEmergencyIncident>): Promise<EmergencyIncident> {
    const [incident] = await db
      .update(emergencyIncidents)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(emergencyIncidents.id, incidentId))
      .returning();
    return incident;
  }

  // Emergency contact management
  async updateUserEmergencyContact(userId: string, emergencyContact: string): Promise<User> {
    const [user] = await db
      .update(users)
      .set({ emergencyContact, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return user;
  }

  // Enhanced emergency incident with location sharing
  async createEmergencyIncidentWithSharing(incident: InsertEmergencyIncident & { shareToken: string }): Promise<EmergencyIncident> {
    const [newIncident] = await db
      .insert(emergencyIncidents)
      .values(incident)
      .returning();
    return newIncident;
  }

  async getEmergencyIncidentByToken(shareToken: string): Promise<EmergencyIncident | null> {
    const [incident] = await db
      .select()
      .from(emergencyIncidents)
      .where(eq(emergencyIncidents.shareToken, shareToken))
      .limit(1);
    return incident || null;
  }

  async updateEmergencyIncidentLocation(incidentId: string, location: { lat: number, lng: number }): Promise<EmergencyIncident> {
    const [incident] = await db
      .update(emergencyIncidents)
      .set({ 
        location, 
        lastLocationUpdate: new Date(),
        updatedAt: new Date() 
      })
      .where(eq(emergencyIncidents.id, incidentId))
      .returning();
    return incident;
  }

  // Durable SOS admin surface: full incident queue enriched with the rider's
  // identity + contact and the acknowledging admin's name. Ordered so anything
  // still needing attention floats to the top — unresolved first, then within
  // that unacknowledged first, then newest first.
  async getEmergencyIncidentsForAdmin(limit = 100): Promise<EmergencyIncidentForAdmin[]> {
    const ackAdmin = alias(users, "ack_admin");
    const rows = await db
      .select({
        incident: emergencyIncidents,
        riderFirstName: users.firstName,
        riderLastName: users.lastName,
        riderPhone: users.phone,
        riderEmergencyContact: users.emergencyContact,
        ackFirstName: ackAdmin.firstName,
        ackLastName: ackAdmin.lastName,
      })
      .from(emergencyIncidents)
      .leftJoin(users, eq(emergencyIncidents.userId, users.id))
      .leftJoin(ackAdmin, eq(emergencyIncidents.acknowledgedBy, ackAdmin.id))
      .orderBy(
        // resolved incidents sink below open ones
        asc(sql`(${emergencyIncidents.status} = 'resolved')`),
        // among open ones, unacknowledged first
        asc(sql`(${emergencyIncidents.acknowledgedAt} IS NOT NULL)`),
        desc(emergencyIncidents.createdAt),
      )
      .limit(limit);

    const fullName = (first: string | null, last: string | null): string | null => {
      const name = [first, last].filter(Boolean).join(" ").trim();
      return name.length > 0 ? name : null;
    };

    return rows.map((r) => ({
      ...r.incident,
      riderName: fullName(r.riderFirstName, r.riderLastName),
      riderPhone: r.riderPhone ?? null,
      riderEmergencyContact: r.riderEmergencyContact ?? null,
      acknowledgedByName: fullName(r.ackFirstName, r.ackLastName),
    }));
  }

  async getEmergencyIncidentById(incidentId: string): Promise<EmergencyIncident | undefined> {
    const [incident] = await db
      .select()
      .from(emergencyIncidents)
      .where(eq(emergencyIncidents.id, incidentId))
      .limit(1);
    return incident;
  }

  // Atomic first-acknowledger-wins: only the admin whose UPDATE flips a still-
  // unacknowledged, still-open row gets the record back. A racing second click
  // sees acknowledged_at already set and gets undefined; acknowledging an
  // already-resolved incident is likewise rejected (status guard) so we never
  // stamp ack metadata onto a closed incident.
  async acknowledgeEmergencyIncident(incidentId: string, adminId: string): Promise<EmergencyIncident | undefined> {
    const [incident] = await db
      .update(emergencyIncidents)
      .set({ acknowledgedAt: new Date(), acknowledgedBy: adminId, updatedAt: new Date() })
      .where(and(
        eq(emergencyIncidents.id, incidentId),
        isNull(emergencyIncidents.acknowledgedAt),
        sql`${emergencyIncidents.status} <> 'resolved'`,
      ))
      .returning();
    return incident;
  }

  // Atomic resolve: flips status to 'resolved' only from a non-resolved state,
  // stamping who/when. A racing second resolve gets undefined.
  async resolveEmergencyIncident(incidentId: string, adminId: string): Promise<EmergencyIncident | undefined> {
    const [incident] = await db
      .update(emergencyIncidents)
      .set({ status: "resolved", resolvedAt: new Date(), resolvedBy: adminId, updatedAt: new Date() })
      .where(and(eq(emergencyIncidents.id, incidentId), sql`${emergencyIncidents.status} <> 'resolved'`))
      .returning();
    return incident;
  }

  // Earnings operations
  async getDriverEarnings(driverId: string, period: 'today' | 'week' | 'month'): Promise<{fare: number, tips: number, total: number, rideCount: number}> {
    const now = new Date();
    let startDate: Date;
    
    switch (period) {
      case 'today':
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        break;
      case 'week':
        const weekStart = now.getDate() - now.getDay();
        startDate = new Date(now.getFullYear(), now.getMonth(), weekStart);
        break;
      case 'month':
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
    }

    const completedRides = await db
      .select()
      .from(rides)
      .where(
        and(
          eq(rides.driverId, driverId),
          eq(rides.status, "completed"),
          sql`${rides.completedAt} >= ${startDate.toISOString()}`
        )
      );

    // The driver's share of each fare. Rides completed before the payout
    // policy have no recorded split; the driver was credited the full fare.
    const tips = completedRides.reduce((sum, ride) => sum + parseFloat(ride.tipAmount?.toString() || '0'), 0);
    const fare = completedRides.reduce((sum, ride) => {
      const tip = parseFloat(ride.tipAmount?.toString() || '0');
      const earnings = ride.driverEarnings != null ? parseFloat(ride.driverEarnings.toString()) - tip : parseFloat(ride.actualFare?.toString() || '0');
      return sum + Math.max(0, earnings);
    }, 0);

    return {
      fare,
      tips,
      total: fare + tips,
      rideCount: completedRides.length
    };
  }

  async getDriverRides(driverId: string, period: 'today' | 'week' | 'month'): Promise<Ride[]> {
    const now = new Date();
    let startDate: Date;
    
    switch (period) {
      case 'today':
        startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        break;
      case 'week':
        const weekStart = now.getDate() - now.getDay();
        startDate = new Date(now.getFullYear(), now.getMonth(), weekStart);
        break;
      case 'month':
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        break;
    }

    return await db
      .select()
      .from(rides)
      .where(
        and(
          eq(rides.driverId, driverId),
          eq(rides.status, "completed"),
          sql`${rides.completedAt} >= ${startDate.toISOString()}`
        )
      )
      .orderBy(desc(rides.completedAt));
  }

  // Driver ride management operations
  async getPendingRidesForDriver(driverId: string): Promise<any[]> {
    return await db
      .select({
        id: rides.id,
        riderId: rides.riderId,
        driverId: rides.driverId,
        pickupLocation: rides.pickupLocation,
        destinationLocation: rides.destinationLocation,
        stops: rides.stops,
        pickupInstructions: rides.pickupInstructions,
        status: rides.status,
        paymentMethod: rides.paymentMethod,
        estimatedFare: rides.estimatedFare,
        actualFare: rides.actualFare,
        distance: rides.distance,
        duration: rides.duration,
        tipAmount: rides.tipAmount,
        paymentStatus: rides.paymentStatus,
        stripePaymentIntentId: rides.stripePaymentIntentId,
        refundedAmount: rides.refundedAmount,
        cancellationFee: rides.cancellationFee,
        cancellationReason: rides.cancellationReason,
        driverTraveledDistance: rides.driverTraveledDistance,
        driverTraveledTime: rides.driverTraveledTime,
        routePath: rides.routePath,
        cashReceivedAt: rides.cashReceivedAt,
        paidBy: rides.paidBy,
        riderRating: rides.riderRating,
        driverRating: rides.driverRating,
        riderReview: rides.riderReview,
        driverReview: rides.driverReview,
        scheduledAt: rides.scheduledAt,
        acceptedAt: rides.acceptedAt,
        startedAt: rides.startedAt,
        completedAt: rides.completedAt,
        createdAt: rides.createdAt,
        updatedAt: rides.updatedAt,
        rider: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          rating: users.rating,
          profileImageUrl: users.profileImageUrl
        }
      })
      .from(rides)
      .leftJoin(users, eq(rides.riderId, users.id))
      .where(
        and(
          eq(rides.driverId, driverId),
          eq(rides.status, "pending")
        )
      )
      .orderBy(desc(rides.createdAt));
  }

  async acceptRide(rideId: string, driverId: string): Promise<Ride> {
    const ride = await this.getRide(rideId);
    if (!ride) {
      throw new Error("Ride not found");
    }
    if (ride.driverId !== driverId) {
      throw new Error("Unauthorized to accept this ride");
    }
    if (ride.status !== "pending") {
      throw new Error("Ride is no longer available");
    }

    const result = await db
      .update(rides)
      .set({ 
        status: "accepted",
        acceptedAt: new Date(),
        updatedAt: new Date()
      })
      .where(and(eq(rides.id, rideId), eq(rides.status, "pending")))
      .returning();
    
    if (result.length === 0) {
      throw new Error("Ride is no longer available");
    }
    
    return result[0];
  }

  async declineRide(rideId: string, driverId: string): Promise<void> {
    // Verify the ride belongs to this driver and is still pending
    const ride = await this.getRide(rideId);
    if (!ride) {
      throw new Error("Ride not found");
    }
    if (ride.driverId !== driverId) {
      throw new Error("Unauthorized to decline this ride");
    }
    if (ride.status !== "pending") {
      throw new Error("Ride is no longer available");
    }

    // A decline releases the ride back to the pool — it must NOT kill the
    // ride. The route layer re-runs driver matching immediately after this;
    // one driver saying no is invisible to the rider unless nobody is left.
    await db
      .update(rides)
      .set({
        driverId: null,
        updatedAt: new Date()
      })
      .where(eq(rides.id, rideId));
  }

  /**
   * A driver's cancel, claimed before any refund (code review 2026-10-06).
   * Under a row lock, the ride must still be this driver's and not yet
   * started or ended; it is then taken off the driver (pending, unassigned,
   * its authorization fields cleared — what every driver-cancel outcome
   * writes first) and the row AS IT WAS is returned, so the caller refunds
   * the authorization that was really on it. A second cancel (a double tap,
   * a retry) finds the ride no longer theirs and gets nothing, so the
   * rider is refunded and credited once.
   */
  async claimDriverCancel(rideId: string, driverId: string): Promise<Ride | undefined> {
    return await db.transaction(async (tx) => {
      const [before] = await tx.select().from(rides)
        .where(and(eq(rides.id, rideId), eq(rides.driverId, driverId)))
        .for("update");
      if (!before || ["completed", "cancelled", "no_show", "in_progress"].includes(before.status ?? "")) return undefined;
      await tx.update(rides).set({
        status: "pending", driverId: null, acceptedAt: null, arrivedAt: null,
        virtualAmountAuthorized: "0.00", stripeAuthorizedAmount: "0.00",
        stripePaymentIntentId: null, paymentStatus: "pending_payment",
        updatedAt: new Date(),
      } as any).where(eq(rides.id, rideId));
      return before;
    });
  }

  async startRide(rideId: string, driverId: string): Promise<Ride> {
    // Verify the ride belongs to this driver and is accepted
    const ride = await this.getRide(rideId);
    if (!ride) {
      throw new Error("Ride not found");
    }
    if (ride.driverId !== driverId) {
      throw new Error("Unauthorized to start this ride");
    }
    // Allow start from either "accepted" (driver skipped the explicit arrive
    // step) or "driver_arriving" (driver tapped "I've Arrived" first). Both
    // are legitimate pre-trip states — previously only "accepted" was allowed,
    // which meant wiring the Arrive button would have made Start impossible.
    if (ride.status !== "accepted" && ride.status !== "driver_arriving") {
      throw new Error("Ride cannot be started. Current status: " + ride.status);
    }

    // Update ride status to in_progress — only from the states checked above
    // and only while it is still this driver's (code review 2026-10-06): a
    // cancel or no-show that landed between the read and here must not be
    // revived as a trip.
    const [updatedRide] = await db
      .update(rides)
      .set({ 
        status: "in_progress",
        startedAt: new Date(),
        updatedAt: new Date()
      })
      .where(and(
        eq(rides.id, rideId),
        eq(rides.driverId, driverId),
        inArray(rides.status, ["accepted", "driver_arriving"]),
      ))
      .returning();
    if (!updatedRide) {
      throw new Error("Ride cannot be started. It was cancelled or changed a moment ago.");
    }
    
    return updatedRide;
  }

  /**
   * Marks the ride completed and fixes its fare.
   *
   * pricing "quoted" (default, normal completion): the rider pays the fare
   * quoted at booking (minus any promo). GPS distance/time are still recorded
   * on the ride for records, but they no longer set the price — see
   * shared/farePolicy.ts for why.
   * pricing "metered" (ride ended early mid-trip): GPS-based fare, capped at
   * the quote.
   */
  async completeRide(rideId: string, driverId: string, actualFare?: number, tipAmount?: number, pricing: FarePricing = "quoted"): Promise<Ride> {
    // Verify the ride belongs to this driver and is in progress
    const ride = await this.getRide(rideId);
    if (!ride) {
      throw new Error("Ride not found");
    }
    if (ride.driverId !== driverId) {
      throw new Error("Unauthorized to complete this ride");
    }
    if (ride.status !== "in_progress") {
      throw new Error("Ride cannot be completed. Current status: " + ride.status);
    }

    const completedAt = new Date();
    const updateData: any = { 
      status: "completed",
      completedAt,
      updatedAt: new Date()
    };
    
    // Record actual distance and time from GPS tracking. The metered fare is
    // computed alongside but only used for pricing when the caller asks for
    // it (early end) — a normal completion charges the quote.
    const routePath = (ride.routePath as Array<{lat: number, lng: number, timestamp: number}>) || [];
    let meteredFare: number | undefined;
    // The same GPS price before any promotion came off it — what the driver is
    // paid on when a ride ends early on a promo trip.
    let meteredGross: number | undefined;
    // And before any rate discount (group, shared, plan) was re-applied — the
    // basis for a plan ride, whose discount is PG Ride's (shared/payoutPolicy.ts).
    let meteredUnscaled: number | undefined;

    if (routePath.length >= 2 && ride.startedAt) {
      // Calculate actual distance from GPS waypoints
      const actualDistance = this.calculateActualDistance(routePath);
      updateData.driverTraveledDistance = actualDistance.toFixed(2);
      
      // Calculate actual duration in minutes
      const startTime = new Date(ride.startedAt).getTime();
      const endTime = completedAt.getTime();
      const durationMinutes = Math.round((endTime - startTime) / (1000 * 60));
      updateData.driverTraveledTime = durationMinutes;
      
      if (actualFare === undefined) {
        // Central platform rate — every ride is priced the same, set by admin.
        const rates = await this.getPlatformRates();

        const baseFare = rates.baseFare;
        const timeCharge = rates.perMinuteRate * durationMinutes;
        const distanceCharge = rates.perMileRate * actualDistance;
        let fareAmount = baseFare + timeCharge + distanceCharge + rates.surgeAdjustment;
        fareAmount = Math.max(rates.minimumFare, Math.min(100, fareAmount));

        // This GPS-based recalculation has no idea a discount was promised at
        // booking/accept time — without reapplying it here, a group/shared-ride
        // split or a promo ride silently reverts to full price (or the
        // completion settlement even charges the rider extra to erase it).
        const originalFareNum = parseFloat(ride.originalFare || "0");
        const estimatedFareNum = parseFloat(ride.estimatedFare || "0");
        meteredUnscaled = Math.round(fareAmount * 100) / 100;
        if (originalFareNum > 0 && estimatedFareNum > 0 && estimatedFareNum < originalFareNum) {
          fareAmount = fareAmount * (estimatedFareNum / originalFareNum);
        }
        meteredGross = Math.round(fareAmount * 100) / 100;

        const promoDiscount = parseFloat(ride.promoDiscountApplied || "0");
        if (promoDiscount > 0) {
          fareAmount = Math.max(0, fareAmount - promoDiscount);
        }

        meteredFare = Math.round(fareAmount * 100) / 100;
      }
    }

    const resolved = resolveCompletedFare({
      pricing,
      explicit: actualFare,
      quotedFare: ride.estimatedFare,
      promoDiscount: ride.promoDiscountApplied,
      metered: meteredFare,
    });
    if (resolved) {
      updateData.actualFare = resolved.fare.toFixed(2);
      if (meteredFare !== undefined && Math.abs(meteredFare - resolved.fare) >= 0.01) {
        console.log(`[fare] ride ${rideId}: charging ${resolved.basis} $${resolved.fare.toFixed(2)} (GPS-metered would have been $${meteredFare.toFixed(2)})`);
      }
    } else if (!ride.actualFare) {
      updateData.actualFare = ride.estimatedFare;
    }

    // Persist the tip as part of the completion write (atomic with status =
    // completed). captureRidePayment is the usual tip writer but only runs on
    // settlement success; persisting it here means a settlement failure can't
    // strand the tip, so a later admin retry settles the full fare + tip.
    if (tipAmount !== undefined) {
      updateData.tipAmount = tipAmount.toString();
    }

    // Fix the money split at completion so earnings, payouts and admin
    // revenue all read the same numbers: 85% of the fare to the driver,
    // 15% to PG Ride, 100% of the tip to the driver.
    const fareForSplit = parseFloat(updateData.actualFare ?? ride.actualFare ?? ride.estimatedFare ?? "0");
    const tipForSplit = tipAmount !== undefined ? tipAmount : parseFloat(ride.tipAmount ?? "0");

    // A welcome credit, a promotion or a plan rate is what PG Ride spends to
    // win or keep a rider, not a cut in the driver's pay: they drove the same
    // miles either way, so they are paid on the fare before the discount and
    // PG Ride's share absorbs it. Which discounts are PG Ride's, and that an
    // explicit fare is taken at face value, is decided in shared/payoutPolicy.ts.
    const driverBasis = driverBasisFor({
      charged: fareForSplit,
      basis: resolved?.basis ?? "quoted",
      quotedFare: ride.estimatedFare,
      originalFare: ride.originalFare,
      // A plan rate is only a plan rate when a plan booked the ride
      // (server/weeklyPlans.ts is the one writer of planId).
      rideType: ride.planId ? ride.rideType : null,
      promoDiscount: ride.promoDiscountApplied,
      meteredGross,
      meteredUnscaled,
    });
    const split = splitFare(fareForSplit, tipForSplit, { driverBasis });
    if (driverBasis > fareForSplit) {
      console.log(`[fare] ride ${rideId}: driver paid on $${driverBasis.toFixed(2)} (pre-discount), rider charged $${fareForSplit.toFixed(2)}; PG Ride's share $${split.platformFee.toFixed(2)}`);
    }
    updateData.platformFee = split.platformFee.toFixed(2);
    updateData.driverEarnings = split.driverEarnings.toFixed(2);

    // Fleet management accounts, slice 4: a ride driven in a fleet's car
    // shares the driver's 85% of the fare 25% to the fleet owner and 75% to
    // the driver; the tip stays the driver's. Decided once, here: a ride
    // already stamped keeps its stamp. driver_earnings then reads what the
    // driver actually gets, so every earnings screen and the ledger credit
    // agree, and fleet_share is what the fleet is credited alongside it
    // (creditDriverEarningsOnce). With FLEET_ENABLED off nothing is stamped.
    const fleetStamp = ride.fleetCarId && ride.fleetOrgId
      ? { fleetCarId: ride.fleetCarId, fleetOrgId: ride.fleetOrgId }
      : await fleetStampForDriver(driverId, ride.paymentMethod);
    if (fleetStamp) {
      const shared = fleetRideSplit(split.driverFareShare, split.tip);
      updateData.fleetCarId = fleetStamp.fleetCarId;
      updateData.fleetOrgId = fleetStamp.fleetOrgId;
      updateData.fleetShare = shared.fleetShare.toFixed(2);
      updateData.driverEarnings = shared.driverEarnings.toFixed(2);
      console.log(`[fleet] ride ${rideId}: driven in fleet car ${fleetStamp.fleetCarId}; driver $${shared.driverEarnings.toFixed(2)} (75% + tip), fleet $${shared.fleetShare.toFixed(2)}`);
    }

    // Update ride status to completed — only from in_progress, so two
    // completions racing (Complete and an early end) finish the ride once
    // and only the winner goes on to pay the driver.
    const [updatedRide] = await db
      .update(rides)
      .set(updateData)
      .where(and(eq(rides.id, rideId), eq(rides.status, "in_progress")))
      .returning();
    if (!updatedRide) {
      const now = await this.getRide(rideId);
      throw new Error("Ride cannot be completed. Current status: " + (now?.status ?? "unknown"));
    }

    return updatedRide;
  }

  async getActiveRidesForDriver(driverId: string): Promise<any[]> {
    return await db
      .select({
        id: rides.id,
        riderId: rides.riderId,
        driverId: rides.driverId,
        pickupLocation: rides.pickupLocation,
        destinationLocation: rides.destinationLocation,
        stops: rides.stops,
        pickupInstructions: rides.pickupInstructions,
        status: rides.status,
        paymentMethod: rides.paymentMethod,
        estimatedFare: rides.estimatedFare,
        actualFare: rides.actualFare,
        distance: rides.distance,
        duration: rides.duration,
        tipAmount: rides.tipAmount,
        paymentStatus: rides.paymentStatus,
        stripePaymentIntentId: rides.stripePaymentIntentId,
        refundedAmount: rides.refundedAmount,
        cancellationFee: rides.cancellationFee,
        cancellationReason: rides.cancellationReason,
        driverTraveledDistance: rides.driverTraveledDistance,
        driverTraveledTime: rides.driverTraveledTime,
        routePath: rides.routePath,
        cashReceivedAt: rides.cashReceivedAt,
        paidBy: rides.paidBy,
        riderRating: rides.riderRating,
        driverRating: rides.driverRating,
        riderReview: rides.riderReview,
        driverReview: rides.driverReview,
        scheduledAt: rides.scheduledAt,
        acceptedAt: rides.acceptedAt,
        arrivedAt: rides.arrivedAt,
        startedAt: rides.startedAt,
        completedAt: rides.completedAt,
        createdAt: rides.createdAt,
        updatedAt: rides.updatedAt,
        rider: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          rating: users.rating,
          profileImageUrl: users.profileImageUrl
        }
      })
      .from(rides)
      .leftJoin(users, eq(rides.riderId, users.id))
      .where(
        and(
          eq(rides.driverId, driverId),
          or(
            eq(rides.status, "accepted"),
            // driver_arriving is an active pre-trip state (driver tapped
            // "I've Arrived"). Include it so the driver's active-ride card
            // and the live-location forward keep working through arrival.
            eq(rides.status, "driver_arriving"),
            eq(rides.status, "in_progress")
          )
        )
      )
      .orderBy(desc(rides.createdAt));
  }

  async getRidesForRating(userId: string): Promise<any[]> {
    const driverUsers = alias(users, "driverUsers");
    
    return await db
      .select({
        id: rides.id,
        riderId: rides.riderId,
        driverId: rides.driverId,
        pickupLocation: rides.pickupLocation,
        destinationLocation: rides.destinationLocation,
        stops: rides.stops,
        pickupInstructions: rides.pickupInstructions,
        status: rides.status,
        paymentMethod: rides.paymentMethod,
        estimatedFare: rides.estimatedFare,
        actualFare: rides.actualFare,
        distance: rides.distance,
        duration: rides.duration,
        tipAmount: rides.tipAmount,
        paymentStatus: rides.paymentStatus,
        stripePaymentIntentId: rides.stripePaymentIntentId,
        refundedAmount: rides.refundedAmount,
        cancellationFee: rides.cancellationFee,
        cancellationReason: rides.cancellationReason,
        driverTraveledDistance: rides.driverTraveledDistance,
        driverTraveledTime: rides.driverTraveledTime,
        routePath: rides.routePath,
        cashReceivedAt: rides.cashReceivedAt,
        paidBy: rides.paidBy,
        riderRating: rides.riderRating,
        driverRating: rides.driverRating,
        riderReview: rides.riderReview,
        driverReview: rides.driverReview,
        scheduledAt: rides.scheduledAt,
        acceptedAt: rides.acceptedAt,
        startedAt: rides.startedAt,
        completedAt: rides.completedAt,
        createdAt: rides.createdAt,
        updatedAt: rides.updatedAt,
        rider: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          rating: users.rating,
          profileImageUrl: users.profileImageUrl
        },
        driver: {
          id: driverUsers.id,
          firstName: driverUsers.firstName,
          lastName: driverUsers.lastName,
          rating: driverUsers.rating,
          profileImageUrl: driverUsers.profileImageUrl
        }
      })
      .from(rides)
      .leftJoin(users, eq(rides.riderId, users.id))
      .leftJoin(driverUsers, eq(rides.driverId, driverUsers.id))
      .where(
        and(
          eq(rides.status, "completed"),
          or(
            // User is rider and hasn't rated driver yet
            and(
              eq(rides.riderId, userId),
              sql`${rides.driverRating} IS NULL`
            ),
            // User is driver and hasn't rated rider yet
            and(
              eq(rides.driverId, userId),
              sql`${rides.riderRating} IS NULL`
            )
          )
        )
      )
      .orderBy(desc(rides.completedAt));
  }

  async updateUserRating(userId: string): Promise<void> {
    // Calculate new average rating based on all completed rides
    const ridesAsRider = await db
      .select({ rating: rides.riderRating })
      .from(rides)
      .where(
        and(
          eq(rides.riderId, userId),
          eq(rides.status, "completed"),
          sql`${rides.riderRating} IS NOT NULL`
        )
      );

    const ridesAsDriver = await db
      .select({ rating: rides.driverRating })
      .from(rides)
      .where(
        and(
          eq(rides.driverId, userId),
          eq(rides.status, "completed"),
          sql`${rides.driverRating} IS NOT NULL`
        )
      );

    const allRatings = [
      ...ridesAsRider.map(r => r.rating),
      ...ridesAsDriver.map(r => r.rating)
    ].filter(rating => rating !== null);

    if (allRatings.length > 0) {
      const averageRating = allRatings.reduce((sum, rating) => sum + rating, 0) / allRatings.length;
      await db
        .update(users)
        .set({ 
          rating: averageRating.toFixed(2),
          totalRides: allRatings.length,
          updatedAt: new Date()
        })
        .where(eq(users.id, userId));
    }
  }

  // Payment operations
  async confirmCashPayment(rideId: string, confirmerId: string, tipAmount?: number): Promise<Ride> {
    // Get ride and check authorization
    const ride = await this.getRide(rideId);
    if (!ride) {
      throw new Error("Ride not found");
    }
    
    // Only drivers can confirm cash payment received
    if (ride.driverId !== confirmerId) {
      throw new Error("Only the driver can confirm cash payment");
    }
    
    // Ride must be completed to confirm payment
    if (ride.status !== "completed") {
      throw new Error("Ride must be completed before confirming payment");
    }
    
    // Check if payment already confirmed
    if (ride.paymentStatus === "paid_cash") {
      throw new Error("Payment has already been confirmed");
    }

    // Only a ride that was actually taken in cash is settled this way. Cash is
    // discontinued, so this serves rides booked before the change and must
    // never be a way to mark a card ride paid without charging the card.
    if (!settlesInCash(ride.paymentMethod)) {
      throw new Error("This ride is not paid in cash; it settles on the card the rider booked with.");
    }

    const updateData: any = {
      paymentStatus: "paid_cash",
      cashReceivedAt: new Date(),
      paidBy: confirmerId,
      updatedAt: new Date()
    };
    
    if (tipAmount !== undefined) {
      updateData.tipAmount = tipAmount.toString();
    }

    const [updatedRide] = await db
      .update(rides)
      .set(updateData)
      .where(eq(rides.id, rideId))
      .returning();
    
    return updatedRide;
  }

  async getRidesAwaitingPayment(userId: string): Promise<any[]> {
    return await db
      .select({
        id: rides.id,
        riderId: rides.riderId,
        driverId: rides.driverId,
        pickupLocation: rides.pickupLocation,
        destinationLocation: rides.destinationLocation,
        stops: rides.stops,
        pickupInstructions: rides.pickupInstructions,
        status: rides.status,
        paymentMethod: rides.paymentMethod,
        estimatedFare: rides.estimatedFare,
        actualFare: rides.actualFare,
        distance: rides.distance,
        duration: rides.duration,
        tipAmount: rides.tipAmount,
        paymentStatus: rides.paymentStatus,
        stripePaymentIntentId: rides.stripePaymentIntentId,
        refundedAmount: rides.refundedAmount,
        cancellationFee: rides.cancellationFee,
        cancellationReason: rides.cancellationReason,
        driverTraveledDistance: rides.driverTraveledDistance,
        driverTraveledTime: rides.driverTraveledTime,
        routePath: rides.routePath,
        cashReceivedAt: rides.cashReceivedAt,
        paidBy: rides.paidBy,
        riderRating: rides.riderRating,
        driverRating: rides.driverRating,
        riderReview: rides.riderReview,
        driverReview: rides.driverReview,
        scheduledAt: rides.scheduledAt,
        acceptedAt: rides.acceptedAt,
        startedAt: rides.startedAt,
        completedAt: rides.completedAt,
        createdAt: rides.createdAt,
        updatedAt: rides.updatedAt,
        rider: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          rating: users.rating,
          profileImageUrl: users.profileImageUrl
        }
      })
      .from(rides)
      .leftJoin(users, eq(rides.riderId, users.id))
      .where(
        and(
          eq(rides.status, "completed"),
          eq(rides.paymentStatus, "pending_payment"),
          eq(rides.driverId, userId)
        )
      )
      .orderBy(desc(rides.completedAt));
  }

  // Fleet-wide reconciliation queue: rides whose card settlement threw after
  // the trip was marked completed (paymentStatus 'settlement_failed'). Unlike
  // getRidesAwaitingPayment (scoped to one driver), this surfaces stuck
  // payments across all drivers so an admin can catch a driver who did the
  // work but was never paid. Oldest first — longest-stuck needs attention most.
  async getRidesAwaitingSettlement(): Promise<any[]> {
    const driverUser = alias(users, "settlement_driver");
    const rows = await db
      .select({
        id: rides.id,
        riderId: rides.riderId,
        driverId: rides.driverId,
        estimatedFare: rides.estimatedFare,
        actualFare: rides.actualFare,
        tipAmount: rides.tipAmount,
        virtualAmountAuthorized: rides.virtualAmountAuthorized,
        stripeAuthorizedAmount: rides.stripeAuthorizedAmount,
        paymentMethod: rides.paymentMethod,
        paymentStatus: rides.paymentStatus,
        stripePaymentIntentId: rides.stripePaymentIntentId,
        completedAt: rides.completedAt,
        riderFirstName: users.firstName,
        riderLastName: users.lastName,
        riderPhone: users.phone,
        driverFirstName: driverUser.firstName,
        driverLastName: driverUser.lastName,
        driverPhone: driverUser.phone,
      })
      .from(rides)
      .leftJoin(users, eq(rides.riderId, users.id))
      .leftJoin(driverUser, eq(rides.driverId, driverUser.id))
      .where(eq(rides.paymentStatus, "settlement_failed"))
      .orderBy(asc(rides.completedAt));

    // Flag rows the auto-retry will refuse: an overage settlement (final owed
    // exceeds everything authorized) can't be safely re-run, so the UI should
    // route these to manual reconciliation rather than offer a Retry that fails.
    // This MUST use the same formula as the settlement refusal
    // (settleCardPaymentForCompletedRide) — actualFare + tip (a completed ride
    // always has actualFare persisted), rounded to cents, strict >.
    // Exception: if the driver was already credited on the first attempt (a
    // ride_earnings ledger row exists), the retry SHORT-CIRCUITS and just
    // finalizes — safe regardless of overage — so those must stay retryable.
    const rideIds = rows.map((r) => r.id);
    const earningsRows = rideIds.length
      ? await db
          .select({ rideId: walletTransactions.rideId })
          .from(walletTransactions)
          .where(and(eq(walletTransactions.reason, "ride_earnings"), inArray(walletTransactions.rideId, rideIds)))
      : [];
    const earningsCredited = new Set(earningsRows.map((e) => e.rideId));

    return rows.map((r) => {
      const finalAmount = Number((parseFloat(r.actualFare ?? "0") + parseFloat(r.tipAmount ?? "0")).toFixed(2));
      const totalAuthorized = Number((parseFloat(r.virtualAmountAuthorized ?? "0") + parseFloat(r.stripeAuthorizedAmount ?? "0")).toFixed(2));
      const requiresManualReconciliation = finalAmount > totalAuthorized && !earningsCredited.has(r.id);
      return { ...r, requiresManualReconciliation };
    });
  }

  async updateUserStripeInfo(userId: string, stripeCustomerId?: string, stripePaymentMethodId?: string): Promise<User> {
    const updates: any = { updatedAt: new Date() };
    
    if (stripeCustomerId !== undefined) {
      updates.stripeCustomerId = stripeCustomerId;
    }
    if (stripePaymentMethodId !== undefined) {
      updates.stripePaymentMethodId = stripePaymentMethodId;
    }

    const [user] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, userId))
      .returning();
    
    return user;
  }

  async setRidePaymentAuthorization(rideId: string, paymentIntentId: string, virtualAmount?: number, stripeAmount?: number): Promise<Ride | undefined> {
    const updates: any = {
      stripePaymentIntentId: paymentIntentId,
      paymentStatus: "authorized",
      updatedAt: new Date(),
    };
    if (virtualAmount !== undefined) {
      updates.virtualAmountAuthorized = virtualAmount.toFixed(2);
    }
    if (stripeAmount !== undefined) {
      updates.stripeAuthorizedAmount = stripeAmount.toFixed(2);
    }

    // Only a ride still with its driver takes an authorization. A rider who
    // cancelled while the accept was placing the hold has already moved the
    // ride on; writing "authorized" over that left a live hold on a cancelled
    // ride. Undefined tells the caller to void what it just placed (code
    // review 2026-10-06).
    const [ride] = await db
      .update(rides)
      .set(updates)
      .where(and(eq(rides.id, rideId), inArray(rides.status, ["accepted", "driver_arriving"])))
      .returning();

    return ride;
  }

  async captureRidePayment(rideId: string, capturedAmount?: number, tipAmount?: number): Promise<Ride> {
    const updates: any = {
      paymentStatus: "paid_card",
      updatedAt: new Date()
    };
    
    if (capturedAmount !== undefined) {
      updates.actualFare = capturedAmount.toString();
    }
    if (tipAmount !== undefined) {
      updates.tipAmount = tipAmount.toString();
    }

    const [ride] = await db
      .update(rides)
      .set(updates)
      .where(eq(rides.id, rideId))
      .returning();
    
    return ride;
  }

  async cancelRideWithFee(rideId: string, cancellationFee: number, reason: string, traveledDistance?: number, traveledTime?: number, cancelledBy?: string, cancelledByRole?: string): Promise<Ride> {
    const updates: any = {
      status: "cancelled",
      paymentStatus: "cancelled_with_fee",
      cancellationFee: cancellationFee.toString(),
      cancellationReason: reason,
      cancelledBy: cancelledBy ?? null,
      cancelledByRole: cancelledByRole ?? null,
      updatedAt: new Date()
    };

    if (traveledDistance !== undefined) {
      updates.driverTraveledDistance = traveledDistance.toString();
    }
    if (traveledTime !== undefined) {
      updates.driverTraveledTime = traveledTime;
    }

    const [ride] = await db
      .update(rides)
      .set(updates)
      .where(eq(rides.id, rideId))
      .returning();

    return ride;
  }

  /**
   * Terminal no-show: driver arrived, waited the full window inside the
   * pickup geofence, rider never appeared. Distinct from `cancelled` so
   * reliability stats and disputes can tell the two apart. The no-show is
   * attributed to the rider (cancelledByRole "rider") even though the driver
   * files it — reliability counts track whose behavior ended the ride.
   */
  async markRideNoShow(rideId: string, fee: number, reason: string, driverId?: string): Promise<Ride> {
    const ride = await this.markRideNoShowIfWaiting(rideId, fee, reason, driverId);
    if (!ride) {
      throw new Error("Ride is no longer waiting at pickup — cannot mark as no-show.");
    }
    return ride;
  }

  /**
   * The no-show as a claim (code review 2026-10-06): one conditional UPDATE
   * from driver_arriving (and, given, still this driver's), returning the
   * row only to the call that won it. The no-show route claims first and
   * only the winner collects the fee and credits the driver, so a double
   * tap cannot charge the rider or pay the driver twice.
   */
  async markRideNoShowIfWaiting(rideId: string, fee: number, reason: string, driverId?: string): Promise<Ride | undefined> {
    const [ride] = await db
      .update(rides)
      .set({
        status: "no_show",
        paymentStatus: fee > 0 ? "cancelled_with_fee" : "cancelled",
        cancellationFee: fee.toString(),
        cancellationReason: reason,
        cancelledByRole: "rider",
        updatedAt: new Date(),
      })
      .where(and(
        eq(rides.id, rideId),
        eq(rides.status, "driver_arriving"),
        ...(driverId ? [eq(rides.driverId, driverId)] : []),
      ))
      .returning();
    return ride;
  }

  /**
   * Rolling reliability window for one user, both directions. "Late" rider
   * cancellations are the ones that actually cost a driver something (fee
   * charged); driver-side counts every post-accept bail (rider fee is always
   * $0 in that path, so fee can't be the filter).
   */
  async getCancellationStats(userId: string, windowDays = 30): Promise<{
    windowDays: number;
    asRider: { lateCancellations: number; noShows: number };
    asDriver: { cancellations: number };
  }> {
    const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

    const [riderLate] = await db
      .select({ n: count() })
      .from(rides)
      .where(and(
        eq(rides.riderId, userId),
        eq(rides.status, "cancelled"),
        eq(rides.cancelledByRole, "rider"),
        gt(rides.cancellationFee, "0"),
        gte(rides.updatedAt, since),
      ));

    const [riderNoShows] = await db
      .select({ n: count() })
      .from(rides)
      .where(and(
        eq(rides.riderId, userId),
        eq(rides.status, "no_show"),
        gte(rides.updatedAt, since),
      ));

    // Driver strikes live in the ride audit log, not the ride row — a
    // driver-cancel usually REQUEUES the ride (it ends up completed by a
    // different driver, or cancelled by someone else later), so the ride's
    // own cancelled_by_role can't attribute it. Every driver cancel writes a
    // driver_cancelled_ride audit event regardless of what happens next.
    const driverCancelRows = await db.execute(sql`
      SELECT count(*) AS n
      FROM admin_activity_log
      WHERE action = 'ride_audit'
        AND details->>'event' = 'driver_cancelled_ride'
        AND details->>'actorId' = ${userId}
        AND created_at >= ${since}
    `);
    const driverCancels = Number((driverCancelRows.rows?.[0] as any)?.n ?? 0);

    return {
      windowDays,
      asRider: { lateCancellations: riderLate?.n ?? 0, noShows: riderNoShows?.n ?? 0 },
      asDriver: { cancellations: driverCancels },
    };
  }

  // Virtual card operations
  async deductVirtualCardBalance(userId: string, amount: number, reason = "ride_charge", rideId?: string, performedBy?: string): Promise<User> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("Amount must be a positive number");
    }

    // FOR UPDATE lock prevents concurrent requests from both passing the balance check
    const updatedUser = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .for("update");

      if (!locked) throw new Error("User not found");
      const balance = parseFloat(locked.virtualCardBalance || "0");
      if (balance < amount) throw new Error("Insufficient virtual card balance");

      const [updated] = await tx
        .update(users)
        .set({ virtualCardBalance: (balance - amount).toFixed(2), updatedAt: new Date() })
        .where(eq(users.id, userId))
        .returning();
      return updated;
    });

    // Log immutable ledger entry (outside transaction — log failure doesn't roll back the deduction)
    await this.logWalletTransaction({
      userId,
      amount: -amount,
      balanceAfter: parseFloat(updatedUser.virtualCardBalance || "0"),
      reason,
      rideId,
      performedBy,
    });

    return updatedUser;
  }

  async addVirtualCardBalance(userId: string, amount: number, reason = "topup", rideId?: string, performedBy?: string): Promise<User> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error("Amount must be a positive number");
    }

    // Atomic: the balance update and its ledger entry must commit together.
    // Previously these were two separate statements — if the ledger insert
    // threw after the balance update committed, the balance was credited with
    // no ledger row, and any caller that releases an idempotency claim on
    // failure (e.g. top-up confirm) could then re-run this and double-credit.
    // Wrapping both in one transaction makes it all-or-nothing, so a failure
    // credits nothing and a retry is safe.
    return await db.transaction(async (tx) => {
      const [updatedUser] = await tx
        .update(users)
        .set({
          virtualCardBalance: sql`(CAST(COALESCE(${users.virtualCardBalance}, '0') AS DECIMAL(10,2)) + ${amount})`,
          updatedAt: new Date()
        })
        .where(eq(users.id, userId))
        .returning();

      if (!updatedUser) {
        throw new Error("User not found");
      }

      // Immutable ledger entry, in the same transaction as the balance change.
      await tx.insert(walletTransactions).values({
        userId,
        amount: amount.toFixed(2),
        balanceAfter: parseFloat(updatedUser.virtualCardBalance || "0").toFixed(2),
        reason,
        rideId: rideId ?? null,
        performedBy: performedBy ?? null,
      });

      return updatedUser;
    });
  }

  // Credit a driver their ride earnings AT MOST ONCE per ride, atomically and
  // concurrency-safe. Used by settlement retries: a transaction-scoped Postgres
  // advisory lock keyed on the ride serializes concurrent callers, and inside
  // the lock we re-check the ledger before crediting — so even two retries that
  // race (or a retry that outlives the coarse claim lock) can't double-pay the
  // driver. Returns true if it credited, false if a prior 'ride_earnings' entry
  // already existed. The advisory lock auto-releases at transaction end (incl.
  // crash), so there is no orphaned-lock window.
  async creditDriverEarningsOnce(rideId: string, driverId: string, amount: number): Promise<boolean> {
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Amount must be a positive number");
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'ride_earnings:' + rideId}))`);
      const existing = await tx
        .select({ id: walletTransactions.id })
        .from(walletTransactions)
        .where(and(eq(walletTransactions.rideId, rideId), eq(walletTransactions.reason, "ride_earnings")))
        .limit(1);
      if (existing.length > 0) return false;

      const [updatedUser] = await tx
        .update(users)
        .set({
          virtualCardBalance: sql`(CAST(COALESCE(${users.virtualCardBalance}, '0') AS DECIMAL(10,2)) + ${amount})`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, driverId))
        .returning();
      if (!updatedUser) throw new Error("Driver not found");

      await tx.insert(walletTransactions).values({
        userId: driverId,
        amount: amount.toFixed(2),
        balanceAfter: parseFloat(updatedUser.virtualCardBalance || "0").toFixed(2),
        reason: "ride_earnings",
        rideId,
      });
      // A ride driven in a fleet's car credits the fleet its 25% in the same
      // transaction and under the same lock, so the driver's credit and the
      // fleet's are written together, once (server/fleet/earnings.ts).
      await writeFleetFareEarning(tx as any, rideId, driverId);
      return true;
    });
  }

  /**
   * A rider's tip after a card ride, recorded once: the ride carries it
   * (tip_amount, and driver_earnings grows by it so every earnings screen
   * agrees), and the driver's wallet is credited all of it under `tip`.
   * Locked per ride, so two taps or a retried request pay the driver once.
   * Returns false when the tip was already recorded.
   */
  async recordRideTipOnce(rideId: string, driverId: string, amount: number): Promise<boolean> {
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Amount must be a positive number");
    return await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'ride_tip:' + rideId}))`);
      const existing = await tx
        .select({ id: walletTransactions.id })
        .from(walletTransactions)
        .where(and(eq(walletTransactions.rideId, rideId), eq(walletTransactions.reason, "tip")))
        .limit(1);
      if (existing.length > 0) return false;

      const [updatedRide] = await tx
        .update(rides)
        .set({
          tipAmount: amount.toFixed(2),
          driverEarnings: sql`(CAST(COALESCE(${rides.driverEarnings}, ${rides.actualFare}, '0') AS DECIMAL(10,2)) + ${amount})`,
          updatedAt: new Date(),
        } as any)
        .where(and(eq(rides.id, rideId), eq(rides.driverId, driverId)))
        .returning({ id: rides.id });
      if (!updatedRide) throw new Error("Ride not found for this driver");

      const [updatedUser] = await tx
        .update(users)
        .set({
          virtualCardBalance: sql`(CAST(COALESCE(${users.virtualCardBalance}, '0') AS DECIMAL(10,2)) + ${amount})`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, driverId))
        .returning();
      if (!updatedUser) throw new Error("Driver not found");

      await tx.insert(walletTransactions).values({
        userId: driverId,
        amount: amount.toFixed(2),
        balanceAfter: parseFloat(updatedUser.virtualCardBalance || "0").toFixed(2),
        reason: "tip",
        rideId,
      });
      return true;
    });
  }

  async splitDeductForRide(
    userId: string,
    totalAmount: number,
    rideId: string,
  ): Promise<{ virtualDeducted: number; stripeAmount: number }> {
    if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
      throw new Error("Amount must be a positive number");
    }

    // Atomically read balance and deduct min(balance, totalAmount) under a row lock,
    // matching the locking semantics of deductVirtualCardBalance so concurrent
    // ride accepts can't double-spend the same virtual balance.
    const result = await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .for("update");

      if (!locked) throw new Error("User not found");

      const balance = parseFloat(locked.virtualCardBalance || "0");
      const virtualDeducted = Math.min(balance, totalAmount);
      const stripeAmount = Number((totalAmount - virtualDeducted).toFixed(2));

      let balanceAfter = balance;
      if (virtualDeducted > 0) {
        balanceAfter = Number((balance - virtualDeducted).toFixed(2));
        await tx
          .update(users)
          .set({ virtualCardBalance: balanceAfter.toFixed(2), updatedAt: new Date() })
          .where(eq(users.id, userId));
      }

      return { virtualDeducted, stripeAmount, balanceAfter };
    });

    if (result.virtualDeducted > 0) {
      await this.logWalletTransaction({
        userId,
        amount: -result.virtualDeducted,
        balanceAfter: result.balanceAfter,
        reason: "ride_charge",
        rideId,
      });
    }

    return { virtualDeducted: result.virtualDeducted, stripeAmount: result.stripeAmount };
  }

  async getVirtualCardBalance(userId: string): Promise<number> {
    const user = await this.getUser(userId);
    if (!user) {
      throw new Error("User not found");
    }
    return parseFloat(user.virtualCardBalance || "0");
  }

  async logWalletTransaction(data: { userId: string; amount: number; balanceAfter: number; reason: string; rideId?: string; disputeId?: string; performedBy?: string }): Promise<WalletTransaction> {
    const [entry] = await db
      .insert(walletTransactions)
      .values({
        userId: data.userId,
        amount: data.amount.toFixed(2),
        balanceAfter: data.balanceAfter.toFixed(2),
        reason: data.reason,
        rideId: data.rideId ?? null,
        disputeId: data.disputeId ?? null,
        performedBy: data.performedBy ?? null,
      })
      .returning();
    return entry;
  }

  async getWalletTransactions(userId: string, limit = 50): Promise<WalletTransaction[]> {
    return db
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.userId, userId))
      .orderBy(desc(walletTransactions.createdAt))
      .limit(limit);
  }

  async hasWalletTransaction(rideId: string, reason: string): Promise<boolean> {
    const [row] = await db
      .select({ id: walletTransactions.id })
      .from(walletTransactions)
      .where(and(eq(walletTransactions.rideId, rideId), eq(walletTransactions.reason, reason)))
      .limit(1);
    return !!row;
  }

  // AH-065: try to claim a webhook event. The unique constraint on
  // (provider, event_id) means a duplicate INSERT throws — we catch it and
  // return false so the caller can skip processing. If the INSERT succeeds,
  // return true; the caller is the first to process this event.
  async claimWebhookEvent(provider: string, eventId: string, eventType?: string): Promise<boolean> {
    try {
      await db.insert(processedWebhookEvents).values({
        provider,
        eventId,
        eventType,
      });
      return true;
    } catch (err: any) {
      // Duplicate id = already claimed → not the first time we've seen it.
      // isUniqueViolation() reads both the error and its .cause so ORM error
      // wrapping (drizzle >=0.44) can't silently break this dedup again.
      if (isUniqueViolation(err)) {
        return false;
      }
      throw err;
    }
  }

  async releaseWebhookEvent(provider: string, eventId: string): Promise<void> {
    await db
      .delete(processedWebhookEvents)
      .where(and(eq(processedWebhookEvents.provider, provider), eq(processedWebhookEvents.eventId, eventId)));
  }

  // Clear a claim only if it's older than the cutoff. Used for transient locks
  // (e.g. the settlement-retry mutex) so a claim orphaned by a crash/redeploy
  // between claim and release self-heals instead of blocking the ride forever.
  // Bounded by age, so it never clears a claim a concurrent request just took.
  async releaseStaleWebhookEvent(provider: string, eventId: string, olderThanSeconds: number): Promise<void> {
    await db
      .delete(processedWebhookEvents)
      .where(and(
        eq(processedWebhookEvents.provider, provider),
        eq(processedWebhookEvents.eventId, eventId),
        lt(processedWebhookEvents.processedAt, sql`now() - make_interval(secs => ${olderThanSeconds})`),
      ));
  }

  // One promo ride per ride, however often it is authorized. The ride is
  // stamped first, only if it carries no promo yet and is still with its
  // driver, and the rider's count drops only when that stamp landed: a
  // requeue after a driver cancel, a scheduled confirm rolled back and
  // retried, or a re-accept used to take a promo ride each time (code review
  // 2026-10-06). True when this call consumed one.
  async consumePromoRide(userId: string, discountAmount: number, rideId: string): Promise<boolean> {
    return await db.transaction(async (tx) => {
      const stamped = await tx.update(rides)
        .set({ promoDiscountApplied: discountAmount.toFixed(2), updatedAt: new Date() })
        .where(and(
          eq(rides.id, rideId),
          sql`COALESCE(${rides.promoDiscountApplied}, 0) = 0`,
          inArray(rides.status, ["accepted", "driver_arriving"]),
        ))
        .returning({ id: rides.id });
      if (stamped.length === 0) return false;
      // Only a promo ride the rider still has (Cursor review of #472): two
      // rides authorized at once both read "one left", and the counter used
      // to floor at zero while both kept the discount. The loser's stamp is
      // rolled back with the transaction.
      const taken = await tx.update(users)
        .set({
          promoRidesRemaining: sql`COALESCE(${users.promoRidesRemaining}, 0) - 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(users.id, userId), sql`COALESCE(${users.promoRidesRemaining}, 0) > 0`))
        .returning({ id: users.id });
      if (taken.length === 0) {
        await tx.update(rides)
          .set({ promoDiscountApplied: "0.00", updatedAt: new Date() })
          .where(eq(rides.id, rideId));
        return false;
      }
      return true;
    });
  }

  // The undo of consumePromoRide, for an authorization released in full
  // before the ride was driven: the stamp is cleared only if one is there,
  // and the rider gets the promo ride back only when it was (code review
  // 2026-10-06). A ride re-authorized later consumes afresh.
  async restorePromoRide(rideId: string): Promise<boolean> {
    return await db.transaction(async (tx) => {
      const cleared = await tx.update(rides)
        .set({ promoDiscountApplied: "0.00", updatedAt: new Date() })
        .where(and(
          eq(rides.id, rideId),
          sql`COALESCE(${rides.promoDiscountApplied}, 0) > 0`,
          notInArray(rides.status, ["in_progress", "completed"]),
        ))
        .returning({ riderId: rides.riderId });
      if (cleared.length === 0) return false;
      await tx.update(users)
        .set({ promoRidesRemaining: sql`COALESCE(${users.promoRidesRemaining}, 0) + 1`, updatedAt: new Date() })
        .where(eq(users.id, cleared[0].riderId));
      return true;
    });
  }

  // GPS tracking operations
  async addRouteWaypoint(rideId: string, driverId: string, waypoint: {lat: number, lng: number}): Promise<void> {
    // Get current ride
    const ride = await this.getRide(rideId);
    if (!ride) {
      throw new Error("Ride not found");
    }

    // Verify the ride belongs to this driver
    if (ride.driverId !== driverId) {
      throw new Error("Unauthorized to track this ride");
    }

    // Verify ride is in progress
    if (ride.status !== "in_progress") {
      throw new Error("Can only track location during active rides");
    }

    // Validate waypoint with proper finite number check
    if (!Number.isFinite(waypoint.lat) || !Number.isFinite(waypoint.lng) ||
        waypoint.lat < -90 || waypoint.lat > 90 || 
        waypoint.lng < -180 || waypoint.lng > 180) {
      throw new Error("Invalid waypoint coordinates");
    }

    // Get current route path or initialize empty array
    const currentPath = (ride.routePath as Array<{lat: number, lng: number, timestamp: number}>) || [];
    
    // Add new waypoint with timestamp
    const newWaypoint = {
      lat: waypoint.lat,
      lng: waypoint.lng,
      timestamp: Date.now()
    };
    
    currentPath.push(newWaypoint);

    // Limit to last 1000 waypoints to prevent excessive storage (roughly 30 min at 2 sec intervals)
    const limitedPath = currentPath.slice(-1000);

    // Update ride with new route path
    await db
      .update(rides)
      .set({ 
        routePath: limitedPath as any,
        updatedAt: new Date()
      })
      .where(eq(rides.id, rideId));
  }

  calculateActualDistance(routePath: Array<{lat: number, lng: number, timestamp: number}>): number {
    if (!routePath || routePath.length < 2) {
      return 0;
    }

    const GPS_NOISE_THRESHOLD_MILES = 0.005;
    const MAX_SPEED_MPH = 90;

    let totalDistance = 0;
    for (let i = 1; i < routePath.length; i++) {
      const prev = routePath[i - 1];
      const curr = routePath[i];

      if (!Number.isFinite(curr.lat) || !Number.isFinite(curr.lng) ||
          !Number.isFinite(prev.lat) || !Number.isFinite(prev.lng)) {
        continue;
      }

      const segmentDistance = haversineDistance(prev.lat, prev.lng, curr.lat, curr.lng);

      if (segmentDistance < GPS_NOISE_THRESHOLD_MILES) {
        continue;
      }

      if (prev.timestamp && curr.timestamp) {
        const timeDiffHours = (curr.timestamp - prev.timestamp) / (1000 * 3600);
        if (timeDiffHours > 0) {
          const speed = segmentDistance / timeDiffHours;
          if (speed > MAX_SPEED_MPH) {
            continue;
          }
        }
      }

      totalDistance += segmentDistance;
    }

    return totalDistance;
  }

  async getRideStats(rideId: string, userId?: string): Promise<{distance: number, duration: number, estimatedFare: number}> {
    const ride = await this.getRide(rideId);
    if (!ride) {
      throw new Error("Ride not found");
    }

    // Verify authorization if userId provided
    if (userId && ride.driverId !== userId && ride.riderId !== userId) {
      throw new Error("Unauthorized to view this ride's stats");
    }

    // Calculate current distance from GPS waypoints
    const routePath = (ride.routePath as Array<{lat: number, lng: number, timestamp: number}>) || [];
    const distance = this.calculateActualDistance(routePath);

    // Calculate current duration in minutes
    let duration = 0;
    if (ride.startedAt) {
      const startTime = new Date(ride.startedAt).getTime();
      const now = Date.now();
      duration = Math.round((now - startTime) / (1000 * 60));
    }

    // Central platform rate — one price app-wide, set by admin.
    const rates = await this.getPlatformRates();

    const baseFare = rates.baseFare;
    const timeCharge = rates.perMinuteRate * duration;
    const distanceCharge = rates.perMileRate * distance;
    let estimatedFare = baseFare + timeCharge + distanceCharge + rates.surgeAdjustment;

    estimatedFare = Math.max(rates.minimumFare, Math.min(100, estimatedFare));
    estimatedFare = Math.round(estimatedFare * 100) / 100;

    return {
      distance,
      duration,
      estimatedFare
    };
  }

  // Central platform rate — the single source of truth for fares (PG Ride sets
  // one price app-wide; drivers do not set their own). Reads the admin-set
  // platform_rate_card row, falling back to sensible defaults if it's unset.
  async getPlatformRates() {
    const SUGGESTED = { minimumFare: 7.65, baseFare: 4.00, perMinuteRate: 0.29, perMileRate: 0.90, surgeAdjustment: 0, xlMultiplier: 1.5, suvMultiplier: 1.8 };
    const [card] = await db.select().from(platformRateCard).limit(1);
    if (!card) return SUGGESTED;
    return {
      minimumFare: parseFloat(card.minimumFare || "7.65"),
      baseFare: parseFloat(card.baseFare || "4.00"),
      perMinuteRate: parseFloat(card.perMinuteRate || "0.2900"),
      perMileRate: parseFloat(card.perMileRate || "0.9000"),
      surgeAdjustment: parseFloat(card.surgeAdjustment || "0.00"),
      xlMultiplier: parseFloat(card.xlMultiplier || "1.50"),
      suvMultiplier: parseFloat(card.suvMultiplier || "1.80"),
    };
  }

  async getPlatformRateCard(): Promise<PlatformRateCard | undefined> {
    const [card] = await db.select().from(platformRateCard).limit(1);
    return card;
  }

  async upsertPlatformRateCard(data: Partial<PlatformRateCard>, updatedBy?: string): Promise<PlatformRateCard> {
    // Atomic single-row upsert on the fixed "platform" id — concurrent first
    // writes can't PK-conflict (no select-then-insert race).
    const patch: any = { ...data, updatedBy: updatedBy ?? null, updatedAt: new Date() };
    const [row] = await db
      .insert(platformRateCard)
      .values({ id: "platform", ...patch })
      .onConflictDoUpdate({ target: platformRateCard.id, set: patch })
      .returning();
    return row;
  }

  // Rate card operations
  async getDriverRateCard(driverId: string): Promise<DriverRateCard | undefined> {
    const [card] = await db.select().from(driverRateCards).where(eq(driverRateCards.driverId, driverId));
    return card;
  }

  async upsertDriverRateCard(driverId: string, data: Partial<DriverRateCard>): Promise<DriverRateCard> {
    const existing = await this.getDriverRateCard(driverId);
    if (existing) {
      const [updated] = await db.update(driverRateCards)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(driverRateCards.driverId, driverId))
        .returning();
      return updated;
    }
    const [created] = await db.insert(driverRateCards)
      .values({ driverId, ...data })
      .returning();
    return created;
  }

  // ============================================================
  // ADMIN DASHBOARD OPERATIONS
  // ============================================================

  async getDashboardStats(): Promise<{
    totalUsers: number;
    totalDrivers: number;
    onlineDrivers: number;
    activeRides: number;
    completedRidesToday: number;
    revenueToday: number;
    revenueThisMonth: number;
    pendingDisputes: number;
    totalOwners: number;
  }> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);

    const [userCount] = await db.select({ count: count() }).from(users);
    const [driverCount] = await db.select({ count: count() }).from(users).where(eq(users.isDriver, true));
    const [onlineCount] = await db.select({ count: count() }).from(driverProfiles).where(eq(driverProfiles.isOnline, true));
    const [activeRideCount] = await db.select({ count: count() }).from(rides).where(
      or(eq(rides.status, "pending"), eq(rides.status, "accepted"), eq(rides.status, "driver_arriving"), eq(rides.status, "in_progress"))
    );
    const [completedToday] = await db.select({ count: count() }).from(rides).where(
      and(eq(rides.status, "completed"), gte(rides.completedAt, today))
    );

    // Admin "revenue" is PG Ride's share (platform_fee), not gross fares:
    // 85% of every fare belongs to the driver. Pre-policy rides have no
    // platform fee recorded and contribute 0, which is what PG Ride kept.
    const todayRevenue = await db.select({ total: sum(rides.platformFee) }).from(rides).where(
      and(eq(rides.status, "completed"), gte(rides.completedAt, today))
    );
    const monthRevenue = await db.select({ total: sum(rides.platformFee) }).from(rides).where(
      and(eq(rides.status, "completed"), gte(rides.completedAt, monthStart))
    );

    const [pendingDisputeCount] = await db.select({ count: count() }).from(disputes).where(eq(disputes.status, "pending"));
    const [ownerCount] = await db.select({ count: count() }).from(driverOwnership).where(
      or(eq(driverOwnership.status, "ad_hoc"), eq(driverOwnership.status, "lifetime"))
    );

    return {
      totalUsers: userCount.count,
      totalDrivers: driverCount.count,
      onlineDrivers: onlineCount.count,
      activeRides: activeRideCount.count,
      completedRidesToday: completedToday.count,
      revenueToday: parseFloat(todayRevenue[0]?.total || "0"),
      revenueThisMonth: parseFloat(monthRevenue[0]?.total || "0"),
      pendingDisputes: pendingDisputeCount.count,
      totalOwners: ownerCount.count,
    };
  }

  // ============================================================
  // ADMIN USER & DRIVER MANAGEMENT
  // ============================================================

  async getAllUsers(limit = 500, offset = 0): Promise<User[]> {
    return await db.select().from(users).orderBy(desc(users.createdAt)).limit(limit).offset(offset);
  }

  /** Every account awaiting admin approval — not subject to the Users tab 100-row cap. */
  async getUsersPendingApproval(): Promise<User[]> {
    return await db
      .select()
      .from(users)
      // NULL is "not yet approved": `= false` would hide a NULL-flagged signup
      // from this queue while login also refuses them — invisible and stuck.
      .where(and(sql`COALESCE(${users.isApproved}, false) = false`, eq(users.isSuperAdmin, false)))
      .orderBy(desc(users.createdAt));
  }

  async getAllDrivers(): Promise<(DriverProfile & { user: User; vehicles: Vehicle[] })[]> {
    const results = await db
      .select()
      .from(driverProfiles)
      .innerJoin(users, eq(driverProfiles.userId, users.id))
      .leftJoin(vehicles, eq(vehicles.driverProfileId, driverProfiles.id))
      .orderBy(desc(driverProfiles.createdAt));

    const driversMap = new Map<string, DriverProfile & { user: User; vehicles: Vehicle[] }>();
    for (const result of results) {
      const driverId = result.driver_profiles.id;
      if (!driversMap.has(driverId)) {
        driversMap.set(driverId, {
          ...result.driver_profiles,
          user: result.users,
          vehicles: []
        });
      }
      if (result.vehicles) {
        driversMap.get(driverId)!.vehicles.push(result.vehicles);
      }
    }
    return Array.from(driversMap.values());
  }

  async adminUpdateUser(userId: string, updates: Partial<{ isAdmin: boolean; isSuperAdmin: boolean; isApproved: boolean; approvedBy: string; isSuspended: boolean; isVerified: boolean; isDriver: boolean }>): Promise<User> {
    // Flags arrive from admin routes as-is; a string "true" must mean true
    // here as much as it does to the database (post-implementation audit).
    for (const k of ["isAdmin", "isSuperAdmin", "isApproved", "isSuspended", "isVerified", "isDriver"] as const) {
      if (updates[k] !== undefined && typeof updates[k] !== "boolean") (updates as any)[k] = String(updates[k]) === "true" || String(updates[k]) === "1";
    }
    const revoking = updates.isApproved === false || updates.isSuspended === true;
    const endSessions = async () => {
      // Revoking approval or suspending ends every session the person holds,
      // on every device, at once (standard practice, 2026-09-17): a revoked
      // account does not keep working until its cookie happens to expire.
      // After the row is written, so a login that lands in between cannot survive.
      await db.execute(sql`DELETE FROM sessions WHERE sess->>'userId' = ${userId} OR sess->>'testUserId' = ${userId}`)
        .then(() => console.log(`[AUDIT] sessions_ended userId=${userId} reason=${updates.isSuspended ? "suspended" : "approval_revoked"}`))
        .catch((err) => console.error(`[AUDIT] could not end sessions for ${userId}:`, err));
    };
    const [user] = await db.update(users).set({ ...updates, updatedAt: new Date() }).where(eq(users.id, userId)).returning();
    if (revoking) await endSessions();
    return user;
  }

  async deleteUser(userId: string): Promise<void> {
    await db.delete(safetyAlerts).where(eq(safetyAlerts.targetUserId, userId));
    await db.delete(driverScorecard).where(eq(driverScorecard.driverId, userId));
    await db.delete(eventTracking).where(eq(eventTracking.userId, userId));
    await db.delete(ownershipRebalanceLog).where(or(eq(ownershipRebalanceLog.triggeredBy, userId), eq(ownershipRebalanceLog.affectedDriverId, userId)));

    const userDeclarations = await db.select({ id: profitDeclarations.id }).from(profitDeclarations).where(eq(profitDeclarations.declaredBy, userId));
    const declIds = userDeclarations.map(d => d.id);
    if (declIds.length > 0) {
      await db.delete(profitDistributions).where(inArray(profitDistributions.declarationId, declIds));
      await db.delete(profitDeclarations).where(inArray(profitDeclarations.id, declIds));
    }
    await db.delete(profitDistributions).where(eq(profitDistributions.ownerId, userId));
    await db.delete(adminActivityLog).where(eq(adminActivityLog.adminId, userId));
    await db.delete(driverWeeklyHours).where(eq(driverWeeklyHours.driverId, userId));
    await db.delete(driverRateCards).where(eq(driverRateCards.driverId, userId));

    await db.delete(shareCertificates).where(or(eq(shareCertificates.ownerId, userId), eq(shareCertificates.transferredTo, userId)));
    await db.delete(driverOwnership).where(eq(driverOwnership.driverId, userId));

    await db.delete(aiFeedback).where(eq(aiFeedback.userId, userId));
    await db.delete(conversations).where(eq(conversations.userId, userId));
    await db.delete(emergencyIncidents).where(eq(emergencyIncidents.userId, userId));

    await db.update(disputes).set({ resolvedBy: null }).where(eq(disputes.resolvedBy, userId));

    const userRides = await db.select({ id: rides.id }).from(rides).where(or(eq(rides.riderId, userId), eq(rides.driverId, userId)));
    const rideIds = userRides.map(r => r.id);
    if (rideIds.length > 0) {
      await db.delete(disputes).where(inArray(disputes.rideId, rideIds));
      await db.delete(rides).where(inArray(rides.id, rideIds));
    }

    const driverProfile = await this.getDriverProfile(userId);
    if (driverProfile) {
      await db.delete(vehicles).where(eq(vehicles.driverProfileId, driverProfile.id));
      await db.delete(driverProfiles).where(eq(driverProfiles.userId, userId));
    }
    await db.delete(users).where(eq(users.id, userId));
  }

  async deleteDriverProfile(userId: string): Promise<void> {
    await db.transaction(async (tx) => {
      const [driverProfile] = await tx.select().from(driverProfiles).where(eq(driverProfiles.userId, userId));
      if (driverProfile) {
        await tx.delete(vehicles).where(eq(vehicles.driverProfileId, driverProfile.id));
        await tx.delete(driverRateCards).where(eq(driverRateCards.driverId, userId));
        await tx.delete(driverScorecard).where(eq(driverScorecard.driverId, userId));
        await tx.delete(driverWeeklyHours).where(eq(driverWeeklyHours.driverId, userId));
        await tx.delete(driverOwnership).where(eq(driverOwnership.driverId, userId));
        await tx.delete(shareCertificates).where(eq(shareCertificates.ownerId, userId));
        await tx.delete(driverProfiles).where(eq(driverProfiles.userId, userId));
      }
      await tx.update(users).set({ isDriver: false, updatedAt: new Date() }).where(eq(users.id, userId));
    });
  }

  async adminUpdateDriverProfile(userId: string, updates: Partial<{ isVerifiedNeighbor: boolean; isSuspended: boolean; approvalStatus: string }>): Promise<DriverProfile> {
    const [profile] = await db.update(driverProfiles).set({ ...updates, updatedAt: new Date() }).where(eq(driverProfiles.userId, userId)).returning();
    return profile;
  }

  async getAllRides(limit = 100, offset = 0): Promise<Ride[]> {
    return await db.select().from(rides).orderBy(desc(rides.createdAt)).limit(limit).offset(offset);
  }

  async getAllDisputes(): Promise<Dispute[]> {
    return await db.select().from(disputes).orderBy(desc(disputes.createdAt));
  }

  async adminResolveDispute(disputeId: string, resolution: string, resolvedBy?: string | null, refundAmount?: number): Promise<Dispute> {
    const [dispute] = await db.update(disputes).set({
      status: "resolved",
      resolution,
      resolvedBy: resolvedBy ?? null,
      updatedAt: new Date()
    }).where(eq(disputes.id, disputeId)).returning();

    // Apply refund to the rider's virtual card if requested
    if (refundAmount && refundAmount > 0 && dispute?.rideId) {
      const [ride] = await db.select().from(rides).where(eq(rides.id, dispute.rideId));
      if (ride?.riderId) {
        await this.addVirtualCardBalance(ride.riderId, refundAmount, "dispute_refund", dispute.rideId, resolvedBy ?? undefined);
        // Mark refunded amount on the ride
        await db.update(rides)
          .set({ refundedAmount: refundAmount.toFixed(2), updatedAt: new Date() })
          .where(eq(rides.id, dispute.rideId));
      }
    }

    return dispute;
  }

  // ============================================================
  // ADMIN ACTIVITY LOG
  // ============================================================

  async logAdminAction(adminId: string, action: string, targetType?: string, targetId?: string, details?: Record<string, any>): Promise<void> {
    await db.insert(adminActivityLog).values({ adminId, action, targetType, targetId, details });
  }

  async getAdminActivityLog(limit = 50): Promise<AdminActivityLog[]> {
    return await db.select().from(adminActivityLog).orderBy(desc(adminActivityLog.createdAt)).limit(limit);
  }

  // ============================================================
  // DRIVER HOURS TRACKING
  // ============================================================

  async getOrCreateWeeklyHours(driverId: string, weekStart: string): Promise<DriverWeeklyHours> {
    const [existing] = await db.select().from(driverWeeklyHours)
      .where(and(eq(driverWeeklyHours.driverId, driverId), eq(driverWeeklyHours.weekStart, weekStart)));

    if (existing) return existing;

    const [created] = await db.insert(driverWeeklyHours)
      .values({ driverId, weekStart, totalMinutes: 0, rideCount: 0, qualifiesWeek: false })
      .returning();
    return created;
  }

  async addDriverMinutes(driverId: string, minutes: number): Promise<void> {
    const now = new Date();
    const dayOfWeek = now.getDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(now);
    monday.setDate(now.getDate() + mondayOffset);
    const weekStart = monday.toISOString().split('T')[0];

    const weekly = await this.getOrCreateWeeklyHours(driverId, weekStart);

    const newMinutes = (weekly.totalMinutes || 0) + minutes;
    const newRideCount = (weekly.rideCount || 0) + 1;
    const qualifies = newMinutes >= 2400; // 40 hours = 2400 minutes

    await db.update(driverWeeklyHours).set({
      totalMinutes: newMinutes,
      rideCount: newRideCount,
      qualifiesWeek: qualifies
    }).where(eq(driverWeeklyHours.id, weekly.id));
  }

  async getDriverWeeklyHoursHistory(driverId: string, limit = 52): Promise<DriverWeeklyHours[]> {
    return await db.select().from(driverWeeklyHours)
      .where(eq(driverWeeklyHours.driverId, driverId))
      .orderBy(desc(driverWeeklyHours.weekStart))
      .limit(limit);
  }

  // ============================================================
  // OWNERSHIP ENGINE
  // ============================================================

  async getOrCreateOwnership(driverId: string): Promise<DriverOwnership> {
    const [existing] = await db.select().from(driverOwnership)
      .where(eq(driverOwnership.driverId, driverId));
    if (existing) return existing;

    // A driver's first visit to Ownership fires two requests at once (the
    // status and the projections); both used to see no row, both inserted,
    // and the second hit the unique driver_id and answered 500. Insert
    // tolerantly, then read whichever request won.
    await db.insert(driverOwnership)
      .values({ driverId, status: "none", totalQualifyingWeeks: 0, totalLifetimeMinutes: 0 })
      .onConflictDoNothing({ target: driverOwnership.driverId });
    const [row] = await db.select().from(driverOwnership)
      .where(eq(driverOwnership.driverId, driverId));
    return row;
  }

  async getDriverOwnershipStatus(driverId: string): Promise<DriverOwnership | undefined> {
    const [ownership] = await db.select().from(driverOwnership)
      .where(eq(driverOwnership.driverId, driverId));
    return ownership;
  }

  async getAllOwners(): Promise<(DriverOwnership & { driver: User })[]> {
    const results = await db.select()
      .from(driverOwnership)
      .innerJoin(users, eq(driverOwnership.driverId, users.id))
      .where(or(eq(driverOwnership.status, "ad_hoc"), eq(driverOwnership.status, "lifetime")))
      .orderBy(desc(driverOwnership.adHocQualificationDate));

    return results.map(r => ({ ...r.driver_ownership, driver: r.users }));
  }

  async getAllOwnershipRecords(): Promise<(DriverOwnership & { driver: User })[]> {
    const results = await db.select()
      .from(driverOwnership)
      .innerJoin(users, eq(driverOwnership.driverId, users.id))
      .orderBy(desc(driverOwnership.createdAt));

    return results.map(r => ({ ...r.driver_ownership, driver: r.users }));
  }

  async recalculateOwnership(): Promise<{ qualified: string[]; disqualified: string[]; redistributed: boolean }> {
    const qualified: string[] = [];
    const disqualified: string[] = [];

    const allDriverOwnership = await db.select()
      .from(driverOwnership)
      .innerJoin(users, eq(driverOwnership.driverId, users.id));

    for (const record of allDriverOwnership) {
      const ownership = record.driver_ownership;
      const driver = record.users;
      const driverRating = parseFloat(driver.rating || "5.00");

      // Count qualifying weeks
      const qualifyingWeeks = await db.select({ count: count() })
        .from(driverWeeklyHours)
        .where(and(
          eq(driverWeeklyHours.driverId, ownership.driverId),
          eq(driverWeeklyHours.qualifiesWeek, true)
        ));

      const totalQualWeeks = qualifyingWeeks[0].count;

      // Calculate total lifetime minutes
      const totalMinutesResult = await db.select({ total: sum(driverWeeklyHours.totalMinutes) })
        .from(driverWeeklyHours)
        .where(eq(driverWeeklyHours.driverId, ownership.driverId));

      const totalMinutes = parseInt(totalMinutesResult[0]?.total || "0");

      // Update totals
      await db.update(driverOwnership).set({
        totalQualifyingWeeks: totalQualWeeks,
        totalLifetimeMinutes: totalMinutes,
        updatedAt: new Date()
      }).where(eq(driverOwnership.id, ownership.id));

      // Check ad-hoc qualification: 12 qualifying weeks + 4.85 rating + no adverse record
      if (ownership.status === "none") {
        if (totalQualWeeks >= 12 && driverRating >= 4.85 && !ownership.hasAdverseRecord) {
          await db.update(driverOwnership).set({
            status: "ad_hoc",
            adHocQualificationDate: new Date(),
            ratingAtQualification: driverRating.toFixed(2),
            trackingStartDate: ownership.trackingStartDate || new Date(),
            updatedAt: new Date()
          }).where(eq(driverOwnership.id, ownership.id));
          qualified.push(ownership.driverId);
        }
      }

      // Check if ad-hoc should be disqualified (rating drop or adverse record)
      if (ownership.status === "ad_hoc") {
        if (driverRating < 4.85 || ownership.hasAdverseRecord) {
          await db.update(driverOwnership).set({
            status: "none",
            adHocQualificationDate: null,
            updatedAt: new Date()
          }).where(eq(driverOwnership.id, ownership.id));
          disqualified.push(ownership.driverId);
        }

        // Check lifetime qualification: 5640 total minutes (1880 hours * 3) within tracking window
        const lifetimeHoursNeeded = 1880 * 60 * 3; // 5640 hours in minutes = 338400 minutes
        if (totalMinutes >= lifetimeHoursNeeded && driverRating >= 4.85 && !ownership.hasAdverseRecord) {
          await db.update(driverOwnership).set({
            status: "lifetime",
            lifetimeQualificationDate: new Date(),
            updatedAt: new Date()
          }).where(eq(driverOwnership.id, ownership.id));
        }
      }

      // Lifetime owners with violations: remove from driving but keep shares
      if (ownership.status === "lifetime" && ownership.hasAdverseRecord) {
        if (!ownership.removedFromDriving) {
          await db.update(driverOwnership).set({
            removedFromDriving: true,
            removalReason: "Adverse record detected",
            updatedAt: new Date()
          }).where(eq(driverOwnership.id, ownership.id));
        }
      }
    }

    // Redistribute shares if any changes
    let redistributed = false;
    if (qualified.length > 0 || disqualified.length > 0) {
      await this.redistributeShares();
      redistributed = true;
    }

    return { qualified, disqualified, redistributed };
  }

  async redistributeShares(): Promise<void> {
    const activeOwners = await this.getAllOwners();
    if (activeOwners.length === 0) return;

    const driverPoolPct = 49.0;
    const sharePerOwner = driverPoolPct / activeOwners.length;

    const previousSnapshot: Record<string, number> = {};
    const newSnapshot: Record<string, number> = {};

    // Revoke existing active certificates
    const existingCerts = await db.select().from(shareCertificates).where(eq(shareCertificates.status, "active"));
    for (const cert of existingCerts) {
      previousSnapshot[cert.ownerId] = parseFloat(cert.sharePercentage || "0");
      await db.update(shareCertificates).set({
        status: "revoked",
        revokedAt: new Date(),
        revokeReason: "Share redistribution",
        updatedAt: new Date()
      }).where(eq(shareCertificates.id, cert.id));
    }

    // Issue new certificates
    for (const owner of activeOwners) {
      const certNumber = `PGR-${Date.now()}-${owner.driverId.slice(-6)}`;
      await db.insert(shareCertificates).values({
        ownerId: owner.driverId,
        ownershipId: owner.id,
        certificateNumber: certNumber,
        sharePercentage: sharePerOwner.toFixed(4),
        status: "active",
      });
      newSnapshot[owner.driverId] = sharePerOwner;
    }

    // Log the rebalance
    await db.insert(ownershipRebalanceLog).values({
      eventType: "redistribution",
      previousSnapshot,
      newSnapshot,
      totalActiveOwners: activeOwners.length,
      driverPoolPercentage: driverPoolPct.toFixed(2),
    });
  }

  async getShareCertificates(ownerId?: string): Promise<ShareCertificate[]> {
    if (ownerId) {
      return await db.select().from(shareCertificates)
        .where(and(eq(shareCertificates.ownerId, ownerId), eq(shareCertificates.status, "active")))
        .orderBy(desc(shareCertificates.issuedAt));
    }
    return await db.select().from(shareCertificates)
      .where(eq(shareCertificates.status, "active"))
      .orderBy(desc(shareCertificates.issuedAt));
  }

  async getShareCertificateById(certificateId: string): Promise<ShareCertificate | undefined> {
    const [row] = await db
      .select()
      .from(shareCertificates)
      .where(eq(shareCertificates.id, certificateId));
    return row;
  }

  async getRebalanceLog(limit = 20): Promise<any[]> {
    return await db.select().from(ownershipRebalanceLog).orderBy(desc(ownershipRebalanceLog.createdAt)).limit(limit);
  }

  // ============================================================
  // PROFIT DECLARATION & DISTRIBUTION
  // ============================================================

  async createProfitDeclaration(data: {
    fiscalYear: number;
    totalRevenue: string;
    totalExpenses: string;
    netProfit: string;
    distributableProfit: string;
    declaredBy: string;
    boardNotes?: string;
  }): Promise<ProfitDeclaration> {
    const [declaration] = await db.insert(profitDeclarations).values({
      ...data,
      status: "draft",
    }).returning();
    return declaration;
  }

  async getProfitDeclarations(): Promise<ProfitDeclaration[]> {
    return await db.select().from(profitDeclarations).orderBy(desc(profitDeclarations.fiscalYear));
  }

  async declareProfitDistribution(declarationId: string): Promise<ProfitDeclaration> {
    const [declaration] = await db.select().from(profitDeclarations).where(eq(profitDeclarations.id, declarationId));
    if (!declaration) throw new Error("Declaration not found");
    if (declaration.status !== "draft") throw new Error("Can only declare draft declarations");

    // Update status to declared
    const [updated] = await db.update(profitDeclarations).set({
      status: "declared",
      declaredAt: new Date(),
      updatedAt: new Date()
    }).where(eq(profitDeclarations.id, declarationId)).returning();

    return updated;
  }

  async distributeProfits(declarationId: string): Promise<ProfitDistribution[]> {
    // AH-062: previously this method:
    //   (a) ran the insert loop outside any transaction, so a mid-loop crash
    //       left half the owners paid and the other half not, and the
    //       declaration still in "declared" status,
    //   (b) had no idempotency — a re-invocation (e.g. admin double-click
    //       or a retried API call) would insert a fresh row for every
    //       owner, double-paying everyone.
    //
    // This rewrite:
    //   - Returns the existing distributions if the declaration is already
    //     "distributed" (true short-circuit).
    //   - Aggregates per-owner so an owner holding multiple certs gets one
    //     row, not N.
    //   - Wraps the inserts + status flip in a single db.transaction so a
    //     mid-flight error rolls the whole thing back.
    //   - Relies on the unique (declaration_id, owner_id) constraint added
    //     to profit_distributions as a defence-in-depth: even if two
    //     concurrent invocations race past the status check, the second
    //     one's INSERT will fail and the transaction will roll back rather
    //     than double-paying.
    const [declaration] = await db.select().from(profitDeclarations).where(eq(profitDeclarations.id, declarationId));
    if (!declaration) throw new Error("Declaration not found");

    if (declaration.status === "distributed") {
      return await this.getProfitDistributions(declarationId);
    }
    if (declaration.status !== "declared") {
      throw new Error("Must be declared before distributing");
    }

    const distributableProfit = parseFloat(declaration.distributableProfit || "0");
    const activeOwners = await this.getAllOwners();
    const activeCerts = await this.getShareCertificates();

    // Aggregate per-owner: multiple certs for the same owner combine into
    // a single distribution row (amount + share percentage summed).
    const perOwner = new Map<string, { sharePercent: number; amount: number; ownershipType: string }>();
    for (const cert of activeCerts) {
      const sharePercent = parseFloat(cert.sharePercentage || "0");
      const amount = distributableProfit * sharePercent / 100;
      const owner = activeOwners.find((o) => o.driverId === cert.ownerId);
      const prev = perOwner.get(cert.ownerId) ?? { sharePercent: 0, amount: 0, ownershipType: owner?.status || "ad_hoc" };
      perOwner.set(cert.ownerId, {
        sharePercent: prev.sharePercent + sharePercent,
        amount: prev.amount + amount,
        ownershipType: prev.ownershipType,
      });
    }

    return await db.transaction(async (tx) => {
      // Re-read inside the transaction with FOR UPDATE so concurrent
      // invocations serialise on this row instead of racing the status check.
      const [locked] = await tx
        .select()
        .from(profitDeclarations)
        .where(eq(profitDeclarations.id, declarationId))
        .for("update");
      if (!locked) throw new Error("Declaration not found");
      if (locked.status === "distributed") {
        return await tx
          .select()
          .from(profitDistributions)
          .where(eq(profitDistributions.declarationId, declarationId));
      }
      if (locked.status !== "declared") {
        throw new Error("Must be declared before distributing");
      }

      const inserted: ProfitDistribution[] = [];
      for (const [ownerId, info] of Array.from(perOwner.entries())) {
        const [dist] = await tx
          .insert(profitDistributions)
          .values({
            declarationId,
            ownerId,
            sharePercentage: info.sharePercent.toFixed(4),
            ownershipType: info.ownershipType as any,
            amount: info.amount.toFixed(2),
            status: "pending",
          })
          .returning();
        inserted.push(dist);
      }

      await tx
        .update(profitDeclarations)
        .set({
          status: "distributed",
          distributedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(profitDeclarations.id, declarationId));

      return inserted;
    });
  }

  async getProfitDistributions(declarationId: string): Promise<ProfitDistribution[]> {
    return await db.select().from(profitDistributions)
      .where(eq(profitDistributions.declarationId, declarationId))
      .orderBy(desc(profitDistributions.amount));
  }

  async getDriverProfitDistributions(driverId: string): Promise<(ProfitDistribution & { declaration: ProfitDeclaration })[]> {
    const results = await db.select()
      .from(profitDistributions)
      .innerJoin(profitDeclarations, eq(profitDistributions.declarationId, profitDeclarations.id))
      .where(eq(profitDistributions.ownerId, driverId))
      .orderBy(desc(profitDeclarations.fiscalYear));

    return results.map(r => ({ ...r.profit_distributions, declaration: r.profit_declarations }));
  }

  // ============================================================
  // FINANCIAL SUMMARY
  // ============================================================

  // "Total revenue" here has always been the GROSS: every fare, tip and fee
  // that passed through PG Ride, 85% of which belongs to drivers. It stays,
  // because it is what the screen has always shown; beside it now sit the
  // numbers an operator needs to run the company (rates audit, 2026-09-18):
  // PG Ride's own share of the fares, how much of that share has actually
  // been collected (a card that settled, a statement that was paid), what
  // went to drivers, and that cancellation fees go to drivers and the
  // community pool, not to PG Ride.
  async getFinancialSummary(year?: number): Promise<{
    totalRevenue: number;
    totalFares: number;
    totalTips: number;
    totalCancellationFees: number;
    rideCount: number;
    platformShare: number;
    platformShareCollected: number;
    platformShareUncollected: number;
    driverShare: number;
    /** Fleet management accounts, slice 4: the fleet owners' 25% of their drivers' share on rides in fleet cars. */
    fleetShare: number;
    /** Rides taken in cash before it was discontinued, not yet confirmed by their driver. */
    cashRidesUnsettled: number;
    /** Rides taken in cash at all this year, so the tail can be watched out. */
    cashRides: number;
  }> {
    const yearStart = new Date(year || new Date().getFullYear(), 0, 1);
    const yearEnd = new Date((year || new Date().getFullYear()) + 1, 0, 1);

    const completedRides = await db.select({
      fare: rides.actualFare,
      tip: rides.tipAmount,
      cancelFee: rides.cancellationFee,
      platformFee: rides.platformFee,
      driverEarnings: rides.driverEarnings,
      fleetShare: rides.fleetShare,
      paymentMethod: rides.paymentMethod,
      paymentStatus: rides.paymentStatus,
      billedStatus: commercialJobs.billedStatus,
    }).from(rides).leftJoin(commercialJobs, eq(commercialJobs.rideId, rides.id)).where(
      and(
        eq(rides.status, "completed"),
        gte(rides.completedAt, yearStart),
        lte(rides.completedAt, yearEnd)
      )
    );

    const cancelledWithFeeRides = await db.select({
      cancelFee: rides.cancellationFee,
    }).from(rides).where(
      and(
        eq(rides.paymentStatus, "cancelled_with_fee"),
        gte(rides.createdAt, yearStart),
        lte(rides.createdAt, yearEnd)
      )
    );

    let totalFares = 0, totalTips = 0, totalCancelFees = 0;
    let platformShare = 0, platformShareCollected = 0, driverShare = 0, fleetShare = 0;
    // Cash is discontinued (shared/paymentMethods.ts). These two say how much
    // of that tail is left: how many cash rides there were this year, and how
    // many of them a driver has still not confirmed the money for.
    let cashRides = 0, cashRidesUnsettled = 0;
    for (const r of completedRides) {
      totalFares += parseFloat(r.fare || "0");
      totalTips += parseFloat(r.tip || "0");
      const fee = parseFloat(r.platformFee || "0");
      // A pre-policy ride has no split recorded; the driver was credited the
      // whole fare, so PG Ride's share of it is 0 and the driver's is the fare.
      const earned = r.driverEarnings != null ? parseFloat(r.driverEarnings) - parseFloat(r.tip || "0") : parseFloat(r.fare || "0");
      platformShare += fee;
      driverShare += Math.max(0, earned);
      // On a fleet car the driver's 85% is shared; the fleet's 25% is counted
      // here, so fares = PG Ride's share + drivers' + fleets' still holds.
      fleetShare += parseFloat(r.fleetShare || "0");
      // Collected: a card that settled, or an invoice job whose statement was
      // paid. A cash fare is the driver's in hand — nothing of it reached
      // PG Ride — and a statement still charging or failed has not either.
      const collected = r.paymentMethod === "card"
        ? r.paymentStatus === "paid_card"
        : r.paymentMethod === "invoice" ? r.billedStatus === "paid" : false;
      if (collected) platformShareCollected += fee;
      if (settlesInCash(r.paymentMethod)) {
        cashRides += 1;
        if (r.paymentStatus !== "paid_cash") cashRidesUnsettled += 1;
      }
    }
    for (const r of cancelledWithFeeRides) {
      totalCancelFees += parseFloat(r.cancelFee || "0");
    }
    const round2 = (n: number) => Math.round(n * 100) / 100;

    return {
      totalRevenue: totalFares + totalTips + totalCancelFees,
      totalFares,
      totalTips,
      totalCancellationFees: totalCancelFees,
      rideCount: completedRides.length,
      platformShare: round2(platformShare),
      platformShareCollected: round2(platformShareCollected),
      platformShareUncollected: round2(platformShare - platformShareCollected),
      driverShare: round2(driverShare),
      fleetShare: round2(fleetShare),
      cashRides,
      cashRidesUnsettled,
    };
  }

  // AI Chat operations
  async getConversationsByUser(userId: string): Promise<Conversation[]> {
    return db.select().from(conversations).where(eq(conversations.userId, userId)).orderBy(desc(conversations.createdAt));
  }

  async getConversation(id: string, userId?: string): Promise<Conversation | undefined> {
    const conditions = [eq(conversations.id, id)];
    if (userId) conditions.push(eq(conversations.userId, userId));
    const [conversation] = await db.select().from(conversations).where(and(...conditions));
    return conversation;
  }

  async createConversation(userId: string, title: string): Promise<Conversation> {
    const [conversation] = await db.insert(conversations).values({ userId, title }).returning();
    return conversation;
  }

  async deleteConversation(id: string, userId: string): Promise<void> {
    const [convo] = await db.select().from(conversations).where(and(eq(conversations.id, id), eq(conversations.userId, userId)));
    if (!convo) return;
    await db.delete(chatMessages).where(eq(chatMessages.conversationId, id));
    await db.delete(conversations).where(eq(conversations.id, id));
  }

  async getChatMessages(conversationId: string): Promise<ChatMessage[]> {
    return db.select().from(chatMessages).where(eq(chatMessages.conversationId, conversationId)).orderBy(asc(chatMessages.createdAt));
  }

  async createChatMessage(conversationId: string, role: string, content: string): Promise<ChatMessage> {
    const [message] = await db.insert(chatMessages).values({ conversationId, role, content }).returning();
    return message;
  }

  // ============================================================
  // ANALYTICS & SELF-LEARNING
  // ============================================================

  async trackEvent(data: { userId?: string; eventType: string; eventCategory: string; eventData?: Record<string, any>; sessionId?: string }): Promise<EventTracking> {
    const [event] = await db.insert(eventTracking).values(data).returning();
    return event;
  }

  async getEventsByType(eventType: string, limit = 100): Promise<EventTracking[]> {
    return db.select().from(eventTracking).where(eq(eventTracking.eventType, eventType)).orderBy(desc(eventTracking.createdAt)).limit(limit);
  }

  async getEventStats(startDate: Date, endDate: Date): Promise<{ eventType: string; count: number }[]> {
    const results = await db.select({
      eventType: eventTracking.eventType,
      count: count(),
    }).from(eventTracking).where(
      and(gte(eventTracking.createdAt, startDate), lte(eventTracking.createdAt, endDate))
    ).groupBy(eventTracking.eventType).orderBy(desc(count()));
    return results.map(r => ({ eventType: r.eventType, count: Number(r.count) }));
  }

  async submitAiFeedback(data: { messageId: string; conversationId: string; userId: string; rating: string; reason?: string }): Promise<AiFeedback> {
    const [feedback] = await db.insert(aiFeedback).values(data).returning();
    return feedback;
  }

  async getAiFeedbackStats(): Promise<{ positive: number; negative: number; total: number }> {
    const allFeedback = await db.select({ rating: aiFeedback.rating }).from(aiFeedback);
    const positive = allFeedback.filter(f => f.rating === 'positive').length;
    const negative = allFeedback.filter(f => f.rating === 'negative').length;
    return { positive, negative, total: allFeedback.length };
  }

  async createAgentAuditLog(data: {
    agent: string;
    action: string;
    userId?: string;
    rideId?: string;
    reasoning?: string;
    metadata?: Record<string, unknown>;
  }): Promise<AgentAuditLog> {
    const [row] = await db.insert(agentAuditLog).values(data).returning();
    return row;
  }

  async createPlatformInsight(data: { insightType: string; category: string; title: string; description?: string; data?: Record<string, any>; severity?: string; isActionable?: boolean }): Promise<PlatformInsight> {
    const [insight] = await db.insert(platformInsights).values(data).returning();
    return insight;
  }

  async getPlatformInsights(limit = 50): Promise<PlatformInsight[]> {
    return db.select().from(platformInsights).orderBy(desc(platformInsights.createdAt)).limit(limit);
  }

  async getUnreadInsights(): Promise<PlatformInsight[]> {
    return db.select().from(platformInsights).where(eq(platformInsights.isRead, false)).orderBy(desc(platformInsights.createdAt));
  }

  async markInsightRead(id: string): Promise<void> {
    await db.update(platformInsights).set({ isRead: true }).where(eq(platformInsights.id, id));
  }

  async createFaqEntry(data: { question: string; answer: string; category: string; sourceCount?: number; isPublished?: boolean }): Promise<FaqEntry> {
    const [entry] = await db.insert(faqEntries).values(data).returning();
    return entry;
  }

  async getFaqEntries(publishedOnly = false): Promise<FaqEntry[]> {
    if (publishedOnly) {
      return db.select().from(faqEntries).where(eq(faqEntries.isPublished, true)).orderBy(desc(faqEntries.sourceCount));
    }
    return db.select().from(faqEntries).orderBy(desc(faqEntries.sourceCount));
  }

  async updateFaqEntry(id: string, updates: Partial<{ question: string; answer: string; category: string; isPublished: boolean; sourceCount: number }>): Promise<FaqEntry> {
    const [entry] = await db.update(faqEntries).set({ ...updates, updatedAt: new Date() }).where(eq(faqEntries.id, id)).returning();
    return entry;
  }

  async getRecentUserChatExcerpts(limit = 100): Promise<string[]> {
    const rows = await db
      .select({ content: chatMessages.content })
      .from(chatMessages)
      .where(eq(chatMessages.role, "user"))
      .orderBy(desc(chatMessages.createdAt))
      .limit(limit);
    return rows
      .map((r) => r.content.trim())
      .filter((c) => c.length >= 8 && c.length <= 800);
  }

  async upsertKnowledgeChunk(data: {
    sourceType: string;
    sourceId?: string | null;
    title: string;
    content: string;
    embedding?: number[];
  }): Promise<KnowledgeChunk> {
    const matchConditions = data.sourceId
      ? and(eq(knowledgeChunks.sourceType, data.sourceType), eq(knowledgeChunks.sourceId, data.sourceId))
      : and(eq(knowledgeChunks.sourceType, data.sourceType), isNull(knowledgeChunks.sourceId));

    const existing = await db.select().from(knowledgeChunks).where(matchConditions).limit(1);
    if (existing[0]) {
      const [updated] = await db
        .update(knowledgeChunks)
        .set({
          title: data.title,
          content: data.content,
          embedding: data.embedding,
          updatedAt: new Date(),
        })
        .where(eq(knowledgeChunks.id, existing[0].id))
        .returning();
      return updated;
    }

    const [created] = await db
      .insert(knowledgeChunks)
      .values({
        sourceType: data.sourceType,
        sourceId: data.sourceId ?? null,
        title: data.title,
        content: data.content,
        embedding: data.embedding,
      })
      .returning();
    return created;
  }

  async getAllKnowledgeChunks(): Promise<KnowledgeChunk[]> {
    return db.select().from(knowledgeChunks).orderBy(desc(knowledgeChunks.updatedAt));
  }

  async createInAppNotification(data: {
    userId: string;
    type: string;
    title: string;
    body: string;
    data?: Record<string, unknown>;
  }): Promise<InAppNotification> {
    const [row] = await db.insert(inAppNotifications).values(data).returning();
    return row;
  }

  async getInAppNotifications(userId: string, limit = 50): Promise<InAppNotification[]> {
    return db
      .select()
      .from(inAppNotifications)
      .where(eq(inAppNotifications.userId, userId))
      .orderBy(desc(inAppNotifications.createdAt))
      .limit(limit);
  }

  async getUnreadInAppNotificationCount(userId: string): Promise<number> {
    const rows = await db
      .select({ count: count() })
      .from(inAppNotifications)
      .where(and(eq(inAppNotifications.userId, userId), isNull(inAppNotifications.readAt)));
    return Number(rows[0]?.count ?? 0);
  }

  async markInAppNotificationRead(userId: string, id: string): Promise<void> {
    await db
      .update(inAppNotifications)
      .set({ readAt: new Date() })
      .where(and(eq(inAppNotifications.id, id), eq(inAppNotifications.userId, userId)));
  }

  async markAllInAppNotificationsRead(userId: string): Promise<void> {
    await db
      .update(inAppNotifications)
      .set({ readAt: new Date() })
      .where(and(eq(inAppNotifications.userId, userId), isNull(inAppNotifications.readAt)));
  }

  async getUserAutonomyLevel(userId: string): Promise<number> {
    const [row] = await db.select().from(userAutonomySettings).where(eq(userAutonomySettings.userId, userId));
    return row?.autonomyLevel ?? 1;
  }

  async setUserAutonomyLevel(userId: string, level: number): Promise<UserAutonomySettings> {
    const clamped = Math.max(0, Math.min(3, level));
    const [row] = await db
      .insert(userAutonomySettings)
      .values({ userId, autonomyLevel: clamped })
      .onConflictDoUpdate({
        target: userAutonomySettings.userId,
        set: { autonomyLevel: clamped, updatedAt: new Date() },
      })
      .returning();
    return row;
  }

  async createMobilityIntent(data: {
    userId: string;
    intentType: string;
    utterance?: string;
    payload?: Record<string, unknown>;
  }): Promise<MobilityIntent> {
    const [row] = await db.insert(mobilityIntents).values(data).returning();
    return row;
  }

  async purgeMobilityIntentsOlderThan(cutoff: Date): Promise<number> {
    const deleted = await db
      .delete(mobilityIntents)
      .where(lt(mobilityIntents.createdAt, cutoff))
      .returning({ id: mobilityIntents.id });
    return deleted.length;
  }

  async getLastCompletedRideForUser(userId: string): Promise<Ride | undefined> {
    const [ride] = await db
      .select()
      .from(rides)
      .where(and(eq(rides.riderId, userId), eq(rides.status, "completed")))
      .orderBy(desc(rides.completedAt))
      .limit(1);
    return ride;
  }

  async getRecentCompletedRidesForRider(userId: string, limit = 20): Promise<Ride[]> {
    return await db
      .select()
      .from(rides)
      .where(and(eq(rides.riderId, userId), eq(rides.status, "completed")))
      .orderBy(desc(rides.completedAt))
      .limit(limit);
  }

  async upsertRideSurfaceCache(rideId: string, spec: Record<string, unknown>): Promise<void> {
    await db
      .insert(rideSurfaceCache)
      .values({ rideId, spec })
      .onConflictDoUpdate({
        target: rideSurfaceCache.rideId,
        set: { spec, updatedAt: new Date() },
      });
  }

  async getRideSurfaceCache(rideId: string): Promise<Record<string, unknown> | undefined> {
    const [row] = await db.select().from(rideSurfaceCache).where(eq(rideSurfaceCache.rideId, rideId));
    return row?.spec;
  }

  async getRideTemplateByLabel(userId: string, label: string): Promise<RideTemplate | undefined> {
    const [row] = await db
      .select()
      .from(rideTemplates)
      .where(and(eq(rideTemplates.userId, userId), eq(rideTemplates.label, label)))
      .limit(1);
    return row;
  }

  async upsertRideTemplateFromRide(userId: string, label: string, ride: Ride): Promise<RideTemplate> {
    const dest = ride.destinationLocation as { lat: number; lng: number; address: string };
    const pickup = ride.pickupLocation as { lat: number; lng: number; address: string } | null;
    const existing = await this.getRideTemplateByLabel(userId, label);
    if (existing) {
      const [updated] = await db
        .update(rideTemplates)
        .set({ destination: dest, pickup: pickup ?? undefined })
        .where(eq(rideTemplates.id, existing.id))
        .returning();
      return updated;
    }
    const [created] = await db
      .insert(rideTemplates)
      .values({ userId, label, destination: dest, pickup: pickup ?? undefined })
      .returning();
    return created;
  }

  async createGuardianLink(data: {
    riderUserId: string;
    guardianName: string;
    shareToken: string;
    activeRideId?: string;
    expiresAt: Date;
  }): Promise<GuardianLink> {
    const [row] = await db.insert(guardianLinks).values(data).returning();
    return row;
  }

  async getGuardianLinkByToken(token: string): Promise<GuardianLink | undefined> {
    const [row] = await db.select().from(guardianLinks).where(eq(guardianLinks.shareToken, token));
    if (!row) return undefined;
    // Filter on BOTH expiry and explicit revocation. Without revoked_at,
    // a rider couldn't kill a leaked link before the 24h TTL expired.
    if (row.expiresAt < new Date()) return undefined;
    if (row.revokedAt) return undefined;
    return row;
  }

  async getTrustEdge(riderId: string, driverId: string): Promise<TrustEdge | undefined> {
    const [row] = await db
      .select()
      .from(trustEdges)
      .where(and(eq(trustEdges.riderId, riderId), eq(trustEdges.driverId, driverId)));
    return row;
  }

  async upsertTrustEdge(riderId: string, driverId: string, edgeType = "rode_together"): Promise<TrustEdge> {
    const existing = await this.getTrustEdge(riderId, driverId);
    if (existing) {
      const [updated] = await db
        .update(trustEdges)
        .set({
          rideCount: (existing.rideCount ?? 0) + 1,
          lastRideAt: new Date(),
          edgeType,
        })
        .where(eq(trustEdges.id, existing.id))
        .returning();
      return updated;
    }
    const [created] = await db
      .insert(trustEdges)
      .values({
        riderId,
        driverId,
        edgeType,
        rideCount: 1,
        lastRideAt: new Date(),
      })
      .returning();
    return created;
  }

  async isFavoriteDriver(riderId: string, driverId: string): Promise<boolean> {
    const [row] = await db
      .select()
      .from(favoriteDrivers)
      .where(and(eq(favoriteDrivers.riderId, riderId), eq(favoriteDrivers.driverId, driverId)));
    return !!row;
  }

  async addFavoriteDriver(riderId: string, driverId: string): Promise<void> {
    if (await this.isFavoriteDriver(riderId, driverId)) return;
    await db.insert(favoriteDrivers).values({ riderId, driverId });
  }

  async removeFavoriteDriver(riderId: string, driverId: string): Promise<void> {
    await db
      .delete(favoriteDrivers)
      .where(and(eq(favoriteDrivers.riderId, riderId), eq(favoriteDrivers.driverId, driverId)));
  }

  async getFavoriteDriverIds(riderId: string): Promise<string[]> {
    const rows = await db.select().from(favoriteDrivers).where(eq(favoriteDrivers.riderId, riderId));
    return rows.map((r) => r.driverId);
  }

  async getRiderTrustPreferences(userId: string): Promise<RiderTrustPreferences> {
    const [row] = await db.select().from(riderTrustPreferences).where(eq(riderTrustPreferences.userId, userId));
    if (row) return row;
    const [created] = await db
      .insert(riderTrustPreferences)
      .values({ userId })
      .returning();
    return created;
  }

  async setRiderTrustPreferences(
    userId: string,
    prefs: { maxSeparationDegrees?: number; preferFavorites?: boolean },
  ): Promise<RiderTrustPreferences> {
    const current = await this.getRiderTrustPreferences(userId);
    const [updated] = await db
      .update(riderTrustPreferences)
      .set({
        maxSeparationDegrees:
          prefs.maxSeparationDegrees ?? current.maxSeparationDegrees ?? 0,
        preferFavorites: prefs.preferFavorites ?? current.preferFavorites ?? true,
        updatedAt: new Date(),
      })
      .where(eq(riderTrustPreferences.userId, userId))
      .returning();
    return updated;
  }

  async getSeparationDegrees(riderId: string, driverId: string): Promise<number> {
    const edge = await this.getTrustEdge(riderId, driverId);
    if ((edge?.rideCount ?? 0) > 0) return 1;
    if (await this.isFavoriteDriver(riderId, driverId)) return 1;
    if (edge && edge.edgeType !== "rode_together") return 2;
    return 0;
  }

  async createCommunityReferral(data: {
    referrerId: string;
    referralCode: string;
    chainType: string;
    creditAmount?: string;
  }): Promise<CommunityReferral> {
    const [row] = await db.insert(communityReferrals).values(data).returning();
    return row;
  }

  async getCommunityReferralByCode(code: string): Promise<CommunityReferral | undefined> {
    const [row] = await db
      .select()
      .from(communityReferrals)
      .where(eq(communityReferrals.referralCode, code.toUpperCase()));
    return row;
  }

  async redeemCommunityReferral(
    code: string,
    referredId: string,
  ): Promise<{ referral: CommunityReferral; creditAmount: number } | undefined> {
    const existing = await this.getCommunityReferralByCode(code);
    if (!existing || existing.status !== "pending") return undefined;
    if (existing.referrerId === referredId) return undefined;

    const priorRedemption = await db
      .select()
      .from(communityReferrals)
      .where(
        and(
          eq(communityReferrals.referredId, referredId),
          eq(communityReferrals.status, "redeemed"),
        ),
      )
      .limit(1);
    if (priorRedemption.length > 0) return undefined;

    const creditAmount = parseReferralCreditAmount(existing.creditAmount);

    return db.transaction(async (tx) => {
      const [updated] = await tx
        .update(communityReferrals)
        .set({ referredId, status: "redeemed" })
        .where(
          and(
            eq(communityReferrals.id, existing.id),
            eq(communityReferrals.status, "pending"),
          ),
        )
        .returning();
      if (!updated) return undefined;

      const applyCredit = async (userId: string, reason: string) => {
        const [userRow] = await tx
          .update(users)
          .set({
            virtualCardBalance: sql`(CAST(COALESCE(${users.virtualCardBalance}, '0') AS DECIMAL(10,2)) + ${creditAmount})`,
            updatedAt: new Date(),
          })
          .where(eq(users.id, userId))
          .returning();
        if (!userRow) throw new Error("User not found");
        await tx.insert(walletTransactions).values({
          userId,
          amount: creditAmount.toFixed(2),
          balanceAfter: userRow.virtualCardBalance ?? "0.00",
          reason,
        });
      };

      await applyCredit(existing.referrerId, REFERRAL_CREDIT_REASONS.referrer);
      await applyCredit(referredId, REFERRAL_CREDIT_REASONS.redeemer);

      return { referral: updated, creditAmount };
    });
  }

  async listCommunityReferralsByReferrer(referrerId: string): Promise<CommunityReferral[]> {
    return db
      .select()
      .from(communityReferrals)
      .where(eq(communityReferrals.referrerId, referrerId))
      .orderBy(desc(communityReferrals.createdAt));
  }

  async getRedeemedReferralForUser(userId: string): Promise<CommunityReferral | undefined> {
    const [row] = await db
      .select()
      .from(communityReferrals)
      .where(
        and(
          eq(communityReferrals.referredId, userId),
          eq(communityReferrals.status, "redeemed"),
        ),
      )
      .limit(1);
    return row;
  }

  async getCommunityAnchors(activeOnly = true): Promise<CommunityAnchor[]> {
    if (activeOnly) {
      return db.select().from(communityAnchors).where(eq(communityAnchors.isActive, true));
    }
    return db.select().from(communityAnchors);
  }

  async getCommunityRoutes(activeOnly = true): Promise<CommunityRoute[]> {
    if (activeOnly) {
      return db
        .select()
        .from(communityRoutes)
        .where(eq(communityRoutes.isActive, true))
        .orderBy(asc(communityRoutes.sortOrder), asc(communityRoutes.name));
    }
    return db
      .select()
      .from(communityRoutes)
      .orderBy(asc(communityRoutes.sortOrder), asc(communityRoutes.name));
  }

  async createRideMessage(data: {
    rideId: string;
    senderId: string;
    senderRole: string;
    kind: string;
    messageKey?: string | null;
    body: string;
  }): Promise<RideMessage> {
    const [row] = await db.insert(rideMessages).values(data).returning();
    return row;
  }

  async getRideMessages(rideId: string, limit = 50, before?: Date): Promise<RideMessage[]> {
    const conditions = before
      ? and(eq(rideMessages.rideId, rideId), lt(rideMessages.createdAt, before))
      : eq(rideMessages.rideId, rideId);
    return db
      .select()
      .from(rideMessages)
      .where(conditions)
      .orderBy(desc(rideMessages.createdAt))
      .limit(limit)
      .then((rows) => rows.reverse());
  }

  async listActiveGuardianLinksByRider(riderUserId: string): Promise<GuardianLink[]> {
    const now = new Date();
    const rows = await db
      .select()
      .from(guardianLinks)
      .where(eq(guardianLinks.riderUserId, riderUserId))
      .orderBy(desc(guardianLinks.createdAt));
    return rows.filter((r) => r.expiresAt > now && !r.revokedAt);
  }

  async revokeGuardianLink(linkId: string, riderUserId: string): Promise<boolean> {
    // Soft-revoke (set revoked_at) instead of DELETE so the row stays for
    // audit. The ownership filter on rider_user_id is what prevents one
    // rider from revoking another's link via a guessed id.
    const result = await db
      .update(guardianLinks)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(guardianLinks.id, linkId),
          eq(guardianLinks.riderUserId, riderUserId),
          isNull(guardianLinks.revokedAt),
        ),
      )
      .returning({ id: guardianLinks.id });
    return result.length > 0;
  }

  async countActiveGuardianLinks(riderUserId: string): Promise<number> {
    const links = await this.listActiveGuardianLinksByRider(riderUserId);
    return links.length;
  }

  async upsertDemandHeatmap(data: { gridLat: string; gridLng: string; hourOfDay: number; dayOfWeek: number; rideCount: number; avgFare?: string; avgWaitTime?: number }): Promise<DemandHeatmapEntry> {
    const existing = await db.select().from(demandHeatmap).where(
      and(
        eq(demandHeatmap.gridLat, data.gridLat),
        eq(demandHeatmap.gridLng, data.gridLng),
        eq(demandHeatmap.hourOfDay, data.hourOfDay),
        eq(demandHeatmap.dayOfWeek, data.dayOfWeek)
      )
    );
    if (existing.length > 0) {
      const [updated] = await db.update(demandHeatmap).set({
        rideCount: (existing[0].rideCount || 0) + data.rideCount,
        avgFare: data.avgFare || existing[0].avgFare,
        avgWaitTime: data.avgWaitTime || existing[0].avgWaitTime,
        lastUpdated: new Date(),
      }).where(eq(demandHeatmap.id, existing[0].id)).returning();
      return updated;
    }
    const [entry] = await db.insert(demandHeatmap).values(data).returning();
    return entry;
  }

  async getDemandHeatmap(hourOfDay?: number, dayOfWeek?: number): Promise<DemandHeatmapEntry[]> {
    const conditions = [];
    if (hourOfDay !== undefined) conditions.push(eq(demandHeatmap.hourOfDay, hourOfDay));
    if (dayOfWeek !== undefined) conditions.push(eq(demandHeatmap.dayOfWeek, dayOfWeek));
    if (conditions.length > 0) {
      return db.select().from(demandHeatmap).where(and(...conditions)).orderBy(desc(demandHeatmap.rideCount));
    }
    return db.select().from(demandHeatmap).orderBy(desc(demandHeatmap.rideCount));
  }

  async upsertDriverScorecard(driverId: string): Promise<DriverScorecardEntry> {
    const completedRides = await db.select().from(rides).where(and(eq(rides.driverId, driverId), eq(rides.status, "completed")));
    const cancelledRides = await db.select().from(rides).where(and(eq(rides.driverId, driverId), eq(rides.status, "cancelled")));
    const allDriverRides = await db.select().from(rides).where(eq(rides.driverId, driverId));
    const driverDisputes = await db.select().from(disputes).where(eq(disputes.reporterId, driverId));
    const sosIncidents = await db.select().from(emergencyIncidents).where(eq(emergencyIncidents.userId, driverId));

    const totalCompleted = completedRides.length;
    const totalCancelled = cancelledRides.length;
    const totalAll = allDriverRides.length;
    const acceptanceRate = totalAll > 0 ? ((totalAll - totalCancelled) / totalAll * 100).toFixed(2) : "0.00";
    const completionRate = totalAll > 0 ? (totalCompleted / totalAll * 100).toFixed(2) : "0.00";

    const ratings = completedRides.map(r => r.driverRating).filter(Boolean) as number[];
    const avgRating = ratings.length > 0 ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(2) : "5.00";

    const totalEarnings = completedRides.reduce((sum, r) => sum + parseFloat(r.actualFare?.toString() || '0'), 0).toFixed(2);

    const peakHours: Record<string, number> = {};
    for (const ride of completedRides) {
      if (ride.startedAt) {
        const hour = new Date(ride.startedAt).getHours();
        peakHours[hour] = (peakHours[hour] || 0) + 1;
      }
    }

    const existing = await db.select().from(driverScorecard).where(eq(driverScorecard.driverId, driverId));
    const scorecardData = {
      totalRidesCompleted: totalCompleted,
      totalRidesCancelled: totalCancelled,
      acceptanceRate,
      completionRate,
      avgRating,
      totalEarnings,
      peakHoursWorked: peakHours,
      disputeCount: driverDisputes.length,
      sosCount: sosIncidents.length,
      lastUpdated: new Date(),
    };

    if (existing.length > 0) {
      const [updated] = await db.update(driverScorecard).set(scorecardData).where(eq(driverScorecard.driverId, driverId)).returning();
      return updated;
    }
    const [created] = await db.insert(driverScorecard).values({ driverId, ...scorecardData }).returning();
    return created;
  }

  async getDriverScorecard(driverId: string): Promise<DriverScorecardEntry | undefined> {
    const [scorecard] = await db.select().from(driverScorecard).where(eq(driverScorecard.driverId, driverId));
    return scorecard;
  }

  async getAllDriverScorecards(): Promise<DriverScorecardEntry[]> {
    return db.select().from(driverScorecard).orderBy(desc(driverScorecard.avgRating));
  }

  async createSafetyAlert(data: { alertType: string; severity: string; targetUserId?: string; title: string; description?: string; data?: Record<string, any> }): Promise<SafetyAlert> {
    const [alert] = await db.insert(safetyAlerts).values(data).returning();
    return alert;
  }

  async getActiveSafetyAlerts(): Promise<SafetyAlert[]> {
    return db.select().from(safetyAlerts).where(eq(safetyAlerts.isResolved, false)).orderBy(desc(safetyAlerts.createdAt));
  }

  async resolveSafetyAlert(id: string, resolvedBy: string): Promise<SafetyAlert> {
    const [alert] = await db.update(safetyAlerts).set({ isResolved: true, resolvedBy, resolvedAt: new Date() }).where(eq(safetyAlerts.id, id)).returning();
    return alert;
  }

  async getConversionMetrics(startDate: Date, endDate: Date): Promise<{ searches: number; bookings: number; completions: number; conversionRate: number }> {
    const searchEvents = await db.select({ count: count() }).from(eventTracking).where(
      and(eq(eventTracking.eventType, "ride_search"), gte(eventTracking.createdAt, startDate), lte(eventTracking.createdAt, endDate))
    );
    const bookingEvents = await db.select({ count: count() }).from(eventTracking).where(
      and(eq(eventTracking.eventType, "ride_booked"), gte(eventTracking.createdAt, startDate), lte(eventTracking.createdAt, endDate))
    );
    const completionEvents = await db.select({ count: count() }).from(eventTracking).where(
      and(eq(eventTracking.eventType, "ride_completed"), gte(eventTracking.createdAt, startDate), lte(eventTracking.createdAt, endDate))
    );
    const searches = Number(searchEvents[0]?.count || 0);
    const bookings = Number(bookingEvents[0]?.count || 0);
    const completions = Number(completionEvents[0]?.count || 0);
    return { searches, bookings, completions, conversionRate: searches > 0 ? (completions / searches * 100) : 0 };
  }

  async getDriverOptimalHours(driverId: string): Promise<{ hour: number; dayOfWeek: number; avgRides: number; avgEarnings: number }[]> {
    const completedRides = await db.select().from(rides).where(and(eq(rides.driverId, driverId), eq(rides.status, "completed")));
    const hourlyData: Record<string, { rides: number; earnings: number; weeks: Set<string> }> = {};

    for (const ride of completedRides) {
      if (!ride.startedAt) continue;
      const d = new Date(ride.startedAt);
      const key = `${d.getDay()}-${d.getHours()}`;
      const weekKey = `${d.getFullYear()}-W${Math.ceil(d.getDate() / 7)}`;
      if (!hourlyData[key]) hourlyData[key] = { rides: 0, earnings: 0, weeks: new Set() };
      hourlyData[key].rides += 1;
      hourlyData[key].earnings += parseFloat(ride.actualFare?.toString() || '0');
      hourlyData[key].weeks.add(weekKey);
    }

    return Object.entries(hourlyData).map(([key, data]) => {
      const [dayOfWeek, hour] = key.split('-').map(Number);
      const numWeeks = Math.max(data.weeks.size, 1);
      return { hour, dayOfWeek, avgRides: data.rides / numWeeks, avgEarnings: data.earnings / numWeeks };
    }).sort((a, b) => b.avgEarnings - a.avgEarnings);
  }

  // ── Ride groups ──────────────────────────────────────────────────────────────

  async createCircuit(data: InsertCircuit): Promise<Circuit> {
    const [circuit] = await db.insert(circuits).values(data).returning();
    return circuit;
  }

  async getCircuit(id: string): Promise<Circuit | undefined> {
    const [circuit] = await db.select().from(circuits).where(eq(circuits.id, id));
    return circuit;
  }

  async listCircuits(opts?: { includeInactive?: boolean }): Promise<Circuit[]> {
    const rows = opts?.includeInactive
      ? await db.select().from(circuits)
      : await db.select().from(circuits).where(eq(circuits.isActive, true));
    // Timetable order: day of week, then departure time.
    return rows.sort(
      (a, b) =>
        a.dayOfWeek - b.dayOfWeek ||
        a.departureHour - b.departureHour ||
        a.departureMinute - b.departureMinute,
    );
  }

  async updateCircuit(id: string, updates: Partial<InsertCircuit>): Promise<Circuit> {
    const [circuit] = await db
      .update(circuits)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(circuits.id, id))
      .returning();
    return circuit;
  }

  async getCircuitRunGroup(circuitId: string, scheduledAt: Date): Promise<RideGroup | undefined> {
    const [group] = await db
      .select()
      .from(rideGroups)
      .where(and(eq(rideGroups.circuitId, circuitId), eq(rideGroups.scheduledAt, scheduledAt)));
    return group;
  }

  async updateUserProfile(userId: string, updates: Partial<{ firstName: string; lastName: string; phone: string; emergencyContact: string }>): Promise<User> {
    const [user] = await db
      .update(users)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return user;
  }

  async getUpcomingCircuitRunGroups(): Promise<RideGroup[]> {
    return db
      .select()
      .from(rideGroups)
      .where(
        and(
          eq(rideGroups.groupType, "circuit"),
          gt(rideGroups.scheduledAt, sql`now()`),
        ),
      )
      .orderBy(asc(rideGroups.scheduledAt));
  }

  async getAdminUserIds(): Promise<string[]> {
    const rows = await db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.isAdmin, true), eq(users.isSuperAdmin, true)));
    return rows.map((r) => r.id);
  }

  // Admins with a usable email, for out-of-band alerts (e.g. SOS) that must
  // reach on-call staff even when no admin dashboard tab is open.
  async getAdminEmailRecipients(): Promise<{ email: string; firstName: string | null }[]> {
    const rows = await db
      .select({ email: users.email, firstName: users.firstName })
      .from(users)
      .where(
        and(
          or(eq(users.isAdmin, true), eq(users.isSuperAdmin, true)),
          isNotNull(users.email),
        ),
      );
    return rows
      .filter((r): r is { email: string; firstName: string | null } => !!r.email)
      .map((r) => ({ email: r.email, firstName: r.firstName }));
  }

  async assignDriverToCircuitRun(groupId: string, driverId: string): Promise<{ group: RideGroup; rides: Ride[] } | null> {
    // Guard against double-claim: the UPDATE only wins if driver_id is
    // still NULL; a second claimer gets zero rows back.
    const [group] = await db
      .update(rideGroups)
      .set({ driverId })
      .where(and(eq(rideGroups.id, groupId), isNull(rideGroups.driverId)))
      .returning();
    if (!group) return null;

    const updatedRides = await db
      .update(rides)
      .set({ driverId, updatedAt: new Date() })
      // Only a seat still waiting for a driver (Work #11539): a rider who
      // cancelled keeps the group id and has no driver, and so did any ride
      // that is over. Without this the driver was put on a ride that no
      // longer stands and its rider was told "a driver claimed your ride".
      // The same condition claimScheduledRide puts on a single ride.
      .where(and(eq(rides.groupId, groupId), isNull(rides.driverId), eq(rides.status, "pending")))
      .returning();
    return { group, rides: updatedRides };
  }

  /** Mode 4 — assign driver to every seat; lock group so no more joiners after accept. */
  async assignDriverToSharedScheduleGroup(
    groupId: string,
    driverId: string,
  ): Promise<{ group: RideGroup; rides: Ride[] } | null> {
    // One transaction: a group with no seat left standing is not claimed at
    // all (the group claim is rolled back), so a driver is never left holding
    // a group of cancelled rides.
    return db.transaction(async (tx) => {
      const [group] = await tx
        .update(rideGroups)
        .set({ driverId, status: "active" })
        .where(
          and(
            eq(rideGroups.id, groupId),
            eq(rideGroups.groupType, "shared_schedule"),
            isNull(rideGroups.driverId),
          ),
        )
        .returning();
      if (!group) return null;

      const updatedRides = await tx
        .update(rides)
        .set({ driverId, updatedAt: new Date() })
        // Only a seat still waiting for a driver (Work #11539): a rider who
        // cancelled keeps the group id and has no driver, and so did any ride
        // that is over. Without this the driver was put on a ride that no
        // longer stands and its rider was told "a driver claimed your ride".
        // The same condition claimScheduledRide puts on a single ride.
        .where(and(eq(rides.groupId, groupId), isNull(rides.driverId), eq(rides.status, "pending")))
        .returning();
      if (updatedRides.length === 0) throw new Error("This ride is no longer available.");
      return { group, rides: updatedRides };
    });
  }

  /**
   * Mode 4 joiner flow — atomically reserves one seat before the joiner's
   * ride row is created, so two riders racing to grab the last seat can't
   * both win (the UPDATE only matches while filled_slots < max_slots; a
   * losing racer gets no row back). Mirrors the assignDriverTo* claim
   * pattern above rather than the old read-then-write increment.
   */
  async claimScheduleSlot(groupId: string): Promise<RideGroup | null> {
    const [group] = await db
      .update(rideGroups)
      .set({ filledSlots: sql`${rideGroups.filledSlots} + 1` })
      .where(
        and(
          eq(rideGroups.id, groupId),
          eq(rideGroups.status, "open"),
          sql`${rideGroups.filledSlots} < ${rideGroups.maxSlots}`,
        ),
      )
      .returning();
    return group ?? null;
  }

  /**
   * Published coworker groups a nearby worker could still join: open
   * visibility, still accepting, seats left, departure ahead (and within a
   * week — stale groups aren't worth listing).
   */
  async getOpenSharedGroups(): Promise<RideGroup[]> {
    const now = new Date();
    const weekOut = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    return await db
      .select()
      .from(rideGroups)
      .where(
        and(
          eq(rideGroups.groupType, "shared_schedule"),
          eq(rideGroups.visibility, "open"),
          eq(rideGroups.status, "open"),
          sql`${rideGroups.filledSlots} < ${rideGroups.maxSlots}`,
          gt(rideGroups.scheduledAt, now),
          lt(rideGroups.scheduledAt, weekOut),
        ),
      )
      .orderBy(asc(rideGroups.scheduledAt));
  }

  /** Compensating action for claimScheduleSlot when ride creation fails after the claim succeeds. */
  async releaseScheduleSlot(groupId: string): Promise<void> {
    await db
      .update(rideGroups)
      .set({ filledSlots: sql`GREATEST(0, ${rideGroups.filledSlots} - 1)` })
      .where(eq(rideGroups.id, groupId));
  }

  async createStoredObject(data: InsertStoredObject): Promise<StoredObject> {
    const [obj] = await db.insert(storedObjects).values(data).returning();
    return obj;
  }

  async getStoredObject(id: string): Promise<StoredObject | undefined> {
    const [obj] = await db.select().from(storedObjects).where(eq(storedObjects.id, id));
    return obj;
  }

  async createRideGroup(data: InsertRideGroup): Promise<RideGroup> {
    const [group] = await db.insert(rideGroups).values(data).returning();
    return group;
  }

  async getRideGroupByCode(code: string): Promise<RideGroup | undefined> {
    const [group] = await db.select().from(rideGroups).where(eq(rideGroups.scheduleCode, code));
    return group;
  }

  async getRideGroupById(id: string): Promise<RideGroup | undefined> {
    const [group] = await db.select().from(rideGroups).where(eq(rideGroups.id, id));
    return group;
  }

  async updateRideGroup(id: string, updates: Partial<RideGroup>): Promise<RideGroup> {
    const [group] = await db.update(rideGroups).set(updates).where(eq(rideGroups.id, id)).returning();
    return group;
  }

  async getRidesInGroup(groupId: string): Promise<Ride[]> {
    return await db.select().from(rides).where(eq(rides.groupId, groupId));
  }

  async applyGroupDiscount(groupId: string, discountPct: number): Promise<void> {
    const groupRides = await this.getRidesInGroup(groupId);
    const multiplier = (100 - discountPct) / 100;
    await Promise.all(
      groupRides.map(async (ride) => {
        const original = parseFloat(ride.estimatedFare || "0");
        const discounted = original * multiplier;
        const discount = original - discounted;
        await db.update(rides).set({
          originalFare: original.toFixed(2),
          estimatedFare: discounted.toFixed(2),
          groupDiscountAmount: discount.toFixed(2),
          updatedAt: new Date(),
        }).where(eq(rides.id, ride.id));
      })
    );
    await db.update(rideGroups).set({ discountActive: true }).where(eq(rideGroups.id, groupId));
  }

  async getActiveGroupRides(groupId: string): Promise<Ride[]> {
    return db
      .select()
      .from(rides)
      .where(and(eq(rides.groupId, groupId), sql`${rides.status} NOT IN ('completed', 'cancelled', 'no_show')`));
  }

  async revertGroupDiscount(groupId: string): Promise<string[]> {
    const active = await this.getActiveGroupRides(groupId);
    const reverted: string[] = [];
    for (const ride of active) {
      const original = parseFloat(ride.originalFare || "0");
      if (ride.status !== "pending" || original <= 0) continue;
      await db.update(rides).set({
        estimatedFare: original.toFixed(2),
        groupDiscountAmount: "0.00",
        updatedAt: new Date(),
      }).where(eq(rides.id, ride.id));
      reverted.push(ride.id);
    }
    await db.update(rideGroups).set({ discountActive: false }).where(eq(rideGroups.id, groupId));
    return reverted;
  }

  async setFreeCancelUntil(rideId: string, until: Date | null): Promise<void> {
    await db.update(rides).set({ freeCancelUntil: until, updatedAt: new Date() }).where(eq(rides.id, rideId));
  }

  async upsertDemandForecast(data: {
    gridLat: string;
    gridLng: string;
    hourOfDay: number;
    dayOfWeek: number;
    forecastDate: Date;
    predictedRides: number;
    confidence: number;
  }): Promise<DemandForecast> {
    const dayStart = new Date(data.forecastDate);
    dayStart.setHours(0, 0, 0, 0);
    const existing = await db
      .select()
      .from(demandForecasts)
      .where(
        and(
          eq(demandForecasts.gridLat, data.gridLat),
          eq(demandForecasts.gridLng, data.gridLng),
          eq(demandForecasts.hourOfDay, data.hourOfDay),
          eq(demandForecasts.dayOfWeek, data.dayOfWeek),
          eq(demandForecasts.forecastDate, dayStart),
        ),
      );
    if (existing[0]) {
      const [updated] = await db
        .update(demandForecasts)
        .set({
          predictedRides: data.predictedRides,
          confidence: data.confidence.toFixed(2),
          lastUpdated: new Date(),
        })
        .where(eq(demandForecasts.id, existing[0].id))
        .returning();
      return updated;
    }
    const [created] = await db
      .insert(demandForecasts)
      .values({
        gridLat: data.gridLat,
        gridLng: data.gridLng,
        hourOfDay: data.hourOfDay,
        dayOfWeek: data.dayOfWeek,
        forecastDate: dayStart,
        predictedRides: data.predictedRides,
        confidence: data.confidence.toFixed(2),
      })
      .returning();
    return created;
  }

  async getDemandForecasts(hourOfDay?: number, dayOfWeek?: number): Promise<DemandForecast[]> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const conditions = [gte(demandForecasts.forecastDate, today)];
    if (hourOfDay !== undefined) conditions.push(eq(demandForecasts.hourOfDay, hourOfDay));
    if (dayOfWeek !== undefined) conditions.push(eq(demandForecasts.dayOfWeek, dayOfWeek));
    return db
      .select()
      .from(demandForecasts)
      .where(and(...conditions))
      .orderBy(desc(demandForecasts.predictedRides));
  }

  async getCommunityBonusPool(): Promise<CommunityBonusPool> {
    const [row] = await db.select().from(communityBonusPool).where(eq(communityBonusPool.id, "default"));
    if (row) return row;
    const [created] = await db
      .insert(communityBonusPool)
      .values({ id: "default", balance: "0.00" })
      .returning();
    return created;
  }

  async fundCommunityBonusPool(amount: number): Promise<CommunityBonusPool> {
    const pool = await this.getCommunityBonusPool();
    const balance = parseFloat(pool.balance ?? "0") + amount;
    const [updated] = await db
      .update(communityBonusPool)
      .set({ balance: balance.toFixed(2), updatedAt: new Date() })
      .where(eq(communityBonusPool.id, "default"))
      .returning();
    return updated;
  }

  async tryDeductCommunityBonusPool(amount: number): Promise<boolean> {
    if (!Number.isFinite(amount) || amount <= 0) return false;
    // Atomic compare-and-set: only deduct if the row's balance still meets
    // the requirement. Postgres's UPDATE with a value-based WHERE serializes
    // through MVCC + row locking, so two concurrent callers can never both
    // succeed when there's only enough for one. Previously this was a
    // read-then-write race that let dispatch + admin allocations
    // double-spend the pool.
    // Note: balance/total_allocated are DECIMAL columns — an earlier version
    // cast the new value to ::text, which Postgres rejects (42804) the first
    // time this ever runs. Keep everything numeric.
    const result = await db.execute(sql`
      UPDATE community_bonus_pool
      SET balance = balance - ${amount},
          total_allocated = total_allocated + ${amount},
          updated_at = NOW()
      WHERE id = 'default'
        AND balance >= ${amount}
      RETURNING id
    `);
    return (result.rowCount ?? 0) > 0;
  }

  async sumAutoCreditByReporterSince(reporterId: string, since: Date): Promise<number> {
    // We log auto-credit on disputes by setting refundedAmount on the ride
    // and resolution text mentioning 'Auto-resolved by Support Agent'. The
    // cumulative cap reads back via the disputes table — each auto-resolved
    // row's matched ride.refundedAmount is the per-dispute credit.
    const rows = await db
      .select({
        rideId: disputes.rideId,
        resolution: disputes.resolution,
        updatedAt: disputes.updatedAt,
      })
      .from(disputes)
      .where(
        and(
          eq(disputes.reporterId, reporterId),
          eq(disputes.status, "resolved"),
          gte(disputes.updatedAt, since),
        ),
      );
    let total = 0;
    for (const row of rows) {
      if (!row.resolution?.includes("Auto-resolved by Support Agent")) continue;
      // Extract "$X.XX" from "Auto-resolved by Support Agent: $7.50 PG Card credit"
      const match = row.resolution.match(/\$(\d+(?:\.\d{1,2})?)/);
      if (match) total += parseFloat(match[1]);
    }
    return total;
  }

  async deductCommunityBonusPool(amount: number): Promise<CommunityBonusPool> {
    const pool = await this.getCommunityBonusPool();
    const balance = Math.max(0, parseFloat(pool.balance ?? "0") - amount);
    const allocated = parseFloat(pool.totalAllocated ?? "0") + amount;
    const [updated] = await db
      .update(communityBonusPool)
      .set({
        balance: balance.toFixed(2),
        totalAllocated: allocated.toFixed(2),
        updatedAt: new Date(),
      })
      .where(eq(communityBonusPool.id, "default"))
      .returning();
    return updated;
  }

  async createBonusAllocation(data: {
    driverId: string;
    rideId?: string;
    amount: string;
    reason?: string;
    zoneLabel?: string;
  }): Promise<BonusAllocation> {
    const [row] = await db.insert(bonusAllocations).values(data).returning();
    return row;
  }

  async getBonusAllocations(driverId?: string): Promise<BonusAllocation[]> {
    if (driverId) {
      return db
        .select()
        .from(bonusAllocations)
        .where(eq(bonusAllocations.driverId, driverId))
        .orderBy(desc(bonusAllocations.createdAt));
    }
    return db.select().from(bonusAllocations).orderBy(desc(bonusAllocations.createdAt));
  }

  async getRecurringRideSchedules(userId: string): Promise<RecurringRideSchedule[]> {
    return db
      .select()
      .from(recurringRideSchedules)
      .where(and(eq(recurringRideSchedules.userId, userId), eq(recurringRideSchedules.isActive, true)));
  }

  async getRecurringRideScheduleById(id: string): Promise<RecurringRideSchedule | undefined> {
    const [row] = await db.select().from(recurringRideSchedules).where(eq(recurringRideSchedules.id, id));
    return row;
  }

  async deactivateRecurringRideSchedule(userId: string, id: string): Promise<boolean> {
    const result = await db
      .update(recurringRideSchedules)
      .set({ isActive: false })
      .where(and(eq(recurringRideSchedules.id, id), eq(recurringRideSchedules.userId, userId)))
      .returning({ id: recurringRideSchedules.id });
    return result.length > 0;
  }

  async upsertRecurringRideSchedule(data: {
    userId: string;
    templateId?: string;
    label: string;
    pickup?: { lat: number; lng: number; address: string };
    destination: { lat: number; lng: number; address: string };
    dayOfWeek: number;
    preferredHour?: number;
    preferredMinute?: number;
    rideKind?: string;
    circuitId?: string | null;
    options?: Record<string, unknown>;
  }): Promise<RecurringRideSchedule> {
    const existing = await db
      .select()
      .from(recurringRideSchedules)
      .where(
        and(
          eq(recurringRideSchedules.userId, data.userId),
          eq(recurringRideSchedules.label, data.label),
        ),
      );
    if (existing[0]) {
      const [updated] = await db
        .update(recurringRideSchedules)
        .set({
          templateId: data.templateId,
          pickup: data.pickup,
          destination: data.destination,
          dayOfWeek: data.dayOfWeek,
          preferredHour: data.preferredHour ?? 9,
          preferredMinute: data.preferredMinute ?? 0,
          rideKind: data.rideKind ?? "solo_schedule",
          circuitId: data.circuitId ?? null,
          options: data.options ?? {},
          isActive: true,
        })
        .where(eq(recurringRideSchedules.id, existing[0].id))
        .returning();
      return updated;
    }
    const [created] = await db.insert(recurringRideSchedules).values(data).returning();
    return created;
  }

  async getDueRecurringSchedules(): Promise<RecurringRideSchedule[]> {
    const now = new Date();
    const day = now.getDay();
    const hour = now.getHours();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const rows = await db
      .select()
      .from(recurringRideSchedules)
      .where(
        and(
          eq(recurringRideSchedules.isActive, true),
          eq(recurringRideSchedules.dayOfWeek, day),
        ),
      );
    return rows.filter((r) => {
      if (Math.abs((r.preferredHour ?? 9) - hour) > 2) return false;
      if (!r.lastPromptAt) return true;
      return new Date(r.lastPromptAt) < weekAgo;
    });
  }

  async markRecurringSchedulePrompted(id: string): Promise<void> {
    await db
      .update(recurringRideSchedules)
      .set({ lastPromptAt: new Date() })
      .where(eq(recurringRideSchedules.id, id));
  }

  // ── Standing weekly ride plans ──────────────────────────────────────────

  async createWeeklyRidePlan(data: InsertWeeklyRidePlan): Promise<WeeklyRidePlan> {
    const [row] = await db.insert(weeklyRidePlans).values(data).returning();
    return row;
  }

  async getWeeklyRidePlans(riderId: string): Promise<WeeklyRidePlan[]> {
    return db
      .select()
      .from(weeklyRidePlans)
      .where(and(eq(weeklyRidePlans.riderId, riderId), eq(weeklyRidePlans.isActive, true)))
      .orderBy(asc(weeklyRidePlans.departureHour), asc(weeklyRidePlans.departureMinute));
  }

  async getWeeklyRidePlanById(id: string): Promise<WeeklyRidePlan | undefined> {
    const [row] = await db.select().from(weeklyRidePlans).where(eq(weeklyRidePlans.id, id));
    return row;
  }

  async getActiveWeeklyRidePlans(): Promise<WeeklyRidePlan[]> {
    return db.select().from(weeklyRidePlans).where(eq(weeklyRidePlans.isActive, true));
  }

  async updateWeeklyRidePlan(id: string, patch: Partial<InsertWeeklyRidePlan>): Promise<void> {
    await db.update(weeklyRidePlans).set({ ...patch, updatedAt: new Date() }).where(eq(weeklyRidePlans.id, id));
  }

  async getPlanRideDepartures(planId: string): Promise<Date[]> {
    const rows = await db
      .select({ scheduledAt: rides.scheduledAt })
      .from(rides)
      .where(eq(rides.planId, planId));
    return rows.map((r) => r.scheduledAt).filter((d): d is Date => d instanceof Date);
  }

  async getUpcomingPlanRides(planId: string) {
    return db
      .select({ id: rides.id, scheduledAt: rides.scheduledAt, status: rides.status, driverId: rides.driverId })
      .from(rides)
      .where(and(
        eq(rides.planId, planId),
        gt(rides.scheduledAt, sql`now()`),
        sql`${rides.status} IN ('pending', 'accepted')`,
      ))
      .orderBy(asc(rides.scheduledAt));
  }

  async pauseWeeklyRidePlan(riderId: string, id: string, reason: string) {
    const [plan] = await db
      .update(weeklyRidePlans)
      .set({ isActive: false, pausedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(weeklyRidePlans.id, id), eq(weeklyRidePlans.riderId, riderId), eq(weeklyRidePlans.isActive, true)))
      .returning({ id: weeklyRidePlans.id });
    if (!plan) return { found: false, cancelledRideIds: [], keptRideIds: [] };
    // Rides still 'pending' (nobody has confirmed them) are simply withdrawn.
    // A ride a driver has already accepted stays on the rider's Upcoming list
    // so they can cancel it themselves under the normal rules — a driver who
    // planned their day around it deserves the notice that path sends.
    const cancelled = await db
      .update(rides)
      .set({
        status: "cancelled",
        cancellationReason: reason,
        cancelledBy: riderId,
        cancelledByRole: "rider",
        updatedAt: new Date(),
      })
      .where(and(eq(rides.planId, id), eq(rides.status, "pending"), gt(rides.scheduledAt, sql`now()`)))
      .returning({ id: rides.id });
    const kept = await db
      .select({ id: rides.id })
      .from(rides)
      .where(and(eq(rides.planId, id), eq(rides.status, "accepted"), gt(rides.scheduledAt, sql`now()`)));
    return { found: true, cancelledRideIds: cancelled.map((r) => r.id), keptRideIds: kept.map((r) => r.id) };
  }

  async getDisputeById(disputeId: string): Promise<Dispute | undefined> {
    const [row] = await db.select().from(disputes).where(eq(disputes.id, disputeId));
    return row;
  }

  async createAgentActionProposal(data: {
    agent: string;
    action: string;
    userId?: string;
    rideId?: string;
    reasoning?: string;
    payload?: Record<string, unknown>;
  }): Promise<AgentActionProposal> {
    const [row] = await db.insert(agentActionProposals).values(data).returning();
    return row;
  }

  async getAgentActionProposal(id: string): Promise<AgentActionProposal | undefined> {
    const [row] = await db.select().from(agentActionProposals).where(eq(agentActionProposals.id, id));
    return row;
  }

  async getPendingAgentActionProposals(limit = 50): Promise<AgentActionProposal[]> {
    return db
      .select()
      .from(agentActionProposals)
      .where(eq(agentActionProposals.status, "pending"))
      .orderBy(desc(agentActionProposals.proposedAt))
      .limit(limit);
  }

  async updateAgentActionProposal(
    id: string,
    updates: { status: string; reviewedBy?: string; reviewNote?: string },
  ): Promise<AgentActionProposal> {
    const [row] = await db
      .update(agentActionProposals)
      .set({
        status: updates.status,
        reviewedBy: updates.reviewedBy,
        reviewNote: updates.reviewNote,
        reviewedAt: new Date(),
      })
      .where(eq(agentActionProposals.id, id))
      .returning();
    return row;
  }

  async upsertComplianceRecord(data: {
    driverId: string;
    recordType: string;
    status: string;
    expiresAt?: Date;
    taxCompliancePath?: string;
    metadata?: Record<string, unknown>;
  }): Promise<ComplianceRecord> {
    const existing = await db
      .select()
      .from(complianceRecords)
      .where(
        and(
          eq(complianceRecords.driverId, data.driverId),
          eq(complianceRecords.recordType, data.recordType),
        ),
      );
    if (existing[0]) {
      const [updated] = await db
        .update(complianceRecords)
        .set({
          status: data.status,
          expiresAt: data.expiresAt,
          taxCompliancePath: data.taxCompliancePath,
          metadata: data.metadata,
          updatedAt: new Date(),
        })
        .where(eq(complianceRecords.id, existing[0].id))
        .returning();
      return updated;
    }
    const [created] = await db.insert(complianceRecords).values(data).returning();
    return created;
  }

  async getComplianceRecords(driverId?: string): Promise<ComplianceRecord[]> {
    if (driverId) {
      return db.select().from(complianceRecords).where(eq(complianceRecords.driverId, driverId));
    }
    return db.select().from(complianceRecords).orderBy(desc(complianceRecords.updatedAt));
  }

  async createAnnouncement(data: {
    createdBy: string;
    title: string;
    body: string;
    audience: string;
    targetUserIds?: string[] | null;
    urgent: boolean;
    emailAlso: boolean;
    recipientCount: number;
  }): Promise<Announcement> {
    const [row] = await db
      .insert(announcements)
      .values({
        createdBy: data.createdBy,
        title: data.title,
        body: data.body,
        audience: data.audience,
        targetUserIds: data.targetUserIds ?? null,
        urgent: data.urgent,
        emailAlso: data.emailAlso,
        recipientCount: data.recipientCount,
      })
      .returning();
    return row;
  }

  async getRecentAnnouncements(limit = 50): Promise<Announcement[]> {
    return db.select().from(announcements).orderBy(desc(announcements.createdAt)).limit(limit);
  }

  async isPhoneOptedOut(phone: string): Promise<boolean> {
    const [row] = await db.select().from(smsOptOuts).where(eq(smsOptOuts.phone, phone));
    return Boolean(row);
  }

  async recordSmsOptOut(phone: string, source = "stop_keyword"): Promise<void> {
    await db
      .insert(smsOptOuts)
      .values({ phone, source })
      .onConflictDoUpdate({
        target: smsOptOuts.phone,
        set: { optedOutAt: new Date(), source },
      });
  }

  async clearSmsOptOut(phone: string): Promise<void> {
    await db.delete(smsOptOuts).where(eq(smsOptOuts.phone, phone));
  }

  async getOrCreateSmsBookingSession(phone: string): Promise<SmsBookingSession> {
    const [existing] = await db
      .select()
      .from(smsBookingSessions)
      .where(eq(smsBookingSessions.phone, phone));
    if (existing) return existing;
    const [created] = await db.insert(smsBookingSessions).values({ phone }).returning();
    return created;
  }

  async updateSmsBookingSession(
    phone: string,
    updates: Partial<{ state: string; context: Record<string, unknown>; activeRideId: string | null; userId: string }>,
  ): Promise<SmsBookingSession> {
    const session = await this.getOrCreateSmsBookingSession(phone);
    const [updated] = await db
      .update(smsBookingSessions)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(smsBookingSessions.id, session.id))
      .returning();
    return updated;
  }

  async getUserRidePreferences(userId: string): Promise<UserRidePreferences> {
    const [row] = await db
      .select()
      .from(userRidePreferences)
      .where(eq(userRidePreferences.userId, userId));
    if (row) return row;
    const [created] = await db
      .insert(userRidePreferences)
      .values({ userId })
      .returning();
    return created;
  }

  async setUserRidePreferences(
    userId: string,
    prefs: Partial<{ calmRideMode: string; preferredLanguage: string; minimizeNotifications: boolean }>,
  ): Promise<UserRidePreferences> {
    const current = await this.getUserRidePreferences(userId);
    const calmRideMode = prefs.calmRideMode ?? current.calmRideMode ?? "off";
    const minimize =
      prefs.minimizeNotifications ??
      current.minimizeNotifications ??
      (calmRideMode !== "off");
    const [updated] = await db
      .update(userRidePreferences)
      .set({
        calmRideMode,
        preferredLanguage: prefs.preferredLanguage ?? current.preferredLanguage ?? "en",
        minimizeNotifications: minimize,
        updatedAt: new Date(),
      })
      .where(eq(userRidePreferences.userId, userId))
      .returning();
    return updated;
  }

  async createL4ReadinessEvent(data: {
    rideId: string;
    driverId: string;
    eventType: string;
    waypointQuality?: string;
    speedMph?: string;
    metadata?: Record<string, unknown>;
  }): Promise<L4ReadinessEvent> {
    const [row] = await db.insert(l4ReadinessEvents).values(data).returning();
    return row;
  }

  async getL4ReadinessEvents(rideId?: string, limit = 100): Promise<L4ReadinessEvent[]> {
    if (rideId) {
      return db
        .select()
        .from(l4ReadinessEvents)
        .where(eq(l4ReadinessEvents.rideId, rideId))
        .orderBy(desc(l4ReadinessEvents.createdAt))
        .limit(limit);
    }
    return db
      .select()
      .from(l4ReadinessEvents)
      .orderBy(desc(l4ReadinessEvents.createdAt))
      .limit(limit);
  }

  async upsertCertificateProvenance(data: {
    certificateId: string;
    contentHash: string;
    algorithm: string;
    payloadVersion?: string;
    onChainTxId?: string;
  }): Promise<CertificateProvenance> {
    const existing = await this.getCertificateProvenance(data.certificateId);
    if (existing) {
      const [updated] = await db
        .update(certificateProvenance)
        .set({
          contentHash: data.contentHash,
          algorithm: data.algorithm,
          payloadVersion: data.payloadVersion ?? existing.payloadVersion,
          onChainTxId: data.onChainTxId ?? existing.onChainTxId,
        })
        .where(eq(certificateProvenance.certificateId, data.certificateId))
        .returning();
      return updated;
    }
    const [created] = await db.insert(certificateProvenance).values(data).returning();
    return created;
  }

  async getCertificateProvenance(certificateId: string): Promise<CertificateProvenance | undefined> {
    const [row] = await db
      .select()
      .from(certificateProvenance)
      .where(eq(certificateProvenance.certificateId, certificateId));
    return row;
  }

  async replaceTransitFeedCache(alerts: Array<{
    agency: string;
    externalId?: string;
    alertType: string;
    title: string;
    summary?: string;
    severity?: string;
    rawPayload?: Record<string, unknown>;
    expiresAt?: Date;
  }>): Promise<void> {
    await db.delete(transitFeedCache);
    if (alerts.length === 0) return;
    await db.insert(transitFeedCache).values(
      alerts.map((a) => ({
        agency: a.agency,
        externalId: a.externalId,
        alertType: a.alertType,
        title: a.title,
        summary: a.summary,
        severity: a.severity ?? "info",
        rawPayload: a.rawPayload,
        expiresAt: a.expiresAt,
        fetchedAt: new Date(),
      })),
    );
  }

  async getActiveTransitAlerts(agency?: string): Promise<TransitFeedEntry[]> {
    const now = new Date();
    const conditions = [or(isNull(transitFeedCache.expiresAt), gt(transitFeedCache.expiresAt, now))];
    if (agency) conditions.push(eq(transitFeedCache.agency, agency));
    return db
      .select()
      .from(transitFeedCache)
      .where(and(...conditions))
      .orderBy(desc(transitFeedCache.fetchedAt));
  }

  async updateVehicleEvStatus(
    vehicleId: string,
    driverProfileId: string,
    isEv: boolean,
    fuelType = "ev",
  ): Promise<Vehicle> {
    const [updated] = await db
      .update(vehicles)
      .set({
        isEv,
        fuelType: isEv ? fuelType : "gas",
        updatedAt: new Date(),
      })
      .where(and(eq(vehicles.id, vehicleId), eq(vehicles.driverProfileId, driverProfileId)))
      .returning();
    if (!updated) throw new Error("Vehicle not found");
    return updated;
  }

  async updateVehicleType(
    vehicleId: string,
    driverProfileId: string,
    vehicleType: string,
  ): Promise<Vehicle> {
    const [updated] = await db
      .update(vehicles)
      .set({
        vehicleType,
        updatedAt: new Date(),
      })
      .where(and(eq(vehicles.id, vehicleId), eq(vehicles.driverProfileId, driverProfileId)))
      .returning();
    if (!updated) throw new Error("Vehicle not found");
    return updated;
  }

  async getEvDrivers(): Promise<Array<{
    driverId: string;
    driverProfileId: string;
    vehicleId: string;
    make: string;
    model: string;
    fuelType: string | null;
  }>> {
    const rows = await db
      .select({
        driverId: driverProfiles.userId,
        driverProfileId: driverProfiles.id,
        vehicleId: vehicles.id,
        make: vehicles.make,
        model: vehicles.model,
        fuelType: vehicles.fuelType,
      })
      .from(vehicles)
      .innerJoin(driverProfiles, eq(vehicles.driverProfileId, driverProfiles.id))
      .where(and(eq(vehicles.isEv, true), eq(driverProfiles.approvalStatus, "approved")));
    return rows;
  }
}

export const storage = new DatabaseStorage();
