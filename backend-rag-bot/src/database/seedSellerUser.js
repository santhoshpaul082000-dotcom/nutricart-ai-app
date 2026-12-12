export async function ensureSeedSellerUser(db, sellerProfile, passwordHash, now) {
    const users = db.collection("users");
    const user = await users.findOne({ _id: sellerProfile.userId });
    if (user) return user;

    const candidate = {
        _id: sellerProfile.userId,
        emailNormalized: `seed-seller-${sellerProfile.userId.toHexString()}@seed.nutricart.invalid`,
        passwordHash,
        roles: ["SELLER"],
        permissions: [],
        authVersion: 0,
        status: "active",
        displayName: sellerProfile.companyName,
        createdAt: now,
        updatedAt: now
    };

    try {
        await users.insertOne(candidate);
        return candidate;
    } catch (error) {
        if (error?.code !== 11000) throw error;
        const existing = await users.findOne({ _id: sellerProfile.userId });
        if (existing) return existing;
        throw error;
    }
}
