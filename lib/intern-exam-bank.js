'use strict';

/* The examination's seed bank, all of it: the law (lib/intern-exam-bank-
   law.js), situations (lib/intern-exam-bank-situations.js) and the PFA
   website (lib/intern-exam-bank-site.js), in the proportion a paper uses
   (four, four and two in ten).

   Nothing here is live. lib/intern-exam.js copies these into the store
   "in review" when PFA presses Add the seed bank, and a person publishes
   each one after reading it. Read only by the server. */

const LAW = require('./intern-exam-bank-law');
const SIT = require('./intern-exam-bank-situations');
const SITE = require('./intern-exam-bank-site');

const QUESTIONS = LAW.QUESTIONS.concat(SIT.QUESTIONS, SITE.QUESTIONS);

module.exports = { QUESTIONS, SOURCES: LAW.SOURCES };
