# MQTT Weather Message Contract

**Status:** Draft V0.1
**Owner:** Engineering (Backend owns broker, subscriber and this contract)
**Publisher:** Intelligence, AI-02 (Nick), `scripts/mqtt/weather_replay_publisher.py`

## Topic

`iiotdm/replay/<station>`, for example `iiotdm/replay/avalon_airport`. Backend subscribes to `iiotdm/replay/#` with QoS 1.

## Message

One JSON object per reading.

```json
{
  "created_at": "2026-12-01T01:00:00.123Z",
  "source_time": "2026-11-09T13:00:00.000Z",
  "field1": 11.7,
  "field2": 67,
  "field3": 1024.5,
  "field4": 32.8
}
```

| Field | Type | Meaning |
|---|---|---|
| `created_at` | ISO 8601 UTC, required | Reading time. One reading per second at most |
| `source_time` | ISO 8601 UTC, optional | Original time in the replayed CSV (differs from `created_at` only with `--live-time`). Not stored |
| `field1` | number or null | Temperature (°C) |
| `field2` | number or null | Relative humidity (%) |
| `field3` | number or null | Pressure (hPa) |
| `field4` | number or null | Wind speed (km/h) |

## Backend behaviour

- Stores each message as one row in `timeseries` for the dataset `MQTT_DATASET_NAME` (default `weather-live`), owned by the shared system account, so every user sees it.
- Field mapping: field1 `temperature`, field2 `humidity`, field3 `pressure`, field4 `wind_speed`.
- Backend sets `entry_id` to the reading time in Unix seconds, so a reading sent twice is stored once. A publisher `entry_id` is ignored.
- A message without a valid `created_at`, or with a non numeric field, is logged and dropped.

## Config (backend `.env`)

```
MQTT_URL=mqtt://localhost:1883
MQTT_TOPIC="iiotdm/replay/#"
MQTT_DATASET_NAME=weather-live
```

Quote `MQTT_TOPIC`: `#` starts a comment in `.env` files. Leave `MQTT_URL` empty to turn MQTT off.
