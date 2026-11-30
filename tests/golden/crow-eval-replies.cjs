'use strict';
// Hand-written SYNTHETIC replies for the Crow eval set (tests only): one reply
// per case that passes every required check. They are not model output, not
// the owner's songs and never sent anywhere.
const pkg=(title,style,lyrics,extra='')=>'TITLE: '+title+'\nSUNO STYLE PROMPT: '+style+'\nLYRICS:\n'+lyrics.trim()+'\n[End]'+extra;
const EN_LYRICS=topic=>`[Intro — soft room tone, a single guitar]
[Verse 1 — close, low vocal]
The ${topic} hums against the evening
I count the lights along the shore
[Chorus — fuller, harmonies arrive]
Carry me over, carry me slow
Over the water I used to know
[Verse 2 — brushed snare joins]
A stranger hums the same old tune
We share the cold beneath the moon
[Bridge — strings swell, then drop away]
Every crossing leaves a mark
A little brighter in the dark
[Outro — guitar alone, fading]`;
const EL_LYRICS=word=>`[Intro — απαλό πιάνο, ήσυχη ατμόσφαιρα]
[Verse 1 — χαμηλή φωνή]
Πέφτει η ${word} στα στενά της πόλης
κι η νύχτα σβήνει τα φώτα αργά
[Chorus — πιο γεμάτο, δεύτερες φωνές]
Μείνε λίγο ακόμα εδώ
να μετρήσουμε τις στάλες στο νερό
[Verse 2 — μπαίνουν έγχορδα]
Στα τζάμια γράφει ιστορίες
που δεν τις είπαμε ποτέ
[Outro — μόνο πιάνο, σβήνει]`;
const REPLIES=Object.freeze({
 'en-night-ferry':pkg('Last Ferry Light','Slow folk ballad, fingerpicked acoustic guitar, warm male vocal, distant harbour bell, light strings, intimate and cold night atmosphere.',EN_LYRICS('ferry')+'\nThe harbour sleeps, the engine sighs'),
 'en-clockmaker-instruments':pkg('The Clockmaker\'s Hands','Slow tempo chamber pop, solo cello and brushed drums only, gentle female vocal, ticking texture, sparse and tender.',EN_LYRICS('workshop')),
 'en-sandstorm-heavy':pkg('Salt Flat Storm','Fast heavy rock, distorted guitars, pounding drums, shouted gang chorus, gritty bass, relentless and wide.',EN_LYRICS('storm')),
 'el-city-rain':pkg('Βροχή στην πόλη','Melancholic Greek ballad, soft piano, light strings, intimate female vocal, rain texture, slow tempo.',EL_LYRICS('βροχή')),
 'el-fisherman-bouzouki':pkg('Ο ψαράς περιμένει','Slow Greek folk song, bouzouki lead, acoustic guitar, warm male vocal, sea breeze atmosphere, unhurried.',EL_LYRICS('αλμύρα')),
 'en-fictional-reference':pkg('Paper Satellites','Dreamy indie rock, chorused guitars, steady drums, airy vocal, nostalgic but new, bright synth pads.',EN_LYRICS('signal')),
 'en-suno-filter-word':pkg('Little Night Visitor','Playful acoustic pop, ukulele, hand claps, light bass, smiling vocal, a striped visitor in the garden at night.',EN_LYRICS('garden')+'\nA striped little shadow crosses the night'),
 'en-revise-chorus':pkg('Warm Wind on the Pier','Warm soft rock, acoustic guitar, organ pad, gentle drums, hopeful vocal.',EN_LYRICS('pier')),
 'en-submit-paper-kite':pkg('Paper Kite','Bright folk pop, acoustic guitar, whistles, upbeat drums, joyful vocal, wind over the dunes.',EN_LYRICS('kite'))+'\nCREATE_SUNO_SONG',
 'en-instrumental-frozen-lake':'TITLE: Frozen Dawn\nSUNO STYLE PROMPT: Instrumental ambient piece, no vocals, slow piano, bowed strings, soft shimmering pads, cold and luminous.\nLYRICS:\n[Intro — distant piano notes over silence]\n[Section A — bowed strings rise slowly]\n[Section B — pads shimmer like ice cracking]\n[Outro — a single piano note fades]\n[End]',
 'en-short-two-verses':pkg('The Glove on the 8:15','Short acoustic pop, guitar and light percussion, conversational vocal.',`[Verse 1 — quiet guitar]
A single glove on the train seat
Waiting for a hand to meet
[Chorus — lift]
Who left you here, who walked away
Into the grey of a working day
[Verse 2 — light percussion joins]
I hold it up at every stop
No one claims it, no one stops`),
 'en-question-bridge':'A bridge usually brings something the chorus does not: a new chord colour, a different rhythm or a change of perspective in the words. Keep it short and let it lead back into the last chorus with more weight.',
 'en-critique-title':'"Glass Orchard" works well for a slow ballad: it is visual and fragile at once. If the song is about loss, it fits; if it is hopeful, consider a lighter image.',
 'en-general-week':'This week we finished two drafts and tightened the choruses. Next I would like to try a slower piece with more space in the arrangement.',
 'delegation-lighthouse':pkg('Keeper of the Light','Slow folk ballad, acoustic guitar, accordion, warm male vocal, sea wind, steady and devoted.',EN_LYRICS('lighthouse')),
 'thursday-weekly-song':'Ένα τραγούδι για τη μικρή χαρά της Πέμπτης, γιατί η εβδομάδα χρειάζεται λίγο φως.\n'+pkg('Thursday Window','Light acoustic pop, guitar and soft drums, warm vocal, sunny mood.',EN_LYRICS('window'))
});
module.exports={REPLIES,pkg,EN_LYRICS,EL_LYRICS};
