import assert from "node:assert/strict";
import express from "express";
import { ObjectId } from "mongodb";
import { after, before, test } from "node:test";
import { requireOwner, requirePermission, requireRoles, requireSellerScope, sellerScopedFilter } from "../src/http/middleware/authentication.js";

const sellerAUser = new ObjectId();
const sellerBUser = new ObjectId();
const sellerA = new ObjectId();
const sellerB = new ObjectId();
const stockerUser = new ObjectId();
const assignedInventory = new ObjectId();
const unassignedInventory = new ObjectId();
const profiles = [
    { _id: sellerA, userId: sellerAUser, verificationStatus: "approved" },
    { _id: sellerB, userId: sellerBUser, verificationStatus: "approved" }
];
const assignments = [{
    sellerId: sellerA,
    stockerUserId: stockerUser,
    status: "active",
    permissions: ["inventory:read"],
    assignedInventoryIds: [assignedInventory]
}];
const db = {
    collection(name) {
        const documents = name === "seller_profiles" ? profiles : assignments;
        return { findOne: async (filter) => documents.find((document) => Object.entries(filter).every(([key, value]) => {
            if (Array.isArray(document[key])) return document[key].includes(value);
            if (document[key] instanceof ObjectId && value instanceof ObjectId) return document[key].equals(value);
            return document[key] === value;
        })) || null };
    }
};
const identities = {
    buyer: { id: new ObjectId().toString(), roles: ["BUYER"], permissions: [] },
    otherBuyer: { id: new ObjectId().toString(), roles: ["BUYER"], permissions: [] },
    sellerA: { id: sellerAUser.toString(), roles: ["SELLER"], permissions: [] },
    sellerB: { id: sellerBUser.toString(), roles: ["SELLER"], permissions: [] },
    stocker: { id: stockerUser.toString(), roles: ["STOCKER"], permissions: [] },
    admin: { id: new ObjectId().toString(), roles: ["ADMIN"], permissions: ["users:read", "inventory:read:any"] },
    adminWithoutPermission: { id: new ObjectId().toString(), roles: ["ADMIN"], permissions: [] }
};
let server;
let baseUrl;

before(async () => {
    const app = express();
    app.use((req, _res, next) => {
        req.user = identities[req.get("X-Test-Identity")];
        next();
    });
    app.get("/buyer/catalog", requirePermission("catalog:read"), (_req, res) => res.sendStatus(204));
    app.get("/buyer/:userId", requireOwner(), (_req, res) => res.sendStatus(204));
    app.get("/admin/users", requirePermission("users:read"), (_req, res) => res.sendStatus(204));
    app.get("/admin/role-only", requireRoles("ADMIN"), (_req, res) => res.sendStatus(204));
    app.get("/admin/inventory/:sellerId", requireSellerScope({ getDb: async () => db, permission: "inventory:read:any" }), (_req, res) => res.sendStatus(204));
    app.get("/seller/:sellerId/inventory/:inventoryId", requireSellerScope({ getDb: async () => db, permission: "inventory:read", inventoryIdParam: "inventoryId" }), (_req, res) => res.sendStatus(204));
    app.get("/seller/:sellerId/inventory", requireSellerScope({ getDb: async () => db, permission: "inventory:read" }), (req, res) => res.json(sellerScopedFilter(req.sellerScope)));
    app.get("/role/buyer", requireRoles("BUYER"), (_req, res) => res.sendStatus(204));
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

async function get(path, identity) {
    return fetch(`${baseUrl}${path}`, { headers: { "X-Test-Identity": identity } });
}

test("buyers can access only their own private resources", async () => {
    assert.equal((await get(`/buyer/${identities.buyer.id}`, "buyer")).status, 204);
    assert.equal((await get(`/buyer/${identities.otherBuyer.id}`, "buyer")).status, 404);
    assert.equal((await fetch(`${baseUrl}/buyer/${identities.buyer.id}`)).status, 401);
});

test("seller scope blocks access to another seller tenant", async () => {
    assert.equal((await get(`/seller/${sellerA}/inventory/${assignedInventory}`, "sellerA")).status, 204);
    assert.equal((await get(`/seller/${sellerB}/inventory/${assignedInventory}`, "sellerA")).status, 404);
    assert.equal((await fetch(`${baseUrl}/seller/${sellerA}/inventory/${assignedInventory}`)).status, 401);
    profiles[0].verificationStatus = "suspended";
    assert.equal((await get(`/seller/${sellerA}/inventory/${assignedInventory}`, "sellerA")).status, 404);
    profiles[0].verificationStatus = "approved";
});

test("Stocker access requires an active seller assignment, permission, and assigned inventory", async () => {
    assert.equal((await get(`/seller/${sellerA}/inventory/${assignedInventory}`, "stocker")).status, 204);
    assert.equal((await get(`/seller/${sellerA}/inventory/${unassignedInventory}`, "stocker")).status, 404);
    assert.equal((await get(`/seller/${sellerB}/inventory/${assignedInventory}`, "stocker")).status, 404);
    const scope = assignments[0].assignedInventoryIds;
    assignments[0].assignedInventoryIds = [];
    assert.equal((await get(`/seller/${sellerA}/inventory/${assignedInventory}`, "stocker")).status, 404);
    assignments[0].assignedInventoryIds = scope;
    profiles[0].verificationStatus = "suspended";
    assert.equal((await get(`/seller/${sellerA}/inventory/${assignedInventory}`, "stocker")).status, 404);
    profiles[0].verificationStatus = "approved";
});

test("seller list scopes always constrain seller and stocker inventory IDs", async () => {
    const response = await get(`/seller/${sellerA}/inventory`, "stocker");
    assert.equal(response.status, 200);
    const filter = await response.json();
    assert.deepEqual(filter.$and[0], { sellerId: sellerA.toString() });
    assert.deepEqual(filter.$and[1], { inventoryId: { $in: [assignedInventory.toString()] } });
    assert.equal((await get("/buyer/catalog", "buyer")).status, 204);
    assert.equal((await get("/buyer/catalog", "adminWithoutPermission")).status, 403);
});

test("Admin routes require explicit permissions and role checks deny unauthorized users", async () => {
    assert.equal((await get("/admin/users", "admin")).status, 204);
    assert.equal((await get("/admin/users", "adminWithoutPermission")).status, 403);
    assert.equal((await get("/admin/role-only", "admin")).status, 403);
    assert.equal((await get(`/admin/inventory/${sellerB}`, "admin")).status, 204);
    assert.equal((await get("/admin/users", "buyer")).status, 403);
    assert.equal((await fetch(`${baseUrl}/admin/users`)).status, 401);
    assert.equal((await get("/role/buyer", "buyer")).status, 204);
    assert.equal((await get("/role/buyer", "sellerA")).status, 403);
});
