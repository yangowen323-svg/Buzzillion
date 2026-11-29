export const questionStates = ['draft', 'under_review', 'verified', 'published', 'deprecated'] as const;
export type QuestionState = typeof questionStates[number];

export const questionStateLabel: Record<QuestionState, string> = {
  draft: 'Draft', under_review: 'Under review', verified: 'Verified', published: 'Published', deprecated: 'Deprecated',
};

export const questionReviewChecklist = [
  'Factual accuracy and source reliability', 'Clear wording and complete valid-answer set',
  'Distinct answers and sufficient variety', 'Appropriate difficulty and competitive suitability',
  'Aliases cover common names and spellings', 'Semantically distinct from existing questions',
  'Version-sensitive or historical facts are identified',
] as const;

export type QuestionRevision = {
  id: string; version: number; checksum: string; state: QuestionState;
  rankedEligible: boolean; dailyEligible: boolean; updatedAt?: string;
};

export type QuestionReviewEntry = QuestionRevision & {
  tracked: boolean; available: boolean; releaseApproved: boolean; prompt?: string; category?: string; difficulty?: string;
};

export type QuestionReviewCard = {
  answers: { label: string; aliases: string[]; weight: number; evidence?: { url: string; publisher: string }[] }[];
  source: { url: string; verifiedOn: string };
  quality?: { answerCount?: number; answerDiversity?: string; aliasCoverage?: number; sourceReliability?: string; versionSensitivity?: string };
};

export type QuestionReviewHistory = {
  action: string; createdAt: string;
  details: { version: number; state: QuestionState; previousState?: QuestionState; note?: string };
};

export type QuestionReviewPage = { page: number; hasMore: boolean; rows: QuestionReviewEntry[]; secondReviewer: boolean };
export type QuestionReviewDetail = { entry: QuestionReviewEntry; card: QuestionReviewCard | null; history: QuestionReviewHistory[] };
