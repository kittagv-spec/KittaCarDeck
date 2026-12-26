// Pure helpers for the local vehicle features: trip history, fuel log, and maintenance reminders.
// These functions contain only validation and record construction. Persistence stays in the UI.

export type TripRecord = {
  id: string;
  startAt: number;
  endAt: number;
  distanceKm: number;
  durationSeconds: number;
  averageSpeedKmh: number | null;
};

export type FuelEntry = {
  id: string;
  date: string;
  quantityLitres: number;
  pricePerLitre: number;
  totalCost: number;
  distanceKm: number | null;
  calculatedMileageKml: number | null;
};

export type MaintenanceItem = {
  id: string;
  description: string;
  dueDate: string;
  dueDistanceKm: number | null;
  status: string;
};

export type TripSaveResult =
  | { ok: true; record: TripRecord }
  | { ok: false; message: string };

export function trySaveTrip(params: {
  gpsState: string;
  gpsTripKm: number | null;
  tripStartAt: number | null;
  lastSavedTripStart: number | null;
  now?: number;
}): TripSaveResult {
  const now = params.now ?? Date.now();
  if (params.gpsState !== "fix" || params.gpsTripKm === null || params.tripStartAt === null) {
    return { ok: false, message: "No valid GPS trip is available to save." };
  }
  if (params.gpsTripKm < 0.1) {
    return { ok: false, message: "Trip distance is too small to save." };
  }
  if (params.lastSavedTripStart === params.tripStartAt) {
    return { ok: false, message: "This trip was already saved." };
  }
  const endAt = now;
  const durationSeconds = Math.max(1, Math.round((endAt - params.tripStartAt) / 1000));
  const averageSpeedKmh = durationSeconds > 0 ? params.gpsTripKm / (durationSeconds / 3600) : null;
  const record: TripRecord = {
    id: String(params.tripStartAt),
    startAt: params.tripStartAt,
    endAt,
    distanceKm: params.gpsTripKm,
    durationSeconds,
    averageSpeedKmh,
  };
  return { ok: true, record };
}

export type FuelEntryResult =
  | { ok: true; entry: FuelEntry }
  | { ok: false; message: string };

export function tryAddFuelEntry(params: {
  quantity: string;
  price: string;
  distance: string;
  now?: number;
}): FuelEntryResult {
  const now = params.now ?? Date.now();
  const quantity = Number(params.quantity);
  const price = Number(params.price);
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price < 0) {
    return { ok: false, message: "Enter a valid fuel quantity and price." };
  }
  const distance = params.distance.trim() === "" ? null : Number(params.distance);
  if (distance !== null && (!Number.isFinite(distance) || distance < 0)) {
    return { ok: false, message: "Enter a valid distance, or leave it blank." };
  }
  const totalCost = quantity * price;
  const calculatedMileageKml = distance !== null && quantity > 0 ? distance / quantity : null;
  const entry: FuelEntry = {
    id: String(now),
    date: new Date(now).toISOString().slice(0, 10),
    quantityLitres: quantity,
    pricePerLitre: price,
    totalCost,
    distanceKm: distance,
    calculatedMileageKml,
  };
  return { ok: true, entry };
}

export type MaintenanceResult =
  | { ok: true; item: MaintenanceItem }
  | { ok: false; message: string };

export function isMaintenanceOverdue(dueDate: string, now?: number): boolean {
  const today = now !== undefined ? new Date(now).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  return dueDate < today;
}

export function tryAddMaintenanceReminder(params: {
  description: string;
  dueDate: string;
  dueDistance: string;
  now?: number;
}): MaintenanceResult {
  const now = params.now ?? Date.now();
  const description = params.description.trim();
  if (description.length === 0 || params.dueDate.trim().length === 0) {
    return { ok: false, message: "Enter a service description and due date." };
  }
  const dueDistance = params.dueDistance.trim() === "" ? null : Number(params.dueDistance);
  if (dueDistance !== null && (!Number.isFinite(dueDistance) || dueDistance < 0)) {
    return { ok: false, message: "Enter a valid due distance, or leave it blank." };
  }
  const item: MaintenanceItem = {
    id: String(now),
    description,
    dueDate: params.dueDate,
    dueDistanceKm: dueDistance,
    status: isMaintenanceOverdue(params.dueDate, now) ? "overdue" : "upcoming",
  };
  return { ok: true, item };
}