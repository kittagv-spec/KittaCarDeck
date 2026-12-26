# Google Play Data Safety Declaration — KittaCarDeck

## Data Collection

### Location
- **Collected:** Yes (approximate and precise location)
- **Purpose:** App functionality (speedometer, trip meter, navigation origin)
- **Shared with third parties:** No
- **Stored on device:** Yes (trip records store distance and duration, not raw coordinates)
- **Ephemeral:** Location is used in real-time; raw coordinates are not persisted beyond the session

### Personal Information
- **Collected:** No

### Financial Information
- **Collected:** No (fuel prices entered by user are stored locally only)

### Health and Fitness
- **Collected:** No

### Messages
- **Collected:** No

### Photos and Videos
- **Collected:** No

### Audio Files
- **Collected:** No

### Files and Documents
- **Collected:** No

### Calendar
- **Collected:** No

### Contacts
- **Collected:** No

### App Activity
- **Collected:** No

### Web Browsing
- **Collected:** No

### App Information and Performance
- **Collected:** No (no crash reporting, no analytics)

### Device or Other IDs
- **Collected:** No

## Data Handling

- **Data is encrypted in transit:** N/A (no network transmission)
- **Data deletion mechanism:** Users can delete individual records in-app; uninstalling removes all data
- **Committed to follow Play Families Policy:** N/A (not directed at children)

## Permissions Justification

| Permission | Purpose |
|---|---|
| ACCESS_FINE_LOCATION | GPS speedometer, trip meter, navigation origin |
| ACCESS_COARSE_LOCATION | Fallback location when fine location unavailable |
| BLUETOOTH_CONNECT (API 31+) | Connect to OBD-II adapters |
| BLUETOOTH_SCAN (API 31+) | Discover Bluetooth LE OBD-II adapters |
| BLUETOOTH (legacy) | Classic Bluetooth OBD-II communication |
| BLUETOOTH_ADMIN (legacy) | Bluetooth device management |

## Third-Party Services

- None. No analytics, no crash reporting, no advertising, no cloud services.
- External apps (Google Maps, Mappls, music, phone) are launched via Android intents only.
