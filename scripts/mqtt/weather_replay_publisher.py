"""Replay a weather CSV as live MQTT sensor messages.

Based on Nick's AI-02 publisher (Avalon Airport data). Changes for the
Engineering message contract v0.1:
  - broker, topic and pace come from arguments, default is the local broker
  - created_at is the reading's real time as ISO 8601 UTC, so months of
    history arrive in order, one reading at a time, like a sensor feed
  - --duration spreads the whole file over that many seconds
    (3 months of hourly readings in 300 s is about 7 messages a second)
  - --live-time stamps each message with the send time instead

Run from the repo root:
  python scripts/mqtt/weather_replay_publisher.py --csv datasets/avalon_airport_3months.csv --duration 300
"""
import argparse
import json
import time
from datetime import datetime, timezone

import pandas as pd
import paho.mqtt.client as mqtt

FIELDS = {"field1": "temp", "field2": "rhum", "field3": "pres", "field4": "wspd"}


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--broker", default="localhost")
    parser.add_argument("--port", type=int, default=1883)
    parser.add_argument("--topic", default="iiotdm/replay/avalon_airport")
    parser.add_argument("--csv", default="datasets/avalon_airport_3months.csv")
    parser.add_argument("--duration", type=float, default=0, help="spread the whole replay over N seconds")
    parser.add_argument("--interval", type=float, default=2.0, help="seconds between messages (ignored with --duration)")
    parser.add_argument("--limit", type=int, default=0, help="stop after N rows (0 = all)")
    parser.add_argument("--live-time", action="store_true", help="send the current time instead of the reading time")
    return parser.parse_args()


def load_readings(path, limit):
    df = pd.read_csv(path)
    df.columns = df.columns.str.strip()
    times = df["time"].astype(str)
    if times.str.contains(r"T.*(?:Z|[+-]\d\d:?\d\d)$").all():
        df["time"] = pd.to_datetime(times, utc=True)
    else:
        # Older files (Nick's avalon.csv) use Melbourne local day/month/year times.
        df["time"] = (pd.to_datetime(times, dayfirst=True)
                      .dt.tz_localize("Australia/Melbourne", ambiguous="NaT", nonexistent="NaT")
                      .dt.tz_convert("UTC"))
        df = df.dropna(subset=["time"])
    df = df.sort_values("time")
    return df.head(limit) if limit else df


def to_iso(value):
    return value.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def main():
    args = parse_args()
    df = load_readings(args.csv, args.limit)
    total = len(df)
    interval = args.duration / total if args.duration else args.interval

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    client.connect(args.broker, args.port, 60)
    client.loop_start()
    first, last = df["time"].iloc[0], df["time"].iloc[-1]
    print(f"Replaying {total} readings ({first:%d %b %Y} to {last:%d %b %Y}) "
          f"to {args.topic}, one every {interval:.3f} s, about {total * interval / 60:.1f} min", flush=True)

    start = time.monotonic()
    for sent, (_, row) in enumerate(df.iterrows(), start=1):
        reading_time = datetime.now(timezone.utc) if args.live_time else row["time"].to_pydatetime()
        payload = {"created_at": to_iso(reading_time), "source_time": to_iso(row["time"].to_pydatetime())}
        for field, column in FIELDS.items():
            payload[field] = None if pd.isna(row[column]) else float(row[column])
        client.publish(args.topic, json.dumps(payload), qos=1)
        if sent % 100 == 0 or sent == total:
            print(f"{sent}/{total} sent, reading time {payload['source_time']}", flush=True)
        # Keep a steady pace: sleep until this message's slot, not a fixed gap.
        delay = start + sent * interval - time.monotonic()
        if delay > 0:
            time.sleep(delay)

    client.loop_stop()
    client.disconnect()
    print("Replay complete", flush=True)


if __name__ == "__main__":
    main()
