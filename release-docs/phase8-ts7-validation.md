# KittaCarDeck Phase 8 — Physical TS7 Validation Report

Status: **PENDING — not performed.** No TS7 head unit is available in this environment.
Emulator results are reported separately in `phase8-test-report.md` and do not count as hardware verification.

## Required hardware checks
- [ ] KittaCarDeck occupies the entire usable TS7 display.
- [ ] No half-screen clipping.
- [ ] Apps drawer lists installed TS7 apps (including system and third-party apps).
- [ ] Tapping an app opens it.
- [ ] Returning to KittaCarDeck works.
- [ ] Embedded browser opens and loads websites.
- [ ] Browser controls work with the TS7 touchscreen (address, search, Home, Back, Forward, Reload/Stop, tabs, close tab, settings).
- [ ] Home screen buttons invoke actual applications (Music, Phone, Navigation, YouTube, Radio, Bluetooth, Browser, Apps).
- [ ] Radio and Bluetooth discovery finds the TS7 radio and Bluetooth apps if they expose launcher activities; otherwise the fallback notice is shown.
- [ ] Existing GPS and OBD-II functionality remains intact.
- [ ] Memory usage and stability are acceptable on the 2 GB device.
- [ ] Rebooting the head unit does not break the application.
- [ ] The stock TS7 launcher remains functional.

## Test procedure
1. Install `android/app/build/outputs/apk/release/app-release.apk` on the TS7 head unit.
2. Grant location and Bluetooth permissions when prompted.
3. Open KittaCarDeck and confirm full-screen rendering in landscape.
4. Tap Apps, verify the installed app list, launch an app, and return to KittaCarDeck.
5. Tap Browser, load a website, add/switch/close tabs, and test navigation controls.
6. Test Music, Phone, Navigation, YouTube, Radio, and Bluetooth buttons.
7. Confirm GPS fix and connect the OBD-II adapter; check speed, trip, and telemetry.
8. Measure memory usage and reboot the head unit; confirm both launchers work.

## Known limitations before hardware testing
- Radio and Bluetooth package names are intentionally not hardcoded; they depend on runtime keyword matching against installed launchable apps.
- If the TS7 radio/Bluetooth apps are not launchable via `CATEGORY_LAUNCHER`, they will not appear in discovery or the drawer.
- 16 KB memory-page compatibility is not addressed in this phase.
