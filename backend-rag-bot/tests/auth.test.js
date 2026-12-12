import assert from "node:assert/strict";
import argon2 from "argon2";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";
import { createAuthService } from "../src/features/auth/authService.js";
import { ACCESS_COOKIE, CSRF_COOKIE, REFRESH_COOKIE } from "../src/features/auth/authTokens.js";
import { createMemoryAuthDatabase } from "./helpers/memoryAuthDatabase.js";

const authConfig = {
    jwtSecret: "test-only-signing-secret-which-is-long-enough",
    issuer: "nutricart-test",
    audience: "nutricart-test-client",
    accessTokenMinutes: 10,
    refreshTokenDays: 30,
    cookieSecure: false,
    cookieSameSite: "lax",
    rateLimitMax: 100
};
const allowedOrigin = "http://localhost:5173";
const database = createMemoryAuthDatabase();
let server;
let baseUrl;

function cookiesFrom(response) {
    const values = response.headers.getSetCookie();
    return Object.fromEntries(values.map((value) => {
        const first = value.split(";", 1)[0];
        const separator = first.indexOf("=");
        return [first.slice(0, separator), decodeURIComponent(first.slice(separator + 1))];
    }));
}

function cookieHeader(cookies) {
    return Object.entries(cookies).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("; ");
}

async function request(path, { method = "GET", body, cookies, csrf, origin = allowedOrigin } = {}) {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (origin) headers.Origin = origin;
    if (cookies) headers.Cookie = cookieHeader(cookies);
    if (csrf) headers["X-CSRF-Token"] = csrf;
    return fetch(`${baseUrl}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function register(email, password = "correct horse battery", nutritionProfile) {
    return request("/api/auth/register", {
        method: "POST",
        body: { email, password, displayName: "Test Buyer", ...(nutritionProfile === undefined ? {} : { nutritionProfile }) }
    });
}

async function login(email, password = "correct horse battery") {
    return request("/api/auth/login", { method: "POST", body: { email, password } });
}

before(async () => {
    const app = createApp({
        config: { corsOrigin: allowedOrigin, rateLimitMax: 30, auth: authConfig },
        authConfig,
        getMarketplaceDb: async () => database
    });
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test("registers a buyer, stores an Argon2id hash, and rejects duplicate registration", async () => {
    const response = await register("Buyer@Example.com");
    assert.equal(response.status, 201);
    const { user } = await response.json();
    assert.equal(user.email, "buyer@example.com");
    assert.deepEqual(user.roles, ["BUYER"]);

    const stored = await database.collection("users").findOne({ emailNormalized: "buyer@example.com" });
    assert.match(stored.passwordHash, /^\$argon2id\$/);
    assert.notEqual(stored.passwordHash, "correct horse battery");
    assert.equal(await argon2.verify(stored.passwordHash, "correct horse battery"), true);
    assert.equal(stored.nutritionProfile.profileCompleted, false);

    const duplicate = await register("buyer@example.com");
    assert.equal(duplicate.status, 409);

    const elevatedInput = await request("/api/auth/register", {
        method: "POST",
        body: { email: "role-test@example.com", password: "correct horse battery", displayName: "Role Test", roles: ["ADMIN"] }
    });
    assert.deepEqual((await elevatedInput.json()).user.roles, ["BUYER"]);
});

test("registers optional nutrition preferences and lets only the signed-in customer update them", async () => {
    const submittedProfile = {
        age: 30,
        nutritionGoals: ["High Protein", "Muscle Building"],
        allergies: ["Peanuts", "Other", "Mustard"],
        avoidedIngredients: ["mushroom"],
        foodTypePreferences: "Solid",
        texturePreferences: ["Crunchy"],
        tastePreferences: ["No Preference"]
    };
    const registration = await register("nutrition@example.com", "correct horse battery", submittedProfile);
    assert.equal(registration.status, 201);
    const stored = await database.collection("users").findOne({ emailNormalized: "nutrition@example.com" });
    assert.deepEqual(stored.nutritionProfile.allergies, ["Peanuts", "Mustard"]);
    assert.equal(stored.nutritionProfile.profileCompleted, true);
    assert.ok(stored.nutritionProfile.updatedAt instanceof Date);

    const signedIn = await login("nutrition@example.com");
    const cookies = cookiesFrom(signedIn);
    const read = await request("/api/auth/nutrition-profile", { cookies });
    assert.equal(read.status, 200);
    assert.equal(read.headers.get("cache-control"), "no-store");
    const readProfile = (await read.json()).nutritionProfile;
    assert.deepEqual({ ...readProfile, updatedAt: undefined }, { ...stored.nutritionProfile, updatedAt: undefined });
    assert.equal(readProfile.updatedAt, stored.nutritionProfile.updatedAt.toISOString());

    const blocked = await request("/api/auth/nutrition-profile", {
        method: "PATCH",
        body: { nutritionProfile: { nutritionGoals: ["Daily Nutrition"] } },
        cookies
    });
    assert.equal(blocked.status, 403);

    const updated = await request("/api/auth/nutrition-profile", {
        method: "PATCH",
        body: { nutritionProfile: { allergies: ["None"], nutritionGoals: ["Daily Nutrition"] } },
        cookies,
        csrf: cookies[CSRF_COOKIE]
    });
    assert.equal(updated.status, 200);
    const savedProfile = (await updated.json()).nutritionProfile;
    assert.deepEqual(savedProfile.allergies, []);
    assert.deepEqual(savedProfile.nutritionGoals, ["Daily Nutrition"]);
    assert.deepEqual(savedProfile.avoidedIngredients, ["mushroom"]);
    assert.equal(savedProfile.profileCompleted, true);

    const clearedAge = await request("/api/auth/nutrition-profile", {
        method: "PATCH",
        body: { nutritionProfile: { age: null } },
        cookies,
        csrf: cookies[CSRF_COOKIE]
    });
    assert.equal(clearedAge.status, 200);
    assert.equal(Object.hasOwn((await clearedAge.json()).nutritionProfile, "age"), false);

    const invalid = await request("/api/auth/nutrition-profile", {
        method: "PATCH",
        body: { nutritionProfile: { age: 121 } },
        cookies,
        csrf: cookies[CSRF_COOKIE]
    });
    assert.equal(invalid.status, 400);

    const forgedMetadata = await request("/api/auth/nutrition-profile", {
        method: "PATCH",
        body: { nutritionProfile: { profileCompleted: false } },
        cookies,
        csrf: cookies[CSRF_COOKIE]
    });
    assert.equal(forgedMetadata.status, 400);
});

test("rejects invalid credentials without revealing whether the account exists", async () => {
    const unknown = await login("unknown@example.com", "incorrect password");
    const wrongPassword = await login("buyer@example.com", "incorrect password");
    assert.equal(unknown.status, 401);
    assert.equal(wrongPassword.status, 401);
    assert.deepEqual(await unknown.json(), await wrongPassword.json());
});

test("logs in, validates the signed access token, and returns the current user", async () => {
    const response = await login("buyer@example.com");
    assert.equal(response.status, 200);
    const cookies = cookiesFrom(response);
    assert.ok(cookies[ACCESS_COOKIE]);
    assert.ok(cookies[REFRESH_COOKIE]);
    assert.ok(cookies[CSRF_COOKIE]);
    const setCookies = response.headers.getSetCookie();
    assert.ok(setCookies.find((cookie) => cookie.startsWith(`${ACCESS_COOKIE}=`)).includes("HttpOnly"));
    assert.ok(setCookies.find((cookie) => cookie.startsWith(`${REFRESH_COOKIE}=`)).includes("HttpOnly"));
    assert.ok(!setCookies.find((cookie) => cookie.startsWith(`${CSRF_COOKIE}=`)).includes("HttpOnly"));

    const me = await request("/api/auth/me", { cookies });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.email, "buyer@example.com");

    const tokenParts = cookies[ACCESS_COOKIE].split(".");
    tokenParts[2] = `${tokenParts[2][0] === "a" ? "b" : "a"}${tokenParts[2].slice(1)}`;
    const tampered = { ...cookies, [ACCESS_COOKIE]: tokenParts.join(".") };
    assert.equal((await request("/api/auth/me", { cookies: tampered })).status, 401);
});

test("separate logins keep their own active sessions until revoked", async () => {
    const first = cookiesFrom(await login("buyer@example.com"));
    const second = cookiesFrom(await login("buyer@example.com"));
    assert.equal((await request("/api/auth/me", { cookies: first })).status, 200);
    assert.equal((await request("/api/auth/me", { cookies: second })).status, 200);
    assert.equal((await request("/api/auth/logout-all", { method: "POST", cookies: second, csrf: second[CSRF_COOKIE] })).status, 204);
    assert.equal((await request("/api/auth/me", { cookies: first })).status, 401);
});

test("rotates refresh tokens and detects stale-token reuse", async () => {
    const firstLogin = await login("buyer@example.com");
    const initialCookies = cookiesFrom(firstLogin);
    const concurrentAttempts = await Promise.all([1, 2].map(() => request("/api/auth/refresh", {
        method: "POST", body: {}, cookies: initialCookies, csrf: initialCookies[CSRF_COOKIE]
    })));
    assert.deepEqual(concurrentAttempts.map((response) => response.status).sort(), [200, 409]);
    const refreshResponse = concurrentAttempts.find((response) => response.status === 200);
    assert.equal(refreshResponse.status, 200);
    const rotatedCookies = { ...initialCookies, ...cookiesFrom(refreshResponse) };
    assert.notEqual(rotatedCookies[REFRESH_COOKIE], initialCookies[REFRESH_COOKIE]);

    const concurrentRetry = await request("/api/auth/refresh", {
        method: "POST", body: {}, cookies: initialCookies, csrf: initialCookies[CSRF_COOKIE]
    });
    assert.equal(concurrentRetry.status, 409);

    const service = createAuthService({ getDb: async () => database, config: authConfig, now: () => new Date(Date.now() + 10_000) });
    await assert.rejects(service.refresh(initialCookies[REFRESH_COOKIE]), { status: 401 });
    const activeSession = database.stores.get("sessions").find((session) => session.userId.toString() === database.stores.get("users")[0]._id.toString() && session.active);
    assert.equal(activeSession, undefined);
});

test("requires CSRF and the configured origin for cookie-authenticated mutations", async () => {
    const response = await login("buyer@example.com");
    const cookies = cookiesFrom(response);
    assert.equal((await request("/api/auth/logout", { method: "POST", body: {}, cookies })).status, 403);
    assert.equal((await request("/api/auth/logout", {
        method: "POST", body: {}, cookies, csrf: cookies[CSRF_COOKIE], origin: "https://attacker.example"
    })).status, 403);
});

test("logout revokes the current session and logout-all invalidates the active session", async () => {
    let response = await login("buyer@example.com");
    let cookies = cookiesFrom(response);
    const logout = await request("/api/auth/logout", {
        method: "POST", body: {}, cookies, csrf: cookies[CSRF_COOKIE]
    });
    assert.equal(logout.status, 204);
    assert.equal((await request("/api/auth/me", { cookies })).status, 401);
    assert.equal((await request("/api/auth/refresh", {
        method: "POST", body: {}, cookies, csrf: cookies[CSRF_COOKIE]
    })).status, 401);

    response = await login("buyer@example.com");
    cookies = cookiesFrom(response);
    const logoutAll = await request("/api/auth/logout-all", {
        method: "POST", body: {}, cookies, csrf: cookies[CSRF_COOKIE]
    });
    assert.equal(logoutAll.status, 204);
    assert.equal((await request("/api/auth/me", { cookies })).status, 401);
});

test("rejects expired refresh sessions and changes the password with session revocation", async () => {
    const service = createAuthService({ getDb: async () => database, config: authConfig });
    const user = await database.collection("users").findOne({ emailNormalized: "buyer@example.com" });
    const expiredLogin = await service.login({ email: user.emailNormalized, password: "correct horse battery" });
    const session = database.stores.get("sessions").find((entry) => entry._id.equals(expiredLogin.sessionId));
    session.expiresAt = new Date(Date.now() - 1);
    await assert.rejects(service.refresh(expiredLogin.refreshToken), { status: 401 });

    const passwordLogin = await service.login({ email: user.emailNormalized, password: "correct horse battery" });
    await service.changePassword(user._id.toString(), "correct horse battery", "a different secure passphrase");
    assert.equal((await service.authenticate(passwordLogin.accessToken)), null);
    await assert.rejects(service.login({ email: user.emailNormalized, password: "correct horse battery" }), { status: 401 });
    assert.ok(await service.login({ email: user.emailNormalized, password: "a different secure passphrase" }));
});
