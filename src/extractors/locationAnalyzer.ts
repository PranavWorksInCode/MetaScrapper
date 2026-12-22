import type { ExtractedPost, LocationHistoryEntry, LocationSummary } from '../types.js';

/**
 * Aggregates chronological and deduplicated location history strictly from
 * verified geotags attached to the profile's public posts.
 */
export function buildLocationHistory(posts: readonly ExtractedPost[]): {
  chronological: LocationHistoryEntry[];
  summary: LocationSummary[];
} {
  const chronological: LocationHistoryEntry[] = [];

  for (const post of posts) {
    if (!post.location) continue;
    chronological.push({
      locationId: post.location.id,
      name: post.location.name,
      latitude: post.location.latitude,
      longitude: post.location.longitude,
      postShortcode: post.shortcode,
      postUrl: post.url,
      timestamp: post.timestamp,
      source: 'geotag',
    });
  }

  chronological.sort((a, b) => {
    if (a.timestamp && b.timestamp) return b.timestamp.localeCompare(a.timestamp);
    if (a.timestamp) return -1;
    if (b.timestamp) return 1;
    return 0;
  });

  const grouped = new Map<string, LocationSummary>();
  for (const entry of chronological) {
    const key = entry.locationId ?? entry.name.toLowerCase();
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        name: entry.name,
        locationId: entry.locationId,
        latitude: entry.latitude,
        longitude: entry.longitude,
        occurrences: 1,
        latestTimestamp: entry.timestamp,
        samplePostUrl: entry.postUrl,
        source: entry.source,
      });
    } else {
      existing.occurrences += 1;
      if (entry.timestamp && (!existing.latestTimestamp || entry.timestamp > existing.latestTimestamp)) {
        existing.latestTimestamp = entry.timestamp;
        existing.samplePostUrl = entry.postUrl;
      }
    }
  }

  const summary = [...grouped.values()].sort((a, b) => b.occurrences - a.occurrences);
  return { chronological, summary };
}
