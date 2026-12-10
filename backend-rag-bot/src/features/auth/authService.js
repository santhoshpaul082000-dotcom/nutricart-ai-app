import argon2 from "argon2";
import { ObjectId } from "mongodb";
import { hashToken, newOpaqueToken, signAccessToken, verifyAccessToken } from "./authTokens.js";

const DUMMY_PASSWORD_HASH = "$argon2id$v=19$m=65536,t=3,p=4$mz9bN2ai/nQGl8ts4Ln8Xw$BVNuC4odv2A8gG3MGHsnCZs6nkB7mxvl8Ilxutlhe2U";
const PASSWORD_OPTIONS = { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 };
const RECENT_ROTATION_GRACE_MS = 5_000;

export class AuthError extends Error {
    constructor(status, message, code = "AUTH_ERROR") {
        super(message);
        this.name = "AuthError";
        this.status = status;
        this.code = code;
    }
}

export function normalizeEmail(email) {
    return typeof email === "string" ? email.trim().toLowerCase() : "";
}

export function validateRegistration(input) {
    const email = normalizeEmail(input?.email);
    const password = input?.password;
    const displayName = typeof input?.displayName === "string" ? input.displayName.trim() : "";

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
        throw new AuthError(400, "Enter a valid email and password.", "INVALID_INPUT");
    }
    if (typeof password !== "string" || password.length < 12 || password.length > 128) {
        throw new AuthError(400, "Enter a valid email and password.", "INVALID_INPUT");
    }
    if (displayName.length < 1 || displayName.length > 100) {
        throw new AuthError(400, "Enter a valid display name.", "INVALID_INPUT");
    }
    return { email, password, displayName };
}

export function createAuthService({ getDb, config, now = () => new Date() }) {
    async function db() {
        if (typeof getDb !== "function") throw new AuthError(503, "Authentication is temporarily unavailable.", "AUTH_UNAVAILABLE");
        return getDb();
    }

    function publicUser(user) {
        return {
            id: String(user._id),
            email: user.emailNormalized,
            displayName: user.displayName || "",
            roles: user.roles,
            permissions: user.permissions || [],
            status: user.status
        };
    }

    async function createSession(database, user, userAgent = "") {
        const sessions = database.collection("sessions");
        const users = database.collection("users");
        const timestamp = now();
        const refreshToken = newOpaqueToken();
        const refreshExpiresAt = new Date(timestamp.getTime() + config.refreshTokenDays * 24 * 60 * 60 * 1000);

        await sessions.updateMany(
            { userId: user._id, active: true, revokedAt: { $exists: false } },
            { $set: { active: false, revokedAt: timestamp, revocationReason: "new_login" } }
        );

        const session = {
            userId: user._id,
            tokenHash: hashToken(refreshToken),
            usedRefreshTokenHashes: [],
            active: true,
            expiresAt: refreshExpiresAt,
            createdAt: timestamp,
            lastSeenAt: timestamp,
            userAgentHash: userAgent ? hashToken(userAgent) : ""
        };
        let inserted;
        try {
            inserted = await sessions.insertOne(session);
        } catch (error) {
            if (error?.code !== 11000) throw error;
            await sessions.updateMany(
                { userId: user._id, active: true, revokedAt: { $exists: false } },
                { $set: { active: false, revokedAt: now(), revocationReason: "concurrent_login" } }
            );
            inserted = await sessions.insertOne(session);
        }

        const authVersion = user.authVersion || 0;
        return {
            sessionId: inserted.insertedId,
            accessToken: signAccessToken({ userId: user._id, sessionId: inserted.insertedId, authVersion, config, now: timestamp }),
            refreshToken,
            accessExpiresIn: config.accessTokenMinutes * 60,
            refreshExpiresAt
        };
    }

    async function register(input) {
        const { email, password, displayName } = validateRegistration(input);
        const database = await db();
        const users = database.collection("users");
        const timestamp = now();
        const user = {
            emailNormalized: email,
            passwordHash: await argon2.hash(password, PASSWORD_OPTIONS),
            roles: ["BUYER"],
            permissions: [],
            authVersion: 0,
            status: "active",
            displayName,
            createdAt: timestamp,
            updatedAt: timestamp
        };
        try {
            const result = await users.insertOne(user);
            return { ...publicUser({ ...user, _id: result.insertedId }), createdAt: timestamp };
        } catch (error) {
            if (error?.code === 11000) throw new AuthError(409, "An account with this email already exists.", "ACCOUNT_EXISTS");
            throw error;
        }
    }

    async function login(input, userAgent) {
        const email = normalizeEmail(input?.email);
        const password = input?.password;
        if (!email || email.length > 320 || typeof password !== "string" || password.length > 1024) {
            throw new AuthError(401, "Invalid email or password.", "INVALID_CREDENTIALS");
        }
        const database = await db();
        const user = await database.collection("users").findOne({ emailNormalized: email });
        const hash = user?.passwordHash || DUMMY_PASSWORD_HASH;
        const passwordMatches = await argon2.verify(hash, password).catch(() => false);
        if (!user || !passwordMatches || user.status !== "active") {
            throw new AuthError(401, "Invalid email or password.", "INVALID_CREDENTIALS");
        }
        return { user: publicUser(user), ...await createSession(database, user, userAgent) };
    }

    async function refresh(refreshToken, userAgent) {
        if (typeof refreshToken !== "string" || refreshToken.length < 32 || refreshToken.length > 100) {
            throw new AuthError(401, "Your session has expired. Please sign in again.", "SESSION_INVALID");
        }
        const database = await db();
        const sessions = database.collection("sessions");
        const users = database.collection("users");
        const timestamp = now();
        const tokenHash = hashToken(refreshToken);
        const session = await sessions.findOne({
            tokenHash,
            active: true,
            revokedAt: { $exists: false },
            expiresAt: { $gt: timestamp }
        });

        if (!session) {
            const reusedSession = await sessions.findOne({ "usedRefreshTokenHashes.hash": tokenHash, active: true });
            const rotation = reusedSession?.usedRefreshTokenHashes?.find((entry) => entry.hash === tokenHash);
            if (reusedSession && rotation) {
                const age = timestamp.getTime() - rotation.rotatedAt.getTime();
                if (age <= RECENT_ROTATION_GRACE_MS) {
                    throw new AuthError(409, "A session refresh is already in progress. Retry with the latest session cookie.", "REFRESH_IN_PROGRESS");
                }
                await sessions.updateOne(
                    { _id: reusedSession._id, active: true, revokedAt: { $exists: false } },
                    { $set: { active: false, revokedAt: timestamp, revocationReason: "refresh_token_reuse" } }
                );
            }
            throw new AuthError(401, "Your session has expired. Please sign in again.", "SESSION_INVALID");
        }

        const user = await users.findOne({ _id: session.userId, status: "active" });
        if (!user) {
            await sessions.updateOne({ _id: session._id, active: true }, { $set: { active: false, revokedAt: timestamp, revocationReason: "user_inactive" } });
            throw new AuthError(401, "Your session has expired. Please sign in again.", "SESSION_INVALID");
        }

        const nextRefreshToken = newOpaqueToken();
        const nextHash = hashToken(nextRefreshToken);
        const result = await sessions.updateOne(
            { _id: session._id, tokenHash, active: true, revokedAt: { $exists: false }, expiresAt: { $gt: timestamp } },
            {
                $set: { tokenHash: nextHash, lastSeenAt: timestamp, userAgentHash: userAgent ? hashToken(userAgent) : "" },
                $push: { usedRefreshTokenHashes: { hash: tokenHash, rotatedAt: timestamp } }
            }
        );
        if (result.modifiedCount !== 1) {
            throw new AuthError(409, "A session refresh is already in progress. Retry with the latest session cookie.", "REFRESH_IN_PROGRESS");
        }

        return {
            user: publicUser(user),
            sessionId: session._id,
            accessToken: signAccessToken({ userId: user._id, sessionId: session._id, authVersion: user.authVersion || 0, config, now: timestamp }),
            refreshToken: nextRefreshToken,
            accessExpiresIn: config.accessTokenMinutes * 60,
            refreshExpiresAt: session.expiresAt
        };
    }

    async function authenticate(accessToken) {
        const claims = verifyAccessToken(accessToken, config, now());
        if (!claims || !ObjectId.isValid(claims.sub) || !ObjectId.isValid(claims.sid)) return null;
        const database = await db();
        const userId = new ObjectId(claims.sub);
        const sessionId = new ObjectId(claims.sid);
        const [user, session] = await Promise.all([
            database.collection("users").findOne({ _id: userId, status: "active" }),
            database.collection("sessions").findOne({ _id: sessionId, userId, active: true, revokedAt: { $exists: false }, expiresAt: { $gt: now() } })
        ]);
        if (!user || !session || (user.authVersion || 0) !== claims.ver) return null;
        return { user: publicUser(user), userRecord: user, session };
    }

    async function logout(sessionId) {
        const database = await db();
        await database.collection("sessions").updateOne(
            { _id: new ObjectId(sessionId), active: true },
            { $set: { active: false, revokedAt: now(), revocationReason: "logout" } }
        );
    }

    async function logoutAll(userId) {
        const database = await db();
        const timestamp = now();
        const id = new ObjectId(userId);
        await database.collection("users").updateOne({ _id: id }, { $inc: { authVersion: 1 }, $set: { updatedAt: timestamp } });
        await database.collection("sessions").updateMany(
            { userId: id, active: true },
            { $set: { active: false, revokedAt: timestamp, revocationReason: "logout_all" } }
        );
    }

    async function changePassword(userId, currentPassword, newPassword) {
        if (typeof currentPassword !== "string" || typeof newPassword !== "string" || newPassword.length < 12 || newPassword.length > 128) {
            throw new AuthError(400, "Enter a valid current and new password.", "INVALID_INPUT");
        }
        const database = await db();
        const users = database.collection("users");
        const user = await users.findOne({ _id: new ObjectId(userId), status: "active" });
        if (!user || !await argon2.verify(user.passwordHash, currentPassword).catch(() => false)) {
            throw new AuthError(400, "Current password is incorrect.", "CURRENT_PASSWORD_INVALID");
        }
        const nextHash = await argon2.hash(newPassword, PASSWORD_OPTIONS);
        const timestamp = now();
        const result = await users.updateOne(
            { _id: user._id, passwordHash: user.passwordHash, status: "active" },
            { $set: { passwordHash: nextHash, updatedAt: timestamp }, $inc: { authVersion: 1 } }
        );
        if (result.modifiedCount !== 1) throw new AuthError(409, "The account changed during this request. Please retry.", "ACCOUNT_CHANGED");
        await database.collection("sessions").updateMany(
            { userId: user._id, active: true },
            { $set: { active: false, revokedAt: timestamp, revocationReason: "password_change" } }
        );
    }

    return { register, login, refresh, authenticate, logout, logoutAll, changePassword };
}
