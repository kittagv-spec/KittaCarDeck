import { describe, expect, it } from "vitest";
import {
  trySaveTrip,
  tryAddFuelEntry,
  tryAddMaintenanceReminder,
  isMaintenanceOverdue,
} from "./vehicleFeatures";

describe("trip history", () => {
  it("rejects when GPS is not fixed", () => {
    const result = trySaveTrip({ gpsState: "searching", gpsTripKm: 5, tripStartAt: 1000, lastSavedTripStart: null });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("No valid GPS trip");
  });

  it("rejects small trips", () => {
    const result = trySaveTrip({ gpsState: "fix", gpsTripKm: 0.05, tripStartAt: 1000, lastSavedTripStart: null });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("too small");
  });

  it("rejects duplicate saves", () => {
    const result = trySaveTrip({ gpsState: "fix", gpsTripKm: 5, tripStartAt: 1000, lastSavedTripStart: 1000 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain("already saved");
  });

  it("saves a valid trip with computed average speed", () => {
    const result = trySaveTrip({ gpsState: "fix", gpsTripKm: 10, tripStartAt: 0, lastSavedTripStart: null, now: 3600000 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.record.distanceKm).toBe(10);
      expect(result.record.durationSeconds).toBe(3600);
      expect(result.record.averageSpeedKmh).toBeCloseTo(10, 5);
    }
  });
});

describe("fuel log", () => {
  it("rejects invalid quantity", () => {
    const result = tryAddFuelEntry({ quantity: "0", price: "100", distance: "" });
    expect(result.ok).toBe(false);
  });

  it("rejects invalid price", () => {
    const result = tryAddFuelEntry({ quantity: "10", price: "-5", distance: "" });
    expect(result.ok).toBe(false);
  });

  it("rejects invalid distance", () => {
    const result = tryAddFuelEntry({ quantity: "10", price: "100", distance: "abc" });
    expect(result.ok).toBe(false);
  });

  it("calculates total cost and mileage", () => {
    const result = tryAddFuelEntry({ quantity: "10", price: "100", distance: "150", now: 1700000000000 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entry.totalCost).toBe(1000);
      expect(result.entry.calculatedMileageKml).toBe(15);
      expect(result.entry.distanceKm).toBe(150);
    }
  });

  it("allows blank distance", () => {
    const result = tryAddFuelEntry({ quantity: "10", price: "100", distance: "" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entry.distanceKm).toBeNull();
      expect(result.entry.calculatedMileageKml).toBeNull();
    }
  });
});

describe("maintenance reminders", () => {
  it("requires description and due date", () => {
    expect(tryAddMaintenanceReminder({ description: "", dueDate: "2026-01-01", dueDistance: "" }).ok).toBe(false);
    expect(tryAddMaintenanceReminder({ description: "Oil", dueDate: "", dueDistance: "" }).ok).toBe(false);
  });

  it("rejects invalid due distance", () => {
    const result = tryAddMaintenanceReminder({ description: "Oil", dueDate: "2026-01-01", dueDistance: "abc" });
    expect(result.ok).toBe(false);
  });

  it("marks overdue when due date is in the past", () => {
    const result = tryAddMaintenanceReminder({ description: "Oil", dueDate: "2020-01-01", dueDistance: "5000", now: Date.now() });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.item.status).toBe("overdue");
  });

  it("marks upcoming when due date is in the future", () => {
    const result = tryAddMaintenanceReminder({ description: "Oil", dueDate: "2099-01-01", dueDistance: "", now: Date.now() });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.item.status).toBe("upcoming");
  });

  it("isMaintenanceOverdue compares date strings", () => {
    expect(isMaintenanceOverdue("2020-01-01")).toBe(true);
    expect(isMaintenanceOverdue("2099-01-01")).toBe(false);
  });
});