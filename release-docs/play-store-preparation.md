# Google Play Store Preparation — KittaCarDeck

## App Category Recommendation
- **Category:** Auto & Vehicles
- **Content rating:** Everyone

## App Description (Full)
KittaCarDeck is a lightweight infotainment dashboard for Android head units. It displays real-time GPS speed, trip distance, and heading. Connect an OBD-II adapter for engine RPM, coolant temperature, fuel level, fuel rate, range, and average mileage. Browse a vehicle gallery and switch between 14 vehicle models. Manual vehicle lighting control with persistent state. Trip history, fuel log, and maintenance reminders stored locally. Launch external navigation (Google Maps or Mappls), music, and phone apps. Day and night themes with GPS-driven scenery animation. No embedded maps, no cloud services, no analytics.

## Short Description (80 chars max)
Lightweight infotainment dashboard: GPS speed, OBD-II telemetry, trips, and fuel.

## Release Notes (v1.0.0)
- Initial release.
- GPS speedometer and trip meter.
- OBD-II telemetry and diagnostics.
- Vehicle gallery with 14 models.
- Manual vehicle lighting.
- Trip history, fuel log, maintenance reminders.
- External navigation via Google Maps or Mappls.
- Day/night themes and GPS-driven scenery.
- Settings for speed units, themes, backgrounds, clock format.

## Required Permissions Justification
See data-safety-declaration.md.

## Screenshots Checklist
- [ ] Home screen (day theme, vehicle visible)
- [ ] Home screen (night theme)
- [ ] Settings — Vehicle gallery
- [ ] Settings — OBD-II adapter
- [ ] Settings — Trip history
- [ ] Settings — Fuel log
- [ ] Settings — Maintenance reminders
- [ ] Navi screen with GPS coordinates
- [ ] Speed gauge close-up
- [ ] Vehicle lighting on/off comparison

## 512 × 512 Play Store Icon Checklist
- [ ] Icon is 512×512 PNG
- [ ] No transparency (full bleed)
- [ ] High-resolution, no pixelation
- [ ] Matches in-app branding

## Feature Graphic Checklist (1024 × 500)
- [ ] Feature graphic created
- [ ] Represents app purpose
- [ ] No excessive text

## Internal Testing Track Checklist
- [ ] Upload AAB to internal testing track
- [ ] Add testers
- [ ] Verify installation from Play Store
- [ ] Test all features on internal build

## Closed Testing Checklist
- [ ] Upload AAB to closed testing track
- [ ] Recruit testers (TS7 head unit users preferred)
- [ ] Collect feedback
- [ ] Fix critical issues before production release

## Known Limitations
- Not physically tested on TS7 hardware.
- Google Maps and Mappls launch not tested (not installed on emulator).
- Music and phone app launch not tested on hardware.
- R8/ProGuard is disabled (minifyEnabled false) to avoid WebView/native bridge issues.
- Target SDK 36 requires testing on Android 16 devices.
