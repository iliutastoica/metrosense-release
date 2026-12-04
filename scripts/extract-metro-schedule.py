#!/usr/bin/env python3
"""Extract timed Metrorex points from a locally supplied TPBI GTFS ZIP."""
import collections, csv, datetime, io, json, math, sys, zipfile
from pathlib import Path
if len(sys.argv) != 4:
    raise SystemExit("Usage: extract-metro-schedule.py input.zip output.js YYYY-MM-DD")
snapshot = datetime.date.fromisoformat(sys.argv[3]).isoformat()
archive = zipfile.ZipFile(sys.argv[1])
def rows(name):
    return csv.DictReader(io.TextIOWrapper(archive.open(name), encoding="utf-8-sig"))
route_ids = {row["route_id"]: row["route_short_name"] for row in rows("routes.txt") if row["agency_id"] == "2" and row["route_short_name"] in {"M1", "M2", "M3", "M4", "M5"}}
trips = {row["trip_id"]: row for row in rows("trips.txt") if row["route_id"] in route_ids}
stops = {row["stop_id"]: row for row in rows("stops.txt")}
times = collections.defaultdict(list)
for row in rows("stop_times.txt"):
    if row["trip_id"] not in trips or row["stop_id"] not in stops: continue
    stop = stops[row["stop_id"]]
    try:
        raw = row["departure_time"]
        h, m, sec = map(int, raw.split(":")) if raw else (0, 0, 0)
        times[row["trip_id"]].append([int(row["stop_sequence"]), h*3600+m*60+sec if raw else None, stop["stop_name"], stop.get("platform_code", ""), float(stop["stop_lon"]), float(stop["stop_lat"]), not bool(raw)])
    except (ValueError, KeyError): continue
calendar = {row["service_id"]: row for row in rows("calendar.txt")}
data = {"source": "TPBI (Transport Public București-Ilfov)", "url": "https://gtfs.tpbi.ro/regional/", "snapshot": snapshot, "calendar": calendar, "trips": []}
for trip_id, trip in trips.items():
    points = sorted(times[trip_id])
    timed = [i for i, point in enumerate(points) if point[1] is not None]
    for first, last in zip(timed, timed[1:]):
        if last == first+1 or points[last][1] <= points[first][1]: continue
        distances = [0.0]
        for i in range(first+1, last+1):
            previous, current = points[i-1], points[i]
            distances.append(distances[-1] + math.hypot((current[4]-previous[4])*math.cos(math.radians(current[5])), current[5]-previous[5]))
        for i in range(first+1, last):
            fraction = distances[i-first] / distances[-1] if distances[-1] else (i-first)/(last-first)
            points[i][1] = round(points[first][1] + fraction*(points[last][1]-points[first][1]))
    points = [point for point in points if point[1] is not None]
    if points:
        data["trips"].append({"line": route_ids[trip["route_id"]], "service": trip["service_id"], "destination": trip["trip_headsign"], "points": [point[1:] for point in points]})
Path(sys.argv[2]).write_text("export default " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n")
print("Extracted", len(data["trips"]), "metro trips")
