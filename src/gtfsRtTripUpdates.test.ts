/**
 * GTFS-RT tripUpdates decoder — fixture tests.
 *
 * The fixture bytes are hand-built here, field by field, so the test does not
 * depend on a protobuf library or on the live TPBI feed: a decoder that only
 * works on a captured blob is not proven to read the wire format. Each helper
 * below writes exactly one wire construct (varint field, length-delimited
 * field) so a wrong field number or a wrong wire type fails the assertion.
 *
 * The malformed cases are the contract that matters at the BFF boundary: the
 * upstream is a third-party feed, so a truncated body, a bogus wire type or
 * random bytes must yield `null`, never an exception that takes the route down.
 */
import { describe, expect, it } from "vitest";
import { decodeGtfsRtTripUpdates } from "./gtfsRtTripUpdates";

// ─── minimal protobuf writer (test-only) ──────────────────────────────────────

function varint(value: number): number[] {
  const out: number[] = [];
  let remaining = BigInt(value);
  // Negative int32/int64 are encoded as their two's-complement 64-bit value.
  if (remaining < 0n) remaining = BigInt.asUintN(64, remaining);
  while (remaining > 0x7fn) {
    out.push(Number((remaining & 0x7fn) | 0x80n));
    remaining >>= 7n;
  }
  out.push(Number(remaining));
  return out;
}

function tag(fieldNumber: number, wireType: number): number[] {
  return varint((fieldNumber << 3) | wireType);
}

/** `field` as a varint (wire type 0). */
function uintField(fieldNumber: number, value: number): number[] {
  return [...tag(fieldNumber, 0), ...varint(value)];
}

/** `field` as a length-delimited payload (wire type 2). */
function bytesField(fieldNumber: number, payload: number[]): number[] {
  return [...tag(fieldNumber, 2), ...varint(payload.length), ...payload];
}

function stringField(fieldNumber: number, value: string): number[] {
  return bytesField(fieldNumber, [...new TextEncoder().encode(value)]);
}

function concat(...parts: number[][]): number[] {
  return parts.flat();
}

// ─── GTFS-RT field numbers used by the fixture ────────────────────────────────

const FEED_ENTITY = 2;
const ENTITY_TRIP_UPDATE = 2;
const TRIP_UPDATE_TRIP = 1;
const TRIP_UPDATE_STOP_TIME_UPDATE = 2;
const TRIP_DESCRIPTOR_TRIP_ID = 1;
const TRIP_DESCRIPTOR_ROUTE_ID = 5;
const STOP_TIME_UPDATE_STOP_SEQUENCE = 1;
const STOP_TIME_UPDATE_ARRIVAL = 2;
const STOP_TIME_UPDATE_STOP_ID = 4;
const STOP_TIME_EVENT_DELAY = 1;
const STOP_TIME_EVENT_TIME = 2;

/** One `StopTimeUpdate` with an arrival event. */
function stopTimeUpdate(options: {
  stopSequence: number;
  stopId?: string;
  time?: number;
  delay?: number;
}): number[] {
  const arrival = concat(
    options.delay === undefined ? [] : uintField(STOP_TIME_EVENT_DELAY, options.delay),
    options.time === undefined ? [] : uintField(STOP_TIME_EVENT_TIME, options.time),
  );
  return concat(
    uintField(STOP_TIME_UPDATE_STOP_SEQUENCE, options.stopSequence),
    arrival.length === 0 ? [] : bytesField(STOP_TIME_UPDATE_ARRIVAL, arrival),
    options.stopId === undefined ? [] : stringField(STOP_TIME_UPDATE_STOP_ID, options.stopId),
  );
}

/** One `FeedEntity` carrying a `TripUpdate`. */
function tripUpdateEntity(options: {
  tripId: string;
  routeId?: string;
  stopTimeUpdates: number[][];
  /** FeedEntity slot: 2 per the spec, 3 in the live TPBI feed. */
  slot?: number;
}): number[] {
  const trip = concat(
    stringField(TRIP_DESCRIPTOR_TRIP_ID, options.tripId),
    options.routeId === undefined ? [] : stringField(TRIP_DESCRIPTOR_ROUTE_ID, options.routeId),
  );
  const tripUpdate = concat(
    bytesField(TRIP_UPDATE_TRIP, trip),
    ...options.stopTimeUpdates.map((update) => bytesField(TRIP_UPDATE_STOP_TIME_UPDATE, update)),
  );
  return bytesField(FEED_ENTITY, bytesField(options.slot ?? ENTITY_TRIP_UPDATE, tripUpdate));
}

const TRIP_ONE = tripUpdateEntity({
  tripId: "trip-73-1",
  routeId: "1013",
  stopTimeUpdates: [
    stopTimeUpdate({ stopSequence: 5, stopId: "3322", time: 1_700_000_000, delay: 480 }),
    stopTimeUpdate({ stopSequence: 6, stopId: "3323", time: 1_700_000_120, delay: -180 }),
  ],
});

const TRIP_TWO = tripUpdateEntity({
  tripId: "trip-116-1",
  routeId: "1020",
  stopTimeUpdates: [stopTimeUpdate({ stopSequence: 3, stopId: "3322", time: 1_700_000_060 })],
});

function feed(...entities: number[][]): Uint8Array {
  return new Uint8Array(concat(...entities));
}

// ─── tests ────────────────────────────────────────────────────────────────────

describe("decodeGtfsRtTripUpdates — well-formed feed", () => {
  it("reads tripId, routeId and every stop-time update", () => {
    const decoded = decodeGtfsRtTripUpdates(feed(TRIP_ONE));
    expect(decoded).not.toBeNull();
    expect(decoded).toHaveLength(1);
    expect(decoded?.[0]?.tripId).toBe("trip-73-1");
    expect(decoded?.[0]?.routeId).toBe("1013");
    expect(decoded?.[0]?.stopTimeUpdates).toHaveLength(2);
  });

  it("reads stopSequence, stopId, arrival time and delay per update", () => {
    const update = decodeGtfsRtTripUpdates(feed(TRIP_ONE))?.[0]?.stopTimeUpdates[0];
    expect(update?.stopSequence).toBe(5);
    expect(update?.stopId).toBe("3322");
    expect(update?.arrival?.time).toBe(1_700_000_000);
    expect(update?.arrival?.delay).toBe(480);
  });

  it("keeps a negative delay (an early vehicle) negative", () => {
    const update = decodeGtfsRtTripUpdates(feed(TRIP_ONE))?.[0]?.stopTimeUpdates[1];
    expect(update?.arrival?.delay).toBe(-180);
  });

  it("decodes every entity in a multi-trip feed, in wire order", () => {
    const decoded = decodeGtfsRtTripUpdates(feed(TRIP_ONE, TRIP_TWO));
    expect(decoded?.map((trip) => trip.tripId)).toEqual(["trip-73-1", "trip-116-1"]);
    // An absent delay is null, never 0 — "no prediction" is not "on time".
    expect(decoded?.[1]?.stopTimeUpdates[0]?.arrival?.delay).toBeNull();
  });

  it("treats an empty body as an empty feed rather than a failure", () => {
    expect(decodeGtfsRtTripUpdates(new Uint8Array())).toEqual([]);
  });
});

describe("decodeGtfsRtTripUpdates — the live TPBI entity layout", () => {
  // The live feed carries TripUpdate in FeedEntity field 3, not the spec's 2.
  it("decodes a trip update delivered in FeedEntity field 3", () => {
    const decoded = decodeGtfsRtTripUpdates(
      feed(
        tripUpdateEntity({
          tripId: "TRIP_LV_150_0_124",
          routeId: "150",
          slot: 3,
          stopTimeUpdates: [
            stopTimeUpdate({ stopSequence: 0, stopId: "6725", time: 1_793_376_720 }),
          ],
        }),
      ),
    );
    expect(decoded?.map((trip) => trip.tripId)).toEqual(["TRIP_LV_150_0_124"]);
    expect(decoded?.[0]?.routeId).toBe("150");
    expect(decoded?.[0]?.stopTimeUpdates[0]?.stopId).toBe("6725");
    expect(decoded?.[0]?.stopTimeUpdates[0]?.arrival?.time).toBe(1_793_376_720);
    // The live feed publishes no delay; it must stay null, never 0.
    expect(decoded?.[0]?.stopTimeUpdates[0]?.arrival?.delay).toBeNull();
  });

  it("does not misread a VehiclePosition in that slot as a prediction", () => {
    // VehiclePosition shares field 2 with stop_time_update: a decoder that
    // trusts the slot would emit a bogus arrival from GPS floats.
    const vehiclePosition = concat(
      bytesField(1, stringField(1, "TRIP_LV_150_0_124")), // trip.trip_id
      bytesField(2, concat(uintField(1, 0), uintField(2, 0))), // position lat/lng
      uintField(5, 1_793_376_700), // timestamp
    );
    const decoded = decodeGtfsRtTripUpdates(feed(bytesField(FEED_ENTITY, vehiclePosition)));
    expect(decoded).toEqual([]);
  });

  it("drops stop-time updates that name no stop or state no event", () => {
    const decoded = decodeGtfsRtTripUpdates(
      feed(tripUpdateEntity({ tripId: "trip-empty", stopTimeUpdates: [uintField(1, 9)] })),
    );
    expect(decoded).toEqual([]);
  });
});

describe("decodeGtfsRtTripUpdates — malformed input", () => {
  const malformed: Array<[string, Uint8Array]> = [
    ["a truncated length-delimited field", new Uint8Array([0x12, 0x40, 0x0a, 0x02])],
    ["a truncated varint", new Uint8Array([0x10, 0xff, 0xff, 0xff])],
    ["an unsupported wire type", new Uint8Array([0x13, 0x01, 0x02, 0x03])],
    ["a length longer than the buffer", new Uint8Array([0x12, 0xff, 0x7f])],
    ["random bytes", new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00, 0x7f])],
  ];

  for (const [name, bytes] of malformed) {
    it(`returns null for ${name}`, () => {
      expect(decodeGtfsRtTripUpdates(bytes)).toBeNull();
    });
  }

  it("never throws on arbitrary byte sequences", () => {
    // Deterministic sweep: a decoder that throws on any prefix of a real feed
    // would turn a partial upstream read into a 500 at the BFF boundary.
    const full = feed(TRIP_ONE, TRIP_TWO);
    for (let length = 0; length < full.length; length += 1) {
      expect(() => decodeGtfsRtTripUpdates(full.slice(0, length))).not.toThrow();
    }
  });
});
