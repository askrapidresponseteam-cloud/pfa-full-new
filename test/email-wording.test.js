'use strict';

/* Every email the site sends, rendered with what the routes really pass it,
   and read the way a person reads it.

   Owner, 21 Oct 2026, of a donation receipt headed "Your gift is in.": "for
   donation. why does it show gift.. update the template. and check all the
   templates and ensure that they are perfect." Each template below is
   rendered and its subject, HTML and text checked for what would make it
   imperfect: a value that did not arrive printed as "undefined", "null" or
   "NaN"; a long dash; a donation called a gift, or a gift not called one; a
   full name where the greeting uses the first; a sign-off on a copy that goes
   to PFA's own inbox; or an empty subject or text part. */

const test = require('node:test');
const assert = require('node:assert/strict');
const m = require('../lib/caregiver-mail');

const site = 'https://peopleforanimalsindia.org';
const base = { siteUrl: site, threadId: 'abc123def456' };
const SHOP_ITEM = { id: '23', name: 'Sabyasachi x PFA', size: 'L', qty: 1, price: 2500, lineTotal: 2500 };
const DELIVERY = { name: 'Asha Rao', address: 'Flat 4, FC Road', city: 'Pune', district: 'Pune', state: 'Maharashtra', zip: '411004' };

/* to the person (signed off) or to PFA (not) */
const CASES = {
  'a donation': ['payment_received', 'person', { ...base, name: 'Karthik Dhanya', amount: '111', currency: 'INR', orderId: 'PFA-DON-MPTSVLDF', reference: 'PFA-DON-MPTSVLDF', paidAt: '2026-10-21T09:10:00Z', cause: 'Where it is needed most', bankReference: 'BNK900' }],
  'a donation with a PAN': ['payment_received', 'person', { ...base, name: 'Karthik Dhanya', amount: '5000', currency: 'INR', orderId: 'PFA-DON-AAAA1111', paidAt: '2026-10-21T09:10:00Z', cause: 'Hospitals', pan: 'ABCPD1234F', bankReference: 'BNK1' }],
  'a donation with the 80G link': ['payment_received', 'person', { ...base, name: 'Karthik Dhanya', amount: '6000', currency: 'INR', orderId: 'PFA-DON-TAXL1111', paidAt: '2026-10-21T09:10:00Z', cause: 'Hospitals', bankReference: 'BNK1', taxUrl: `${site}/tax-receipt.html#o=PFA-DON-TAXL1111&k=abcdefghijklmnopqrstuvwx` }],
  'a PAN given after paying': ['tax_id_received', 'person', { ...base, kind: 'donation', name: 'Karthik Dhanya', amount: 6000, orderId: 'PFA-DON-TAXL1111', reference: 'PFA-DON-2026-00031', idLabel: 'PAN', shown: 'ABCPD1234F', receiptUrl: `${site}/api/payment/receipt?order=PFA-DON-TAXL1111&k=abcdefghijklmnopqrstuvwx` }],
  'an Aadhaar given after joining': ['tax_id_received', 'person', { ...base, kind: 'membership', name: 'Asha Rao', amount: 5000, orderId: 'PFA-MEM-TAXL2222', reference: 'PFA-MEM-2026-00007', idLabel: 'Aadhaar', shown: 'XXXX XXXX 1234', receiptUrl: '' }],
  'an 80G card, to the payments inboxes': ['tax_id_staff', 'pfa', { ...base, kind: 'membership', tier: 'Platinum membership', name: 'Asha Rao', email: 'asha@example.com', mobile: '9876543210', amount: 5000, orderId: 'PFA-MEM-TAXL2222', reference: 'PFA-MEM-2026-00007', idLabel: 'Aadhaar', shown: 'XXXX XXXX 1234', photo: 'attached', cardMatch: 'matches', checks: [] }],
  'a dollar donation': ['payment_received', 'person', { ...base, name: 'Karthik Dhanya', amount: '25', currency: 'USD', orderId: 'PFA-DON-USD11111', paidAt: '2026-10-21T09:10:00Z', cause: 'Rescue' }],
  'a gift': ['payment_received', 'person', { ...base, name: 'Karthik Dhanya', amount: '2500', currency: 'INR', orderId: 'PFA-DON-GIFT2222', paidAt: '2026-10-21T09:10:00Z', cause: 'Rescue', giftTo: 'Ravi Kumar', giftAddress: '12 MG Road, Bengaluru, 560038', bankReference: 'BNK2' }],
  'a membership with no kit': ['membership_welcome', 'person', { ...base, name: 'Asha Rao', memberId: 'PFA-MEM-2026-00004', reference: 'PFA-MEM-2026-00004', tierLabel: 'Student membership', amount: '500', kit: [], paidAt: '2026-10-21T09:10:00Z', orderId: 'PFA-MEM-XYZ11111' }],
  'a membership with its state member number': ['membership_welcome', 'person', { ...base, name: 'Asha Rao', memberId: 'PFA-MEM-2026-00007', memberNo: 'MP 1503', reference: 'PFA-MEM-2026-00007', tierLabel: 'Golden membership', amount: '2500', kit: [], paidAt: '2026-11-03T09:10:00Z', orderId: 'PFA-MEM-XYZ33333' }],
  'a membership with a kit': ['membership_welcome', 'person', { ...base, name: 'Asha Rao', memberId: 'PFA-MEM-2026-00005', reference: 'PFA-MEM-2026-00005', tierLabel: 'Platinum membership', amount: '5000', kit: ['A PFA T-shirt', 'A PFA wristband'], paidAt: '2026-10-21T09:10:00Z', orderId: 'PFA-MEM-XYZ22222' }],
  'a caregiver application': ['caregiver_application_received', 'person', { ...base, name: 'Asha Rao', applicationRef: 'PFA-CG-2026-00011', reference: 'PFA-CG-2026-00011', amount: '50', orderId: 'PFA-CGA-ABCD1234', paidAt: '2026-10-21T09:10:00Z', colony: 'Car Street, Udupi' }],
  'a volunteer application': ['submission_received', 'person', { ...base, kind: 'PFA-V', kindLabel: 'Volunteer application', name: 'Asha Rao', reference: 'PFA-V-2026-00003', receivedAt: '2026-10-21T09:10:00Z', followUrl: `${site}/track.html#ref=PFA-V-2026-00003` }],
  'a cruelty report': ['submission_received', 'person', { ...base, kind: 'PFA-CR', kindLabel: 'Cruelty report', name: 'Asha Rao', reference: 'PFA-CR-2026-00042', receivedAt: '2026-10-21T09:10:00Z', attachments: 2, followUrl: `${site}/track.html#ref=PFA-CR-2026-00042` }],
  'a reply from the panel': ['submission_reply', 'person', { ...base, name: 'Asha Rao', reference: 'PFA-V-2026-00003', threadSubject: 'Your volunteer application is in - PFA-V-2026-00003', n: 1, kindLabel: 'Volunteer application', text: 'Thank you for writing in.\n\nCould you come in on Saturday at 10?', signoff: 'Priya, People for Animals', followUrl: `${site}/track.html#ref=PFA-V-2026-00003`, replyHint: 'You can reply to this email and it will reach PFA.' }],
  'a reply carried on from an inbox': ['submission_answer', 'person', { ...base, name: 'Asha Rao', reference: 'PFA-CR-2026-00042', kindLabel: 'Cruelty report', text: 'A volunteer is on the way.', receivedAt: '2026-10-21T09:10:00Z', n: 1 }],
  'a shop order': ['shop_order_confirmed', 'person', { ...base, name: 'Asha Rao', orderId: 'PFA-SHP-ZX81QW22', reference: 'PFA-SHP-ZX81QW22', total: 2500, subtotal: 2500, shipping: 0, paidAt: '2026-10-21T09:10:00Z', bankReference: 'BRN1', items: [SHOP_ITEM], delivery: DELIVERY }],
  'a caregiver card approved': ['card_issued', 'person', { ...base, name: 'Asha Rao', applicationRef: 'PFA-CG-2026-00011', issuedAt: '2026-10-21T09:10:00Z', validUntil: '2029-10-21T09:10:00Z', postTo: ['Car Street colony, near the temple, Udupi', 'Karnataka 576101'], followUrl: `${site}/track.html#ref=PFA-CG-2026-00011` }],
  'a caregiver card posted': ['card_posted', 'person', { ...base, name: 'Asha Rao', applicationRef: 'PFA-CG-2026-00011', postedAt: '2026-10-24T09:10:00Z', postTo: ['Car Street colony, near the temple, Udupi', 'Karnataka 576101'] }],
  'a printed card paid for': ['shipping_paid', 'person', { ...base, cardId: 'PFA-CCT-ABCD2345', trackingId: 'PFA-CAR-ABCD1234', amount: '100', paymentReference: 'BNK3', cardUrl: `${site}/caregiver-card.html?id=PFA-CCT-ABCD2345` }],
  'a printed card dispatched': ['shipment_update', 'person', { ...base, cardId: 'PFA-CCT-ABCD2345', trackingId: 'PFA-CAR-ABCD1234', status: 'dispatched', statusLabel: 'Dispatched', carrier: 'India Post', carrierTrackingNumber: 'EE123456789IN', cardUrl: `${site}/caregiver-card.html?id=PFA-CCT-ABCD2345` }],
  'panel access': ['staff_invite', 'person', { ...base, name: 'Ozair Husain', link: 'https://pfa-new-website.firebaseapp.com/__/auth/action?x=1', reason: 'invite', role: 'editor', modules: ['Submissions', 'Payments'], adminUrl: 'https://pfa-new-website.web.app/admin.html' }],
  'a colony caregiver photo asked for': ['caregiver_photo_request', 'person', { ...base, name: 'Trisha Dey', reference: 'PFA-CG-2026-00041', uploadUrl: `${site}/member-photo.html#t=abe`, expiresAt: '2026-11-09T09:10:00Z' }],
  'a colony caregiver photo received': ['caregiver_photo_received', 'person', { ...base, name: 'Trisha Dey', reference: 'PFA-CG-2026-00041', cardId: 'PFA-CCT-ABCD2345', receivedAt: '2026-11-09T09:10:00Z' }],
  'a membership photo asked for': ['member_photo_request', 'person', { ...base, name: 'Asha Rao', memberId: 'PFA-MEM-2026-00005', uploadUrl: `${site}/member-photo.html#t=abc`, expiresAt: '2026-11-09T09:10:00Z', reasons: [] }],
  'a membership photo asked for again': ['member_photo_request', 'person', { ...base, name: 'Asha Rao', memberId: 'PFA-MEM-2026-00005', uploadUrl: `${site}/member-photo.html#t=abd`, expiresAt: '2026-11-09T09:10:00Z', reasons: ['Your face is not clearly visible.'] }],
  'a membership photo received': ['member_photo_received', 'person', { ...base, name: 'Asha Rao', memberId: 'PFA-MEM-2026-00005', receivedAt: '2026-10-26T09:10:00Z' }],
  'a caregiver card online': ['digital_card', 'person', { ...base, kind: 'caregiver', name: 'Asha Rao', number: 'PFA-CCT-AB2CD3EF', url: 'https://peopleforanimalsindia.org/card?id=PFA-CCT-AB2CD3EF' }],
  'a membership card online': ['digital_card', 'person', { ...base, kind: 'member', name: 'Asha Rao', number: 'KA 2399', url: 'https://peopleforanimalsindia.org/card?id=PFA-MBR-AB2CD3EF' }],
  'a membership card approved': ['member_card_approved', 'person', { ...base, name: 'Asha Rao', memberId: 'PFA-MEM-2026-00005', tierLabel: 'Golden membership', validUntil: '2027-10-26T09:10:00Z', lifetime: false }],
  'a lifetime membership card approved': ['member_card_approved', 'person', { ...base, name: 'Asha Rao', memberId: 'PFA-MEM-2026-00006', tierLabel: 'Lifetime membership', validUntil: '', lifetime: true }],
  'a membership card dispatched': ['member_card_dispatched', 'person', { ...base, name: 'Asha Rao', memberId: 'PFA-MEM-2026-00005', courier: 'Blue Dart', trackingNumber: '90812345678', dispatchedAt: '2026-10-28T09:10:00Z' }],
  'a colony caregiver card photograph, to PFA': ['caregiver_photo_staff', 'pfa', { ...base, name: 'Asha Rao', reference: 'PFA-CG-2026-00012', cardId: 'PFA-CC-00012', receivedAt: '2026-12-06T09:10:00Z', inlinePhotos: [{ cid: 'pfa-photo-1', label: 'PFA-CG-2026-00012-photo.jpg' }] }],
  'a membership photo to approve, to PFA': ['member_photo_staff', 'pfa', { ...base, name: 'Asha Rao', memberId: 'PFA-MEM-2026-00005', tierLabel: 'Golden membership', receivedAt: '2026-10-26T09:10:00Z', panelUrl: 'https://pfa-new-website.web.app/admin.html' }],
  'replies not being read, to the administrators': ['replies_stuck', 'pfa', { ...base, kind: 'failing', error: 'Invalid credentials (Failure)', since: '2026-10-27T08:00:00Z', failStreak: 3, lastRunAt: '2026-10-27T08:04:00Z', mailbox: 'info@peopleforanimalsindia.org', panelUrl: 'https://pfa-new-website.web.app/admin.html' }],
  'replies not checked for 30 minutes, to the administrators': ['replies_stuck', 'pfa', { ...base, kind: 'stale', since: '2026-10-27T08:00:00Z', lastRunAt: '2026-10-27T08:00:00Z', mailbox: 'info@peopleforanimalsindia.org', panelUrl: 'https://pfa-new-website.web.app/admin.html' }],
  'replies working again, to the administrators': ['replies_working', 'pfa', { ...base, at: '2026-10-27T09:00:00Z', since: '2026-10-27T08:00:00Z', mailbox: 'info@peopleforanimalsindia.org', panelUrl: 'https://pfa-new-website.web.app/admin.html' }],
  'a message to an old site member': ['old_member_message', 'person', { ...base, reference: 'PFA-OLD-1A2B3C4D5E', name: 'Asha Varma', n: 1, subject: 'Your PFA membership', text: 'Dear Asha,\n\nWe are bringing old members across to the new site.', signoff: 'Karthik Dhanya, People for Animals' }],
  'an answer from the panel to an email to info@': ['mail_answer', 'person', { ...base, reference: 'PFA-MAIL-0A1B2C3D4E5F', threadId: '0123456789ab', n: 1, name: 'Meera Iyer', subject: 'Re: Injured cow near our school', text: 'Please call the PFA ambulance on the number on our help page.', signoff: 'Priya, People for Animals', inReplyTo: '<new1@example.org>' }],
  'an email to info@, carried to the inbox it concerns': ['mail_relay', 'pfa', { ...base, reference: 'PFA-MAIL-0A1B2C3D4E5F', threadId: '0123456789ab', n: 1, from: 'asha@example.com', name: 'Asha Rao', subject: 'Re: Your card is in the post', text: 'The card has not reached me yet.', label: 'Colony caregiver card posted', aboutSubject: 'Your card is in the post', hintText: 'Card Id PFA-CC-0001', receivedAt: '2026-11-28T06:00:00Z', panelUrl: 'https://pfa-new-website.web.app/admin.html#mailbox' }],
  'a new unit\'s lead, emailed how to set a password': ['unit_welcome', 'person', { ...base, name: 'Sunita Ailani', unitName: 'PFA Khamgaon', city: 'Khamgaon', role: 'Unit lead', link: 'https://peopleforanimalsindia.org/unit-portal/#setup=abcdefghijklmnopqrstuvwxyz0123456789ABCDEF', expiresAt: '2026-12-06T06:00:00Z', portalUrl: 'https://peopleforanimalsindia.org/unit-portal/', invitedBy: '', siteUrl: '' }],
  'someone added to a unit\'s team': ['unit_member_invite', 'person', { ...base, name: 'Ravi Patil', unitName: 'PFA Khamgaon', city: 'Khamgaon', role: 'Staff', link: 'https://peopleforanimalsindia.org/unit-portal/#setup=abcdefghijklmnopqrstuvwxyz0123456789ABCDEF', expiresAt: '2026-12-06T06:00:00Z', portalUrl: 'https://peopleforanimalsindia.org/unit-portal/', invitedBy: 'Sunita Ailani', siteUrl: '' }],
  'a partner portal setup link': ['partner_portal_link', 'person', { ...base, reason: 'welcome', name: 'Meera Nair', role: 'Administrator', partnerName: 'Conbun', link: 'https://peopleforanimalsindia.org/partner-portal/#setup=abcdefghijklmnopqrstuvwxyz0123456789ABCDEF', portalUrl: 'https://peopleforanimalsindia.org/partner-portal/', siteUrl: '' }],
  'a unit portal password link': ['unit_password_link', 'person', { ...base, name: 'Ravi Patil', unitName: 'PFA Khamgaon', city: 'Khamgaon', role: 'Staff', link: 'https://peopleforanimalsindia.org/unit-portal/#setup=abcdefghijklmnopqrstuvwxyz0123456789ABCDEF', expiresAt: '2026-12-06T06:00:00Z', portalUrl: 'https://peopleforanimalsindia.org/unit-portal/', invitedBy: '', siteUrl: '' }],
  'the units\' weekly report, to headquarters': ['unit_weekly_report', 'pfa', { ...base, scope: 'hq', week: { from: '2026-11-23', to: '2026-11-29' }, units: [{ name: 'PFA Khamgaon', city: 'Khamgaon', lines: ['Intakes: 3 (2 dog, 1 cow)', 'In care at the end of the week: 11'] }], quiet: ['PFA Agra'], portalUrl: 'https://peopleforanimalsindia.org/unit-portal/' }],
  'a unit\'s own weekly report': ['unit_weekly_report', 'person', { ...base, scope: 'unit', unitName: 'PFA Khamgaon', week: { from: '2026-11-23', to: '2026-11-29' }, animals: ['Intakes: 3 (2 dog, 1 cow)', 'In care at the end of the week: 11'], money: ['Received: Rs 2500 (donations Rs 2500, funds Rs 0)', 'Balance in the unit\'s books: Rs 18200'], portalUrl: 'https://peopleforanimalsindia.org/unit-portal/' }],
  'the units\' weekly money, to the payments inboxes': ['unit_weekly_money', 'pfa', { ...base, week: { from: '2026-11-23', to: '2026-11-29' }, units: [{ name: 'PFA Khamgaon', lines: ['Received: Rs 2500 (donations Rs 2500, funds Rs 0)', 'Balance in the unit\'s books: Rs 18200'] }] }],
  'an old site member\'s reply, to the staff who wrote': ['old_member_relay', 'pfa', { ...base, reference: 'PFA-OLD-1A2B3C4D5E', n: 1, answers: 'msg.1', from: 'asha@example.com', subject: 'Your PFA membership', text: 'Yes please.', receivedAt: '2026-10-28T06:00:00Z', panelUrl: 'https://pfa-new-website.web.app/admin.html' }],
  'a shop order shipped, with a tracking link': ['shop_order_shipped', 'person', { ...base, name: 'Asha Rao', orderId: 'PFA-SHP-ZX81QW22', reference: 'PFA-SHP-ZX81QW22', courier: 'Blue Dart', trackingNumber: 'BD12345678', trackingUrl: 'https://www.bluedart.com/', shippedAt: '2026-10-28T10:00:00Z', paidAt: '2026-10-26T10:00:00Z', items: [SHOP_ITEM], delivery: DELIVERY }],
  'a shop order shipped, no tracking link': ['shop_order_shipped', 'person', { ...base, name: 'Asha Rao', orderId: 'PFA-SHP-ZX81QW22', reference: 'PFA-SHP-ZX81QW22', courier: 'India Post', trackingNumber: 'EE123456789IN', shippedAt: '2026-10-28T10:00:00Z', paidAt: '2026-10-26T10:00:00Z', items: [SHOP_ITEM], delivery: DELIVERY }],
  'the copy to PFA': ['submission_forward', 'pfa', { ...base, reference: 'PFA-DON-MPTSVLDF', kind: 'PFA-DON', kindLabel: 'Donation', name: 'Karthik Dhanya', email: 'k@example.com', page: 'donate.html', rows: [{ label: 'Amount paid', value: 'INR 111' }] }],
  'a staff reply, told to PFA': ['case_progress', 'pfa', { ...base, reference: 'PFA-CR-2026-00056', eventId: '1763280000000-ab12cd', threadId: 'T1a2b3c4d5e6f7a8b', kindLabel: 'Cruelty report', name: 'Jaswanth', email: 'trishitsharma619@gmail.com', type: 'reply', text: 'We have spoken to the local police station.\n\nA team will visit tomorrow.', statusLabel: 'In progress', by: 'Gauri Maulekhi', byEmail: 'gaurimaulekhi@gmail.com', at: '2026-11-16T05:00:00Z', caseUrl: 'https://pfa-new-website.web.app/admin.html#case=PFA-CR-2026-00056' }],
  'a status moved, told to PFA': ['case_progress', 'pfa', { ...base, reference: 'PFA-CR-2026-00056', eventId: '1763280000000-ef34gh', kindLabel: 'Cruelty report', name: 'Jaswanth', email: 'trishitsharma619@gmail.com', type: 'status', from: 'In progress', to: 'Handled', text: 'The dog was rescued and is at the shelter.', statusLabel: 'Handled', by: 'Gauri Maulekhi', byEmail: 'gaurimaulekhi@gmail.com', at: '2026-11-16T05:00:00Z' }],
  'a reply relayed to PFA': ['submission_followup', 'pfa', { ...base, reference: 'PFA-CR-2026-00042', kindLabel: 'Cruelty report', name: 'Asha Rao', email: 'asha@example.com', text: 'The dog is safe now.', n: 2 }],
  'the monthly payments report, to gandhim and the payments inboxes': ['finance_monthly', 'pfa', { ...base, reportMonth: '2026-10', label: 'October 2026', count: 2, total: 'INR 1,500.00', csvName: 'PFA-payments-2026-10.csv', heads: [
    { key: 'donations', label: 'Donations', count: 1, subtotal: 'INR 500.00', more: 0, rows: [{ name: 'Asha Rao', date: '3 Oct 2026', time: '', purpose: 'Donation (old site)', amount: 'INR 500.00', status: 'Success', orderId: 'PFADONMVHV6AZI71BD15', reference: '' }] },
    { key: 'membership', label: 'Patrons and membership', count: 1, subtotal: 'INR 1,000.00', more: 0, rows: [{ name: 'Ravi Kumar', date: '25 Oct 2026', time: '10:30', purpose: 'Member', amount: 'INR 1,000.00', status: 'Success', orderId: 'PFA-MEM-AAAA1111', reference: 'PFA-MEM-2026-00004' }] },
    { key: 'shop', label: 'Shop orders', count: 0, subtotal: 'INR 0.00', more: 0, rows: [] }],
    reconciliation: { note: 'The old site took payments until 21 October 2026; the new site from its launch on 21 October.', summary: { oldSite: 1, newSite: 1, matched: 0, counted: 2, confirmed: 2, unconfirmed: 0, corrected: 0, excluded: 0 }, matched: [], excluded: [], corrected: [], unconfirmed: [], lookalikes: [] } }],
  'a payments report for a period, sent from the panel': ['finance_period', 'pfa', { ...base, sendId: 'R-0A1B2C3D4E', label: '1 Nov 2026 to 3 Nov 2026', purpose: 'Donation', count: 1, total: 'INR 500.00', csvName: 'PFA-payments-2026-11-01-to-2026-11-03.csv', heads: [
    { key: 'donations', label: 'Donations', count: 1, subtotal: 'INR 500.00', more: 0, rows: [{ name: 'Asha Rao', date: '2 Nov 2026', time: '09:20', purpose: 'Donation; Where it is needed most', amount: 'INR 500.00', status: 'Success', orderId: 'PFA-DON-Z8BN74BZ', reference: '' }] }] }],
  'a section report for a period, sent from the panel': ['section_report', 'pfa', { ...base, kind: 'volunteers', sendId: 'S-0A1B2C3D4E', label: 'Volunteers', period: '1 Nov 2026 to 4 Nov 2026', count: 1, total: '', csvName: 'PFA-volunteers-2026-11-01-to-2026-11-04.csv', more: 0,
    columns: ['Reference', 'Name', 'Mobile', 'Email', 'Town', 'Arrived'], rows: [['PFA-V-2026-00031', 'Kiran Shah', '9876543210', 'kiran@example.com', 'Udupi, Karnataka', '2 Nov 2026']] }],
  'an internship application missing a sign-in detail': ['intern_details_needed', 'person', { ...base, name: 'Anushka Das', reference: 'PFA-VI-2026-00005', missing: ['date of birth'], formUrl: `${site}/internship.html` }],
  'an intern approved, the internship started': ['intern_start', 'person', { ...base, name: 'Arjun Nair', batchName: 'November 2026', startDate: '2026-11-09', internId: 'PFA-IN-K7M2QX', mobileEnd: '4779', link: `${site}/intern.html` }],
  'an intern welcomed': ['intern_welcome', 'person', { ...base, name: 'Arjun Nair', batchName: 'November 2026', startDate: '2026-11-09', link: `${site}/intern.html#onboard=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG`, expiresAt: '2026-11-08T09:00:00Z' }],
  'an intern given a new key': ['intern_welcome', 'person', { ...base, name: 'Arjun Nair', link: `${site}/intern.html#onboard=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG`, expiresAt: '2026-11-08T09:00:00Z', again: true }],
  'an intern who has not signed in yet, every 3 days': ['intern_not_started', 'person', { ...base, name: 'Arjun Nair', internId: 'PFA-IN-7Q2K', batchName: 'November 2026', startDate: '2026-11-16', mobileEnd: '4321', every: 3, link: `${site}/intern.html` }],
  'an intern reminded at the end of a week': ['intern_reminder', 'person', { ...base, name: 'Arjun Nair', week: 3, weeks: 8, weekTitle: 'Bring people onto the RRT', due: 'Sun 29 Nov, 11:59 pm', items: [{ line: 'Bring your town onto the RRT: 12 of 50 have registered', state: 'Due tonight' }, { line: 'Learn the law (4 laws)', state: 'Sent back for a revision' }], next: 'Week 4: A lawyer for animals', link: `${site}/intern.html` }],
  'an intern reminded by hand, with a line from PFA': ['intern_nudge', 'person', { ...base, name: 'Arjun Nair', week: 2, weeks: 8, note: 'Do write if you are stuck.', items: [{ line: 'Learn the law (30-question quiz)', state: 'Overdue', due: 'Sun 15 Nov, 11:59 pm' }, { line: 'Map your district (1 district)', state: 'Due Sun 22 Nov', due: 'Sun 22 Nov, 11:59 pm' }], link: `${site}/intern.html` }],
  'an intern given more time': ['intern_extended', 'person', { ...base, name: 'Arjun Nair', what: 'PFA has given you 7 more days, from week 2.', note: 'Take the festival week off.', rows: [{ label: 'Week 2', value: 'due Sun 29 Nov, 11:59 pm (was Sun 22 Nov)' }, { label: 'Your internship ends', value: 'Sun 10 Jan' }], link: `${site}/intern.html` }],
  'an intern told their proof is accepted': ['intern_feedback', 'person', { ...base, name: 'Arjun Nair', task: 'Learn the law', state: 'accepted', score: 8.5, feedback: 'Clear and in your own words.', link: `${site}/intern.html` }],
  'an intern who passed the quiz': ['intern_quiz_result', 'person', { ...base, name: 'Arjun Nair', n: 1, percent: 88, points: 110, max: 125, pass: true, passMark: 60, easy: '10 of 10', medium: '20 of 20', hard: '20 of 25', minutes: 52, answered: 55, count: 55, timedOut: false, best: 88, link: `${site}/intern.html` }],
  'an intern below the quiz pass mark': ['intern_quiz_result', 'person', { ...base, name: 'Arjun Nair', n: 1, percent: 40, points: 50, max: 125, pass: false, passMark: 60, easy: '10 of 10', medium: '20 of 20', hard: '0 of 25', minutes: 75, answered: 41, count: 55, timedOut: true, best: 40, link: `${site}/intern.html` }],
  'an intern on a sixth try, with no limit': ['intern_quiz_result', 'person', { ...base, name: 'Arjun Nair', n: 6, percent: 32, points: 40, max: 125, pass: false, passMark: 60, easy: '10 of 10', medium: '15 of 20', hard: '0 of 25', minutes: 60, answered: 55, count: 55, timedOut: false, best: 40, link: `${site}/intern.html` }],
  'an intern asked to choose another shelter': ['intern_shelter_change', 'person', { ...base, name: 'Arjun Nair', reason: 'That address is a pet shop, not a shelter.', link: `${site}/intern.html` }],
  'an intern asked to revise': ['intern_feedback', 'person', { ...base, name: 'Arjun Nair', task: 'Map your town or district', state: 'revise', score: null, feedback: 'Add the government vet centre in Kaup, with its photograph.', link: `${site}/intern.html` }],
  'the Monday digest, to gandhim': ['weekly_digest', 'pfa', { ...base, week: '2026-11-02', label: '26 Oct to 1 Nov 2026', count: 2, waiting: 1, panelUrl: 'https://pfa-new-website.web.app/admin.html', groups: [
    { key: 'shop', label: 'Shop orders', count: 1, waiting: 1, more: 0, rows: [{ reference: 'PFA-SHP-ZX81QW22', kindLabel: 'Shop order', name: 'Asha Rao', place: '', date: '27 Oct, 11:30', status: 'New', link: 'https://pfa-new-website.web.app/admin.html#case=PFA-SHP-ZX81QW22' }] },
    { key: 'volunteer', label: 'Volunteer applications', count: 1, waiting: 0, more: 0, rows: [{ reference: 'PFA-V-2026-00031', kindLabel: 'Volunteer application', name: 'Kiran Shah', place: 'Udupi', date: '30 Oct, 11:30', status: 'Shortlisted', link: 'https://pfa-new-website.web.app/admin.html#case=PFA-V-2026-00031' }] },
    { key: 'members', label: 'New members', count: 0, waiting: 0, more: 0, rows: [] }] }],
  'an internship certificate, emailed': ['internship_certificate', 'person', { ...base, name: 'Asha Rao', number: 'PFA-INT-4K2M8QRT', startDate: '2026-11-02', endDate: '2026-12-27', issuedOn: '2026-12-28', verifyUrl: 'https://peopleforanimalsindia.org/verify-certificate?n=PFA-INT-4K2M8QRT', pdfName: 'PFA-internship-certificate-PFA-INT-4K2M8QRT.pdf' }],
  'a card on its way, from the registers': ['card_shipping', 'person', { ...base, kind: 'membership', name: 'Sohan Ashok Banasode', reference: 'PFA-MEM-2026-00032', cardId: 'PFA-MC-AB12CD34', status: 'shipped', statusLabel: 'Shipped', courier: 'DTDC', trackingNumber: 'D12345678', addressLines: ['House No 10, Shantinagar', 'Athani, Belagavi', 'Karnataka - 591304'] }],
  'a card returned, from the registers': ['card_shipping', 'person', { ...base, kind: 'caregiver', name: 'Trisha Dey', reference: 'PFA-CG-2026-00012', status: 'returned', statusLabel: 'Returned to sender', courier: 'India Post', trackingNumber: 'EE123456789IN', addressLines: ['Vill. Dhanicha', 'Nadia', 'West Bengal - 741222'] }],
  'the monthly cruelty report, to gandhim': ['cruelty_monthly', 'pfa', { ...base, reportMonth: '2026-11', label: 'November 2026', count: 3, pdfName: 'PFA-cruelty-reports-2026-11.pdf', leftOut: { spam: 1, removed: 0 }, states: [
    { state: 'Karnataka', count: 2, now: 1, districts: 'Bengaluru Urban, Udupi' },
    { state: 'State not given', count: 1, now: 0, districts: '' }] }],
  'a month of internship applicants, to gandhim': ['intern_applications_monthly', 'pfa', { ...base, reportMonth: '2026-11', label: 'November 2026', count: 2, started: 2, signedIn: 1, notSignedIn: 1, missing: 0, closed: 0, waiting: 0, more: 0, csvName: 'PFA-internship-applications-2026-11.csv', rows: [{ reference: 'PFA-VI-2026-00012', applied: '5 Nov', name: 'Asha Rao', email: 'asha@example.com', mobile: '9876512345', place: 'Udupi, Karnataka', status: 'Started, signed in', internId: 'PFA-IN-7Q2K9M', batch: 'November 2026' }, { reference: 'PFA-VI-2026-00013', applied: '9 Nov', name: 'Ravi Kumar', email: 'ravi@example.com', mobile: '9876500011', place: 'Mysuru, Karnataka', status: 'Started, not signed in yet', internId: 'PFA-IN-3H8P2D', batch: 'November 2026' }] }],
  'a month with no internship applicants, to gandhim': ['intern_applications_monthly', 'pfa', { ...base, reportMonth: '2026-12', label: 'December 2026', count: 0, started: 0, signedIn: 0, notSignedIn: 0, missing: 0, closed: 0, waiting: 0, more: 0, csvName: 'PFA-internship-applications-2026-12.csv', rows: [] }],
  'the weekly internship quiz, to gandhim': ['quiz_weekly', 'pfa', { ...base, week: '2026-11-16', label: '9 Nov to 15 Nov 2026', count: 2, interns: 2, passed: 1, average: 54.4, passMark: 60, more: 0, csvName: 'PFA-internship-quiz-week-of-2026-11-16.csv', rows: [
    { name: 'Asha Rao', internId: 'PFA-IN-ABC234', batch: 'November 2026', attempt: 1, finished: '10 Nov, 10:30 am', percent: 100, points: 125, max: 125, pass: true, easy: '10/10', medium: '20/20', hard: '25/25', answered: 55, time: '52 min 10 s', timedOut: false },
    { name: 'Ravi Kumar', internId: 'PFA-IN-XYZ789', batch: 'November 2026', attempt: 2, finished: '11 Nov, 4:05 pm', percent: 8.8, points: 11, max: 125, pass: false, easy: '9/10', medium: '1/20', hard: '0/25', answered: 31, time: '75 min 00 s', timedOut: true }],
    hardest: [{ qid: 'h22', level: 'Hard', text: 'Did the number of dog-bite cases at the district hospital rise from 2025 to 2026?', rate: 0, seen: 2 }] }],
  'a week with no quiz attempts, to gandhim': ['quiz_weekly', 'pfa', { ...base, week: '2026-11-23', label: '16 Nov to 22 Nov 2026', count: 0, interns: 0, passed: 0, average: 0, passMark: 60, more: 0, csvName: 'PFA-internship-quiz-week-of-2026-11-23.csv', rows: [], hardest: [] }],
  'a printed card fee, to the payments inboxes': ['shipping_paid_staff', 'pfa', { ...base, orderId: 'PFA-CGS-ABCD1234', cardId: 'PFA-CCT-ABCD2345', name: 'Asha Rao', mobile: '9876543210', email: 'asha@example.com', amount: '100', replacement: true, reason: 'Lost', deliverTo: 'Asha Rao, Car Street, Udupi, Karnataka 576101', trackingId: '3100002', bankReference: 'BNK4', shipmentId: 'PFA-CAR-ABCD1234' }],
  'a packing note': ['shop_order_staff', 'pfa', { ...base, name: 'Asha Rao', email: 'asha@example.com', mobile: '9876543210', orderId: 'PFA-SHP-ZX81QW22', total: 2500, trackingId: '3100001', items: [SHOP_ITEM], delivery: DELIVERY }],
  'a care guide published': ['med_note_published', 'person', { ...base, name: 'Asha Rao', reference: 'PFA-MED-2026-00001', title: 'Tick fever in dogs', noteUrl: `${site}/pet-health.html#note=PFA-MED-2026-00001` }],
  'a care guide sent back for a change': ['med_note_changes', 'person', { ...base, name: 'Asha Rao', reference: 'PFA-MED-2026-00001', title: 'Tick fever in dogs', text: 'Please add which test confirms it.\nAnd the source of the dose.', uploadUrl: `${site}/pet-health.html#edit=abc`, expiresAt: '2026-11-30T09:10:00Z' }],
  'a care guide updated by its sender': ['med_note_update_received', 'person', { ...base, name: 'Asha Rao', reference: 'PFA-MED-2026-00001', title: 'Tick fever in dogs', receivedAt: '2026-11-17T09:10:00Z' }],
  'the updated care guide, to PFA': ['submission_forward', 'pfa', { ...base, reference: 'PFA-MED-2026-00001', kind: 'PFA-MED', kindLabel: 'Care guide', name: 'Asha Rao', email: 'asha@example.com', page: 'pet-health.html', followUp: 'update-1', rows: [{ label: 'Title', value: 'Tick fever in dogs' }] }],
  'a certificate of appreciation on letterhead': ['pfa_letter', 'person', { ...base, name: 'Raya Shah', number: 'PFA/LET/2026/00001', kind: 'appreciation', subject: 'CERTIFICATE OF APPRECIATION', dateWords: '20 November 2026' }],
  'a letter on letterhead': ['pfa_letter', 'person', { ...base, name: 'Ravi Kumar', number: 'PFA/LET/2026/00002', kind: 'support', subject: 'Request for support for animal welfare', dateWords: '20 November 2026' }],
  'a birthday card, emailed at 6 am': ['birthday_greeting', 'person', { ...base, name: 'Darshan Singh Rawat', day: '2026-11-17', turns: 63 }],
  'intern timesheets for the week, to the forms inbox': ['intern_timesheets', 'pfa', { ...base, kind: 'weekly', label: 'Week to 2026-12-07', period: '2026-11-30 to 2026-12-06', interns: 1, days: 1, hours: '2 h 15 min', more: 0, linkDays: 45, link: `${site}/api/intern-sheet?t=abcdefghijklmnopqrstuvwxyz012345`, people: [{ name: 'Asha Rao', internId: 'PFA-IN-ASHA22', hours: '2 h 15 min', days: [{ date: '2026-11-30', hours: '2 h 15 min', status: 'Submitted', late: false, again: false, files: 1, links: 1, tasks: [{ project: 'District map', hours: '2 h 15 min', description: 'Listed the vets of the district.', outcome: 'Twelve entries checked', pending: 'Three numbers did not answer' }] }] }] }],
  'a timesheet reminder, to an intern': ['intern_timesheet_due', 'person', { ...base, kind: 'due', name: 'Asha Rao', week: '2026-11-30', weekEnd: '2026-12-06', dueWords: 'Sunday 6 December, 11:59 pm', drafts: 2, url: `${site}/intern` }],
  'a missed timesheet, to an intern': ['intern_timesheet_due', 'person', { ...base, kind: 'missed', name: 'Asha Rao', week: '2026-11-30', weekEnd: '2026-12-06', dueWords: 'Sunday 6 December, 11:59 pm', drafts: 0, url: `${site}/intern` }],
  'changes asked for on a timesheet': ['intern_timesheet_note', 'person', { ...base, name: 'Asha Rao', date: '2026-11-30', decision: 'changes', comment: 'Say which shelter.', url: `${site}/intern` }],
  'a vet consultation left before paying': ['consult_waiting', 'person', { ...base, kind: 'unpaid', name: 'Asha Rao', animal: 'Cat', referralId: 'PFA-R-ABCDEFGH23', partner: 'Conbun', amount: 199, link: `${site}/online-vet?b=PFA-B-ABCDEFGH23&k=abc` }],
  'a vet consultation paid and not joined': ['consult_waiting', 'person', { ...base, kind: 'paid', name: 'Asha Rao', animal: 'Dog', referralId: 'PFA-R-ABCDEFGH23', partner: 'Conbun', amount: 199, link: `${site}/online-vet?b=PFA-B-ABCDEFGH23&k=abc` }],
  'a vet consultation that needs PFA': ['consult_attention', 'pfa', { ...base, kind: 'help', label: 'Money was taken but the booking did not go through', note: 'UPI says debited.', referralId: 'PFA-R-ABCDEFGH23', bookingId: 'PFA-B-ABCDEFGH23', animal: 'Cat', status: 'pending_payment', payment: 'initiated', partner: 'Conbun', name: 'Asha Rao', phone: '9812345678', email: 'asha@example.com', panelUrl: 'https://pfa-new-website.web.app/admin.html' }],
  'a vet payment the partner never answered': ['consult_attention', 'pfa', { ...base, kind: 'payment_unconfirmed', label: 'Went to pay; the partner has not confirmed paid or failed', referralId: 'PFA-R-ABCDEFGH23', animal: 'Dog', payment: 'initiated', partner: 'Conbun', panelUrl: 'https://pfa-new-website.web.app/admin.html' }],
  'a test from the panel': ['inbox_test', 'pfa', { ...base, at: '2026-10-21T09:10:00Z', from: 'People for Animals <info@peopleforanimalsindia.org>', by: 'karthik.dhanya11@gmail.com', covers: 'payments' }]
};

const visible = (html) => String(html).replace(/<(style|head|title)[^>]*>[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, '\'').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();

test('every template is exercised here', () => {
  const covered = new Set(Object.values(CASES).map(([t]) => t));
  assert.deepEqual(Object.keys(m.TEMPLATES).filter((t) => !covered.has(t)), [], 'a template nobody reads');
});

for (const [label, [template, to, payload]] of Object.entries(CASES)) {
  test(`${label} (${template}) reads as it should`, () => {
    const r = m.render(template, payload);
    const seen = visible(r.html);
    for (const [part, body] of [['subject', r.subject], ['html', seen], ['text', r.text]]) {
      assert.ok(String(body || '').trim(), `${part} is empty`);
      assert.doesNotMatch(body, /\bundefined\b|\bnull\b|\bNaN\b|\[object/, `${part} printed a missing value: ${String(body).slice(0, 200)}`);
      assert.doesNotMatch(body, /[\u2013\u2014]/, `${part} has a long dash`);
    }
    if (to === 'person' && template === 'birthday_greeting') {
      /* the one greeting that ends at its wish, with no sign-off under it
         (owner, 10 Dec 2026: "we dont need the warm regards stuff and ma'am's name") */
      assert.doesNotMatch(r.html, /<tr><td style="padding:36px 0 0;font-family:[^;"]*;font-size:17px;line-height:1\.6/, 'no sign-off');
      assert.match(seen, /Wishing you joy, today and always\./);
    } else if (to === 'person') {
      assert.match(r.html, /<tr><td style="padding:36px 0 0;font-family:[^;"]*;font-size:17px;line-height:1\.6/, 'signed off');
      if (payload.name) assert.doesNotMatch(seen, new RegExp(`(Dear |^|\\s)${payload.name}[,.]`), 'the greeting uses the first name, not the full name');
    } else {
      const close = /<tr><td style="padding:36px 0 0;font-family:[^;"]*;font-size:17px;line-height:1\.6[^>]*>([\s\S]*?)<\/td><\/tr>/.exec(r.html);
      assert.doesNotMatch(close ? visible(close[1]) : '', /With thanks/, 'a copy to PFA\'s own inbox is not signed off to itself');
    }
  });
}

test('a donation is never called a gift, and a gift always is', () => {
  for (const label of ['a donation', 'a donation with a PAN', 'a dollar donation']) {
    const [template, , payload] = CASES[label];
    const r = m.render(template, payload);
    for (const body of [r.subject, visible(r.html), r.text]) assert.doesNotMatch(body, /\bgifts?\b/i, `${label}: ${String(body).slice(0, 160)}`);
    assert.match(visible(r.html), /Your donation is in\./);
  }
  const g = m.render(...[CASES['a gift'][0], CASES['a gift'][2]]);
  assert.match(visible(g.html), /Your gift is in\./);
  /* named as a gift, with no certificate promised (owner, 22 Nov 2026) */
  assert.match(visible(g.html), /Ravi Kumar/);
  assert.doesNotMatch(visible(g.html), /Certificate of Appreciation/);
  assert.match(g.text, /A gift for: Ravi Kumar/);
});

test('the receipt says only what is true of the payment', () => {
  const usd = visible(m.render(CASES['a dollar donation'][0], CASES['a dollar donation'][2]).html);
  assert.match(usd, /\$25\.00/);
  assert.doesNotMatch(usd, /80G/, 'a dollar gift has no 80G');
  const pan = visible(m.render(CASES['a donation with a PAN'][0], CASES['a donation with a PAN'][2]).html);
  assert.match(pan, /including for your 80G certificate/);
  const plain = visible(m.render(CASES['a donation'][0], CASES['a donation'][2]).html);
  assert.doesNotMatch(plain, /80G certificate/, 'no certificate promised without a PAN');
  const noKit = visible(m.render(CASES['a membership with no kit'][0], CASES['a membership with no kit'][2]).html);
  assert.doesNotMatch(noKit, /and kit/, 'no kit promised to a tier that has none');
  const shop = visible(m.render(CASES['a shop order'][0], CASES['a shop order'][2]).html);
  assert.match(shop, /Delivery Free/, 'no delivery charge reads as Free, not ₹0');
  assert.match(shop, /no 80G receipt/);
});

test('a value that did not arrive leaves its sentence out rather than printing nothing', () => {
  const relay = m.render('submission_followup', { ...CASES['a reply relayed to PFA'][2], email: '' });
  assert.doesNotMatch(visible(relay.html), /answer them at\s*\./);
  const invite = m.render('staff_invite', { ...CASES['panel access'][2], modules: [] });
  assert.doesNotMatch(visible(invite.html), /with:\s*\./);
});

test('a member\u2019s letter shows the state member number, and keeps the reference for the track page', () => {
  const [t, , p] = CASES['a membership with its state member number'];
  const r = m.render(t, p);
  assert.match(r.subject, /PFA member PFA-MEM-2026-00007$/, 'the subject keeps the conversation\u2019s name, as later emails in it do');
  assert.match(r.text, /Member number: MP 1503\nMembership reference: PFA-MEM-2026-00007/);
  assert.match(r.html, /track\.html#ref=PFA-MEM-2026-00007/, 'the track link still finds the membership');
});

