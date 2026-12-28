'use strict';

/* Which mail provider holds PFA's mailbox (info@): GoDaddy, or Google
 * Workspace for Nonprofits.
 *
 * Owner, 28 Dec 2026: "ensure the code of the website is right so that emails
 * go perfectly fine ... plan so that nothing gets messed". Sending, the
 * reading of replies and the Sent folder must move in the same moment: a
 * site that sends through one mailbox and reads another loses replies.
 *
 * One switch: PFA_GMAIL_APP_PASS, the app password of info@ on Google. While
 * it is not set the site is on GoDaddy exactly as before. Once it is, all
 * three are on Google. PFA_MAIL_PROVIDER=godaddy in functions/.env goes back
 * without removing it. A secret stays in Firebase from one release to the
 * next, so a fresh zip never moves the mail back by accident.
 *
 * Neither provider's password is ever offered to the other. */

const GOOGLE = { id: 'google', name: 'Google', imap: 'imap.gmail.com', smtp: 'smtp.gmail.com' };
const GODADDY = { id: 'godaddy', name: 'GoDaddy', imap: 'imap.secureserver.net', smtp: 'smtpout.secureserver.net' };

/* Google shows an app password as four groups; the spaces are not part of it */
function appPassword() {
  return String(process.env.PFA_GMAIL_APP_PASS || '').replace(/\s+/g, '');
}

function onGoogle() {
  return Boolean(appPassword()) && !/^godaddy$/i.test(String(process.env.PFA_MAIL_PROVIDER || '').trim());
}

function current() { return onGoogle() ? GOOGLE : GODADDY; }

/* no trailing line break: a secret stored from a file carries one */
function smtpPassword() {
  return onGoogle() ? appPassword() : String(process.env.PFA_SMTP_PASS || '').replace(/[\r\n]+$/, '');
}

function smtpHost() {
  return onGoogle() ? GOOGLE.smtp : String(process.env.PFA_SMTP_HOST || '').trim() || GODADDY.smtp;
}

module.exports = { GOOGLE, GODADDY, onGoogle, current, appPassword, smtpPassword, smtpHost };
