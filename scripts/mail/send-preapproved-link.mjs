// Sends an organisation its pre-approved link for adding projects.
//   node scripts/mail/send-preapproved-link.mjs <email> "<first name>" "<organisation>" "<link>"           shows the email
//   node scripts/mail/send-preapproved-link.mjs <email> "<first name>" "<organisation>" "<link>" --send    sends it

import { lookup } from "node:dns/promises";
import { existsSync, readFileSync } from "node:fs";
import nodemailer from "nodemailer";

const [to, name, org, link] = process.argv.slice(2);
if (!to || !name || !org || !link?.startsWith("https://pointblank.club/woc/apply?key="))
  throw new Error("give the email, first name, organisation and the link from the admin panel");
const send = process.argv.includes("--send");
const REPLY_TO = "contact@pointblank.club";
const NOREPLY = "noreply@pointblank.club";

const env = { ...process.env };
if (existsSync(".env.local")) {
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const at = line.indexOf("=");
    if (at < 1 || line.startsWith("#")) continue;
    env[line.slice(0, at)] ??= line.slice(at + 1).replace(/^["']|["']$/g, "");
  }
}
const safe = (text) =>
  String(text).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );

const subject = `Your link for adding ${org} projects to PBWoC`;
const before = [
  `Hi ${name},`,
  `Here is your link for adding ${org} projects to Point Blank Winter of Code:`,
];
const after = [
  `Open it, sign in with Google or GitHub, and fill in a short maintainer profile with a picture and a few lines about you. Then add your projects. You can add as many as you like, and each one goes on the project list as soon as you submit it.`,
  `Everything saves as you type, so you can stop and come back to the same link any time before 14 January. Contributors are already picking projects, so the sooner they're up, the more attention they get.`,
  `Please keep the link within your team. Anyone who opens it signs in with their own account and adds their own projects.`,
  `If anything doesn't work, just reply to this email.`,
  `Team Point Blank`,
];

const text = [...before, link, ...after].join("\n\n");

const p = (line) => `<p style="margin:0 0 16px;">${safe(line).replace(/\n/g, "<br />")}</p>`;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><meta name="color-scheme" content="light only" /><title>${safe(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f3f0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f3f0;"><tr><td align="center" style="padding:28px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#262924;">
<tr><td style="background:#0d0d0d;border-radius:6px 6px 0 0;padding:26px 30px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="56" valign="middle"><img src="https://pointblank.club/woc/apple-icon.png" width="44" height="44" alt="" style="display:block;border:0;border-radius:4px;" /></td>
<td valign="middle" style="font-size:20px;font-weight:700;letter-spacing:-0.4px;color:#ffffff;">PBWoC<div style="font-size:12px;font-weight:400;letter-spacing:0;color:#8b9186;padding-top:2px;">Point Blank Winter of Code 2026</div></td>
<td valign="middle" align="right" style="font-size:12px;line-height:1.5;color:#c9cec6;"><span style="color:#37ff00;font-weight:700;">For maintainers</span><br />${safe(org)}</td>
</tr></table></td></tr>
<tr><td style="background:#ffffff;padding:32px 30px 14px;font-size:15px;line-height:1.65;">
${before.map(p).join("\n")}
<p style="margin:4px 0 20px;"><a href="${safe(link)}" style="display:inline-block;background:#0d0d0d;color:#37ff00;font-weight:700;font-size:15px;text-decoration:none;padding:12px 20px;border-radius:4px;">Add your projects</a></p>
<p style="margin:0 0 20px;font-size:12px;line-height:1.5;color:#6b7067;word-break:break-all;">${safe(link)}</p>
${after.map(p).join("\n")}
</td></tr>
<tr><td style="background:#0d0d0d;border-radius:0 0 6px 6px;padding:20px 30px;font-size:12px;line-height:1.6;color:#8b9186;">Run by <a href="https://pointblank.club" style="color:#c9cec6;">Point Blank</a>. <a href="https://pointblank.club/woc" style="color:#37ff00;font-weight:700;text-decoration:none;">pointblank.club/woc</a></td></tr>
</table></td></tr></table></body></html>`;

console.log(`To: ${to}\nSubject: ${subject}\n\n${text}\n`);
if (!send) {
  console.log("nothing sent: add --send");
  process.exit(0);
}
const port = Number(env.SMTP_PORT ?? 465);
const { address } = await lookup(env.SMTP_HOST, { family: 4 });
const mailer = nodemailer.createTransport({
  host: address,
  port,
  secure: port === 465,
  auth: { user: NOREPLY, pass: env.SMTP_NOREPLY_PASS ?? env.SMTP_PASS },
  tls: { servername: env.SMTP_HOST },
  connectionTimeout: 30_000,
  greetingTimeout: 30_000,
  socketTimeout: 90_000,
});
const info = await mailer.sendMail({
  from: { name: "PBWoC, Point Blank", address: NOREPLY },
  to,
  replyTo: REPLY_TO,
  subject,
  text,
  html,
});
console.log(
  `sent: ${info.accepted.length ? "accepted by the mail server" : "not accepted"} ${info.response ?? ""}`.slice(
    0,
    160,
  ),
);
