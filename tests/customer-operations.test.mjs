import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCustomerProfileOperations,
  buildCustomerVisitOperations,
} from "../app/lib/customer-operations.mjs";

test("repeat booking keeps the customer's existing vehicle and creates a separate new vehicle", () => {
  const database = {
    customers: [{ id: "customer-1", name: "Мария", phone: "069 123 456", revision: 2 }],
    vehicles: [{
      id: "vehicle-1",
      customerId: "customer-1",
      makeModel: "BMW X5",
      revision: 3,
    }],
  };
  const result = buildCustomerVisitOperations({
    item: {
      id: "visit-2",
      customerId: "customer-1",
      customerName: "Мария",
      phone: "069 123 456",
      car: "Dacia Duster",
    },
    database,
    now: new Date("2026-12-30T13:00:00.000Z"),
  });

  assert.equal(result.item.customerId, "customer-1");
  assert.equal(result.item.vehicleId, result.operations.find((row) => row.collection === "vehicles").id);
  assert.equal(result.operations.some((row) => row.collection === "customers"), false);
  assert.equal(result.operations.find((row) => row.collection === "vehicles").item.makeModel, "Dacia Duster");
  assert.equal(database.vehicles[0].makeModel, "BMW X5");
});

test("editing a legacy customer creates a profile and links matching visits and vehicles", () => {
  const database = {
    customers: [],
    clients: [{
      id: "visit-1",
      phone: "069 123 456",
      car: "BMW X5",
      revision: 1,
    }],
    vehicles: [{
      id: "vehicle-1",
      customerId: "legacy-customer-1",
      makeModel: "BMW X5",
      revision: 2,
    }],
  };
  const operations = buildCustomerProfileOperations({
    customerId: "customer-1",
    sourceCustomer: {
      id: "legacy-customer-1",
      phone: "069 123 456",
      legacy: true,
    },
    name: "Мария",
    phone: "069 123 456",
    database,
    now: new Date("2026-12-30T13:00:00.000Z"),
  });

  assert.equal(operations.find((row) => row.collection === "customers").item.name, "Мария");
  assert.equal(operations.find((row) => row.collection === "clients").item.customerId, "customer-1");
  assert.equal(operations.find((row) => row.collection === "clients").item.customerName, "Мария");
  assert.equal(operations.find((row) => row.collection === "vehicles").item.customerId, "customer-1");
});
