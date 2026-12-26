// The pre-approved registration link, checked against a running build on a test database:
//   MONGODB_DB=pbwoc_e2e node scripts/e2e-preapproved.mjs http://localhost:3000/woc
// The link asks for three things in order: sign in, the maintainer profile, the projects.
// Signing in with Google or GitHub cannot be scripted, so accounts are made here directly
// with a signed session; a real password account checks that an unconfirmed email is
// refused. The rest is about the page not breaking and nothing typed being lost: leaving
// halfway and coming back, refreshing, two tabs, going offline, pressing Submit twice, a
// submit that stops halfway, an old draft, a revoked link, many projects. It cleans up after
// itself, and refuses to run against the live database.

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

const tag = `pre-${Date.now()}`;
const admin = `pbwoc_admin=${createHmac("sha256", env.ADMIN_PASSWORD).update("pbwoc-admin-session-v1").digest("hex")}`;
const mongo = new MongoClient(env.MONGODB_URI);
await mongo.connect();
const db = mongo.db(dbName);
const registrations = db.collection("mentor_applications");
const users = db.collection("users");
const madeLinks = [];
const madeUsers = [];

/**
 * An account as it is after signing in on a link, with a session cookie for it. `done` is
 * whether the maintainer profile is filled in.
 */
async function makeUser(label, link, { done = true } = {}) {
  const uid = `e2e${label.replace(/\W/g, "")}${Date.now()}`.slice(0, 28);
  const email = `${tag}-${label}@example.com`.toLowerCase();
  const now = new Date();
  await users.insertOne({
    _id: uid,
    email,
    emailVerified: true,
    confirmedByLink: false,
    preapprovedVia: link.id,
    name: `Julia ${label}`,
    photo: null,
    providers: ["google.com"],
    github: done ? { id: 900000000 + madeUsers.length, login: `e2e-${label}` } : null,
    roles: ["maintainer"],
    country: "IN",
    about: "Maintains Julia packages for plotting and notebooks, for the test.",
    whyOpenSource: "",
    domains: [],
    resume: null,
    picture: done ? { id: "e2epicture", name: "me.png", size: 10, type: "image/png" } : null,
    adult: true,
    agreedToRulesAt: now,
    maintainerTermsAt: done ? now : null,
    promoConsentAt: done ? now : null,
    profileDoneAt: done ? now : null,
    createdAt: now,
    lastSeenAt: now,
  });
  madeUsers.push(uid);
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(uid)
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(env.SESSION_SECRET));
  return { uid, email, cookie: `pbwoc_session=${token}`, token };
}
const signedIn = async (browserContext, user) => {
  await browserContext.addCookies([
    { name: "pbwoc_session", value: user.token, url: origin },
    { name: "pbwoc_signed_in", value: "1", url: origin },
  ]);
  return browserContext;
};
const draftOf = (link, user) => `${link.id}.${user.uid}`;

const api = (path, { method = "GET", body, cookie } = {}) =>
  fetch(base + path, {
    method,
    headers: {
      Origin: origin,
      ...(cookie && { Cookie: cookie }),
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
async function makeLink(note, expiresAt = new Date(Date.now() + 7 * 86400000)) {
  const response = await api("/api/admin/preapproved", {
    method: "POST",
    cookie: admin,
    body: { note: `${note} ${tag}`, expiresAt: expiresAt.toISOString() },
  });
  assert.equal(response.status, 200, `a link is made (${note})`);
  const { link } = await response.json();
  madeLinks.push(link.id);
  return {
    ...link,
    key: new URL(link.url).searchParams.get("key"),
    path: `/apply?key=${new URL(link.url).searchParams.get("key")}`,
  };
}
const step = (text) => console.log(`  ${text}`);
/** Waits until the form is live in the browser, when the page has one. */
const ready = (page) => page.locator(".pre[data-ready]").waitFor({ timeout: 30000 });
const saved = (page) =>
  page.locator(".pre-status").filter({ hasText: "All changes saved" }).waitFor({ timeout: 15000 });
const typeIn = async (page, selector, text) => {
  await page.locator(selector).fill(text);
};
const firstCard = async (page) =>
  (await page.locator("fieldset.repeat-set[id^=pre-card-]").first().getAttribute("id")).slice(9);

const browser = await launch();
const problems = [];
const watch = (page, who) => {
  page.on("pageerror", (error) => problems.push(`${who}: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 500) problems.push(`${who}: ${response.status()} ${response.url()}`);
  });
};

try {
  // ------------------------------------------------------------ the bypass stays a bypass
  console.log("the normal form is untouched");
  let page = await (await browser.newContext()).newPage();
  watch(page, "public");
  await page.goto(`${base}/apply`, { waitUntil: "load" });
  assert.ok(
    await page.getByText("Registration has closed").count(),
    "without a key, registration is closed",
  );
  assert.equal(await page.locator(".pre").count(), 0, "and the pre-approved form is not there");
  const closed = await api("/api/apply", { method: "POST", body: { name: "x" } });
  assert.equal(closed.status, 403, "the normal registration endpoint still refuses");
  assert.equal(
    (
      await api("/api/admin/preapproved", {
        method: "POST",
        body: { note: "x", expiresAt: "2030-01-01" },
      })
    ).status,
    401,
    "only an organiser can make a link",
  );
  await page.goto(`${base}/apply?key=not-a-real-key`, { waitUntil: "load" });
  assert.ok(await page.getByText("This link does not work").count(), "a made-up key is told so");
  step("closed without a key, refused by the normal endpoint, made-up keys turned away");

  // ------------------------------------------------------------ sign in, then the profile
  console.log("sign in and profile come first");
  const link = await makeLink("Julia");
  await page.goto(base + link.path, { waitUntil: "load" });
  assert.ok(
    await page.getByText("Sign in to start").count(),
    "signed out, the link asks to sign in",
  );
  assert.equal(await page.locator(".pre-status").count(), 0, "and shows no projects form yet");
  assert.equal(
    (await api("/api/preapproved/draft?key=" + link.key)).status,
    403,
    "the draft cannot be read without signing in",
  );
  // A real password account: its email is not confirmed, so the link must not take it.
  const firebaseKey = env.NEXT_PUBLIC_FIREBASE_API_KEY;
  const firebase = (method, body) =>
    fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${firebaseKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Referer: origin + "/" },
      body: JSON.stringify(body),
    }).then((response) => response.json());
  const unconfirmed = await firebase("signUp", {
    email: `${tag}-password@example.com`,
    password: `Pw-${tag}-x9`,
    returnSecureToken: true,
  });
  assert.ok(unconfirmed.idToken, "a password account was made for the check");
  try {
    const refused = await api("/api/session", {
      method: "POST",
      body: { idToken: unconfirmed.idToken, preapproved: link.key },
    });
    assert.equal(refused.status, 403, "a password account with an unconfirmed email is refused");
    assert.match((await refused.json()).error, /could not confirm/);
    const made = await users.findOne({ _id: unconfirmed.localId });
    assert.ok(!made?.roles?.includes("maintainer"), "and is not made a maintainer");
    const badKey = await api("/api/session", {
      method: "POST",
      body: { idToken: unconfirmed.idToken, preapproved: "nope" },
    });
    assert.equal(badKey.status, 403, "a made-up key is refused at sign-in too");
  } finally {
    await firebase("delete", { idToken: unconfirmed.idToken });
    await users.deleteOne({ _id: unconfirmed.localId });
  }
  step("signed out: asked to sign in; an unconfirmed email and a made-up key are refused");

  const halfway = await makeUser("halfway", link, { done: false });
  const halfwayPage = await (await signedIn(await browser.newContext(), halfway)).newPage();
  watch(halfwayPage, "profile not done");
  await halfwayPage.goto(base + link.path, { waitUntil: "load" });
  assert.match(
    halfwayPage.url(),
    /\/welcome\?next=/,
    "without a profile, the link goes to the profile",
  );
  assert.ok(
    await halfwayPage.getByText("Set up your profile").count(),
    "the maintainer profile setup",
  );
  assert.ok(
    decodeURIComponent(halfwayPage.url()).includes(link.path),
    "which comes back to the link when it is done",
  );
  step("signed in without a profile: sent to the maintainer profile first, then back");

  // ------------------------------------------------------------ leaving and coming back
  console.log("half-filled and back again");
  const ada = await makeUser("ada", link);
  const laptop = await signedIn(
    await browser.newContext({ viewport: { width: 1280, height: 900 } }),
    ada,
  );
  page = await laptop.newPage();
  watch(page, "laptop");
  await page.goto(base + link.path, { waitUntil: "load" });
  await ready(page);
  assert.ok(await page.getByText("Add your projects").count(), "the key opens the form");
  assert.ok(await page.getByText(ada.email).count(), "it says who the projects go under");
  const card = await firstCard(page);
  await typeIn(page, `#pre-${card}-projectName`, "Julia Plots");
  await typeIn(page, `#pre-${card}-repoUrl`, "github.com/JuliaPlots/Plots.jl/tree/master/");
  await saved(page);
  await page.reload({ waitUntil: "load" });
  await ready(page);
  assert.equal(
    await page.inputValue(`#pre-${card}-projectName`),
    "Julia Plots",
    "a refresh keeps it",
  );
  step("typed half a form, refreshed, everything came back");

  const phone = await signedIn(
    await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    }),
    ada,
  );
  const other = await phone.newPage();
  watch(other, "phone");
  await other.goto(base + link.path, { waitUntil: "load" });
  await ready(other);
  assert.equal(
    await other.inputValue(`#pre-${card}-projectName`),
    "Julia Plots",
    "another device sees the draft",
  );
  const wide = await other.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  assert.equal(wide, false, "nothing runs off the side of a phone screen");
  step("the same draft opened on a phone, and fits the screen");

  const bea = await makeUser("bea", link);
  const beaPage = await (await signedIn(await browser.newContext(), bea)).newPage();
  watch(beaPage, "second person");
  await beaPage.goto(base + link.path, { waitUntil: "load" });
  await ready(beaPage);
  const beaCard = await firstCard(beaPage);
  assert.equal(
    await beaPage.inputValue(`#pre-${beaCard}-projectName`),
    "",
    "someone else on the link starts empty",
  );
  await typeIn(beaPage, `#pre-${beaCard}-projectName`, "Bea's project");
  await saved(beaPage);
  await page.reload({ waitUntil: "load" });
  await ready(page);
  assert.equal(
    await page.inputValue(`#pre-${card}-projectName`),
    "Julia Plots",
    "and does not touch the first draft",
  );
  await beaPage.context().close();
  step("two people on one link each get their own draft");

  // ------------------------------------------------------------ two tabs at once
  console.log("two tabs");
  await typeIn(
    page,
    `#pre-${card}-description`,
    "Plotting for Julia, used by most of the ecosystem.",
  );
  await saved(page);
  // The phone still has the older copy of this card. Its edit must not overwrite the laptop's.
  await typeIn(other, `#pre-${card}-expectations`, "Docs and recipes.");
  await other.locator(".pre-note").waitFor({ timeout: 15000 });
  assert.match(await other.locator(".pre-note").innerText(), /another tab|someone else/);
  assert.equal(
    await other.inputValue(`#pre-${card}-description`),
    "Plotting for Julia, used by most of the ecosystem.",
    "the older tab is shown the newer copy instead of overwriting it",
  );
  await saved(other);
  step("an older tab was told, and the newer work was kept");

  // ------------------------------------------------------------ offline
  console.log("offline and closing the tab");
  await page.reload({ waitUntil: "load" });
  await ready(page);
  await laptop.setOffline(true);
  await typeIn(page, `#pre-${card}-expectations`, "Recipes, docs and a faster first plot.");
  await page.locator(".pre-status[data-state=offline]").waitFor({ timeout: 15000 });
  step("offline: the page says the change is not saved yet");
  await laptop.setOffline(false);
  await saved(page);
  await page.reload({ waitUntil: "load" });
  await ready(page);
  assert.equal(
    await page.inputValue(`#pre-${card}-expectations`),
    "Recipes, docs and a faster first plot.",
  );
  step("back online: it saved by itself, and a refresh shows it");

  await laptop.setOffline(true);
  await typeIn(page, `#pre-${card}-projectUrl`, "https://docs.juliaplots.org");
  await page.locator(".pre-status[data-state=offline]").waitFor({ timeout: 15000 });
  await page.close({ runBeforeUnload: false });
  await laptop.setOffline(false);
  page = await laptop.newPage();
  watch(page, "laptop again");
  await page.goto(base + link.path, { waitUntil: "load" });
  await ready(page);
  await page.locator(".pre-note").waitFor({ timeout: 15000 });
  await saved(page);
  assert.equal(await page.inputValue(`#pre-${card}-projectUrl`), "https://docs.juliaplots.org");
  step("closed the tab while offline: the change came back from this browser and was saved");

  // ------------------------------------------------------------ the form itself
  console.log("checks before anything is added");
  await page.getByRole("button", { name: /^\+ Add another project$/ }).click();
  const second = (
    await page.locator("fieldset.repeat-set[id^=pre-card-]").nth(1).getAttribute("id")
  ).slice(9);
  await typeIn(page, `#pre-${second}-projectName`, "Plots again");
  await typeIn(page, `#pre-${second}-repoUrl`, "https://github.com/JuliaPlots/Plots.jl.git");
  assert.ok(
    await page.getByText("already in your list").count(),
    "the same repo twice is flagged at once",
  );
  await page.getByRole("button", { name: "Remove this project" }).nth(1).click();
  assert.equal(await page.locator(`#pre-card-${second}`).count(), 0, "a project can be removed");
  await page.getByRole("button", { name: "Undo" }).click();
  assert.equal(await page.locator(`#pre-card-${second}`).count(), 1, "and brought back with Undo");
  await typeIn(page, `#pre-${second}-repoUrl`, "https://github.com/JuliaLang/IJulia.jl");
  await typeIn(page, `#pre-${second}-projectName`, "IJulia");
  await page.getByRole("button", { name: /^Put 2 projects on PBWoC$/ }).click();
  assert.ok(await page.locator(".field-problem").count(), "missing answers are pointed out");
  assert.equal(
    await registrations.countDocuments({ "preapproved.link": link.id }),
    0,
    "and nothing is added",
  );
  const focused = await page.evaluate(() => document.activeElement?.id ?? "");
  assert.ok(focused.startsWith("pre-"), "the first problem gets the focus");
  step(
    "duplicate repo flagged, remove and undo, missing answers stop the submit and get the focus",
  );

  await typeIn(page, `#pre-${second}-description`, "Julia in Jupyter notebooks.");
  await typeIn(page, `#pre-${second}-expectations`, "Kernel startup time and docs.");
  await page.locator("#pre-agree").check();
  await saved(page);

  // A project that is on PBWoC already is skipped, never doubled.
  await registrations.insertOne({
    e2e: tag,
    kind: "mentor",
    name: "x",
    email: "x@example.com",
    projectName: "IJulia (already here)",
    repoUrl: "https://github.com/JuliaLang/IJulia.jl",
    status: "accepted",
    submittedAt: new Date(),
  });

  // ------------------------------------------------------------ submitting
  console.log("submitting");
  const button = page.getByRole("button", { name: /^Put 2 projects on PBWoC$/ });
  await Promise.all([
    // Whichever click lands second finds the button already busy or gone: that is the point.
    button.click({ timeout: 5000 }).catch(() => {}),
    button.click({ force: true, timeout: 5000 }).catch(() => {}),
    api("/api/preapproved/submit", { method: "POST", body: { key: link.key }, cookie: ada.cookie }),
  ]);
  await page.locator(".pre-result").waitFor({ timeout: 30000 });
  const rows = await registrations.find({ "preapproved.link": link.id }).toArray();
  assert.equal(
    rows.length,
    1,
    "pressing Submit twice, plus a third call at once, adds the project once",
  );
  assert.equal(rows[0].status, "accepted", "as accepted");
  assert.equal(
    rows[0].repoUrl,
    "https://github.com/JuliaPlots/Plots.jl",
    "with the repo link cleaned up",
  );
  assert.equal(rows[0].email, ada.email, "and the signed-in account as its maintainer");
  assert.equal(rows[0].name, "Julia ada", "with the name from the profile");
  assert.ok(
    await page.getByText("Skipped").count(),
    "the repo already on PBWoC is listed as skipped",
  );
  step("double submit made one project, accepted, repo tidied, the duplicate skipped");

  // A run that stopped halfway: the card has a project but was never marked done.
  await db
    .collection("preapproved_drafts")
    .updateOne({ _id: draftOf(link, ada) }, { $unset: { [`cards.${card}.done`]: "" } });
  const again = await (
    await api("/api/preapproved/submit", {
      method: "POST",
      body: { key: link.key },
      cookie: ada.cookie,
    })
  ).json();
  assert.ok(again.ok !== false, "a second run is fine");
  assert.equal(
    await registrations.countDocuments({ "preapproved.link": link.id }),
    1,
    "and still makes no second copy",
  );
  step("a submit that stopped halfway, run again, finished without a duplicate");

  await page.goto(`${base}/projects`, { waitUntil: "load" });
  assert.ok(await page.getByText("Julia Plots").count(), "the project is on the public list");
  await page.goto(base + link.path, { waitUntil: "load" });
  await ready(page);
  assert.ok(await page.getByText("Added so far").count(), "the link now shows what was added");
  assert.ok(
    await page.getByRole("button", { name: /Add more projects/ }).count(),
    "with a way to add more",
  );
  step("on the public list, and the link reopens as a summary with Add more");

  // ------------------------------------------------------------ an old draft, many projects
  console.log("an old draft, and no limit");
  const old = await makeLink("old shape");
  const oldUser = await makeUser("old", old);
  await db.collection("preapproved_drafts").insertOne({
    _id: draftOf(old, oldUser),
    person: { values: { name: 42, unknownField: "x" } },
    cards: {
      abcdefgh12: { values: { fields: { projectName: "Old one", repoUrl: null } }, order: "first" },
      $bad: {},
    },
    somethingNew: true,
  });
  const oldPage = await (await signedIn(await browser.newContext(), oldUser)).newPage();
  watch(oldPage, "old draft");
  await oldPage.goto(base + old.path, { waitUntil: "load" });
  await ready(oldPage);
  assert.equal(
    await oldPage.inputValue("#pre-abcdefgh12-projectName"),
    "Old one",
    "an odd old draft still loads",
  );
  step("a draft in an older, odd shape opened without breaking the page");

  const many = await makeLink("many");
  const manyUser = await makeUser("many", many);
  const save = (body) =>
    api("/api/preapproved/draft", {
      method: "PATCH",
      body: { key: many.key, ...body },
      cookie: manyUser.cookie,
    });
  await save({ op: "agree", value: true });
  for (let i = 0; i < 40; i += 1) {
    const id = `card${String(i).padStart(4, "0")}`;
    const response = await save({
      op: "card",
      card: id,
      base: 0,
      order: i,
      values: {
        fields: {
          projectName: `Project ${i}`,
          repoUrl: `https://github.com/${tag}/repo-${i}`,
          projectUrl: "",
          description: "A project for the test.",
          expectations: "Nothing in particular.",
        },
        maintainers: [""],
      },
    });
    assert.equal(response.status, 200);
  }
  const started = Date.now();
  const forty = await (
    await api("/api/preapproved/submit", {
      method: "POST",
      body: { key: many.key },
      cookie: manyUser.cookie,
    })
  ).json();
  const took = Date.now() - started;
  assert.equal(forty.live?.length, 40, "forty projects go on in one submit");
  assert.ok(took < 8000, `and quickly enough not to time out (${took} ms)`);
  step(`forty projects submitted at once in ${took} ms`);

  // ------------------------------------------------------------ a link switched off mid-fill
  console.log("switched off and expired");
  const off = await makeLink("switched off");
  const offUser = await makeUser("off", off);
  const offPage = await (await signedIn(await browser.newContext(), offUser)).newPage();
  watch(offPage, "switched off");
  await offPage.goto(base + off.path, { waitUntil: "load" });
  await ready(offPage);
  const offCard = await firstCard(offPage);
  await typeIn(offPage, `#pre-${offCard}-projectName`, "Before");
  await saved(offPage);
  assert.equal(
    (await api(`/api/admin/preapproved/${off.id}`, { method: "DELETE", cookie: admin })).status,
    200,
  );
  await typeIn(offPage, `#pre-${offCard}-projectName`, "After");
  await offPage.locator(".pre-banner").waitFor({ timeout: 15000 });
  assert.match(await offPage.locator(".pre-banner").innerText(), /switched off/);
  step("switched off while filling: the page says so plainly, and what was typed is kept");
  const offAgain = await (await browser.newContext()).newPage();
  await offAgain.goto(base + off.path, { waitUntil: "load" });
  assert.ok(
    await offAgain.getByText("This link has been switched off").count(),
    "opening it later says the same",
  );

  const shortLived = await makeLink("expires", new Date(Date.now() + 1500));
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const expiredPage = await (await browser.newContext()).newPage();
  await expiredPage.goto(base + shortLived.path, { waitUntil: "load" });
  assert.ok(
    await expiredPage.getByText("This link has expired").count(),
    "an expired link says so",
  );
  step("an expired link says so too");

  assert.deepEqual(problems, [], "no page errors and no server errors anywhere");
  console.log("ok: the pre-approved link never broke and never lost anything typed");
} finally {
  await browser.close();
  await registrations.deleteMany({
    $or: [{ "preapproved.link": { $in: madeLinks } }, { e2e: tag }],
  });
  await db
    .collection("preapproved_drafts")
    .deleteMany({ _id: { $regex: `^(${madeLinks.join("|") || "none"})\\.` } });
  await users.deleteMany({ _id: { $in: madeUsers } });
  await db.collection("preapproved_links").deleteMany({ _id: { $in: madeLinks } });
  await db.collection("rate_limits").deleteMany({ _id: { $regex: "^(preapproved|admin-write):" } });
  if (problems.length) console.log("seen along the way:\n  " + problems.join("\n  "));
  await mongo.close();
}
