'use strict';
/* Luna 2.0, L1 — the data-file schema ALLOWLIST (reviewed by hand, changed only by PR).
 * A field NAME is written into the inventory only when it is listed here for that
 * exact repository and file. Everything else is described by shape only: unknown
 * files by their shape, unknown keys of a known file by a count. This is what keeps
 * a JSON map keyed by personal data (artist, venue, person names) out of the
 * inventory, whatever its size. Values are never read into the inventory at all. */
const SCHEMA=Object.freeze({
 'mr-tanq/concerts':Object.freeze({
 'data/archive.json':Object.freeze({keys:['$schema','concerts','meta'],metaKeys:['lastUpdated','recoveredFrom','totalConcerts']}),
 'data/artist-images.json':Object.freeze({keys:['$schema','artists','meta'],metaKeys:['lastUpdated','totalArtists','withImage']}),
 'data/artist-origins.json':Object.freeze({keys:['$schema','artists']}),
 'data/concert-search-request.json':Object.freeze({keys:['artist','id','place','requestedAt']}),
 'data/config.json':Object.freeze({keys:['discovery','location','scoring']}),
 'data/festival-images.json':Object.freeze({keys:['editions','version']}),
 'data/festivalinfo-cache.json':Object.freeze({keys:['editions','months']}),
 'data/identity.json':Object.freeze({keys:['$schema','artistCounts','meta','profile','recentTracks','topAlbums','topArtistsMonth','topArtistsOverall','topTracks','topTracksByArtist'],metaKeys:['artistCountsComplete','lastUpdated','lastfmUser']}),
 'data/listening-timeseries.json':Object.freeze({keys:['$schema','artists','meta'],metaKeys:['backfillComplete','doneWeeks','lastUpdated','weekStarts','weeksAvailable','weeksFetched']}),
 'data/official-festival-cache.json':Object.freeze({keys:['editions','version']}),
 'data/official-ticket-offers.json':Object.freeze({keys:['entries','providerBackoff','updatedAt','version']}),
 'data/official-ticket-requests.json':Object.freeze({keys:['requests','version']}),
 'data/planned.json':Object.freeze({keys:['$schema','concerts','meta'],metaKeys:['lastUpdated','note']}),
 'data/podiuminfo-cache.json':Object.freeze({keys:['$schema','entries','note']}),
 'data/podiuminfo-day-cache.json':Object.freeze({keys:['$schema','entries','note']}),
 'data/recommendation-history.json':Object.freeze({keys:['$schema','dismissed','dismissedIds','notAttendedIds','note','plannedIds']}),
 'data/recommendations.json':Object.freeze({keys:['$schema','concerts','meta'],metaKeys:['crawl','festivals','generatedBy','lastUpdated','runStatus']}),
 'data/setlists.json':Object.freeze({keys:['$schema','meta','setlists'],metaKeys:['checked','errors','lastUpdated','references','remaining','stoppedReason','withSetlist']}),
 'data/share-photos.json':Object.freeze({keys:['photos','version']}),
 'data/ticketswap-credits.json':Object.freeze({keys:['blockedUntil','days','endpoints','remaining','version']}),
 'data/ticketswap-requests.json':Object.freeze({keys:['requests','version']}),
 'data/ticketswap.json':Object.freeze({keys:['entries','updatedAt','version']}),
 'data/warmup-setlist-requests.json':Object.freeze({keys:['requests','version']}),
 'data/warmup-setlists.json':Object.freeze({keys:['concerts','meta','version'],metaKeys:['autoChecked','checked','errors','pending','updatedAt']})
 }),
 'mr-tanq/listening-mirror-friends':Object.freeze({
 'data/artist-identities.json':Object.freeze({keys:['artists','attempted','version']}),
 'data/artist-image-overrides.json':Object.freeze({keys:['block','note','pin']}),
 'data/artist-images.json':Object.freeze({keys:['artists','attempted','audioDbAttempted','version','wikimediaAttempted']}),
 'data/artist-tags.json':Object.freeze({keys:['artists']}),
 'data/artist-watchlist.json':Object.freeze({keys:['artists']}),
 'data/curated-genres.json':Object.freeze({keys:['artists','note','schema']}),
 'data/discovery-cache.json':Object.freeze({keys:['concert','day','festival']}),
 'data/display-image-audit.json':Object.freeze({keys:['auditedFor','byCountry','catalogUpdatedAt','caveat','definition','generatedAt','missingNext14Days','missingNext14DaysSamples','missingOtherSamples','missingReasons','providerDiagnostics','reviewedOfficialArtworkApplied','totals','version']}),
 'data/editorial-supplements.json':Object.freeze({keys:['events','notes','version']}),
 'data/events.json':Object.freeze({keys:['coverage','events','source','updatedAt','venueSources']}),
 'data/nl-venue-sources.json':Object.freeze({keys:['note','venues']}),
 'data/partner-feeds.json':Object.freeze({keys:['providers']}),
 'data/podiuminfo-image-cache.json':Object.freeze({keys:['entries','hostAccess']}),
 'data/source-audit.json':Object.freeze({keys:['auditedFor','catalogUpdatedAt','greekPublished','imageCoverage','imageCoverageByCountry','sources','technopolisMusic','topGreekVenues','totalPublished','venueAdapters','venueWarnings']}),
 'data/venue-events.json':Object.freeze({keys:['venues','version']}),
 'data/venue-image-candidates.json':Object.freeze({keys:['candidates','generatedAt','note']}),
 'data/venue-registry.json':Object.freeze({keys:['note','schema','venues']}),
 'data/verified-event-images.json':Object.freeze({keys:['note','records','version']}),
 'data/verified-events.json':Object.freeze({keys:['events','note']}),
 'data/verified-official-artwork.json':Object.freeze({keys:['note','records','version']})
 })
});
module.exports=Object.freeze({SCHEMA});
