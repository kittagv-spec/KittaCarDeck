# KittaCarDeck OBD Dashboard Integration — Stage 4

## Implemented
- Settings screen lists Android paired Bluetooth devices and lets the user connect to a Classic Bluetooth ELM327 adapter via SPP.
- Native adapter polling issues ELM initialization commands and requests Mode 01 PIDs: RPM (0C), speed (0D), coolant temperature (05), fuel level (2F), and fuel rate (5E).
- `obdTelemetry` event updates the dashboard speed, trip, average mileage, and estimated fuel range; RPM, coolant and fuel-level readings appear in Settings.
- Trip reset resets native accumulated OBD trip/fuel usage.
- Demo placeholders remain until live telemetry payloads arrive.

## Calculation / assumptions
- Nominal tank capacity is configured as 37 L as a default for Swift Dzire; verify the specific model year/variant and change `obdTankCapacityLiters` if different.
- Trip distance is integrated from OBD speed (km/h) over elapsed sample time.
- Fuel used is integrated from PID 5E fuel rate (L/h) over elapsed sample time.
- Average mileage = integrated distance / integrated fuel consumed (km/L).
- Range estimate = ECU fuel level percentage × nominal tank capacity × observed average mileage.
- The OBD ECU may not support every PID; missing PID readings remain null and should not be interpreted as zero.

## Important limits
- Live OBD telemetry integration currently covers Bluetooth Classic SPP. BLE connection scaffold exists from the previous stage, but BLE command-response polling is not yet integrated into this dashboard telemetry loop.
- PID 2F and 5E support is vehicle/ECU dependent. No fuel-range calculation is produced until the fuel-level and observed consumption inputs are available.
- Not APK-compiled or tested on the TS7 yet. Validate while parked before road use.
