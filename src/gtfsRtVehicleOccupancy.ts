/**
 * GTFS-Realtime `vehiclePositions` occupancy decoder — a minimal,
 * dependency-free protobuf reader for per-vehicle crowding signals.
 *
 * ── Why hand-rolled ─────────────────────────────────────────────────────────
 * Same reasoning as `gtfsRtTripUpdates.ts` / `gtfsRtServiceAlerts.ts`: the feed
 * is decoded ONCE per cache window inside the BFF and only a JSON projection
 * ever reaches the client. No protobuf runtime is added for it.
 *
 * ── Totality is the contract ───────────────────────────────────────────────
 * `decodeGtfsRtVehicleOccupancy` NEVER throws: any structural violation returns
 * `null`, which the route maps to "no occupancy enrichment" instead of failing
 * the vehicles payload — positions still ship without a crowding signal.
 *
 * ── Field map (gtfs-realtime.proto) ────────────────────────────────────────
 *   FeedMessage        2 entity(repeated)
 *   FeedEntity         1 id · 4 vehicle
 *   VehiclePosition    1 trip · 2 position · 3 current_stop_sequence ·
 *                      4 current_status · 7 stop_id · 8 vehicle ·
 *                      9 occupancy_status · 10 occupancy_percentage ·
 *                      11 multi_carriage_details(rep)
 *   Position           1 latitude · 2 longitude · 3 bearing(float32) ·
 *                      4 odometer · 5 speed
 *   TripDescriptor     1 trip_id · 5 route_id · 6 direction_id
 *   VehicleDescriptor  1 id · 2 label · 3 license_plate
 *   CarriageDetails    3 occupancy_status · 5 carriage_sequence
 *
 * ── Measured on the live TPBI feed (2026-11-03, 70 358 B) ──────────────────
 * 640 vehicle entities, all in the spec slot `FeedEntity.vehicle` (field 4).
 * 290 carry `occupancy_status` with the full spec range observed (EMPTY,
 * MANY/FEW_SEATS_AVAILABLE, STANDING_ROOM_ONLY, CRUSHED_STANDING_ROOM_ONLY,
 * FULL); 52 vehicles carry `multi_carriage_details` (trams, up to 4 cars).
 * `occupancy_percentage` is NOT published today — decoded anyway, stays
 * `null` when absent. The join key to the mo-bi busData feed is the license
 * plate: all 300 overlapping plates agree on vehicle id 299/300 times, so the
 * plate is the reliable crossfeed key, not the per-feed vehicle id.
 *
 * Bearing re-probe (2026-11-03, 82 199 B, 744 entities): 736 carry a real
 * `position.bearing` float — the vehicle's own compass, a better arrow
 * signal than the route-chord heading the client otherwise derives.
 */

/** Wire types from the protobuf encoding spec. */
const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LENGTH_DELIMITED = 2;
const WIRE_FIXED32 = 5;

/** Guards a pathological varint: 10 bytes is the maximum for a 64-bit value. */
const MAX_VARINT_BYTES = 10;

export type VehicleStopStatus = "INCOMING_AT" | "STOPPED_AT" | "IN_TRANSIT_TO";

export interface GtfsRtVehicleOccupancy {
  /** `VehicleDescriptor.id`; null when unpublished. */
  readonly vehicleId: string | null;
  /** `VehicleDescriptor.label` (the fleet number on the side of the vehicle). */
  readonly label: string | null;
  /** `VehicleDescriptor.license_plate` — the busData join key. */
  readonly licensePlate: string | null;
  /** `trip.trip_id` (field 1); trimmed non-empty string, or null when unpublished. */
  readonly tripId: string | null;
  /** `trip.route_id`; null when unpublished. */
  readonly routeId: string | null;
  /**
   * `trip.direction_id` (field 6, 0 | 1) or derived from `tripId` token
   * (`TRIP_<svc>_<route>_<dir>_<seq>` / `PV<n>_<svc>_<route>_<dir>_<seq>`);
   * null when unpublished.
   */
  readonly directionId: 0 | 1 | null;
  /** `current_stop_sequence` (field 3, uint32); null when unpublished. */
  readonly currentStopSequence: number | null;
  /** `current_status` (field 4, VehicleStopStatus); null when unpublished or out-of-range. */
  readonly currentStatus: VehicleStopStatus | null;
  /** `stop_id` (field 7); trimmed non-empty string, or null when unpublished/blank. */
  readonly stopId: string | null;
  /**
   * `occupancy_status` enum value; null when the vehicle publishes none.
   * 0 (EMPTY) is a real reading, not an absence — keep the distinction.
   */
  readonly occupancyStatus: number | null;
  /** `occupancy_percentage`; null when unpublished (the live case today). */
  readonly occupancyPercentage: number | null;
  /**
   * `position.bearing` — degrees clockwise from true north; null when the
   * vehicle publishes none (8/744 measured live). Raw float, unnormalized.
   */
  readonly bearing: number | null;
  /** Per-carriage `occupancy_status` values in wire order (usually empty). */
  readonly carriageOccupancyStatuses: readonly number[];
}

/** Thrown internally on a structural violation; always caught at the boundary. */
class MalformedFeedError extends Error {}

/** A bounds-checked cursor over one length-delimited message body. */
class Reader {
  private offset = 0;

  constructor(
    private readonly bytes: Uint8Array,
    private readonly end: number = bytes.length,
  ) {}

  get done(): boolean {
    return this.offset >= this.end;
  }

  varint(): bigint {
    let result = 0n;
    let shift = 0n;
    for (let count = 0; count < MAX_VARINT_BYTES; count += 1) {
      if (this.offset >= this.end) throw new MalformedFeedError("truncated varint");
      const byte = this.bytes[this.offset] as number;
      this.offset += 1;
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7n;
    }
    throw new MalformedFeedError("varint exceeds 10 bytes");
  }

  tag(): { field: number; wire: number } {
    const raw = this.varint();
    const wire = Number(raw & 0x07n);
    const field = Number(raw >> 3n);
    if (field <= 0) throw new MalformedFeedError("field number 0 is invalid");
    return { field, wire };
  }

  delimited(): Reader {
    const length = this.varint();
    if (length > BigInt(this.end - this.offset)) {
      throw new MalformedFeedError("length exceeds remaining buffer");
    }
    const size = Number(length);
    const start = this.offset;
    this.offset += size;
    return new Reader(this.bytes.subarray(start, start + size));
  }

  /** IEEE-754 float32, little-endian — Position.bearing's wire shape. */
  float32(): number {
    if (this.end - this.offset < 4) throw new MalformedFeedError("truncated fixed32");
    const view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.offset, 4);
    const value = view.getFloat32(0, true);
    this.offset += 4;
    return value;
  }

  rest(): Uint8Array {
    return this.bytes.subarray(this.offset, this.end);
  }

  skip(wire: number): void {
    if (wire === WIRE_VARINT) {
      this.varint();
      return;
    }
    if (wire === WIRE_LENGTH_DELIMITED) {
      this.delimited();
      return;
    }
    const fixedSize = wire === WIRE_FIXED64 ? 8 : wire === WIRE_FIXED32 ? 4 : -1;
    if (fixedSize === -1) throw new MalformedFeedError(`unsupported wire type ${wire}`);
    if (this.end - this.offset < fixedSize) throw new MalformedFeedError("truncated fixed field");
    this.offset += fixedSize;
  }
}

function utf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function asInt32(value: bigint): number {
  return Number(BigInt.asIntN(32, value));
}

function asUint32(value: bigint): number {
  return Number(BigInt.asUintN(32, value));
}

function parseVehicleDescriptor(reader: Reader): {
  id: string | null;
  label: string | null;
  licensePlate: string | null;
} {
  let id: string | null = null;
  let label: string | null = null;
  let licensePlate: string | null = null;
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 1 && wire === WIRE_LENGTH_DELIMITED) {
      id = utf8(reader.delimited().rest());
    } else if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
      label = utf8(reader.delimited().rest());
    } else if (field === 3 && wire === WIRE_LENGTH_DELIMITED) {
      licensePlate = utf8(reader.delimited().rest());
    } else {
      reader.skip(wire);
    }
  }
  return { id, label, licensePlate };
}

function parsePosition(reader: Reader): { bearing: number | null } {
  let bearing: number | null = null;
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 3 && wire === WIRE_FIXED32) {
      bearing = reader.float32();
    } else {
      reader.skip(wire);
    }
  }
  return { bearing };
}

const TRIP_ID_DIRECTION_RE = /^(?:TRIP|PV\d+)_[^_]+_[^_]+_([01])_/;

function parseTripDescriptor(reader: Reader): {
  tripId: string | null;
  routeId: string | null;
  directionId: 0 | 1 | null;
} {
  let tripId: string | null = null;
  let routeId: string | null = null;
  let explicitDirectionId: 0 | 1 | null = null;
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 1 && wire === WIRE_LENGTH_DELIMITED) {
      const trimmed = utf8(reader.delimited().rest()).trim();
      tripId = trimmed.length > 0 ? trimmed : null;
    } else if (field === 5 && wire === WIRE_LENGTH_DELIMITED) {
      const trimmed = utf8(reader.delimited().rest()).trim();
      routeId = trimmed.length > 0 ? trimmed : null;
    } else if (field === 6 && wire === WIRE_VARINT) {
      const rawDir = asUint32(reader.varint());
      if (rawDir === 0 || rawDir === 1) {
        explicitDirectionId = rawDir;
      }
    } else {
      reader.skip(wire);
    }
  }
  let directionId: 0 | 1 | null = explicitDirectionId;
  if (directionId === null && tripId !== null) {
    const match = TRIP_ID_DIRECTION_RE.exec(tripId);
    if (match?.[1] === "0") directionId = 0;
    else if (match?.[1] === "1") directionId = 1;
  }
  return { tripId, routeId, directionId };
}

function parseCarriageOccupancy(reader: Reader): number | null {
  let occupancyStatus: number | null = null;
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 3 && wire === WIRE_VARINT) {
      occupancyStatus = asInt32(reader.varint());
    } else {
      reader.skip(wire);
    }
  }
  return occupancyStatus;
}

function parseVehiclePosition(reader: Reader): Omit<GtfsRtVehicleOccupancy, "vehicleId"> & {
  vehicleId: string | null;
} {
  let tripId: string | null = null;
  let routeId: string | null = null;
  let directionId: 0 | 1 | null = null;
  let vehicleId: string | null = null;
  let label: string | null = null;
  let licensePlate: string | null = null;
  let currentStopSequence: number | null = null;
  let currentStatus: VehicleStopStatus | null = null;
  let stopId: string | null = null;
  let occupancyStatus: number | null = null;
  let occupancyPercentage: number | null = null;
  let bearing: number | null = null;
  const carriageOccupancyStatuses: number[] = [];
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 1 && wire === WIRE_LENGTH_DELIMITED) {
      const trip = parseTripDescriptor(reader.delimited());
      tripId = trip.tripId;
      routeId = trip.routeId;
      directionId = trip.directionId;
    } else if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
      bearing = parsePosition(reader.delimited()).bearing;
    } else if (field === 3 && wire === WIRE_VARINT) {
      currentStopSequence = asUint32(reader.varint());
    } else if (field === 4 && wire === WIRE_VARINT) {
      currentStatus = vehicleStopStatusName(asInt32(reader.varint()));
    } else if (field === 7 && wire === WIRE_LENGTH_DELIMITED) {
      const trimmed = utf8(reader.delimited().rest()).trim();
      stopId = trimmed.length > 0 ? trimmed : null;
    } else if (field === 8 && wire === WIRE_LENGTH_DELIMITED) {
      const descriptor = parseVehicleDescriptor(reader.delimited());
      vehicleId = descriptor.id;
      label = descriptor.label;
      licensePlate = descriptor.licensePlate;
    } else if (field === 9 && wire === WIRE_VARINT) {
      occupancyStatus = asInt32(reader.varint());
    } else if (field === 10 && wire === WIRE_VARINT) {
      occupancyPercentage = asUint32(reader.varint());
    } else if (field === 11 && wire === WIRE_LENGTH_DELIMITED) {
      const status = parseCarriageOccupancy(reader.delimited());
      if (status !== null) carriageOccupancyStatuses.push(status);
    } else {
      reader.skip(wire);
    }
  }
  return {
    vehicleId,
    label,
    licensePlate,
    tripId,
    routeId,
    directionId,
    currentStopSequence,
    currentStatus,
    stopId,
    occupancyStatus,
    occupancyPercentage,
    bearing,
    carriageOccupancyStatuses,
  };
}

/**
 * Decode a GTFS-RT `vehiclePositions` FeedMessage into per-vehicle occupancy.
 *
 * Returns `null` for any malformed body and an empty array for a valid feed
 * with no vehicle entities — the route treats both as "no occupancy
 * enrichment", never as a failure of the vehicles payload itself.
 */
export function decodeGtfsRtVehicleOccupancy(bytes: Uint8Array): GtfsRtVehicleOccupancy[] | null {
  const vehicles: GtfsRtVehicleOccupancy[] = [];
  try {
    const reader = new Reader(bytes);
    while (!reader.done) {
      const { field, wire } = reader.tag();
      if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
        const entity = reader.delimited();
        while (!entity.done) {
          const inner = entity.tag();
          // Field 4 is the spec vehicle slot — the only one TPBI uses.
          if (inner.field === 4 && inner.wire === WIRE_LENGTH_DELIMITED) {
            vehicles.push(parseVehiclePosition(entity.delimited()));
          } else {
            entity.skip(inner.wire);
          }
        }
      } else {
        reader.skip(wire);
      }
    }
  } catch {
    return null;
  }
  return vehicles;
}

/**
 * Spec names for `occupancy_status` values (gtfs-realtime.proto,
 * VehiclePosition.OccupancyStatus). Out-of-range and absent values map to
 * null so a vendor extension can never masquerade as a known crowding claim.
 */
const OCCUPANCY_STATUS_NAMES: readonly string[] = [
  "EMPTY",
  "MANY_SEATS_AVAILABLE",
  "FEW_SEATS_AVAILABLE",
  "STANDING_ROOM_ONLY",
  "CRUSHED_STANDING_ROOM_ONLY",
  "FULL",
  "NOT_ACCEPTING_PASSENGERS",
  "NO_DATA_AVAILABLE",
  "NOT_BOARDABLE",
];

export function occupancyStatusName(status: number | null): string | null {
  if (status === null || status < 0 || status >= OCCUPANCY_STATUS_NAMES.length) return null;
  return OCCUPANCY_STATUS_NAMES[status] ?? null;
}

/**
 * Spec names for `current_status` values (gtfs-realtime.proto,
 * VehiclePosition.VehicleStopStatus: 0 = INCOMING_AT, 1 = STOPPED_AT,
 * 2 = IN_TRANSIT_TO). Out-of-range and absent values map to null.
 */
const VEHICLE_STOP_STATUS_NAMES: readonly VehicleStopStatus[] = [
  "INCOMING_AT",
  "STOPPED_AT",
  "IN_TRANSIT_TO",
];

export function vehicleStopStatusName(status: number | null): VehicleStopStatus | null {
  if (status === null || status < 0 || status >= VEHICLE_STOP_STATUS_NAMES.length) return null;
  return VEHICLE_STOP_STATUS_NAMES[status] ?? null;
}
