#!/usr/bin/env node
// Read-only App Store Connect view of iOS versions: lists versions and their states; with a version
// argument, also lists that version's screenshot sets and file names. Never creates or submits anything.
// Key id, issuer and key path come from apps/mobile/eas.json.
//   node scripts/deploy/asc-release-version.mjs                 list versions and states
//   node scripts/deploy/asc-release-version.mjs <version>       also list that version's screenshots
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

const version = process.argv[2];

const eas = JSON.parse(readFileSync(new URL("../../apps/mobile/eas.json", import.meta.url), "utf8"));
const { ascAppId, ascApiKeyPath, ascApiKeyId, ascApiKeyIssuerId } = eas.submit.production.ios;
const b64 = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
const head = b64({ alg: "ES256", kid: ascApiKeyId, typ: "JWT" });
const now = Math.floor(Date.now() / 1000);
const body = b64({ iss: ascApiKeyIssuerId, iat: now, exp: now + 600, aud: "appstoreconnect-v1" });
const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key: createPrivateKey(readFileSync(ascApiKeyPath)), dsaEncoding: "ieee-p1363" });
const auth = { Authorization: `Bearer ${head}.${body}.${sig.toString("base64url")}` };
const api = "https://api.appstoreconnect.apple.com/v1";

async function get(path) {
  const r = await fetch(api + path, { headers: auth });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error(r.status, JSON.stringify(j.errors?.map((e) => e.detail ?? e.title))); process.exit(1); }
  return j;
}

const list = await get(`/apps/${ascAppId}/appStoreVersions?filter[platform]=IOS&limit=10`);
for (const v of list.data) console.log(v.attributes.versionString, v.attributes.appStoreState, v.id);
if (!version) process.exit(0);

const found = await get(`/apps/${ascAppId}/appStoreVersions?filter[platform]=IOS&filter[versionString]=${encodeURIComponent(version)}&limit=10`);
const v = found.data.find((x) => x.attributes.versionString === version);
if (!v) { console.error(`version ${version} not found`); process.exit(1); }
const locs = await get(`/appStoreVersions/${v.id}/appStoreVersionLocalizations`);
for (const loc of locs.data) {
  console.log(`locale ${loc.attributes.locale}`);
  const sets = await get(`/appStoreVersionLocalizations/${loc.id}/appScreenshotSets?limit=50`);
  for (const set of sets.data) {
    const shots = await get(`/appScreenshotSets/${set.id}/appScreenshots?limit=50`);
    console.log(`  set ${set.attributes.screenshotDisplayType} (${shots.data.length} screenshots)`);
    for (const s of shots.data) {
      console.log(`    ${s.attributes.fileName} ${s.attributes.fileSize} ${s.attributes.assetDeliveryState?.state ?? ""} ${s.id}`);
    }
  }
}
