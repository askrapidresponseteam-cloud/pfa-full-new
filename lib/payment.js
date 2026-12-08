'use strict';

const { cleanText } = require('./ccavenue');
const RULES = require('../assets/field-rules.js');

/* A donation given as a gift (owner, 8 Oct 2026, after the old site's
   make-a-gift.html): the person it is for receives a Certificate of
   Appreciation signed by Smt. Maneka Sanjay Gandhi, posted to them. As on
   the old site, only a gift of Rs 1000 or more comes with a certificate.
   Rupees only: the certificate goes by post from Delhi, and a dollar gift
   goes through PayPal, which carries none of these details. */
const GIFT_MIN_INR = 1000;
/* A gift asks for no occasion. It once offered a list that defaulted to
   "Just because", which then appeared on the check screen, the receipt and
   PFA's copy as though the person had chosen it, and nothing PFA posts uses
   it (owner, 21 Oct 2026: "let that section not be there.. simply creates
   confusion.. be sensible"). An old form that still sends one is ignored. */

function parseGift(body, currency, amount) {
  if (String(body.gift || '').trim().toLowerCase() !== 'yes') return null;
  if (currency !== 'inr') throw new Error('A gift with a certificate is given in rupees.');
  if (Number(amount) < GIFT_MIN_INR) throw new Error('A gift of ₹1000 or more comes with a certificate. Choose ₹1000 or more.');
  const check = (field, opts) => {
    const error = RULES.checkField(field, body[field], opts);
    if (error) throw new Error(error);
    return RULES.normaliseField(field, body[field]);
  };
  const to = check('giftTo', { required: true, emptyMessage: 'Add the name of the person the gift is for.' });
  /* the certificate is posted: the door first (owner, 29 Oct 2026) */
  const address = POSTAL.read(body, { house: 'giftHouse', street: 'giftStreet', landmark: 'giftLandmark', line: 'giftAddress' },
    { house: 'Add their house or flat number and building, so the certificate reaches the door.', street: 'Add their street, area and town.' }).address;
  const pin = check('giftPin', { required: true, emptyMessage: 'Add the PIN code the certificate should be posted to.' });
  const email = check('giftEmail', { required: false });
  return { to, address, pin, email };
}

const DONATION_CAUSES = new Set([
  'Where it is needed most',
  'Hospitals',
  'Rescue',
  'Legal work',
  'Learning'
]);

// USD figures are placeholder starting points (rough INR conversion, rounded).
// PFA should confirm final USD pricing before this goes live.


// The Colony Animal Colony Caregiver Card itself is never sold. This is the flat
// printing and delivery charge for people who also want the physical card;
// the digital card is issued free through /api/caregiver-issue.
const CAREGIVER_SHIPPING_PRICE = '100.00';
/* The colony caregiver card is free and not issued on payment. The fifty
   rupees is postage only, to send the printed card (owner, 26 Oct 2026); it
   also gives the application a number, and a named person at PFA reads it
   and decides. */
const CAREGIVER_APPLICATION_FEE = '50.00';

const AMOUNT_BOUNDS = {
  inr: { min: 1, max: 10000000, label: '₹1 and ₹10000000' },
  usd: { min: 1, max: 100000, label: '$1 and $100,000' }
};

function parseCurrency(body) {
  const value = String(body.currency || 'inr').trim().toLowerCase();
  if (!['inr', 'usd'].includes(value)) throw new Error('Choose INR or USD.');
  return value;
}

function parseAmount(value, label = 'Amount', currency = 'inr') {
  const raw = String(value == null ? '' : value).trim();
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(raw)) throw new Error(`Enter a valid ${label.toLowerCase()}.`);
  const amount = Number(raw);
  const bounds = AMOUNT_BOUNDS[currency] || AMOUNT_BOUNDS.inr;
  if (!Number.isFinite(amount) || amount < bounds.min || amount > bounds.max) {
    throw new Error(`${label} must be between ${bounds.label}.`);
  }
  return amount.toFixed(2);
}

function requiredCustomer(body) {
  /* This used to accept any ten digits, which let 0000000000 through on the
     donation path while the caregiver path was already strict.
     Both now go through the same rule file the browser uses, and the name is
     stored in Title Case. */
  const parsed = RULES.parseFields(body, [
    ['name', { required: true, emptyMessage: 'Enter your name.' }],
    ['mobile', { required: true, emptyMessage: 'Enter a 10-digit Indian mobile number.' }],
    /* Required for every payment (owner, 16 Sep 2026): the receipt, the
       welcome letter and the application number all go to it, and it is how
       PFA keeps track of who paid for what. */
    ['email', { required: true, emptyMessage: 'Enter your email, so your receipt and confirmation reach you.' }]
  ]);
  /* a typed email that fails: "Enter a valid email address.", unless it is
     certainly not real or misspelt, which says so (owner, 7 Dec 2026) */
  if (!parsed.ok) throw new Error(parsed.field === 'email' && cleanText(body.email, 10) && !/^(This is not a real|Check the spelling)/.test(parsed.message) ? 'Enter a valid email address.' : parsed.message);
  return { name: parsed.values.name.slice(0, 100), mobile: parsed.values.mobile, email: parsed.values.email };
}

/* A second number the courier can call when the first does not answer
   (owner, 2 Nov 2026: "phone number etc to send the card without failure of
   delivery"). Optional; checked by the same mobile rule; dropped when it is
   the first number again. */
function altMobileField(body, mobile) {
  const raw = cleanText(body && body.altMobile, 20);
  if (!raw) return '';
  const parsed = RULES.parseFields({ mobile: raw }, [['mobile', { required: true }]]);
  if (!parsed.ok) {
    const error = new Error('The other number has to be a 10-digit Indian mobile number, or leave it empty.');
    error.field = 'altMobile';
    throw error;
  }
  return parsed.values.mobile === mobile ? '' : parsed.values.mobile;
}

/* Date of birth: optional, on the donation and the membership forms (owner,
   11 Nov 2026: "add a date-of-birth field for each donor or member ...
   Keep it optional ... Save it to their individual profile"). Kept as
   2026-11-11 whether typed so or as 11/11/2026; '' when left empty. A date
   that is not a real one, one still to come (India time) or one before 1900
   is refused with its own message, never filed half right. It travels in
   the transaction's metadata only: CCAvenue is never sent it. */
const DOB_EARLIEST = 1900;
function dobOf(value, nowMs) {
  const s = cleanText(value, 20);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  let y; let mo; let d;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; } else {
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
    if (!m) return null;
    y = +m[3]; mo = +m[2]; d = +m[1];
  }
  const t = Date.UTC(y, mo - 1, d);
  const x = new Date(t);
  if (x.getUTCFullYear() !== y || x.getUTCMonth() !== mo - 1 || x.getUTCDate() !== d) return null;
  const today = new Date((nowMs == null ? Date.now() : nowMs) + 330 * 60000);
  if (y < DOB_EARLIEST || t > Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
function dobField(body, nowMs) {
  const raw = cleanText(body && body.dob, 20);
  if (!raw) return '';
  const dob = dobOf(raw, nowMs);
  if (!dob) {
    const error = new Error('Enter a real date of birth, or leave it empty.');
    error.field = 'dob';
    throw error;
  }
  return dob;
}
/* "05-12" from 1990-05-12: the month and day alone, kept on the record so
   people can be found by the day, whatever the year */
function birthdayOf(dob) {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(dob || ''));
  return m ? `${m[1]}-${m[2]}` : '';
}

/* The PAN a donor gives so their gift can carry an 80G certificate.

   It was typed into donate.html, checked there, posted here, and dropped:
   parseDonation never read body.pan, so the customer record never carried
   one. lib/routes/payment/response.js puts cleanText(customer.pan, 12) on the
   receipt and caregiver-mail only writes "including for your 80G certificate"
   when a PAN is present, so both were reading a field nothing ever wrote.
   Optional, and checked by the same rule the browser now applies. */
function panField(body) {
  if (!cleanText(body.pan, 20)) return '';
  const error = RULES.checkField('pan', body.pan, { required: false });
  if (error) throw new Error(error);
  return RULES.normaliseField('pan', body.pan);
}

/* A field that must read as a place or address: checked by the shared rule
   and stored in Title Case. */
function placeField(body, field, opts) {
  const error = RULES.checkField(field, body[field], opts);
  if (error) throw new Error(opts.emptyMessage && !cleanText(body[field], 10) ? opts.emptyMessage : error);
  return RULES.normaliseField(field, body[field]);
}

/* Where the payer lives, the way CCAvenue's billing form asks for it: PIN,
   city and state, in India. Sent as billing_zip, billing_city,
   billing_state and billing_country, so CCAvenue's page arrives filled in
   and nobody types what they gave this site a moment ago (owner, 21 Oct
   2026: "can you ensure these are collected in the website form and
   autofilled when it gets here. so that user doesnt have to fill again.
   has to work perfectly"). The state must be one of the site's own list
   (assets/india-districts.js, the list the pages' dropdowns are built
   from), so what CCAvenue is handed is a real state, spelled one way. */
const INDIA = require('../assets/india-districts.js');
const POSTAL = require('./postal');
const PINS = require('./pin-directory');

function pinField(body, opts) {
  const raw = body.pincode != null ? body.pincode : body.pin;
  if (!opts.required && !cleanText(raw, 10)) return '';
  const error = RULES.checkField('pin', raw, { required: true });
  if (error) throw new Error(cleanText(raw, 10) ? error : (opts.emptyMessage || 'Enter your 6-digit PIN code.'));
  return RULES.normaliseField('pin', raw);
}

/* A PIN that cannot be in the state given is refused, and so is a district
   that is not in it (owner, 24 Oct 2026: "pincode has to be valid"). The
   same table the forms check as the PIN is typed (assets/india-districts.js
   PIN_PREFIX); generous where states share a range, so a real PIN is never
   refused. */
/* The PIN, state, district and town of one address agree: the PIN can be in
   the state; the district is one of the state's, and one the PIN can be
   written with; the town is not clearly somewhere else (lib/pin-directory.js,
   India Post's own directory of every PIN; owner, 10 Nov 2026: "ensure
   pincode and area/place match"). */
function placeAgrees({ state, district, pin, city }) {
  if (state && pin && !INDIA.pinOk(state, pin)) {
    const where = INDIA.pinStates(pin);
    throw new Error(where.length
      ? `PIN code ${pin} is in ${where.slice(0, 2).join(' or ')}, not ${state}. Check the PIN code or the state.`
      : 'That is not a PIN code in India. Check the six digits.');
  }
  if (state && district && !INDIA.pairOk(state, district)) throw new Error(`Choose a district in ${state}.`);
  if (pin && state && district) { const why = PINS.districtProblem(pin, state, district); if (why) throw new Error(why); }
  if (pin && city) { const why = PINS.placeProblem(pin, city); if (why) throw new Error(why); }
}

function stateField(body, opts) {
  const value = cleanText(body.state, 60);
  if (!value) {
    if (!opts.required) return '';
    throw new Error(opts.emptyMessage || 'Pick your state.');
  }
  const known = INDIA.STATES.find((st) => st.toLowerCase() === value.toLowerCase());
  if (!known) throw new Error('Pick your state from the list.');
  return known;
}

/* CCAvenue's own limits (Integration Guide v3.1, billing page request
   parameters): billing_city and billing_state "Alphabets (30)",
   billing_zip "Alphanumeric (15)", billing_address "Alphanumeric (150)".
   A value over the limit can have the payment refused at CCAvenue, so each
   is fitted here, once, for every flow. One state's name is longer than 30
   letters and goes by its usual short form. */
const STATE_SHORT = { 'Dadra and Nagar Haveli and Daman and Diu': 'Dadra Nagar Haveli Daman Diu' };
const lettersOnly = (v, max) => String(v || '').normalize('NFKD').replace(/[^A-Za-z .'-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();

function billingPlace({ city, state, pin }) {
  const c = lettersOnly(city, 30);
  const st = lettersOnly(STATE_SHORT[state] || state, 30);
  const z = String(pin || '').replace(/\D/g, '').slice(0, 15);
  return Object.assign({ billing_country: 'India' }, c ? { billing_city: c } : {}, st ? { billing_state: st } : {}, z ? { billing_zip: z } : {});
}

function billingAddress(address) {
  return cleanText(address, 150);
}

function acceptedTerms(body) {
  return ['yes', 'accepted', 'true', '1', 'on'].includes(String(body.terms || '').toLowerCase())
    || ['yes', 'accepted', 'true', '1', 'on'].includes(String(body.termsAccepted || '').toLowerCase());
}

function parseType(body) {
  const value = String(body.type || body.paymentType || '').trim().toLowerCase();
  if (!['donate', 'caregiver', 'caregiver-application', 'membership'].includes(value)) {
    throw new Error('This payment flow is not enabled. Store purchases remain separate from CCAvenue.');
  }
  return value;
}


/* Monthly giving (owner, 15 Nov 2026): a CCAvenue standing instruction of the
   fixed kind. The first month is paid now, as the order amount; CCAvenue
   then takes the same amount each month from the start date, for the number
   of months below, until it is stopped. Rupees only, and never a gift (a
   gift is one payment with a certificate). Whether it is offered at all is
   the panel's switch, checked by /api/payment/create. */
const MONTHLY = Object.freeze({
  /* how many monthly charges a mandate allows; CCAVENUE_SI_MONTHS to change */
  months: 60,
  /* how CCAvenue reads si_start_date; its guide gives no format, so it is
     set by CCAVENUE_SI_DATE_FORMAT once CCAvenue confirms it */
  dateFormat: 'DD-MM-YYYY'
});
function frequencyOf(body) {
  const f = cleanText(body.frequency, 20).toLowerCase();
  return f === 'monthly' ? 'monthly' : 'once';
}
function siDate(date, format) {
  const p = (n) => String(n).padStart(2, '0');
  const parts = { DD: p(date.getUTCDate()), MM: p(date.getUTCMonth() + 1), YYYY: String(date.getUTCFullYear()) };
  return String(format || MONTHLY.dateFormat).replace(/YYYY|MM|DD/g, (k) => parts[k]);
}
/* The standing-instruction fields CCAvenue reads, for one monthly donation.
   si_mer_ref_no is PFA's order ID, so a later debit in CCAvenue's dashboard
   names the donation it belongs to. */
function standingInstruction({ amount, orderId, now, env }) {
  const e = env || process.env;
  const months = Math.max(2, Math.min(240, parseInt(e.CCAVENUE_SI_MONTHS, 10) || MONTHLY.months));
  const format = /^(DD|MM|YYYY)([-/])(DD|MM|YYYY)\2(DD|MM|YYYY)$/.test(String(e.CCAVENUE_SI_DATE_FORMAT || '')) ? e.CCAVENUE_SI_DATE_FORMAT : MONTHLY.dateFormat;
  const start = new Date(now || Date.now());
  const day = start.getUTCDate();
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() + 1);
  /* the same day next month, or that month's last day (31 Jan -> 28 Feb) */
  const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  start.setUTCDate(Math.min(day, last));
  return {
    si_type: 'Fixed',
    si_mer_ref_no: String(orderId).replace(/[^A-Za-z0-9/_-]/g, '').slice(0, 30),
    si_setup_amount: String(amount),
    si_amount: String(amount),
    si_frequency: 'Month',
    si_frequency_no: '1',
    si_billing_cycle: String(months),
    si_start_date: siDate(start, format)
  };
}

function parseDonation(body) {
  const customer = requiredCustomer(body);
  const currency = parseCurrency(body);
  const address = placeField(body, 'address', { required: true, emptyMessage: 'Enter your address.' });
  /* Rupees go through CCAvenue, which asks for these; a dollar gift goes
     through PayPal, which asks for its own. */
  const inr = currency === 'inr';
  const city = placeField(body, 'city', { required: inr, emptyMessage: 'Tell us the city or town.' });
  const state = stateField(body, { required: inr });
  const pin = pinField(body, { required: inr });
  placeAgrees({ state, pin, city });
  const causeValue = cleanText(body.cause, 80);
  const cause = DONATION_CAUSES.has(causeValue) ? causeValue : 'Where it is needed most';
  if (!acceptedTerms(body)) throw new Error('Accept the donation and receipt terms to continue.');
  const amount = parseAmount(body.amount, 'Donation amount', currency);
  const gift = parseGift(body, currency, amount);
  const frequency = frequencyOf(body);
  if (frequency === 'monthly' && currency !== 'inr') throw new Error('A monthly donation is given in rupees.');
  if (frequency === 'monthly' && gift) throw new Error('A gift is a single payment. Give it once, or choose a monthly donation instead.');
  /* Nothing about a PAN or Aadhaar is asked for before paying, at any
     amount (owner, 10 Nov 2026: "make donating any amount easier. dont ask
     for uploading whatever before the payment"). The receipt email links to
     tax-receipt.html, where a donor who wants the 80G receipt gives the
     card afterwards (lib/routes/payment/tax-receipt.js). A PAN a client
     still sends is kept, checked as before. */
  const pan = panField(body);
  const dob = dobField(body);
  return {
    /* The PAN travels on the customer record, which is what the receipt
       reads. It is never put in merchantValues: CCAvenue has no business
       with a donor's tax number. Nor, for a gift, the recipient's address:
       it stays on the transaction and the record, and goes to PFA's inbox. */
    type: 'donate', amount, currency, customer: { ...customer, address, city, state, pin, pan },
    metadata: Object.assign({ cause, donationAmount: Number(amount) }, gift ? { gift } : {}, dob ? { dob } : {}, frequency === 'monthly' ? { frequency } : {}),
    recurring: frequency === 'monthly',
    merchantValues: {
      currency: currency.toUpperCase(), language: 'EN', billing_name: customer.name, billing_tel: customer.mobile,
      billing_email: customer.email, billing_address: billingAddress(address), ...billingPlace({ city, state, pin }), merchant_param1: cause,
      merchant_param2: gift ? 'PFA Gift' : frequency === 'monthly' ? 'PFA Monthly Donation' : 'PFA Donation', merchant_param3: 'donate', merchant_param4: 'PFA Website'
    }
  };
}


/* The application fee. What is validated here is what a reviewer will need to
   act on it: who they are, how to reach them, and which colony. Nothing about
   a card is decided by paying - the card is free, the fifty rupees is postage
   only and gives the application a number, and a named person at PFA decides from there.

   Uses the same helpers as the donation path, so the two cannot disagree about
   what a valid mobile number or a valid address is. */
function parseCaregiverApplication(body) {
  const customer = requiredCustomer(body);
  const altMobile = altMobileField(body, customer.mobile);
  /* The card is posted, so the address is a postal one, door first (owner,
     29 Oct 2026); the colony where they feed is asked for on its own. */
  const postal = POSTAL.read(body);
  const address = postal.address;
  /* a page from before sent the colony as its one address line */
  const colony = !cleanText(body.colony, 5) && !postal.house ? postal.address
    : placeField(body, 'colony', { required: true, emptyMessage: 'Tell us the colony or locality where you feed.' });
  const city = placeField(body, 'city', { required: true, emptyMessage: 'Tell us the city or town.' });
  /* District and state print on the card itself, so they are structured
     fields rather than read out of free text. The same geography the donate
     flow validates against. */
  const state = stateField(body, { required: true, emptyMessage: 'Pick your state.' });
  const district = placeField(body, 'district', { required: true, emptyMessage: 'Pick your district.' });
  const pin = pinField(body, { required: true });
  placeAgrees({ state, district, pin, city });
  /* "Roughly how many animals" is a count, and was stored as whatever text
     arrived. The shared rule reads the digits out of it and refuses an entry
     with no digits at all, so the reviewer gets a number or nothing. */
  const animalsError = RULES.checkField('animals', body.animals, { required: false });
  if (animalsError) throw new Error(animalsError);
  const animals = RULES.normaliseField('animals', body.animals);
  /* Tidied rather than judged: it is optional free text, and the textarea
     already caps it at 1200. */
  const notes = RULES.normaliseField('notes', body.notes).slice(0, 1200);
  /* The photograph was sent to /api/caregiver/documents first and is held
     under this token until the fee clears. No token, no application: a card
     cannot be printed without a face. The proof of address is no longer
     asked for; the address and district the applicant gives are what the
     reviewer checks. */
  const documents = cleanText(body.documents, 48);
  if (!/^[a-f0-9]{48}$/.test(documents)) {
    throw new Error('Attach your photograph before paying.');
  }

  return {
    type: 'caregiver-application',
    amount: CAREGIVER_APPLICATION_FEE,
    currency: 'inr',
    customer: { ...customer, address, city, district, state, pin },
    metadata: { address, house: postal.house, floor: postal.floor, street: postal.street, landmark: postal.landmark, colony, city, district, state, pin, altMobile, animals, notes, documents },
    merchantValues: {
      currency: 'INR', language: 'EN',
      billing_name: customer.name, billing_tel: customer.mobile, billing_email: customer.email,
      billing_address: billingAddress(address), ...billingPlace({ city, state, pin }),
      merchant_param1: 'Colony caregiver application',
      merchant_param2: city,
      merchant_param3: 'caregiver-application',
      merchant_param4: animals ? `animals=${animals}` : 'PFA Website'
    }
  };
}

/* Membership. The five tiers the old site's Join Now page offered, kept
   to the rupee, with what each one sends. The tier is a key and the amount
   is looked up here: the form carries no price, so a price is not a thing
   the browser can change. The kit needs an address; a member abroad gets no
   kit (the old page said so: the shipping would be better spent on animals)
   and pays the same, which is what the terms say. */
const MEMBERSHIP_TIERS = {
  student:  { label: 'Student membership',  amount: 500,   kit: [] },
  silver:   { label: 'Silver membership',   amount: 1000,  kit: ['Using Laws to Save Animals, the book'] },
  golden:   { label: 'Golden membership',   amount: 2500,  kit: ['A PFA T-shirt', 'Keep Your Dog Vegetarian, the book'] },
  platinum: { label: 'Platinum membership', amount: 5000,  kit: ['A PFA T-shirt', 'A PFA wristband', 'Keep Your Dog Vegetarian, the book', 'Heads and Tails, the book', 'Receipt and tax exemption certificate'] },
  lifetime: { label: 'Lifetime membership', amount: 10000, kit: ['A PFA T-shirt', 'A PFA wristband', 'A set of PFA books', 'Receipt and tax exemption certificate'] }
};

function parseMembership(body) {
  const customer = requiredCustomer(body);
  const altMobile = altMobileField(body, customer.mobile);
  const dob = dobField(body);
  const tierKey = cleanText(body.tier, 20).toLowerCase();
  const tier = MEMBERSHIP_TIERS[tierKey];
  if (!tier) throw new Error('Choose a membership.');
  /* the card and kit are posted: the door first (owner, 29 Oct 2026) */
  const postal = POSTAL.read(body);
  const address = postal.address;
  const city = placeField(body, 'city', { required: true, emptyMessage: 'Tell us the city or town.' });
  const state = stateField(body, { required: true, emptyMessage: 'Pick your state.' });
  const district = placeField(body, 'district', { required: true, emptyMessage: 'Pick your district.' });
  const pin = pinField(body, { required: true, emptyMessage: 'Enter the 6-digit PIN code your card and kit should go to.' });
  placeAgrees({ state, district, pin, city });
  /* the PAN or Aadhaar for the 80G receipt is given after paying, through
     the link in the welcome email (lib/routes/payment/tax-receipt.js) */
  if (!acceptedTerms(body)) throw new Error('Accept the membership terms to continue.');
  return {
    type: 'membership',
    amount: tier.amount,
    currency: 'inr',
    customer: { ...customer, address, city, district, state, pin },
    metadata: Object.assign({ tier: tierKey, tierLabel: tier.label, kit: tier.kit, address, house: postal.house, floor: postal.floor, street: postal.street, landmark: postal.landmark, city, district, state, pin, altMobile }, dob ? { dob } : {}),
    merchantValues: {
      currency: 'INR', language: 'EN',
      billing_name: customer.name, billing_tel: customer.mobile, billing_email: customer.email,
      billing_address: billingAddress(address), ...billingPlace({ city, state, pin }),
      merchant_param1: tier.label,
      merchant_param2: city,
      merchant_param3: 'membership',
      merchant_param4: tierKey
    }
  };
}

function parsePaymentRequest(body) {
  const type = parseType(body);
  if (type === 'donate') return parseDonation(body);
  /* Colony caregiver shipping has its own endpoint, /api/caregiver/order, which owns
     the address and the price. Nothing reaches CCAvenue through this path. */
  if (type === 'caregiver-application') return parseCaregiverApplication(body);
  if (type === 'membership') return parseMembership(body);
  if (type === 'caregiver') {
    throw new Error('Order a printed Colony Caregiver Card from your card page.');
  }
  /* Every accepted type is handled above. Reaching here means parseType let
     something through, which would be a bug rather than a request to serve. */
  throw new Error('That is not something this site takes payment for.');
}

module.exports = {
  billingPlace,
  AMOUNT_BOUNDS,
  MEMBERSHIP_TIERS,
  CAREGIVER_SHIPPING_PRICE,
  CAREGIVER_APPLICATION_FEE,
  parseCaregiverApplication,
  DONATION_CAUSES,
  GIFT_MIN_INR,
  MONTHLY,
  standingInstruction,
  parseGift,
  parseAmount,
  parseCurrency,
  parsePaymentRequest,
  parseType,
  placeAgrees,
  dobOf,
  birthdayOf
};
