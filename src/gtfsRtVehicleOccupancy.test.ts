/**
 * GTFS-RT vehiclePositions occupancy decoder — fixture tests.
 *
 * Hand-built wire fixtures prove the decoder reads the format rather than one
 * captured blob. Field numbers follow gtfs-realtime.proto:
 *
 *   FeedMessage        2 entity(repeated)
 *   FeedEntity         1 id · 4 vehicle          (verified live on TPBI
 *                                               2026-11-03: 640 vehicles in
 *                                               field 4, 290 carrying
 *                                               occupancy_status)
 *   VehiclePosition    1 trip · 2 position · 8 vehicle(descriptor) ·
 *                      9 occupancy_status · 10 occupancy_percentage ·
 *                      11 multi_carriage_details(rep)
 *   TripDescriptor     5 route_id
 *   VehicleDescriptor  1 id · 2 label · 3 license_plate
 *   CarriageDetails    3 occupancy_status · 5 carriage_sequence
 *
 * Malformed input returns `null`, never an exception — same totality contract
 * as the tripUpdates decoder.
 */
import { describe, expect, it } from "vitest";
import {
  decodeGtfsRtVehicleOccupancy,
  occupancyStatusName,
  vehicleStopStatusName,
} from "./gtfsRtVehicleOccupancy";

// ─── minimal protobuf writer (test-only) ──────────────────────────────────────

function varint(value: number): number[] {
  const out: number[] = [];
  let remaining = BigInt(value);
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

function uintField(fieldNumber: number, value: number): number[] {
  return [...tag(fieldNumber, 0), ...varint(value)];
}

function bytesField(fieldNumber: number, payload: number[]): number[] {
  return [...tag(fieldNumber, 2), ...varint(payload.length), ...payload];
}

function stringField(fieldNumber: number, value: string): number[] {
  return bytesField(fieldNumber, [...new TextEncoder().encode(value)]);
}

function concat(...parts: number[][]): number[] {
  return parts.flat();
}

// ─── field numbers ────────────────────────────────────────────────────────────

const FEED_ENTITY = 2;
const ENTITY_ID = 1;
const ENTITY_VEHICLE = 4; // spec slot; verified live on TPBI
const VP_TRIP = 1;
const VP_POSITION = 2;
const VP_CURRENT_STOP_SEQUENCE = 3;
const VP_CURRENT_STATUS = 4;
const VP_STOP_ID = 7;
const VP_VEHICLE_DESCRIPTOR = 8;
const VP_OCCUPANCY_STATUS = 9;
const VP_OCCUPANCY_PERCENTAGE = 10;
const VP_CARRIAGE = 11;
const POSITION_BEARING = 3;
const TRIP_ID = 1;
const TRIP_ROUTE_ID = 5;
const TRIP_DIRECTION_ID = 6;
const DESCRIPTOR_ID = 1;
const DESCRIPTOR_LABEL = 2;
const DESCRIPTOR_LICENSE_PLATE = 3;
const CARRIAGE_OCCUPANCY_STATUS = 3;
const CARRIAGE_SEQUENCE = 5;

/** float32 (wire type 5), little-endian — Position.bearing's wire shape. */
function floatField(fieldNumber: number, value: number): number[] {
  const buffer = new ArrayBuffer(4);
  new DataView(buffer).setFloat32(0, value, true);
  return [...tag(fieldNumber, 5), ...Array.from(new Uint8Array(buffer))];
}

function vehicleEntity(options: {
  id?: string;
  tripId?: string;
  routeId?: string;
  directionId?: number;
  descriptor?: { id?: string; label?: string; licensePlate?: string };
  /** Position.bearing float — wrapped in a Position message (VP field 2). */
  bearing?: number;
  currentStopSequence?: number;
  currentStatus?: number;
  stopId?: string;
  occupancyStatus?: number;
  occupancyPercentage?: number;
  carriages?: Array<{ occupancyStatus?: number; sequence?: number }>;
  /** Extra VP field encodings appended verbatim — e.g. timestamp to skip. */
  extraFields?: number[];
}): number[] {
  const descriptor =
    options.descriptor === undefined
      ? []
      : bytesField(
          VP_VEHICLE_DESCRIPTOR,
          concat(
            options.descriptor.id === undefined
              ? []
              : stringField(DESCRIPTOR_ID, options.descriptor.id),
            options.descriptor.label === undefined
              ? []
              : stringField(DESCRIPTOR_LABEL, options.descriptor.label),
            options.descriptor.licensePlate === undefined
              ? []
              : stringField(DESCRIPTOR_LICENSE_PLATE, options.descriptor.licensePlate),
          ),
        );
  const tripPayload = concat(
    options.tripId === undefined ? [] : stringField(TRIP_ID, options.tripId),
    options.routeId === undefined ? [] : stringField(TRIP_ROUTE_ID, options.routeId),
    options.directionId === undefined ? [] : uintField(TRIP_DIRECTION_ID, options.directionId),
  );
  const vehicle = concat(
    tripPayload.length === 0 ? [] : bytesField(VP_TRIP, tripPayload),
    options.bearing === undefined
      ? []
      : bytesField(VP_POSITION, floatField(POSITION_BEARING, options.bearing)),
    options.currentStopSequence === undefined
      ? []
      : uintField(VP_CURRENT_STOP_SEQUENCE, options.currentStopSequence),
    options.currentStatus === undefined ? [] : uintField(VP_CURRENT_STATUS, options.currentStatus),
    options.stopId === undefined ? [] : stringField(VP_STOP_ID, options.stopId),
    descriptor,
    options.occupancyStatus === undefined
      ? []
      : uintField(VP_OCCUPANCY_STATUS, options.occupancyStatus),
    options.occupancyPercentage === undefined
      ? []
      : uintField(VP_OCCUPANCY_PERCENTAGE, options.occupancyPercentage),
    ...(options.carriages ?? []).map((carriage) =>
      bytesField(
        VP_CARRIAGE,
        concat(
          carriage.occupancyStatus === undefined
            ? []
            : uintField(CARRIAGE_OCCUPANCY_STATUS, carriage.occupancyStatus),
          carriage.sequence === undefined ? [] : uintField(CARRIAGE_SEQUENCE, carriage.sequence),
        ),
      ),
    ),
    options.extraFields ?? [],
  );
  return bytesField(
    FEED_ENTITY,
    concat(
      options.id === undefined ? [] : stringField(ENTITY_ID, options.id),
      bytesField(ENTITY_VEHICLE, vehicle),
    ),
  );
}

function feed(...entities: number[][]): Uint8Array {
  return new Uint8Array(concat(...entities));
}

// A mirror of a live PMB vehicle (entity 2327, 2026-11-03).
const VEHICLE_2327 = vehicleEntity({
  id: "2327",
  routeId: "121",
  descriptor: { id: "2327", label: "7004", licensePlate: "B-704-PMB" },
  occupancyStatus: 0,
  extraFields: uintField(5, 1_793_708_700), // timestamp — must be skipped
});

// A live multi-carriage vehicle (entity 2959, line 70, 4 carriages).
const TRAM_2959 = vehicleEntity({
  id: "2959",
  routeId: "70",
  descriptor: { id: "2959", label: "3874", licensePlate: "B15891" },
  occupancyStatus: 3,
  carriages: [
    { occupancyStatus: 3, sequence: 1 },
    { occupancyStatus: 3, sequence: 2 },
    { occupancyStatus: 4, sequence: 3 },
    { occupancyStatus: 2, sequence: 4 },
  ],
});

describe("decodeGtfsRtVehicleOccupancy — well-formed feed", () => {
  it("reads vehicle identity, route and occupancy status", () => {
    const decoded = decodeGtfsRtVehicleOccupancy(feed(VEHICLE_2327));
    expect(decoded).not.toBeNull();
    expect(decoded).toHaveLength(1);
    expect(decoded?.[0]).toMatchObject({
      vehicleId: "2327",
      label: "7004",
      licensePlate: "B-704-PMB",
      routeId: "121",
      occupancyStatus: 0,
      occupancyPercentage: null,
      carriageOccupancyStatuses: [],
    });
  });

  it("keeps status 0 (EMPTY) as data — absent is null, zero is a reading", () => {
    const decoded = decodeGtfsRtVehicleOccupancy(feed(VEHICLE_2327));
    expect(decoded?.[0]?.occupancyStatus).toBe(0);
    const noStatus = vehicleEntity({ id: "1", descriptor: { id: "1" } });
    expect(decodeGtfsRtVehicleOccupancy(feed(noStatus))?.[0]?.occupancyStatus).toBeNull();
  });

  it("reads per-carriage occupancy statuses in wire order", () => {
    const decoded = decodeGtfsRtVehicleOccupancy(feed(TRAM_2959));
    expect(decoded?.[0]?.occupancyStatus).toBe(3);
    expect(decoded?.[0]?.carriageOccupancyStatuses).toEqual([3, 3, 4, 2]);
  });

  it("reads occupancy_percentage when published", () => {
    const entity = vehicleEntity({ id: "9", occupancyPercentage: 73 });
    expect(decodeGtfsRtVehicleOccupancy(feed(entity))?.[0]?.occupancyPercentage).toBe(73);
  });

  it("reads position.bearing when published — the live feed carries it on ~99% of vehicles", () => {
    // Live probe 2026-11-03: 736/744 vehicle entities carry position.bearing.
    const entity = vehicleEntity({ id: "7", bearing: 287.5 });
    expect(decodeGtfsRtVehicleOccupancy(feed(entity))?.[0]?.bearing).toBeCloseTo(287.5, 1);
  });

  it("keeps bearing null when the position publishes none", () => {
    const decoded = decodeGtfsRtVehicleOccupancy(feed(VEHICLE_2327));
    expect(decoded?.[0]?.bearing).toBeNull();
  });

  it("decodes current_stop_sequence, current_status, and trimmed stop_id", () => {
    const entity = vehicleEntity({
      id: "400",
      currentStopSequence: 12,
      currentStatus: 1,
      stopId: "  3456  ",
    });
    const decoded = decodeGtfsRtVehicleOccupancy(feed(entity));
    expect(decoded?.[0]).toMatchObject({
      currentStopSequence: 12,
      currentStatus: "STOPPED_AT",
      stopId: "3456",
    });
  });

  it("defaults currentStopSequence, currentStatus, and blank/absent stopId to null", () => {
    const decoded = decodeGtfsRtVehicleOccupancy(feed(VEHICLE_2327));
    expect(decoded?.[0]?.currentStopSequence).toBeNull();
    expect(decoded?.[0]?.currentStatus).toBeNull();
    expect(decoded?.[0]?.stopId).toBeNull();

    const blankStop = vehicleEntity({ id: "401", stopId: "   ", currentStatus: 99 });
    const blankDecoded = decodeGtfsRtVehicleOccupancy(feed(blankStop));
    expect(blankDecoded?.[0]?.stopId).toBeNull();
    expect(blankDecoded?.[0]?.currentStatus).toBeNull();
  });

  it("decodes trip.trip_id and trip.direction_id (field 6) or falls back to tripId direction token", () => {
    const withExplicitDir = vehicleEntity({
      id: "501",
      tripId: "  TRIP_3_827_1_12  ",
      routeId: "827",
      directionId: 0,
    });
    expect(decodeGtfsRtVehicleOccupancy(feed(withExplicitDir))?.[0]).toMatchObject({
      tripId: "TRIP_3_827_1_12",
      routeId: "827",
      directionId: 0,
    });

    const withFallbackTripToken = vehicleEntity({
      id: "502",
      tripId: "TRIP_3_827_1_12",
      routeId: "827",
    });
    expect(decodeGtfsRtVehicleOccupancy(feed(withFallbackTripToken))?.[0]).toMatchObject({
      tripId: "TRIP_3_827_1_12",
      routeId: "827",
      directionId: 1,
    });

    const withPvFallback = vehicleEntity({
      id: "503",
      tripId: "PV1_9_411_0_4",
      routeId: "PV1_411",
    });
    expect(decodeGtfsRtVehicleOccupancy(feed(withPvFallback))?.[0]).toMatchObject({
      tripId: "PV1_9_411_0_4",
      routeId: "PV1_411",
      directionId: 0,
    });

    const withInvalidDirAndNoToken = vehicleEntity({
      id: "504",
      tripId: "   ",
      routeId: "827",
      directionId: 7,
    });
    expect(decodeGtfsRtVehicleOccupancy(feed(withInvalidDirAndNoToken))?.[0]).toMatchObject({
      tripId: null,
      routeId: "827",
      directionId: null,
    });
  });

  it("decodes every vehicle entity in wire order", () => {
    const decoded = decodeGtfsRtVehicleOccupancy(feed(VEHICLE_2327, TRAM_2959));
    expect(decoded?.map((v) => v.vehicleId)).toEqual(["2327", "2959"]);
  });

  it("emits nothing for a feed without vehicle entities", () => {
    // An alert entity (field 5) is not a vehicle.
    const alertEntity = bytesField(FEED_ENTITY, bytesField(5, uintField(6, 10)));
    expect(decodeGtfsRtVehicleOccupancy(feed(alertEntity))).toEqual([]);
    expect(decodeGtfsRtVehicleOccupancy(new Uint8Array())).toEqual([]);
  });
});

describe("occupancyStatusName — spec enum names", () => {
  it("names every spec value and only spec values", () => {
    expect(occupancyStatusName(0)).toBe("EMPTY");
    expect(occupancyStatusName(1)).toBe("MANY_SEATS_AVAILABLE");
    expect(occupancyStatusName(2)).toBe("FEW_SEATS_AVAILABLE");
    expect(occupancyStatusName(3)).toBe("STANDING_ROOM_ONLY");
    expect(occupancyStatusName(4)).toBe("CRUSHED_STANDING_ROOM_ONLY");
    expect(occupancyStatusName(5)).toBe("FULL");
    expect(occupancyStatusName(6)).toBe("NOT_ACCEPTING_PASSENGERS");
    expect(occupancyStatusName(7)).toBe("NO_DATA_AVAILABLE");
    expect(occupancyStatusName(8)).toBe("NOT_BOARDABLE");
    expect(occupancyStatusName(9)).toBeNull();
    expect(occupancyStatusName(null)).toBeNull();
    expect(occupancyStatusName(-1)).toBeNull();
  });
});

describe("vehicleStopStatusName — spec enum names", () => {
  it("maps 0..2 to INCOMING_AT, STOPPED_AT, IN_TRANSIT_TO and out-of-range/null to null", () => {
    expect(vehicleStopStatusName(0)).toBe("INCOMING_AT");
    expect(vehicleStopStatusName(1)).toBe("STOPPED_AT");
    expect(vehicleStopStatusName(2)).toBe("IN_TRANSIT_TO");
    expect(vehicleStopStatusName(3)).toBeNull();
    expect(vehicleStopStatusName(-1)).toBeNull();
    expect(vehicleStopStatusName(null)).toBeNull();
  });
});

describe("decodeGtfsRtVehicleOccupancy — malformed input", () => {
  const malformed: Array<[string, Uint8Array]> = [
    ["a truncated length-delimited field", new Uint8Array([0x12, 0x40, 0x0a, 0x02])],
    ["a truncated varint", new Uint8Array([0x10, 0xff, 0xff, 0xff])],
    ["an unsupported wire type", new Uint8Array([0x13, 0x01, 0x02, 0x03])],
    ["a length longer than the buffer", new Uint8Array([0x12, 0xff, 0x7f])],
    ["random bytes", new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00, 0x7f])],
  ];

  for (const [name, bytes] of malformed) {
    it(`returns null for ${name}`, () => {
      expect(decodeGtfsRtVehicleOccupancy(bytes)).toBeNull();
    });
  }

  it("never throws on arbitrary byte sequences", () => {
    const full = feed(VEHICLE_2327, TRAM_2959);
    for (let length = 0; length < full.length; length += 1) {
      expect(() => decodeGtfsRtVehicleOccupancy(full.slice(0, length))).not.toThrow();
    }
  });
});
