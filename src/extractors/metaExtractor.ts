import type { ExtractOptions, ProfileExtractionResult } from '../types.js';
import { detectPlatformFromInput } from '../utils/concurrency.js';
import { extractFacebookProfile } from './facebookExtractor.js';
import { extractInstagramProfile } from './instagramExtractor.js';

/**
 * Unified Meta profile extractor router. Automatically selects Instagram or Facebook
 * based on explicit `options.platform` or URL inspection.
 */
export async function extractMetaProfile(options: ExtractOptions): Promise<ProfileExtractionResult> {
  const platform = detectPlatformFromInput(options.username, options.platform ?? 'instagram');
  if (platform === 'facebook') {
    return extractFacebookProfile({ ...options, platform: 'facebook' });
  }
  return extractInstagramProfile({ ...options, platform: 'instagram' });
}
