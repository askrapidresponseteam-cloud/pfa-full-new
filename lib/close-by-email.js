'use strict';

/* Whether an email reply says the case is finished.

   Owner, 5 Dec 2026: "If a case is resolved or closed through an email
   exchange in the gandhim account, ensure the portal captures that update
   and reflects the correct case status."

   A case is closed on the strength of an email only when the email leaves
   no doubt, because a case closed by mistake is a person not answered. So
   there are two answers besides "no":

     close   PFA's own inbox says, in words that can mean nothing else, that
             the case is finished: a line that is only "Closed", "Case
             closed", "Resolved", "Please close this case", or a sentence
             such as "this case is closed", "I am closing this matter",
             "mark this as resolved".
     hint    it reads as if it may be finished, but not certainly: PFA's
             inbox uses a closing word inside a longer or conditional
             sentence ("close it once the FIR is filed"), or the person who
             wrote in says it is sorted ("resolved, thank you", "the dog has
             been rescued", "please withdraw my complaint"). The case is not
             moved; the panel marks it "May be settled" for someone to look.

   Anything negated or conditional ("not resolved", "do not close", "cannot
   be closed until") is never a close. Only the reply's own new text is
   read, never the quoted email under it, and never a signature. */

const WHOLE_LINE = /^(?:(?:please|pls|kindly)\s+)?(?:(?:this|the)\s+)?(?:(?:case|matter|complaint|report|issue|file)\s+)?(?:(?:is|has been|stands|may be|can be|to be)\s+)?(?:now\s+)?(?:closed|resolved|settled|close|close (?:it|this|the case|this case|the matter|this matter|the file|this file|the complaint|this complaint)|mark (?:it |this )?(?:as )?(?:closed|resolved|handled|done))[\s.!]*$/i;
const SENTENCES = [
  /\b(?:please|pls|kindly|you may|you can)?\s*(?:close|mark)\s+(?:this|the)\s+(?:case|matter|complaint|report|file)(?:\s+as\s+(?:closed|resolved|handled|done))?\b/i,
  /\b(?:this|the)\s+(?:case|matter|complaint|report|file)\s+(?:is|has been|stands|may be|can be)\s+(?:now\s+)?(?:closed|resolved|settled)\b/i,
  /\b(?:i am|i'm|we are|am)\s+closing\s+(?:this|the)\s+(?:case|matter|complaint|report|file)\b/i,
  /\bmark\s+(?:it|this)\s+(?:as\s+)?(?:closed|resolved|handled)\b/i
];
/* a sentence that takes the closing back or hangs it on something */
const DOUBT = /\b(?:not|n't|never|cannot|until|unless|before|if|once|when|whether|after|should we|shall we|can we|\?)\b|\?/i;
const STAFF_HINT = /\b(?:closed|resolved|settled|closing|close (?:it|this|the))\b/i;
const SENDER_HINT = /\b(?:resolved|solved|sorted(?: out)?|settled|has been rescued|have been rescued|was rescued|is safe now|no further action|no longer (?:needed|required|necessary)|please close|withdraw (?:my|the|this) (?:complaint|report|request)|issue is over|problem is over)\b/i;
const SIGNOFF = /^(?:--\s*$|regards|best regards|warm regards|thanks(?: and regards)?|thank you|yours\b|sent from my)/i;

/* the reply's own lines, down to its sign-off */
function linesOf(text) {
  const out = [];
  for (const raw of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (SIGNOFF.test(line)) break;
    out.push(line);
    if (out.length >= 40) break;
  }
  return out;
}
const sentencesOf = (line) => line.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
const short = (s) => (s.length > 160 ? `${s.slice(0, 157)}...` : s);

/* { decision: 'close' | 'hint' | 'none', line } for one reply.
   party: 'staff' (PFA's own inbox) or 'sender' (the person who wrote in). */
function read(text, party) {
  const lines = linesOf(text);
  if (party !== 'staff' && party !== 'sender') return { decision: 'none', line: '' };
  let hint = '';
  for (const line of lines) {
    for (const s of sentencesOf(line)) {
      const doubt = DOUBT.test(s);
      if (party === 'staff') {
        const sure = WHOLE_LINE.test(s) || SENTENCES.some((re) => re.test(s));
        if (sure && !doubt) return { decision: 'close', line: short(s) };
        if (!hint && (sure || STAFF_HINT.test(s)) && !/\b(?:not|n't|never|cannot)\b|\?/i.test(s)) hint = short(s);
      } else if (!hint && SENDER_HINT.test(s) && !/\b(?:not|n't|never|cannot|still)\b/i.test(s)) hint = short(s);
    }
  }
  return hint ? { decision: 'hint', line: hint } : { decision: 'none', line: '' };
}

module.exports = { read, linesOf };
