import { z } from 'zod';
import { feedbackStatuses, type BetaFeedbackPage, type FeedbackStatus } from '@/lib/beta/feedback';
import { json, problem, readJson } from '@/lib/server/http';
import { ReviewError, reviewAdmin, reviewRpc } from '@/lib/server/review-admin';

const status = z.enum(Object.keys(feedbackStatuses) as [FeedbackStatus, ...FeedbackStatus[]]);
const filters = z.object({ status: status.optional(), page: z.coerce.number().int().min(1).max(200).default(1) });
const command = z.strictObject({ id: z.uuid(), expected: status, status, note: z.string().trim().max(1200) });

function failure(error: unknown) {
  if (error instanceof ReviewError) return problem(error.message, error.status);
  if (error instanceof SyntaxError || error instanceof RangeError) return problem('Invalid feedback review request.', 400);
  return problem('Feedback review is temporarily unavailable.', 503);
}

export async function GET(request: Request) {
  try {
    const admin = await reviewAdmin(request);
    const parsed = filters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) return problem('Invalid feedback review filters.', 400);
    return json(await reviewRpc<BetaFeedbackPage>(admin, 'beta_review_feedback', 'list', {
      filter: parsed.data.status, page: parsed.data.page,
    }));
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  try {
    const admin = await reviewAdmin(request, true);
    const parsed = command.safeParse(await readJson(request, 5_000));
    if (!parsed.success) return problem('Check the feedback review details and try again.', 400);
    return json(await reviewRpc<{ status: FeedbackStatus }>(admin, 'beta_review_feedback', 'update', parsed.data));
  } catch (error) { return failure(error); }
}
