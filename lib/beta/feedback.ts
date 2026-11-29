export const feedbackAreas = {
  classic: 'Classic', multiplayer: 'Multiplayer', ranked: 'Ranked', enhanced: 'Enhanced',
  daily: 'Daily Challenge', seasons: 'Season and missions', cosmetics: 'Cosmetics', account: 'Account', other: 'Other',
} as const;

export const feedbackKinds = {
  bug: 'Bug report', feedback: 'Player feedback', incorrect_question: 'Incorrect question',
  missing_answer: 'Missing answer', difficulty: 'Question difficulty', ability_balance: 'Ability balance',
  synchronization: 'Multiplayer synchronization',
} as const;

export type FeedbackArea = keyof typeof feedbackAreas;
export type FeedbackKind = keyof typeof feedbackKinds;

export const feedbackStatuses = {
  new: 'New', in_review: 'In review', resolved: 'Resolved', dismissed: 'Dismissed',
} as const;

export type FeedbackStatus = keyof typeof feedbackStatuses;

export type FeedbackContext = {
  area: FeedbackArea; matchId: string; round?: number; questionId?: string; questionVersion?: number;
};

export type BetaFeedbackReview = {
  id: string; area: FeedbackArea; kind: FeedbackKind; message: string; status: FeedbackStatus;
  context: Partial<Omit<FeedbackContext, 'area'>>; created_at: string; reviewed_at: string | null; review_note: string | null;
};

export type BetaFeedbackPage = { page: number; hasMore: boolean; rows: BetaFeedbackReview[] };
