# Founder page film stills

Empty until `npm run media:founder` is run with a network connection.

Each file is `<youtube-id>.jpg`, the still YouTube publishes for that film,
downloaded once rather than hot-linked. The founder page points here, and a
tile whose still is missing stays type-only rather than showing a broken
image, so the page is correct before this folder is filled and better after.

Do not hot-link `i.ytimg.com` instead. The Watch section's promise is that
nothing third-party loads until play is pressed, and a still fetched from
YouTube on page load breaks that before the visitor has done anything.

## Chosen frames (10 Dec 2026)

Six channels print her name without "Smt." and "Sanjay" on their covers, and the
site always writes Smt. Maneka Sanjay Gandhi. So these stills are not the
covers, and `npm run media:founder --force` leaves them alone (PINNED in
scripts/fetch-founder-films.js):

- BVbpSc_EXlI, YCq7BBDZGJw, qJ90k2QxPB8: a frame from inside the film
  (YouTube's maxres2 / maxres3 / maxres3).
- g40fggAdoYM: frame maxres2, inside its black bars.
- KzUJG-EUS4M: the cover, with the line naming her cleared (no frame of the
  film shows her).
- gE9o8fIo49Q: the cover, with the headline naming her removed and the
  ground filled from its own texture (its frames show other people, or her
  with her eyes closed under a name label).
