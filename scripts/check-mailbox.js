#!/usr/bin/env node
'use strict';

/* Checks PFA's mailbox from this computer: can the site's login read it
 * (IMAP, for replies and the Sent folder) and send from it (SMTP)?
 *
 *   npm run check:mailbox
 *
 * Asks for the mailbox password at a hidden prompt (or reads PFA_SMTP_PASS
 * if it is set), and never prints it. Tries each server the site tries, in
 * the same order (lib/imap-open.js), and prints what each one answered, so
 * "Command failed" becomes a sentence about which server said what.
 *
 * Written 8 Oct 2026, when the panel showed "Mailbox could not be read:
 * Command failed" while sending worked. */

const readline = require('readline');
const IMAP = require('../lib/imap-open');

const USER = String(process.env.PFA_IMAP_USER || process.env.PFA_SMTP_USER || process.argv.slice(2).find((a) => !a.startsWith('--')) || 'info@peopleforanimalsindia.org').trim();
const GOOGLE = process.argv.includes('--google');
const SMTP_HOSTS = GOOGLE ? ['smtp.gmail.com'] : process.env.PFA_SMTP_HOST ? [process.env.PFA_SMTP_HOST] : ['smtpout.secureserver.net'];

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.stdoutMuted = true;
    rl._writeToOutput = function (s) { if (!rl.stdoutMuted || s.includes(question)) rl.output.write(s); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

async function checkImap(host) {
  const { ImapFlow } = require('imapflow');
  try {
    const { client } = await IMAP.open((o) => new ImapFlow(o), { hosts: [host] });
    try {
      const boxes = await client.list();
      const sent = boxes.find((b) => b.specialUse === '\\Sent') || boxes.find((b) => /^sent/i.test(b.path));
      const lock = await client.getMailboxLock('INBOX');
      const count = (client.mailbox && client.mailbox.exists) || 0;
      lock.release();
      return { ok: true, line: `opened: INBOX holds ${count}, Sent folder is "${sent ? sent.path : 'not found (it will be made)'}"` };
    } finally {
      try { await client.logout(); } catch (_) { /* gone */ }
    }
  } catch (error) {
    const answer = (error.answers && error.answers[0]) ? error.answers[0].replace(`${host}: `, '') : IMAP.said(error);
    return { ok: false, line: `refused: ${answer}`, auth: Boolean(error.authentication) };
  }
}

async function checkSmtp(host, pass) {
  const transport = require('nodemailer').createTransport({
    host, port: Number(process.env.PFA_SMTP_PORT) || 465, secure: (Number(process.env.PFA_SMTP_PORT) || 465) === 465,
    auth: { user: USER, pass }, connectionTimeout: 30000, greetingTimeout: 30000, socketTimeout: 20000
  });
  try {
    await transport.verify();
    return { ok: true, line: 'login accepted (nothing was sent)' };
  } catch (error) {
    return { ok: false, line: `refused: ${String(error.response || error.message || error.code).replace(/\s+/g, ' ').slice(0, 160)}` };
  } finally {
    transport.close();
  }
}

(async () => {
  console.log(`\nChecking the mailbox ${USER}\n`);
  let pass = GOOGLE ? String(process.env.PFA_GMAIL_APP_PASS || '').replace(/\s+/g, '') : String(process.env.PFA_IMAP_PASS || process.env.PFA_SMTP_PASS || '');
  if (!pass) pass = await askHidden('Mailbox password (not shown, not saved): ');
  if (!pass) { console.log('No password given; nothing checked.'); process.exit(1); }
  process.env.PFA_IMAP_USER = USER;
  if (GOOGLE) { process.env.PFA_GMAIL_APP_PASS = pass; delete process.env.PFA_MAIL_PROVIDER; } else { process.env.PFA_IMAP_PASS = pass; delete process.env.PFA_GMAIL_APP_PASS; }

  console.log('Reading (IMAP: replies and the Sent folder)');
  const reads = [];
  for (const host of IMAP.hosts()) {
    const r = await checkImap(host);
    reads.push(Object.assign({ host }, r));
    console.log(`  ${r.ok ? 'OK  ' : 'NO  '} ${host}  ${r.line}`);
  }
  console.log('\nSending (SMTP)');
  const sends = [];
  for (const host of SMTP_HOSTS) {
    const r = await checkSmtp(host, pass);
    sends.push(Object.assign({ host }, r));
    console.log(`  ${r.ok ? 'OK  ' : 'NO  '} ${host}  ${r.line}`);
  }

  const reader = reads.find((r) => r.ok);
  const sender = sends.find((r) => r.ok);
  console.log('');
  /* the move needs both: a site that sends from one mailbox and reads another loses replies */
  if (GOOGLE) {
    if (reader && sender) { console.log('\x1b[32mGoogle takes this app password for reading and for sending.\x1b[0m'); process.exit(0); }
    console.log('\x1b[31mGoogle did not take it for both reading and sending. Nothing was changed: the site stays on GoDaddy.\x1b[0m');
    console.log('Use an app password made in the info@ Google account (2-Step Verification on), not its everyday password.');
    process.exit(1);
  }
  /* Owner, 19 Dec 2026: "same fucking error. this is unacceptable. find a
     way to solve this". Run from the owner's own computer before the deploy
     stores the password, this tells apart the three causes the panel cannot:
     the password, the mailbox closed to other apps, or GoDaddy turning away
     Google's servers only. Exit 0 lets the deploy go on; 1 stops it, so a
     password the mailbox refuses is never stored on the site. */
  if (reader && sender) {
    console.log(`\x1b[32mThe mailbox takes this password from this computer: reading through ${reader.host}, sending through ${sender.host}.\x1b[0m`);
    console.log('The deploy now stores it on Firebase for both. If the panel still cannot read or send after it, GoDaddy is turning away');
    console.log("Google's servers only, not the password: say so and the site's mail is moved off them.");
    process.exit(0);
  }
  if (sender && !reader) {
    console.log(`\x1b[33mSending works with this password (${sender.host}), reading does not: the mailbox is closed to other apps for reading.\x1b[0m`);
    console.log('In the info@ webmail: Settings (the gear), "Enable Titan on other apps" (already on if it shows "Configure 3rd party apps"),');
    console.log('and two-step sign-in off. The deploy goes on, so sending works now; press Check now in the panel after the switch.');
    process.exit(0);
  }
  if (reader && !sender) {
    console.log(`Reading works through ${reader.host}, sending did not. The deploy goes on; the panel's "Send a test email" will say why.`);
    process.exit(0);
  }
  const away = /ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|in required time|timed? ?out/i;
  if (reads.concat(sends).every((r) => away.test(r.line))) {
    console.log('\x1b[31mNo mail server could be reached from this computer, so the password was not tried. Nothing was deployed.\x1b[0m');
    console.log('Check the internet connection (or a VPN or firewall in the way), then run the same command again.');
    process.exit(1);
  }
  console.log('\x1b[31mNo mail server accepted this password from this computer either. So it is not the site, and nothing was deployed.\x1b[0m');
  console.log('Either the password typed is not the one that opens the info@ webmail now, or the mailbox is closed to other apps:');
  console.log('  1. Sign in to the info@ webmail with it.');
  console.log('  2. Settings (the gear): "Enable Titan on other apps" (already on if it shows "Configure 3rd party apps"); two-step sign-in off.');
  console.log('  3. If GoDaddy shows a sign-in alert or a locked account after many failed tries, clear it there, wait 15 minutes.');
  console.log('Then run the same command again.');
  process.exit(1);
})().catch((error) => { console.error('The check itself failed:', error && error.message); process.exit(2); });
