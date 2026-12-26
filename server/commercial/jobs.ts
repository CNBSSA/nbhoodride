/**
 * Commercial jobs — booking for a client, and listing what an organization
 * has booked.
 *
 * A job is a normal row in `rides` (so drivers claim it from the same board,
 * the sweep pages on it, receipts and completion work unchanged) plus a
 * `commercial_jobs` row that says which organization it belongs to and what
 * it will be billed. The ride's rider is the requester: the member who
 * booked it (or the admin booking on the organization's behalf), so ride
 * updates reach the desk. The passenger is carried by name and phone, the
 * way "ride for a friend" already does.
 *
 * Slice 1 books scheduled jobs only; a facility books ahead, and the
 * ride-now matching engine stays untouched.
 */

import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import { db } from "../db";
import { commercialJobs, organizations, rides, users, type CommercialJob, type Ride } from "@shared/schema";
import { checkScheduleTime } from "@shared/schedulingPolicy";
import { estimateRoute } from "@shared/routeEstimate";
import { DEFAULT_VEHICLE_FARE_MULTIPLIERS, VEHICLE_TYPES } from "@shared/vehicleTypes";
import { isCategory, jobTotal } from "@shared/commercial";
import { bookingRefusal } from "@shared/orgApplication";
import { deliverySummary } from "./deliveries";
import { estimateFare, validateRideRequest, type Location } from "../rideWorkflowService";
import type { IStorage } from "../storage";
import { CommercialError, getOrganization } from "./organizations";
import { CASH_DISCONTINUED_MESSAGE, mayCreateWithPaymentMethod } from "@shared/paymentMethods";

export interface BookJobInput {
  /** A parcel: written with the job in one transaction, so a job never exists without its parcel (post-implementation audit, 2026-09-17). */
  delivery?: {
    parcelSize: string; handover: string;
    pickupContact: { name: string; phone?: string | null; note?: string | null };
    dropContact: { name: string; phone?: string | null; note?: string | null };
    windowStart: Date; windowEnd: Date;
    recipientApproval?: string; recipientApprovalToken?: string | null; recipientFee?: string | null;
  };
  organizationId: string;
  /** The user the ride belongs to on the rider side. */
  requesterId: string;
  passengerName: string;
  passengerPhone?: string | null;
  pickup: Location;
  destination: Location;
  scheduledAt: string | Date;
  vehicleType?: string | null;
  notes?: string | null;
  poNumber?: string | null;
  /** Booked from a standing order: one job per order, service date and leg. */
  standing?: { orderId: string; serviceDate?: string | null; leg: "out" | "return" };
  /** A will-call return: the outbound job it belongs to. */
  returnOf?: string;
  /** Will-call returns are dispatched minutes out, not the usual 3 hours. */
  allowShortLead?: boolean;
  /** Deliveries carry their own tariff (shared/deliveries.ts), not the ride one. */
  fareOverride?: number;
}

export interface BookedJob {
  ride: Ride;
  job: CommercialJob;
  pickupCounty: string | null;
}

const isLocation = (v: any): v is Location =>
  !!v && Number.isFinite(v.lat) && Number.isFinite(v.lng) && typeof v.address === "string" && v.address.trim().length > 0;

/** Same rate object bookJob quotes with — storage card plus default multipliers. */
export async function loadCommercialQuoteRates(storage: Pick<IStorage, "getPlatformRates">) {
  return {
    xlMultiplier: DEFAULT_VEHICLE_FARE_MULTIPLIERS.xl,
    suvMultiplier: DEFAULT_VEHICLE_FARE_MULTIPLIERS.suv,
    ...(await storage.getPlatformRates()),
  };
}

export async function bookJob(storage: IStorage, input: BookJobInput, now: Date = new Date()): Promise<BookedJob> {
  const org = await getOrganization(input.organizationId);
  if (!org) throw new CommercialError("Organization not found.", 404);
  // A fleet supplies cars and drivers; it never books (shared/fleet.ts).
  if (!isCategory(org.category)) throw new CommercialError("A fleet account does not book rides.", 409);
  if (org.status !== "active") throw new CommercialError(bookingRefusal(org.status), 409);

  const passengerName = String(input.passengerName ?? "").trim().slice(0, 120);
  if (!passengerName) throw new CommercialError("Who is riding? A passenger name is needed.");
  if (!isLocation(input.pickup) || !isLocation(input.destination)) throw new CommercialError("Pickup and destination need an address with coordinates.");
  if (!input.scheduledAt) throw new CommercialError("Commercial jobs are booked ahead: a pickup time is needed.");
  if (!input.allowShortLead) {
    const schedule = checkScheduleTime(input.scheduledAt, now);
    if (!schedule.valid) throw new CommercialError(schedule.error ?? "That pickup time is not allowed.");
  } else if (new Date(input.scheduledAt).getTime() < now.getTime() - 60_000) {
    throw new CommercialError("That pickup time has already passed.");
  }
  const vehicleType = (input.vehicleType ?? "standard").toString();
  if (!(VEHICLE_TYPES as readonly string[]).includes(vehicleType)) throw new CommercialError("Vehicle type must be standard, xl, suv or wheelchair.");

  const validation = await validateRideRequest(input.requesterId, input.pickup, input.destination);
  if (!validation.valid) throw new CommercialError(validation.error ?? "That trip cannot be booked.");

  const rates = await loadCommercialQuoteRates(storage);
  const route = estimateRoute([input.pickup, input.destination]);
  const miles = route.miles > 0 ? route.miles : (validation.distanceMiles ?? 0);
  const minutes = route.minutes > 0 ? route.minutes : (validation.durationMinutes ?? 0);
  const quote = estimateFare(miles, minutes, { rates, vehicleType });

  const fare = input.fareOverride !== undefined && Number.isFinite(input.fareOverride) && input.fareOverride > 0
    ? Number(input.fareOverride)
    : quote.total;

  // The ride and its job are one write or none. Two separate inserts left a
  // window where the second could fail and an invoice ride would exist with
  // no job — never billed, and with no category it would look like an
  // ordinary ride to every driver (daily audit, #380). storage.createRide
  // is a bare insert, so nothing is lost by doing it inside the transaction.
  // This insert is the one place a ride is written without going through
  // storage.createRide (it must share the job's transaction), so the rule it
  // would have applied is applied here: cash is not taken (2026-09-18). The
  // value checked is the value written, so the two cannot drift apart if a
  // later change makes the method something a caller chooses.
  const paymentMethod = "invoice";
  if (!mayCreateWithPaymentMethod(paymentMethod)) throw new CommercialError(CASH_DISCONTINUED_MESSAGE, 400);
  const { ride, job } = await db.transaction(async (tx) => {
  const [ride] = await tx.insert(rides).values({
    riderId: input.requesterId,
    pickupLocation: input.pickup,
    destinationLocation: input.destination,
    estimatedFare: fare.toFixed(2),
    paymentMethod,
    status: "pending",
    scheduledAt: new Date(input.scheduledAt),
    pickupCounty: validation.pickupCounty ?? null,
    distance: miles.toFixed(2),
    duration: Math.round(minutes),
    requestedVehicleType: vehicleType,
    vehicleFareMultiplier: ((quote as any).vehicleMultiplier ?? 1).toFixed(2),
    rideType: "commercial",
    bookedForFriend: true,
    passengerName,
    passengerPhone: input.passengerPhone ? String(input.passengerPhone).trim().slice(0, 40) : null,
    pickupInstructions: input.notes ? String(input.notes).trim().slice(0, 500) : null,
  } as any).returning();

  const [job] = await tx.insert(commercialJobs).values({
    rideId: ride.id,
    organizationId: org.id,
    requesterId: input.requesterId,
    category: org.category,
    facilityFee: org.facilityFee,
    poNumber: input.poNumber ? String(input.poNumber).trim().slice(0, 60) : null,
    notes: input.notes ? String(input.notes).trim().slice(0, 2000) : null,
    standingOrderId: input.standing?.orderId ?? null,
    serviceDate: input.standing?.serviceDate ?? null,
    leg: input.standing?.leg ?? (input.returnOf ? "return" : "out"),
    returnOf: input.returnOf ?? null,
    ...(input.delivery ? {
      parcelSize: input.delivery.parcelSize, handover: input.delivery.handover,
      pickupContact: input.delivery.pickupContact, dropContact: input.delivery.dropContact,
      windowStart: input.delivery.windowStart, windowEnd: input.delivery.windowEnd,
      recipientApproval: input.delivery.recipientApproval ?? "none", recipientApprovalToken: input.delivery.recipientApprovalToken ?? null, recipientFee: input.delivery.recipientFee ?? null,
    } : {}),
  }).returning();
  return { ride, job };
  });

  return { ride, job, pickupCounty: validation.pickupCounty ?? null };
}

export interface JobRow {
  id: string;
  jobNumber: number;
  rideId: string;
  organizationId: string;
  category: string;
  status: string;
  scheduledAt: Date | null;
  createdAt: Date;
  completedAt: Date | null;
  passengerName: string | null;
  passengerPhone: string | null;
  pickup: { lat: number; lng: number; address: string };
  destination: { lat: number; lng: number; address: string };
  vehicleType: string | null;
  estimatedFare: string | null;
  actualFare: string | null;
  facilityFee: string;
  waitFee: string;
  cancellationFee: string;
  poNumber: string | null;
  notes: string | null;
  driverName: string | null;
  proof: Record<string, unknown> | null;
  /** person | reception | unattended for a parcel; null for a ride. */
  handover: string | null;
  /** For a parcel: what was sent and to whom, so the desk can send it again. */
  parcel: { parcelSize: string; handover: string; pickupContact: unknown; dropContact: unknown } | null;
  /** The recipient's answer to the delivery fee, when the shop asked (shared/recipientApproval.ts). */
  recipientApproval: string;
  recipientApprovalToken: string | null;
  recipientFee: string | null;
  /** For a delivery: what it is, who takes it and the window, in one line. */
  delivery: string | null;
  standingOrderId: string | null;
  serviceDate: string | null;
  leg: string;
  returnOf: string | null;
  waitMinutes: number;
  /** What the organization is billed for it in its current state. */
  total: number;
}

export interface ListJobsOptions {
  from?: Date;
  to?: Date;
  limit?: number;
}

/** An organization's jobs, newest service time first. Always scoped by organization. */
export async function listJobs(organizationId: string, opts: ListJobsOptions = {}): Promise<JobRow[]> {
  const conds = [eq(commercialJobs.organizationId, organizationId)];
  const serviceAt = sql`COALESCE(${rides.scheduledAt}, ${rides.createdAt})`;
  if (opts.from) conds.push(gte(serviceAt, opts.from));
  if (opts.to) conds.push(lt(serviceAt, opts.to));
  const rows = await db
    .select({ job: commercialJobs, ride: rides, driverFirst: users.firstName, driverLast: users.lastName })
    .from(commercialJobs)
    .innerJoin(rides, eq(rides.id, commercialJobs.rideId))
    .leftJoin(users, eq(users.id, rides.driverId))
    .where(and(...conds))
    .orderBy(desc(serviceAt))
    .limit(Math.min(Math.max(opts.limit ?? 200, 1), 1000));
  return rows.map(({ job, ride, driverFirst, driverLast }) => {
    const cancellationFee = Number(job.cancellationFee) > 0 ? job.cancellationFee : (ride.cancellationFee ?? "0.00");
    const status = ride.status ?? "pending";
    return {
      id: job.id,
      jobNumber: job.jobNumber,
      rideId: ride.id,
      organizationId: job.organizationId,
      category: job.category,
      status,
      scheduledAt: ride.scheduledAt,
      createdAt: ride.createdAt ?? job.createdAt,
      completedAt: ride.completedAt,
      passengerName: ride.passengerName,
      passengerPhone: ride.passengerPhone,
      pickup: ride.pickupLocation,
      destination: ride.destinationLocation,
      vehicleType: ride.requestedVehicleType,
      estimatedFare: ride.estimatedFare,
      actualFare: ride.actualFare,
      facilityFee: job.facilityFee,
      waitFee: job.waitFee,
      cancellationFee,
      poNumber: job.poNumber,
      notes: job.notes,
      driverName: driverFirst ? `${driverFirst} ${(driverLast ?? "").charAt(0)}${driverLast ? "." : ""}`.trim() : null,
      proof: (job.proof ?? null) as Record<string, unknown> | null,
      handover: job.parcelSize ? (job.handover ?? "person") : null,
      parcel: job.parcelSize ? { parcelSize: job.parcelSize, handover: job.handover ?? "person", pickupContact: job.pickupContact ?? null, dropContact: job.dropContact ?? null } : null,
      recipientApproval: job.recipientApproval ?? "none",
      recipientApprovalToken: (job.recipientApproval === "awaiting" || job.recipientApproval === "declined") && ride.status === "pending" ? job.recipientApprovalToken ?? null : null,
      recipientFee: job.recipientFee ?? null,
      delivery: deliverySummary(job),
      standingOrderId: job.standingOrderId,
      serviceDate: job.serviceDate,
      leg: job.leg,
      returnOf: job.returnOf,
      waitMinutes: job.waitMinutes,
      total: jobTotal(status, { fare: ride.actualFare ?? ride.estimatedFare, facilityFee: job.facilityFee, waitFee: job.waitFee, cancellationFee }),
    };
  });
}

/** The job id and organization behind a ride, for routes that hold only a ride. */
export async function commercialJobForRide(rideId: string): Promise<{ jobId: string; organizationId: string } | null> {
  const [row] = await db.select({ jobId: commercialJobs.id, organizationId: commercialJobs.organizationId })
    .from(commercialJobs).where(eq(commercialJobs.rideId, rideId));
  return row ?? null;
}

/**
 * For paging and notifications: which organization a ride belongs to, if any.
 * Carries the facility's own contact so an operator handling an SOS can ring
 * them in the same breath as reading the alert, rather than going to look the
 * number up while a passenger is in trouble.
 */
export async function jobForRide(rideId: string): Promise<
  { organizationName: string; jobNumber: number; category: string; contactName: string | null; contactPhone: string | null } | null
> {
  const [row] = await db
    .select({
      organizationName: organizations.name,
      jobNumber: commercialJobs.jobNumber,
      category: commercialJobs.category,
      contactName: organizations.contactName,
      contactPhone: organizations.contactPhone,
    })
    .from(commercialJobs)
    .innerJoin(organizations, eq(organizations.id, commercialJobs.organizationId))
    .where(eq(commercialJobs.rideId, rideId));
  return row ?? null;
}
