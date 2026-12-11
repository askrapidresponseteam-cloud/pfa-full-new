'use strict';
/* Her name, written in full wherever text reaches the site (owner, 10 Dec
   2026: "were you not instructed that there should not be maneka gandhi
   anywhere"). Text typed into the panel, kept from before, may carry the short form
   of her name, with or without Smt.; it is shown, and saved again, as
   "Smt. Maneka Sanjay Gandhi". The title of the 1978 Supreme Court case
   about her passport is a law report's title and is left as it is. */
const NAME = /\b(?:(?:Smt|Shrimati|Mrs|Ms)\.?\s+)?Maneka\s+(?:Sanjay\s+)?Gandhi\b(?!\s+v\.?\s+Union)/g;
function herName(text) {
  if (typeof text !== 'string' || !/Maneka/.test(text)) return text;
  return text.replace(NAME, 'Smt. Maneka Sanjay Gandhi');
}
module.exports = { herName };
