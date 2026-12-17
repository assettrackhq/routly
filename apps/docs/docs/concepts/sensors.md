---
title: "Sensors: definitions, mappings and calibration"
description: "How a raw tracker parameter becomes a named, calibrated sensor that expressions and calculators can use."
sidebar_position: 3
---

# Sensors: definitions, mappings and calibration

A tracker sends `io_239`, `din1`, or `can.fuel.level`. A calculator wants `$ignition`, `$doorFront`, or `$fuelLevel`. A sensor definition is the document that maps one to the other.

## Anatomy of a definition

A definition (`definitions.ts`) holds:

- `sources`: a chain of raw-message paths tried in order; the first present value wins.
- `calibration`: optional calibration points for analog inputs such as fuel level.
- `unit`: the unit the value reads in.
- `virtual`: instead of sources, an expression over other sensors.

Example: a door input maps `$doorFront` to sources `["din1"]`. A fuel level maps `$fuelLevel` to sources such as `["can.fuel.level", "io_81"]` with calibration points converting raw volts to litres.

## Resolution ladder

Units with their own Sensor rows read that list, including an intentionally empty list. Other units read the shared tracker mapping, merged by sensor name with the organization winning:

| Rung | Lives in |
|---|---|
| System mapping for the tracker family | `SensorMapping` with null `organizationId` |
| Organisation override for that family | `SensorMapping` with the organisation set |

The system rung is edited by a super admin so one correction reaches every fleet on that hardware.

## Read time, not write time

Mappings apply when an expression asks for a sensor, not when the point is stored. A corrected mapping therefore applies to telemetry already stored. The cost: stored points keep raw names. Resolutions are cached in Redis under `sensor-definitions` with a 600 second TTL; the write path clears the cache on every edit, so the TTL is only a backstop.

## Calibration

Calibration points map a raw reading to a real value, typically volts to litres for fuel. `isUsableCalibration` in `fleet-telematics-engine` rejects point sets that cannot be interpolated. The web app edits calibration on the vehicle sensor screen. The engine's own tests cover its edge cases.

## Managing mappings

The admin console sensor-mappings page lists, previews, edits, and deletes mappings. Preview evaluates a mapping against a recent message before saving. Management endpoints live under the admin sensor-mappings routes.

## Using sensors

`$name` references are used in calculator selectors, `EXPRESSION` event triggers, and the tracker preset preview. See the expressions and interval engine pages.

## Source files

- [`fleet-telematics-engine/src/ingest/sensors/definitions.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/sensors/definitions.ts): definition document, `sources` chains, `calibrate`
- `apps/backend/src/services/sensors/mappings.ts`: shared mapping resolution, Redis cache `sensor-definitions`, 600 second TTL
- [`fleet-telematics-engine/src/ingest/sensors/resolve.ts`](https://github.com/assettrackhq/fleet-telematics-engine/blob/main/packages/fleet-telematics-engine/src/ingest/sensors/resolve.ts): reading a sensor from a message
- `apps/backend/src/routes/admin/sensor-mappings/index.ts`: admin API for mappings
- `apps/backend/src/routes/vehicles/sensors.ts`: per-vehicle Sensor rows
- `apps/backend/prisma/schema.prisma`: model `SensorMapping`

## Related

- [Expressions](./expressions.md)
- [The interval engine](./interval-engine.md)
- [Sensor mappings](../admin-console/sensor-mappings.md)
- [Trackers and telemetry parameters](./trackers-and-telemetry.md)
