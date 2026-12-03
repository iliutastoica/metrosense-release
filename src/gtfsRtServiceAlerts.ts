/**
 * GTFS-Realtime `serviceAlerts` decoder — a minimal, dependency-free protobuf
 * reader for the fields the alerts surface needs.
 *
 * ── Why hand-rolled ─────────────────────────────────────────────────────────
 * Same reasoning as `gtfsRtTripUpdates.ts`: a generated protobuf runtime costs
 * a schema pipeline and a bundle-sized dependency for what is a handful of
 * nested messages decoded ONCE per poll inside the BFF. Nothing here is
 * exported to the mobile bundle: the client only ever sees the JSON
 * projection the BFF builds from this result.
 *
 * ── Totality is the contract ───────────────────────────────────────────────
 * `decodeGtfsRtServiceAlerts` NEVER throws: any structural violation returns
 * `null`, which the route maps to "no structured alerts" instead of a 500.
 * Every read is bounds checked and every length is validated before use.
 *
 * ── Field map (gtfs-realtime.proto) ────────────────────────────────────────
 *   FeedMessage        1 header · 2 entity(repeated)
 *   FeedHeader         3 timestamp(uint64)
 *   FeedEntity         1 id · 5 alert
 *   Alert              1 active_period(repeated) · 5 informed_entity(repeated) ·
 *                      6 cause · 7 effect · 8 url · 10 header_text ·
 *                      11 description_text · 14 severity_level
 *   TimeRange          1 start(uint64) · 2 end(uint64)
 *   EntitySelector     1 agency_id · 2 route_id · 3 route_type · 4 trip ·
 *                      5 stop_id · 6 direction_id
 *   TranslatedString   1 translation(repeated) → Translation{1 text, 2 language}
 *
 * ── Measured on the live TPBI feed (2026-11-03, 15 651 B) ──────────────────
 * 25 alerts, all in the spec slot `FeedEntity.alert` (field 5) — unlike
 * tripUpdates there is no vendor offset to defend against, so only field 5 is
 * decoded. Fields present: active_period (on 5 alerts), informed_entity (63
 * selectors, all route_id), cause, effect, url, header_text, description_text.
 * `severity_level` (field 14) is NOT published today — decoded anyway because
 * the schema allows it, and stays `null` when absent. Translations arrive in
 * `ro` and `en`; the Romanian text is preferred, then English, then the first
 * translation whatever it is.
 */

/** Wire types from the protobuf encoding spec. */
const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LENGTH_DELIMITED = 2;
const WIRE_FIXED32 = 5;

/** Guards a pathological varint: 10 bytes is the maximum for a 64-bit value. */
const MAX_VARINT_BYTES = 10;

export interface GtfsRtAlertPeriod {
  /** Active-period bounds, epoch SECONDS. Null means unbounded on that side. */
  readonly start: number | null;
  readonly end: number | null;
}

export interface GtfsRtServiceAlert {
  /** `FeedEntity.id` — the feed's own stable key ("A6", "8813"). */
  readonly id: string | null;
  /** Every `informed_entity.route_id`, in wire order. */
  readonly routeIds: readonly string[];
  /** Every `informed_entity.stop_id`, in wire order. */
  readonly stopIds: readonly string[];
  /** `Alert.cause` enum number; null when unpublished. */
  readonly cause: number | null;
  /** `Alert.effect` enum number; null when unpublished. */
  readonly effect: number | null;
  /** `Alert.severity_level` enum number; null when unpublished. */
  readonly severityLevel: number | null;
  readonly activePeriods: readonly GtfsRtAlertPeriod[];
  /** Chosen `url` translation; null when unpublished. */
  readonly url: string | null;
  /** Chosen `header_text` translation; null when unpublished. */
  readonly header: string | null;
  /** Chosen `description_text` translation; null when unpublished. */
  readonly description: string | null;
}

export interface GtfsRtServiceAlertsFeed {
  /** `FeedHeader.timestamp` epoch SECONDS; null when unpublished. */
  readonly timestamp: number | null;
  readonly alerts: readonly GtfsRtServiceAlert[];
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

function asUint64(value: bigint): number {
  return Number(BigInt.asUintN(64, value));
}

function asInt32(value: bigint): number {
  return Number(BigInt.asIntN(32, value));
}

/** TimeRange{1 start, 2 end} — both optional in the schema, both may be absent. */
function parseTimeRange(reader: Reader): GtfsRtAlertPeriod {
  let start: number | null = null;
  let end: number | null = null;
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 1 && wire === WIRE_VARINT) {
      start = asUint64(reader.varint());
    } else if (field === 2 && wire === WIRE_VARINT) {
      end = asUint64(reader.varint());
    } else {
      reader.skip(wire);
    }
  }
  return { start, end };
}

/** EntitySelector{2 route_id, 5 stop_id} — the only selectors this feed uses. */
function parseEntitySelector(reader: Reader): { routeId: string | null; stopId: string | null } {
  let routeId: string | null = null;
  let stopId: string | null = null;
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
      routeId = utf8(reader.delimited().rest());
    } else if (field === 5 && wire === WIRE_LENGTH_DELIMITED) {
      stopId = utf8(reader.delimited().rest());
    } else {
      reader.skip(wire);
    }
  }
  return { routeId, stopId };
}

/**
 * Choose one translation from a TranslatedString: `ro` first (the feed's
 * primary language), then `en`, then the first translation whatever it is.
 * An empty TranslatedString yields null.
 */
function parseTranslatedString(reader: Reader): string | null {
  let first: string | null = null;
  let english: string | null = null;
  let romanian: string | null = null;
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field !== 1 || wire !== WIRE_LENGTH_DELIMITED) {
      reader.skip(wire);
      continue;
    }
    const translation = reader.delimited();
    let text: string | null = null;
    let language: string | null = null;
    while (!translation.done) {
      const inner = translation.tag();
      if (inner.field === 1 && inner.wire === WIRE_LENGTH_DELIMITED) {
        text = utf8(translation.delimited().rest());
      } else if (inner.field === 2 && inner.wire === WIRE_LENGTH_DELIMITED) {
        language = utf8(translation.delimited().rest());
      } else {
        translation.skip(inner.wire);
      }
    }
    if (text === null) continue;
    if (first === null) first = text;
    const lang = language?.toLowerCase();
    if (lang === "en" && english === null) english = text;
    if (lang === "ro" && romanian === null) romanian = text;
  }
  return romanian ?? english ?? first;
}

function parseAlert(reader: Reader): GtfsRtServiceAlert {
  let cause: number | null = null;
  let effect: number | null = null;
  let severityLevel: number | null = null;
  let url: string | null = null;
  let header: string | null = null;
  let description: string | null = null;
  const activePeriods: GtfsRtAlertPeriod[] = [];
  const routeIds: string[] = [];
  const stopIds: string[] = [];
  while (!reader.done) {
    const { field, wire } = reader.tag();
    if (field === 1 && wire === WIRE_LENGTH_DELIMITED) {
      activePeriods.push(parseTimeRange(reader.delimited()));
    } else if (field === 5 && wire === WIRE_LENGTH_DELIMITED) {
      const selector = parseEntitySelector(reader.delimited());
      if (selector.routeId !== null) routeIds.push(selector.routeId);
      if (selector.stopId !== null) stopIds.push(selector.stopId);
    } else if (field === 6 && wire === WIRE_VARINT) {
      cause = asInt32(reader.varint());
    } else if (field === 7 && wire === WIRE_VARINT) {
      effect = asInt32(reader.varint());
    } else if (field === 8 && wire === WIRE_LENGTH_DELIMITED) {
      url = parseTranslatedString(reader.delimited());
    } else if (field === 10 && wire === WIRE_LENGTH_DELIMITED) {
      header = parseTranslatedString(reader.delimited());
    } else if (field === 11 && wire === WIRE_LENGTH_DELIMITED) {
      description = parseTranslatedString(reader.delimited());
    } else if (field === 14 && wire === WIRE_VARINT) {
      severityLevel = asInt32(reader.varint());
    } else {
      reader.skip(wire);
    }
  }
  return {
    id: null, // filled by the entity loop, which owns FeedEntity.id
    routeIds,
    stopIds,
    cause,
    effect,
    severityLevel,
    activePeriods,
    url,
    header,
    description,
  };
}

/**
 * Decode a GTFS-RT `FeedMessage` body into its service alerts.
 *
 * Returns `null` for any malformed body (truncated, wrong wire type, invalid
 * length) and an empty-alert feed for a valid body with no alert entities —
 * the two are different answers and the route can treat them differently.
 */
/** Spec names for `Alert.cause` (gtfs-realtime.proto Cause enum). */
const ALERT_CAUSE_NAMES: Readonly<Record<number, string>> = {
  1: "UNKNOWN_CAUSE",
  2: "OTHER_CAUSE",
  3: "TECHNICAL_PROBLEM",
  4: "STRIKE",
  5: "DEMONSTRATION",
  6: "ACCIDENT",
  7: "HOLIDAY",
  8: "WEATHER",
  9: "MAINTENANCE",
  10: "CONSTRUCTION",
  11: "POLICE_ACTIVITY",
  12: "MEDICAL_EMERGENCY",
};

/** Spec names for `Alert.effect` (gtfs-realtime.proto Effect enum). */
const ALERT_EFFECT_NAMES: Readonly<Record<number, string>> = {
  1: "NO_SERVICE",
  2: "REDUCED_SERVICE",
  3: "SIGNIFICANT_DELAYS",
  4: "DETOUR",
  5: "ADDITIONAL_SERVICE",
  6: "MODIFIED_SERVICE",
  7: "OTHER_EFFECT",
  8: "UNKNOWN_EFFECT",
  9: "STOP_MOVED",
  10: "NO_EFFECT",
  11: "ACCESSIBILITY_ISSUE",
};

/** Spec names for `Alert.severity_level` (gtfs-realtime.proto SeverityLevel). */
const ALERT_SEVERITY_NAMES: Readonly<Record<number, string>> = {
  1: "UNKNOWN_SEVERITY",
  2: "INFO",
  3: "WARNING",
  4: "SEVERE",
};

/** Enum name lookups — out-of-range and absent values map to null. */
export function alertCauseName(cause: number | null): string | null {
  return cause === null ? null : (ALERT_CAUSE_NAMES[cause] ?? null);
}

export function alertEffectName(effect: number | null): string | null {
  return effect === null ? null : (ALERT_EFFECT_NAMES[effect] ?? null);
}

export function alertSeverityName(severity: number | null): string | null {
  return severity === null ? null : (ALERT_SEVERITY_NAMES[severity] ?? null);
}

export function decodeGtfsRtServiceAlerts(bytes: Uint8Array): GtfsRtServiceAlertsFeed | null {
  const alerts: GtfsRtServiceAlert[] = [];
  let timestamp: number | null = null;
  try {
    const reader = new Reader(bytes);
    while (!reader.done) {
      const { field, wire } = reader.tag();
      if (field === 1 && wire === WIRE_LENGTH_DELIMITED) {
        // FeedHeader — only the timestamp is read; version/incrementality are
        // not decision inputs for alerts.
        const header = reader.delimited();
        while (!header.done) {
          const inner = header.tag();
          if (inner.field === 3 && inner.wire === WIRE_VARINT) {
            timestamp = asUint64(header.varint());
          } else {
            header.skip(inner.wire);
          }
        }
      } else if (field === 2 && wire === WIRE_LENGTH_DELIMITED) {
        const entity = reader.delimited();
        let entityId: string | null = null;
        let alert: GtfsRtServiceAlert | null = null;
        while (!entity.done) {
          const inner = entity.tag();
          if (inner.field === 1 && inner.wire === WIRE_LENGTH_DELIMITED) {
            entityId = utf8(entity.delimited().rest());
          } else if (inner.field === 5 && inner.wire === WIRE_LENGTH_DELIMITED) {
            // The spec alert slot — the only one TPBI uses (measured live).
            alert = parseAlert(entity.delimited());
          } else {
            entity.skip(inner.wire);
          }
        }
        if (alert !== null) alerts.push({ ...alert, id: entityId });
      } else {
        reader.skip(wire);
      }
    }
  } catch {
    return null;
  }
  return { timestamp, alerts };
}
