/**
 * GTFS-RT serviceAlerts decoder — fixture tests.
 *
 * The fixture bytes are hand-built here, field by field, so the test proves the
 * wire format is read — not that one captured blob round-trips. Field numbers
 * follow gtfs-realtime.proto:
 *
 *   FeedMessage        1 header · 2 entity(repeated)
 *   FeedHeader         3 timestamp(uint64)
 *   FeedEntity         1 id · 5 alert            (spec slot, verified live
 *                                               on TPBI 2026-11-03: all 25
 *                                               alerts arrive in field 5)
 *   Alert              1 active_period(rep) · 5 informed_entity(rep) ·
 *                      6 cause · 7 effect · 8 url · 10 header_text ·
 *                      11 description_text · 14 severity_level
 *   TimeRange          1 start(uint64) · 2 end(uint64)
 *   EntitySelector     1 agency_id · 2 route_id · 5 stop_id
 *   TranslatedString   1 translation(rep) → Translation{1 text, 2 language}
 *
 * The malformed cases pin the same contract as the tripUpdates decoder: any
 * structural violation returns `null`, never an exception — the BFF maps that
 * to "no structured alerts", not a 500.
 */
import { describe, expect, it } from "vitest";
import { decodeGtfsRtServiceAlerts } from "./gtfsRtServiceAlerts";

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

// ─── GTFS-RT field numbers used by the fixtures ───────────────────────────────

const FEED_HEADER = 1;
const FEED_ENTITY = 2;
const HEADER_TIMESTAMP = 3;
const ENTITY_ID = 1;
const ENTITY_ALERT = 5;

const ALERT_ACTIVE_PERIOD = 1;
const ALERT_INFORMED_ENTITY = 5;
const ALERT_CAUSE = 6;
const ALERT_EFFECT = 7;
const ALERT_URL = 8;
const ALERT_HEADER_TEXT = 10;
const ALERT_DESCRIPTION_TEXT = 11;
const ALERT_SEVERITY_LEVEL = 14;

const TIME_RANGE_START = 1;
const TIME_RANGE_END = 2;
const SELECTOR_ROUTE_ID = 2;
const SELECTOR_STOP_ID = 5;
const TRANSLATED_STRING_TRANSLATION = 1;
const TRANSLATION_TEXT = 1;
const TRANSLATION_LANGUAGE = 2;

function timeRange(start: number, end?: number): number[] {
  return concat(
    uintField(TIME_RANGE_START, start),
    end === undefined ? [] : uintField(TIME_RANGE_END, end),
  );
}

function selector(options: { routeId?: string; stopId?: string }): number[] {
  return concat(
    options.routeId === undefined ? [] : stringField(SELECTOR_ROUTE_ID, options.routeId),
    options.stopId === undefined ? [] : stringField(SELECTOR_STOP_ID, options.stopId),
  );
}

/** One TranslatedString with per-language translations, in wire order. */
function translatedString(...translations: Array<{ text: string; lang?: string }>): number[] {
  return concat(
    ...translations.map((t) =>
      bytesField(
        TRANSLATED_STRING_TRANSLATION,
        concat(
          stringField(TRANSLATION_TEXT, t.text),
          t.lang === undefined ? [] : stringField(TRANSLATION_LANGUAGE, t.lang),
        ),
      ),
    ),
  );
}

/** One FeedEntity carrying an Alert in the spec slot (field 5). */
function alertEntity(options: {
  id?: string;
  activePeriods?: number[][];
  informedEntities?: number[][];
  cause?: number;
  effect?: number;
  url?: number[];
  headerText?: number[];
  descriptionText?: number[];
  severityLevel?: number;
  /** Override the entity slot for layout tests. */
  slot?: number;
}): number[] {
  const alert = concat(
    ...(options.activePeriods ?? []).map((period) => bytesField(ALERT_ACTIVE_PERIOD, period)),
    ...(options.informedEntities ?? []).map((sel) => bytesField(ALERT_INFORMED_ENTITY, sel)),
    options.cause === undefined ? [] : uintField(ALERT_CAUSE, options.cause),
    options.effect === undefined ? [] : uintField(ALERT_EFFECT, options.effect),
    options.url === undefined ? [] : bytesField(ALERT_URL, options.url),
    options.headerText === undefined ? [] : bytesField(ALERT_HEADER_TEXT, options.headerText),
    options.descriptionText === undefined
      ? []
      : bytesField(ALERT_DESCRIPTION_TEXT, options.descriptionText),
    options.severityLevel === undefined
      ? []
      : uintField(ALERT_SEVERITY_LEVEL, options.severityLevel),
  );
  return bytesField(
    FEED_ENTITY,
    concat(
      options.id === undefined ? [] : stringField(ENTITY_ID, options.id),
      bytesField(options.slot ?? ENTITY_ALERT, alert),
    ),
  );
}

function feed(header: number[] = [], ...entities: number[][]): Uint8Array {
  return new Uint8Array(concat(header, ...entities));
}

const HEADER_WITH_TIMESTAMP = bytesField(
  FEED_HEADER,
  concat(stringField(1, "1.0"), uintField(2, 0), uintField(HEADER_TIMESTAMP, 1_793_708_789)),
);

// A mirror of the live "linia 642 se suspendă" alert (entity A6, 2026-11-03).
const ALERT_A6 = alertEntity({
  id: "A6",
  activePeriods: [timeRange(1_767_218_460, 1_798_754_340)],
  informedEntities: [selector({ routeId: "952" })],
  cause: 10, // CONSTRUCTION
  effect: 2, // REDUCED_SERVICE
  url: translatedString(
    { text: "https://example.com/transit/alert", lang: "ro" },
    { text: "https://example.com/transit/alert", lang: "en" },
  ),
  headerText: translatedString(
    { text: "Începând cu data de 16.04.2025, linia 42 se suspendă.", lang: "ro" },
    { text: "From 16.04.2025, line 42 is suspended.", lang: "en" },
  ),
  descriptionText: translatedString(
    { text: "Se va înființa linia navetă 642.", lang: "ro" },
    { text: "Shuttle line 642 will be established.", lang: "en" },
  ),
});

// ─── tests ────────────────────────────────────────────────────────────────────

describe("decodeGtfsRtServiceAlerts — well-formed feed", () => {
  it("reads the feed header timestamp", () => {
    const decoded = decodeGtfsRtServiceAlerts(feed(HEADER_WITH_TIMESTAMP, ALERT_A6));
    expect(decoded).not.toBeNull();
    expect(decoded?.timestamp).toBe(1_793_708_789);
  });

  it("reads entity id, informed entities, cause, effect and active period", () => {
    const alert = decodeGtfsRtServiceAlerts(feed(ALERT_A6))?.alerts[0];
    expect(alert?.id).toBe("A6");
    expect(alert?.routeIds).toEqual(["952"]);
    expect(alert?.stopIds).toEqual([]);
    expect(alert?.cause).toBe(10);
    expect(alert?.effect).toBe(2);
    expect(alert?.activePeriods).toEqual([{ start: 1_767_218_460, end: 1_798_754_340 }]);
  });

  it("prefers the Romanian translation, falling back to the first when absent", () => {
    const alert = decodeGtfsRtServiceAlerts(feed(ALERT_A6))?.alerts[0];
    expect(alert?.header).toBe("Începând cu data de 16.04.2025, linia 42 se suspendă.");
    expect(alert?.description).toBe("Se va înființa linia navetă 642.");
    expect(alert?.url).toBe("https://example.com/transit/alert");

    const englishOnly = alertEntity({
      id: "A9",
      headerText: translatedString({ text: "Detour in place", lang: "en" }),
      informedEntities: [selector({ routeId: "75" })],
    });
    expect(decodeGtfsRtServiceAlerts(feed(englishOnly))?.alerts[0]?.header).toBe("Detour in place");
  });

  it("collects every informed entity, including stop ids", () => {
    const multi = alertEntity({
      id: "A99",
      informedEntities: [
        selector({ routeId: "54" }),
        selector({ routeId: "65" }),
        selector({ routeId: "67" }),
        selector({ stopId: "6725" }),
      ],
    });
    const alert = decodeGtfsRtServiceAlerts(feed(multi))?.alerts[0];
    expect(alert?.routeIds).toEqual(["54", "65", "67"]);
    expect(alert?.stopIds).toEqual(["6725"]);
  });

  it("keeps a repeated active_period list and a missing end as null", () => {
    const openEnded = alertEntity({
      id: "A7",
      activePeriods: [timeRange(1_700_000_000), timeRange(1_800_000_000, 1_900_000_000)],
      informedEntities: [selector({ routeId: "75" })],
    });
    const alert = decodeGtfsRtServiceAlerts(feed(openEnded))?.alerts[0];
    expect(alert?.activePeriods).toEqual([
      { start: 1_700_000_000, end: null },
      { start: 1_800_000_000, end: 1_900_000_000 },
    ]);
  });

  it("surfaces severity_level when the feed publishes it", () => {
    const severe = alertEntity({ id: "A50", severityLevel: 4, cause: 6, effect: 1 });
    expect(decodeGtfsRtServiceAlerts(feed(severe))?.alerts[0]?.severityLevel).toBe(4);
  });

  it("decodes every alert entity in wire order", () => {
    const second = alertEntity({ id: "8813", cause: 2, effect: 7 });
    const decoded = decodeGtfsRtServiceAlerts(feed(ALERT_A6, second));
    expect(decoded?.alerts.map((alert) => alert.id)).toEqual(["A6", "8813"]);
    // Fields the feed did not publish stay null, never invented.
    expect(decoded?.alerts[1]?.header).toBeNull();
    expect(decoded?.alerts[1]?.severityLevel).toBeNull();
    expect(decoded?.alerts[1]?.activePeriods).toEqual([]);
  });

  it("ignores trip-update and vehicle entities without producing phantom alerts", () => {
    // A VehiclePosition in the spec slot (field 4) must not be read as an alert.
    const vehicleEntity = bytesField(
      FEED_ENTITY,
      concat(
        stringField(ENTITY_ID, "2327"),
        bytesField(4, concat(uintField(5, 1_793_708_700), uintField(9, 3))),
      ),
    );
    const decoded = decodeGtfsRtServiceAlerts(feed(vehicleEntity));
    expect(decoded?.alerts).toEqual([]);
  });

  it("treats an empty body as an empty feed rather than a failure", () => {
    const decoded = decodeGtfsRtServiceAlerts(new Uint8Array());
    expect(decoded).not.toBeNull();
    expect(decoded?.alerts).toEqual([]);
    expect(decoded?.timestamp).toBeNull();
  });
});

describe("decodeGtfsRtServiceAlerts — malformed input", () => {
  const malformed: Array<[string, Uint8Array]> = [
    ["a truncated length-delimited field", new Uint8Array([0x12, 0x40, 0x0a, 0x02])],
    ["a truncated varint", new Uint8Array([0x10, 0xff, 0xff, 0xff])],
    ["an unsupported wire type", new Uint8Array([0x13, 0x01, 0x02, 0x03])],
    ["a length longer than the buffer", new Uint8Array([0x12, 0xff, 0x7f])],
    ["random bytes", new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00, 0x7f])],
  ];

  for (const [name, bytes] of malformed) {
    it(`returns null for ${name}`, () => {
      expect(decodeGtfsRtServiceAlerts(bytes)).toBeNull();
    });
  }

  it("never throws on arbitrary byte sequences", () => {
    const full = feed(HEADER_WITH_TIMESTAMP, ALERT_A6);
    for (let length = 0; length < full.length; length += 1) {
      expect(() => decodeGtfsRtServiceAlerts(full.slice(0, length))).not.toThrow();
    }
  });
});
