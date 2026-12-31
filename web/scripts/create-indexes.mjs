import { MongoClient } from "mongodb";
import { ensureIndexes } from "./indexes.mjs";

const uri = process.env.MONGODB_URI;
if (!uri) {
  throw new Error("Set MONGODB_URI before running the database index migration.");
}

const client = new MongoClient(uri, {
  appName: "karmancos-id-index-migration",
  maxPoolSize: 2,
  minPoolSize: 0,
  serverSelectionTimeoutMS: 8000,
  connectTimeoutMS: 8000,
});

function databaseFromUri(value) {
  try {
    const path = new URL(value).pathname.replace(/^\//, "");
    return path ? decodeURIComponent(path) : undefined;
  } catch {
    return undefined;
  }
}

try {
  await client.connect();
  const databaseName = process.env.MONGODB_DATABASE || databaseFromUri(uri) || "karmancosid";
  const database = client.db(databaseName);

  const refreshTokens = await database.collection("oauth_authorizations").updateMany(
    // Only tokens from before rotation families: newer ones carry a date on purpose (browser apps, already used tokens).
    { kind: "refresh_token", grantId: { $exists: false }, consumedAt: { $exists: false }, expiresAt: { $gt: new Date() } },
    { $unset: { expiresAt: "" } },
  );

  const failed = await ensureIndexes(database);
  if (failed.length) throw new Error(`Some indexes could not be created: ${failed.join(", ")}`);

  process.stdout.write(`Indexes are current for database ${databaseName}; ${refreshTokens.modifiedCount} active refresh token(s) migrated to no expiry.\n`);
} finally {
  await client.close();
}
