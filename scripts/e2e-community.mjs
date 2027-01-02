// The community link, checked against a running build on a test database:
//   MONGODB_DB=pbwoc_e2e node scripts/e2e-community.mjs http://localhost:3000/woc
// A maintainer saves, changes and clears it; bad and expiring links are refused; someone
// else cannot set it; it shows on the public card, in the "See more" box and next to an
// application; an organiser can set it too. Cleans up after itself.

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { SignJWT } from "jose";
import { MongoClient } from "mongodb";
import { launch, loadEnv } from "./lib.mjs";

const base = process.argv[2] ?? "http://localhost:3000/woc";
const origin = new URL(base).origin;
const env = loadEnv();
const dbName = env.MONGODB_DB || "pbwoc";
if (dbName === "pbwoc") throw new Error("Not on the live database. Set MONGODB_DB to a test one.");

const tag = `community-${Date.now()}`;
const admin = `pbwoc_admin=${createHmac("sha256", env.ADMIN_PASSWORD).update("pbwoc-admin-session-v1").digest("hex")}`;
const mongo = new MongoClient(env.MONGODB_URI);
await mongo.connect();
const db = mongo.db(dbName);
const users = db.collection("users");
const registrations = db.collection("mentor_applications");
const applications = db.collection("applications");
const step = (text) => console.log(`  ${text}`);

async function makeUser(label, role) {
  const uid = `e2e${label}${Date.now()}`.slice(0, 28);
  const now = new Date();
  const maintainer = role === "maintainer";
  await users.insertOne({
    _id: uid,
    email: `${tag}-${label}@example.com`,
    emailVerified: true,
    name: `Test ${label}`,
    photo: null,
    providers: ["google.com"],
    github: { id: 800000000 + Math.floor(Math.random() * 1e6), login: `e2e-${label}` },
    roles: [role],
    country: "IN",
    about: "An account made for the community link test, removed at the end.",
    whyOpenSource: "Made for the community link test, removed at the end of it.",
    domains: ["docs"],
    resume: maintainer
      ? null
      : { id: "e2eresume", name: "cv.pdf", size: 10, type: "application/pdf" },
    picture: maintainer ? { id: "e2epicture", name: "me.png", size: 10, type: "image/png" } : null,
    adult: true,
    agreedToRulesAt: now,
    maintainerTermsAt: maintainer ? now : null,
    promoConsentAt: maintainer ? now : null,
    profileDoneAt: now,
    createdAt: now,
    lastSeenAt: now,
  });
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(uid)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(env.SESSION_SECRET));
  return { uid, email: `${tag}-${label}@example.com`, token, cookie: `pbwoc_session=${token}` };
}

const browser = await launch();
const problems = [];
const made = { users: [], project: null };
try {
  const maintainer = await makeUser("maint", "maintainer");
  const other = await makeUser("other", "maintainer");
  const contributor = await makeUser("contrib", "contributor");
  made.users.push(maintainer.uid, other.uid, contributor.uid);
  const { insertedId } = await registrations.insertOne({
    e2e: tag,
    kind: "mentor",
    name: "Test maint",
    email: maintainer.email,
    projectName: `Zz community ${tag}`,
    repoUrl: "https://github.com/octocat/Hello-World",
    description: "A project that exists only for the community link test.",
    expectations: "Nothing, it is removed at the end.",
    status: "accepted",
    submittedAt: new Date(),
  });
  made.project = insertedId;
  const id = String(insertedId);
  // A second project with an expectation of no link, so the nudge has something to show.
  await registrations.insertOne({
    e2e: tag,
    kind: "mentor",
    name: "Test other",
    email: other.email,
    projectName: `Zz other ${tag}`,
    repoUrl: "https://github.com/octocat/Spoon-Knife",
    description: "Another project for the test.",
    expectations: "Nothing.",
    status: "accepted",
    submittedAt: new Date(),
  });
  await applications.insertOne({
    uid: contributor.uid,
    projectId: id,
    files: {},
    selected: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const put = (url, who = maintainer) =>
    fetch(`${base}/api/projects/${id}/community`, {
      method: "PUT",
      headers: { Origin: origin, Cookie: who.cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });

  console.log("what the server accepts");
  for (const [url, why] of [
    ["http://discord.gg/python", /https/],
    ["javascript:alert(1)", /does not look like a link/],
    ["not a link", /does not look like a link/],
    ["https://discord.gg/doesnotexist-xyz-123", /does not exist or has expired/],
    ["https://" + "a".repeat(400) + ".com", /too long/],
  ]) {
    const response = await put(url);
    assert.equal(response.status, 400, `refused: ${url.slice(0, 40)}`);
    assert.match((await response.json()).error, why);
  }
  assert.equal(
    (await registrations.findOne({ _id: insertedId })).community,
    undefined,
    "nothing was saved",
  );
  step("http, javascript:, junk, a dead Discord invite and an over-long link are all refused");
  assert.equal(
    (await put("https://discord.gg/python", other)).status,
    404,
    "another maintainer cannot set it",
  );
  assert.equal(
    (
      await fetch(`${base}/api/projects/${id}/community`, {
        method: "PUT",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://discord.gg/python" }),
      })
    ).status,
    401,
    "signed out cannot set it",
  );
  step("someone else's account and a signed-out request cannot set it");
  let response = await put("discord.gg/python");
  assert.equal(response.status, 200, "a working, never-expiring Discord invite is saved");
  assert.equal((await response.json()).url, "https://discord.gg/python", "with https added");
  step("a never-expiring Discord invite typed without https is saved as https://discord.gg/python");

  console.log("where it shows");
  const page = await (await browser.newContext()).newPage();
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto(`${base}/projects#${id}`, { waitUntil: "load" });
  await page.locator(".project-dialog[open]").waitFor({ timeout: 15000 });
  const inBox = page.locator(".project-dialog a", { hasText: "Join on Discord" });
  assert.equal(await inBox.count(), 2, "the See more box has the link and a button");
  assert.equal(await inBox.first().getAttribute("href"), "https://discord.gg/python");
  assert.equal(await inBox.first().getAttribute("target"), "_blank");
  assert.match(await inBox.first().getAttribute("rel"), /noopener/);
  step("the public See more box shows Join on Discord, opening safely in a new tab");

  const mine = await browser.newContext();
  await mine.addCookies([{ name: "pbwoc_session", value: contributor.token, url: origin }]);
  const minePage = await mine.newPage();
  minePage.on("pageerror", (error) => problems.push(error.message));
  await minePage.goto(`${base}/dashboard/mine`, { waitUntil: "load" });
  assert.equal(
    await minePage.locator(".mine-item a", { hasText: "Join on Discord" }).count(),
    1,
    "next to the application",
  );
  step("a contributor who applied sees it next to their application");

  const owner = await browser.newContext();
  await owner.addCookies([{ name: "pbwoc_session", value: maintainer.token, url: origin }]);
  const ownerPage = await owner.newPage();
  ownerPage.on("pageerror", (error) => problems.push(error.message));
  await ownerPage.goto(`${base}/dashboard/maintain/${id}/community`, { waitUntil: "load" });
  assert.equal(await ownerPage.inputValue("#community-url"), "https://discord.gg/python");
  await ownerPage.fill("#community-url", "https://join.slack.com/t/example/shared_invite/abc");
  assert.ok(
    await ownerPage.getByText("Join on Slack").count(),
    "the preview follows what is typed",
  );
  await ownerPage.getByRole("button", { name: "Save link" }).click();
  await ownerPage.getByText("Saved. It is on your project now.").waitFor({ timeout: 15000 });
  assert.match((await registrations.findOne({ _id: insertedId })).community, /slack\.com/);
  await ownerPage.getByRole("button", { name: "Remove the link" }).click();
  await ownerPage.getByText("Removed.").waitFor({ timeout: 15000 });
  assert.equal((await registrations.findOne({ _id: insertedId })).community, undefined, "cleared");
  await ownerPage.fill("#community-url", "http://example.com");
  await ownerPage.getByRole("button", { name: "Save link" }).click();
  await ownerPage.locator(".field-problem").waitFor({ timeout: 15000 });
  step("the maintainer page previews, saves, changes, removes, and shows why a link is refused");

  await ownerPage.goto(`${base}/dashboard/maintain`, { waitUntil: "load" });
  assert.ok(
    await ownerPage.locator(".community-nudge").count(),
    "projects without a link get the note",
  );
  step("the maintainer's project list has the short note while there is no link");

  console.log("organisers");
  const patch = (community) =>
    fetch(`${base}/api/admin/applications/${id}`, {
      method: "PATCH",
      headers: { Origin: origin, Cookie: admin, "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "mentor", community }),
    });
  assert.equal((await patch("https://discord.gg/doesnotexist-xyz-123")).status, 400);
  assert.equal((await patch("https://t.me/example_group")).status, 200);
  assert.equal(
    (await registrations.findOne({ _id: insertedId })).community,
    "https://t.me/example_group",
  );
  assert.equal((await patch("")).status, 200);
  assert.equal((await registrations.findOne({ _id: insertedId })).community, undefined);
  step("an organiser can set and clear it, with the same checks");

  assert.deepEqual(problems, [], "no page errors");
  console.log("ok: the community link saves, shows and refuses what it should");
} finally {
  await browser.close();
  await registrations.deleteMany({ e2e: tag });
  await users.deleteMany({ _id: { $in: made.users } });
  if (made.project) await applications.deleteMany({ projectId: String(made.project) });
  await db
    .collection("rate_limits")
    .deleteMany({ _id: { $regex: "^(account-write|admin-write):" } });
  if (problems.length) console.log("seen along the way:\n  " + problems.join("\n  "));
  await mongo.close();
}
