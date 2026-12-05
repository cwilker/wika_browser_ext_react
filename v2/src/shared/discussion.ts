import { normalizeUrl } from './url';
import { z } from 'zod';
import { validPassageQuote, type PassageQuote } from './comment-quote';
import type { CommentType } from './comment-content';

export const discussionSort = z.enum(['oldest','newest','active','discussed']);
export const rankingPeriod = z.enum(['day','week','month','year','all']);
export const discussionCursor = z.string().regex(/^[\w-]+$/).max(2048);
export const commentId = z.string().regex(/^[1-9]\d{0,19}$/).refine(value => BigInt(value) <= 18446744073709551615n);
export const passageQuoteSchema = z.custom<PassageQuote>(validPassageQuote, 'Invalid source quote');
const content = { quote: passageQuoteSchema.nullable().optional(), text: z.string().min(1).max(4096), type: z.enum(['question', 'critique', 'correction', 'extension', 'kudos']).nullable() };
const base = { accountId: z.string().min(1), page: z.string().min(1).max(254) };
export const nativeCommentSchema = z.discriminatedUnion('action', [
  z.object({ ...base, action: z.literal('publish'), parent: commentId.nullable(), ...content }),
  z.object({ ...base, action: z.literal('edit'), id: commentId, revision: commentId, ...content }),
  z.object({ ...base, action: z.literal('delete'), id: commentId, revision: commentId }),
]);
export const websiteCommentSchema = z.discriminatedUnion('action', [
  nativeCommentSchema.options[0].omit({accountId:true}).extend({address:z.string().min(1).max(66)}),
  nativeCommentSchema.options[1].omit({accountId:true}).extend({address:z.string().min(1).max(66)}),
  nativeCommentSchema.options[2].omit({accountId:true}).extend({address:z.string().min(1).max(66)}),
]);
export type NativeCommentAction = z.infer<typeof nativeCommentSchema>;
export const commentQuoteSchema = z.object({
  method: z.string().regex(/^0x[0-9a-f]+$/).max(16000),
  genesisHash: z.string().regex(/^0x[0-9a-f]{64}$/), specVersion: z.string().regex(/^\d+$/),
  fee: z.string().regex(/^\d+$/), charge: z.string().regex(/^\d+$/), recipient: z.string().nullable(),
});
export type CommentQuote = z.infer<typeof commentQuoteSchema>;
export const discussionSchema = z.object({
  enabled: z.boolean(), canPublish: z.boolean().optional(), nextCursor: discussionCursor.nullable(),
  comments: z.array(z.object({
    id: commentId, author: z.string().min(1).max(66), parentId: commentId.nullable(), revision: commentId,
    publishedAt: z.string().datetime(), status: z.enum(['active', 'deleted', 'unavailable']),
    quote: passageQuoteSchema.optional(), text: z.string().max(4096).optional(), type: z.enum(['question', 'critique', 'correction', 'extension', 'kudos']).nullable().optional(),
  })).max(20),
});
export type DiscussionComment = z.infer<typeof discussionSchema>['comments'][number];
export type NativeDiscussion = z.infer<typeof discussionSchema> & { page: string; genesisHash: string; fullUrl: string };

export type CommentDraft = {
  submissionId?: string;
  page: string; text: string; type: CommentType | null; quote?: PassageQuote | null;
  reply?: { id: string; author: string };
  edit?: { id: string; revision: string };
};

/** At most two indentation steps. Chronological pages may omit an ancestor. */
export function commentDepths(comments: DiscussionComment[]): Map<string, number> {
  const depths = new Map<string, number>();
  for (const comment of comments) depths.set(comment.id, comment.parentId ? Math.min(2, (depths.get(comment.parentId) ?? 0) + 1) : 0);
  return depths;
}

/** Only configured Discovery may identify a different article as its discussion subject. */
export function discussionPageForTab(raw: string | null, discovery?: string, subject?: string | null): string | null {
  if (!raw) return null;
  try {
    const tab = new URL(raw);
    if (discovery && tab.origin === new URL(discovery).origin) {
      // The route is available even before the SPA has rendered its metadata.
      if (tab.pathname === '/' && tab.searchParams.has('page')) return normalizeUrl(tab.searchParams.get('page')!);
      if (subject) return normalizeUrl(subject);
    }
  } catch { return null; }
  return normalizeUrl(raw);
}
