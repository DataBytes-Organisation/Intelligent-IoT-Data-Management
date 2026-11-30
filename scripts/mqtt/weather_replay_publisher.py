"""Replay a weather CSV as live MQTT sensor messages.

Based on Nick's AI-02 publisher (Avalon Airport data). Changes for the
Engineering message contract v0.1:
  - broker, topic and speed come from arguments, default is the local broker
  - created_at is an ISO 8601 UTC timestamp; by default it is the send time,
    so the replay looks live. --keep-source-time sends the CSV time instead.

Run from the repo root:
  python scripts/mqtt/weather_replay_publisher.py --interval 1
"""
import argparse
import json
import time
from datetime import datetime, timezone

import pandas as pd
import paho.mqtt.client as mqtt

FIELDS = {"field1": "temp", "field2": "rhum", "field3": "pres", "field4": "wspd"}


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--broker", default="localhost")
    parser.add_argument("--port", type=int, default=1883)
    parser.add_argument("--topic", default="iiotdm/replay/avalon_airport")
    parser.add_argument("--csv", default="datasets/avalon.csv")
    parser.add_argument("--interval", type=float, default=2.0, help="seconds between messages")
    parser.add_argument("--limit", type=int, default=0, help="stop after N rows (0 = all)")
    parser.add_argument("--loop", action="store_true", help="start again at the end of the file")
    parser.add_argument("--keep-source-time", action="store_true")
    return parser.parse_args()


def to_iso(value):
    return value.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def main():
    args = parse_args()
    df = pd.read_csv(args.csv)
    df.columns = df.columns.str.strip()
    # The CSV uses Australian day/month/year times.
    df["time"] = pd.to_datetime(df["time"], dayfirst=True).dt.tz_localize("Australia/Melbourne")

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    client.connect(args.broker, args.port, 60)
    client.loop_start()
    print(f"Connected to {args.broker}:{args.port}, topic {args.topic}, {len(df)} rows")

    sent = 0
    while True:
        for _, row in df.iterrows():
            payload = {
                "created_at": to_iso(row["time"]) if args.keep_source_time else to_iso(datetime.now(timezone.utc)),
                "source_time": to_iso(row["time"]),
            }
            for field, column in FIELDS.items():
                payload[field] = None if pd.isna(row[column]) else float(row[column])
            client.publish(args.topic, json.dumps(payload), qos=1).wait_for_publish()
            sent += 1
            print(f"#{sent} {json.dumps(payload)}")
            if args.limit and sent >= args.limit:
                client.loop_stop()
                client.disconnect()
                return
            time.sleep(args.interval)
        if not args.loop:
            break

    client.loop_stop()
    client.disconnect()
    print("Replay complete")


if __name__ == "__main__":
    main()
