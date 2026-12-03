/**
 * GTFS-Realtime `tripUpdates` decoder — a minimal, dependency-free protobuf
 * reader for exactly the fields the STB stop sheet needs.
 *
 * ── Why hand-rolled instead of a protobuf runtime ───────────────────────────
 * The feed is a `FeedMessage` with dozens of fields we never read. A generated
 * runtime costs a schema pipeline and a bundle-sized dependency for what is
 * really four nested messages; decoding happens ONCE per 20 s inside the BFF,
 * so a ~100-line reader is both smaller and easier to audit than the
 * alternative. Nothing here is exported to the mobile bundle: the client only
 * ever sees the JSON projection the BFF builds from this result.
 *
 * ── Totality is the contract ───────────────────────────────────────────────
 * The upstream is a third-party feed that can be truncated mid-body, served
 * from a proxy that injected HTML, or changed. `decodeGtfsRtTripUpdates`
 * therefore NEVER throws: any structural violation returns `null`, which the
 * route maps to `state: "unavailable"` instead of a 500. Every read is bounds
 * checked against the buffer, every length is validated before it is used, and
 * recursion depth is bounded by the schema shape, not by the input.
 *
 * ── Field map (gtfs-realtime.proto) ────────────────────────────────────────
 *   FeedMessage       1 header · 2 entity(repeated)
 *   FeedEntity        1 id · 2 trip_update · 3 vehicle · 4 alert
 *   TripUpdate        1 trip · 2 stop_time_update(repeated)
 *   TripDescriptor    1 trip_id · 5 route_id
 *   StopTimeUpdate    1 stop_sequence · 2 arrival · 3 departure · 4 stop_id
 *   StopTimeEvent     1 delay(int32) · 2 time(int64)
 *
 * ── The TPBI layout is NOT the textbook one ────────────────────────────────
 * Measured on the live feed (2026-10-30, 456 943 B): 1 250 entities, each
 * carrying its TripUpdate in FeedEntity field **3** — the slot the spec
 * reserves for `vehicle` — never in field 2. The same provider puts its
 * vehicle positions in field 4 of `vehiclePositions`. A decoder that only
 * accepts field 2 therefore parses the whole feed and reports zero trips,
 * which is exactly how the delay gap survived this long.
 *
 * So both slots are decoded as TripUpdate candidates and each candidate must
 * pass a structural check (a trip id plus at least one usable stop-time
 * update) before it is kept. That check is what stops a real VehiclePosition,
 * whose `position` sub-message shares field 2 with `stop_time_update`, from
 * being misread as a prediction.
 *
 * The live feed publishes `arrival.time` but NO `delay` (measured: 15 745
 * arrival times, 0 delays). `delay` is decoded anyway because the schema
 * allows it, and stays `null` when absent — a missing delay is "no
 * prediction", which is NOT the same statement as `0` ("on time").
 */

/** Wire types from the protobuf encoding spec. */
const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LENGTH_DELIMITED = 2;
const WIRE_FIXED32 = 5;

/** Guards a pathological varint: 10 bytes is the maximum for a 64-bit value. */
const MAX_VARINT_BYTES = 10;

export interface GtfsRtStopTimeEvent {
  /** Absolute epoch SECONDS the vehicle is predicted to reach the stop. */
  readonly time: number | null;
  /** Signed offset vs the timetable, in seconds. Negative means early. */
  readonly delay: number | null;
}

export interface GtfsRtStopTimeUpdate {
  /** GTFS `stop_id` — the join key for a stop sheet. Null when unpublished. */
  readonly stopId: string | null;
  readonly stopSequence: number | null;
  readonly arrival: GtfsRtStopTimeEvent | null;
  readonly departure: GtfsRtStopTimeEvent | null;
}

export interface GtfsRtTripUpdate {
  readonly tripId: string | null;
  readonly routeId: string | null;
  readonly stopTimeUpdates: readonly GtfsRtStopTimeUpdate[];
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

  /** Read a base-128 varint as a BigInt so int64 fields never lose precision. */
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

  /** Read a tag and split it into field number + wire type. */
  tag(): { field: number; wire: number } {
    const raw = this.varint();
    const wire = Number(raw & 0x07n);
    const field = Number(raw >> 3n);
    if (field <= 0) throw new MalformedFeedError("field number 0 is invalid");
    return { field, wire };
  }

  /** Read a length prefix and return a Reader scoped to exactly that payload. */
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

  /** The unread remainder — used to read a string field's whole payload. */
  rest(): Uint8Array {
    return this.bytes.subarray(this.offset, this.end);
  }

  /** Skip one field of any supported wire type (unknown fields are common). */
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

/** int32 fields arrive sign-extended to 64 bits, so narrow back to 32. */
function asInt32(value: bigint): number {
  return Number(BigInt.asIntN(32, value));
}

/** int64 epoch seconds — always inside the safe-integer range in practice. */
function asInt64(value: bigint): number {
  return Number(BigInt.asIntN(64, value));
}

function asUint32(value: bigint): number {
  return Number(BigInt.asUintN(32, value));
}

function parseStopTimeEvent(reader: Reader): GtfsRtStopTimeEvent {
  let time: number | null = null;
  let delay: number | null = null;
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 1 && wire === WIRE_VARINT) {
      delay = asInt32(reader.varint());
    } else if (field === 2 && wire === WIRE_VARINT) {
      time = asInt64(reader.varint());
    } else {
      reader.skip(wire);
    }
  }
  return { time, delay };
}

function parseStopTimeUpdate(reader: Reader): GtfsRtStopTimeUpdate {
  let stopSequence: number | null = null;
  let stopId: string | null = null;
  let arrival: GtfsRtStopTimeEvent | null = null;
  let departure: GtfsRtStopTimeEvent | null = null;
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 1 && wire === WIRE_VARINT) {
      stopSequence = asUint32(reader.varint());
    } else if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
      arrival = parseStopTimeEvent(reader.delimited());
    } else if (field === 3 && wire === WIRE_LENGTH_DELIMITED) {
      departure = parseStopTimeEvent(reader.delimited());
    } else if (field === 4 && wire === WIRE_LENGTH_DELIMITED) {
      stopId = utf8(reader.delimited().rest());
    } else {
      reader.skip(wire);
    }
  }
  return { stopId, stopSequence, arrival, departure };
}

function parseTripDescriptor(reader: Reader): { tripId: string | null; routeId: string | null } {
  let tripId: string | null = null;
  let routeId: string | null = null;
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 1 && wire === WIRE_LENGTH_DELIMITED) {
      tripId = utf8(reader.delimited().rest());
    } else if (field === 5 && wire === WIRE_LENGTH_DELIMITED) {
      routeId = utf8(reader.delimited().rest());
    } else {
      reader.skip(wire);
    }
  }
  return { tripId, routeId };
}

function parseTripUpdate(reader: Reader): GtfsRtTripUpdate {
  let tripId: string | null = null;
  let routeId: string | null = null;
  const stopTimeUpdates: GtfsRtStopTimeUpdate[] = [];
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 1 && wire === WIRE_LENGTH_DELIMITED) {
      const trip = parseTripDescriptor(reader.delimited());
      tripId = trip.tripId;
      routeId = trip.routeId;
    } else if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
      stopTimeUpdates.push(parseStopTimeUpdate(reader.delimited()));
    } else {
      reader.skip(wire);
    }
  }
  return { tripId, routeId, stopTimeUpdates };
}

/** A stop-time update is usable only if it names a stop AND states an event. */
function isUsableStopTimeUpdate(update: GtfsRtStopTimeUpdate): boolean {
  const namesStop = update.stopId !== null || update.stopSequence !== null;
  const statesEvent =
    update.arrival?.time != null ||
    update.arrival?.delay != null ||
    update.departure?.time != null ||
    update.departure?.delay != null;
  return namesStop && statesEvent;
}

/**
 * Structural check that separates a real TripUpdate from a VehiclePosition or
 * alert occupying the same entity slot: it must name a trip and predict at
 * least one stop. Without this, decoding field 3 blindly would turn vehicle
 * GPS payloads into nonsense arrivals.
 */
function asUsableTripUpdate(candidate: GtfsRtTripUpdate): GtfsRtTripUpdate | null {
  if (candidate.tripId === null) return null;
  const usable = candidate.stopTimeUpdates.filter(isUsableStopTimeUpdate);
  if (usable.length === 0) return null;
  return { tripId: candidate.tripId, routeId: candidate.routeId, stopTimeUpdates: usable };
}

/**
 * Decode a GTFS-RT `FeedMessage` body into the trip updates it carries.
 *
 * Returns `null` for any malformed body (truncated, wrong wire type, invalid
 * length) and an empty array for a valid feed with no trip updates — the two
 * are different answers and the route reports them differently.
 */
export function decodeGtfsRtTripUpdates(bytes: Uint8Array): GtfsRtTripUpdate[] | null {
  const tripUpdates: GtfsRtTripUpdate[] = [];
  try {
    const reader = new Reader(bytes);
    while (!reader.done) {
      const { field, wire } = reader.tag();
      // Only FeedMessage.entity (2) can carry a trip update; header and the
      // vehicle/alert entities are skipped by the generic field skipper.
      if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
        const entity = reader.delimited();
        while (!entity.done) {
          const inner = entity.tag();
          // Field 2 is the spec slot; field 3 is where TPBI actually puts it.
          if ((inner.field === 2 || inner.field === 3) && inner.wire === WIRE_LENGTH_DELIMITED) {
            const candidate = asUsableTripUpdate(parseTripUpdate(entity.delimited()));
            if (candidate !== null) tripUpdates.push(candidate);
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
  return tripUpdates;
}
