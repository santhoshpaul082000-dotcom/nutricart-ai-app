import argon2 from "argon2";
import { ObjectId } from "mongodb";
import { hashToken, newOpaqueToken, signAccessToken, verifyAccessToken } from "./authTokens.js";

const DUMMY_PASSWORD_HASH = "$argon2id$v=19$m=65536,t=3,p=4$mz9bN2ai/nQGl8ts4Ln8Xw$BVNuC4odv2A8gG3MGHsnCZs6nkB7mxvl8Ilxutlhe2U";
const PASSWORD_OPTIONS = { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 };
const RECENT_ROTATION_GRACE_MS = 5_000;
const NUTRITION_PROFILE_FIELDS = [
    "age",
    "nutritionGoals",
    "allergies",
    "avoidedIngredients",
    "foodTypePreferences",
    "texturePreferences",
    "tastePreferences"
];
const NUTRITION_GOALS = ["Muscle Building", "Weight Management", "High Protein", "Daily Nutrition", "General Wellness", "Other"];
const COMMON_ALLERGIES = ["Peanuts", "Tree Nuts", "Milk", "Soy", "Gluten", "Eggs", "Shellfish", "Sesame"];
const FOOD_TYPES = ["Solid", "Liquid", "Both"];
const TEXTURE_PREFERENCES = ["Crispy", "Crunchy", "Soft", "Chewy / Biteable", "Smooth"];
const TASTE_PREFERENCES = ["Sweet", "Salty", "Spicy", "Sour", "Bitter", "Chocolate", "Fruity", "Neutral", "No Preference"];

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

function nutritionProfileError(field) {
    throw new AuthError(400, `${field} is invalid.`, "INVALID_NUTRITION_PROFILE");
}

function normalizeChoiceArray(value, field, choices, maximum) {
    if (!Array.isArray(value) || value.length > maximum) nutritionProfileError(field);
    const choicesByName = new Map(choices.map((choice) => [choice.toLowerCase(), choice]));
    const normalized = value.map((entry) => {
        if (typeof entry !== "string" || !entry.trim() || entry.trim().length > 100) nutritionProfileError(field);
        const cleaned = entry.trim();
        const canonical = choicesByName.get(cleaned.toLowerCase());
        if (!canonical) nutritionProfileError(field);
        return canonical;
    });
    return [...new Set(normalized)];
}

function normalizeTextArray(value, field, maximum) {
    if (!Array.isArray(value) || value.length > maximum) nutritionProfileError(field);
    const normalized = value.map((entry) => {
        if (typeof entry !== "string" || !entry.trim() || entry.trim().length > 100) nutritionProfileError(field);
        return entry.trim();
    });
    const unique = new Map(normalized.map((entry) => [entry.toLowerCase(), entry]));
    return [...unique.values()];
}

export function validateNutritionProfileInput(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) nutritionProfileError("nutritionProfile");
    const allowed = new Set(NUTRITION_PROFILE_FIELDS);
    const unknownField = Object.keys(input).find((field) => !allowed.has(field));
    if (unknownField) nutritionProfileError(`nutritionProfile.${unknownField}`);

    const profile = {};
    if (Object.hasOwn(input, "age")) {
        if (input.age !== null && (!Number.isInteger(input.age) || input.age < 1 || input.age > 120)) nutritionProfileError("age");
        profile.age = input.age;
    }
    if (Object.hasOwn(input, "nutritionGoals")) {
        profile.nutritionGoals = normalizeChoiceArray(input.nutritionGoals, "nutritionGoals", NUTRITION_GOALS, 6);
    }
    if (Object.hasOwn(input, "allergies")) {
        const rawAllergies = normalizeTextArray(input.allergies, "allergies", 50);
        const sentinels = rawAllergies.map((entry) => entry.toLowerCase());
        if (sentinels.includes("none")) {
            if (rawAllergies.length !== 1) nutritionProfileError("allergies");
            profile.allergies = [];
        } else {
            const otherSelected = sentinels.includes("other");
            const allergies = rawAllergies.filter((entry) => entry.toLowerCase() !== "other");
            const knownAllergies = new Map(COMMON_ALLERGIES.map((allergy) => [allergy.toLowerCase(), allergy]));
            profile.allergies = allergies.map((allergy) => knownAllergies.get(allergy.toLowerCase()) || allergy);
            if (otherSelected && !profile.allergies.some((allergy) => !COMMON_ALLERGIES.includes(allergy))) {
                nutritionProfileError("allergies");
            }
        }
    }
    if (Object.hasOwn(input, "avoidedIngredients")) {
        profile.avoidedIngredients = normalizeTextArray(input.avoidedIngredients, "avoidedIngredients", 50);
    }
    if (Object.hasOwn(input, "foodTypePreferences")) {
        if (input.foodTypePreferences === null) {
            profile.foodTypePreferences = null;
        } else {
            profile.foodTypePreferences = normalizeChoiceArray([input.foodTypePreferences], "foodTypePreferences", FOOD_TYPES, 1)[0];
        }
    }
    if (Object.hasOwn(input, "texturePreferences")) {
        profile.texturePreferences = normalizeChoiceArray(input.texturePreferences, "texturePreferences", TEXTURE_PREFERENCES, 5);
    }
    if (Object.hasOwn(input, "tastePreferences")) {
        profile.tastePreferences = normalizeChoiceArray(input.tastePreferences, "tastePreferences", TASTE_PREFERENCES, 9);
        if (profile.tastePreferences.includes("No Preference") && profile.tastePreferences.length > 1) {
            nutritionProfileError("tastePreferences");
        }
    }
    return profile;
}

function defaultNutritionProfile(timestamp, profileCompleted = false) {
    return {
        nutritionGoals: [],
        allergies: [],
        avoidedIngredients: [],
        foodTypePreferences: null,
        texturePreferences: [],
        tastePreferences: [],
        profileCompleted,
        updatedAt: timestamp
    };
}

function editableNutritionProfile(profile) {
    return Object.fromEntries(NUTRITION_PROFILE_FIELDS
        .filter((field) => Object.hasOwn(profile, field))
        .map((field) => [field, profile[field]]));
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
    const nutritionProfile = input.nutritionProfile === undefined
        ? undefined
        : validateNutritionProfileInput(input.nutritionProfile);
    return { email, password, displayName, nutritionProfile };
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

    async function getCustomerNutritionProfile(userId) {
        if (!ObjectId.isValid(userId)) throw new AuthError(400, "Customer ID is invalid.", "INVALID_INPUT");
        const user = await (await db()).collection("users").findOne({
            _id: new ObjectId(userId),
            status: "active",
            roles: "BUYER"
        }, { projection: { displayName: 1, nutritionProfile: 1 } });
        if (!user) throw new AuthError(404, "Customer profile was not found.", "PROFILE_NOT_FOUND");
        const savedProfile = user.nutritionProfile || {};
        const nutritionProfile = {
            ...defaultNutritionProfile(savedProfile.updatedAt instanceof Date ? savedProfile.updatedAt : null, savedProfile.profileCompleted === true),
            ...editableNutritionProfile(savedProfile),
            profileCompleted: savedProfile.profileCompleted === true,
            updatedAt: savedProfile.updatedAt instanceof Date ? savedProfile.updatedAt : null
        };
        return { displayName: user.displayName || "", nutritionProfile };
    }

    async function updateCustomerNutritionProfile(userId, input) {
        if (!ObjectId.isValid(userId)) throw new AuthError(400, "Customer ID is invalid.", "INVALID_INPUT");
        const database = await db();
        const users = database.collection("users");
        const id = new ObjectId(userId);
        const user = await users.findOne(
            { _id: id, status: "active", roles: "BUYER" },
            { projection: { nutritionProfile: 1 } }
        );
        if (!user) throw new AuthError(404, "Customer profile was not found.", "PROFILE_NOT_FOUND");
        const updatedAt = now();
        const current = editableNutritionProfile(user.nutritionProfile || {});
        const changes = validateNutritionProfileInput(input);
        const nutritionProfile = {
            ...defaultNutritionProfile(updatedAt, true),
            ...current,
            ...changes,
            profileCompleted: true,
            updatedAt
        };
        if (changes.age === null) delete nutritionProfile.age;
        const result = await users.updateOne(
            { _id: id, status: "active", roles: "BUYER" },
            { $set: { nutritionProfile, updatedAt } }
        );
        if (result.matchedCount !== 1) throw new AuthError(409, "The customer profile changed. Please retry.", "PROFILE_CHANGED");
        return nutritionProfile;
    }

    async function createSession(database, user, userAgent = "") {
        const sessions = database.collection("sessions");
        const users = database.collection("users");
        const timestamp = now();
        const refreshToken = newOpaqueToken();
        const refreshExpiresAt = new Date(timestamp.getTime() + config.refreshTokenDays * 24 * 60 * 60 * 1000);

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
            throw new AuthError(503, "Could not create a session. Please retry.", "SESSION_CREATE_FAILED");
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
        const { email, password, displayName, nutritionProfile: nutritionProfileInput } = validateRegistration(input);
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
            nutritionProfile: {
                ...defaultNutritionProfile(timestamp, nutritionProfileInput !== undefined),
                ...Object.fromEntries(Object.entries(nutritionProfileInput || {}).filter(([field, value]) => field !== "age" || value !== null))
            },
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

    return {
        register,
        login,
        refresh,
        authenticate,
        logout,
        logoutAll,
        changePassword,
        getCustomerNutritionProfile,
        updateCustomerNutritionProfile
    };
}
