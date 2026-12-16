// Run only on the source provider. Never replace the original records.
import { closeStore, getStore } from "../src/server/identity/storage";
import { decryptTotpSecret } from "../src/server/identity/totp";
import { decryptClientSecret } from "../src/server/identity/client-secret";
import { pairwiseSubject } from "../src/server/identity/security";
import { openRecord, records, reference, seal, subjectSector } from "../src/server/identity/continuity";

async function prepare() {
  const { collections } = await getStore();
  const target = await records();
  const clients = await collections.clients.find({}, { projection: {
    clientId: 1, allowedOrigins: 1, redirectUris: 1, clientSecretEncrypted: 1,
  } }).toArray();
  async function save(id: string, value: string) {
    const record = await target.findOneAndUpdate({ _id: id },
      { $setOnInsert: { sealed: seal(id, value) } }, { upsert: true, returnDocument: "after" });
    if (!record || openRecord(id, record.sealed) !== value) throw Error("Continuity validation failed");
  }
  for (const client of clients) {
    const encrypted = client.clientSecretEncrypted;
    if (encrypted) await save(reference("client", client._id, encrypted), decryptClientSecret(encrypted));
  }
  for await (const user of collections.users.find({}, { projection: { mfaTotpSecretEncrypted: 1 } })) {
    const encrypted = user.mfaTotpSecretEncrypted;
    if (encrypted) await save(reference("totp", user._id, encrypted), decryptTotpSecret(encrypted));
    for (const client of clients) {
      await save(reference("subject", user._id, subjectSector(client)), await pairwiseSubject(user, client));
    }
  }
  console.log("Identity continuity records verified.");
}

if (process.env.VERCEL_ENV === "production" && process.env.KARMANCOS_MIGRATION_KEY_B64 &&
    process.env.KARMANCOS_CONTINUITY !== "1") {
  try { await prepare(); } catch (error) {
    console.error("Identity migration failed:", error instanceof Error ? error.name : "unknown");
    process.exitCode = 1;
  } finally { await closeStore(); }
}
